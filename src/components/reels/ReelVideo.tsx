import { Image } from 'expo-image'
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AppState, Image as ReactNativeImage, StyleSheet } from 'react-native'

import {
  getReelPlaybackVideoUri,
  shouldUseNativeReelVideoCaching,
} from '../../lib/reelPlaybackVideoCache'

import type { StyleProp, ViewStyle } from 'react-native'

type ContentFit = 'cover' | 'contain'

type VideoBufferOptions = {
  maxBufferBytes?: number | null
  minBufferForPlayback?: number
  preferredForwardBufferDuration?: number
  prioritizeTimeOverSizeThreshold?: boolean
  waitsToMinimizeStalling?: boolean
}

interface ReelVideoProps {
  uri: string
  posterUri?: string | undefined
  shouldPlay: boolean
  playbackRate?: number | undefined
  loop?: boolean | undefined
  muted?: boolean | undefined
  nativeControls?: boolean | undefined
  contentFit?: ContentFit | undefined
  disableOrientationAwareContentFit?: boolean | undefined
  style?: StyleProp<ViewStyle> | undefined
  resetOnPause?: boolean | undefined
  externallyManagedPlayback?: boolean | undefined
  onReady?: (() => void) | undefined
  onError?: (() => void) | undefined
  onProgress?: ((progress: ReelVideoProgress) => void) | undefined
}

export interface ReelVideoHandle {
  pause: () => void
  play: () => void
  setMuted?: (muted: boolean) => void
  seekBy: (seconds: number) => void
  seekTo: (seconds: number) => void
}

export interface ReelVideoProgress {
  bufferedPosition?: number | undefined
  currentTime: number
  duration: number
  isBuffering?: boolean | undefined
}

type ExpoVideoSource =
  | string
  | {
      uri: string
      contentType?: 'hls'
      useCaching?: boolean
    }

interface ExpoVideoModule {
  VideoView: React.ComponentType<{
    player: unknown
    contentFit?: ContentFit
    nativeControls?: boolean
    onFirstFrameRender?: () => void
    surfaceType?: 'surfaceView' | 'textureView'
    style?: StyleProp<ViewStyle>
  }>
  useVideoPlayer: (
    source: ExpoVideoSource,
    setup?: (player: {
      loop: boolean
      muted: boolean
      bufferOptions: VideoBufferOptions
      currentTime: number
      duration: number
      playbackRate: number
      preservesPitch: boolean
      timeUpdateEventInterval: number
      seekBy?: (seconds: number) => void
      play: () => void
      pause: () => void
    }) => void,
  ) => {
    loop: boolean
    muted: boolean
    bufferedPosition: number
    bufferOptions: VideoBufferOptions
    currentTime: number
    duration: number
    playbackRate: number
    preservesPitch: boolean
    timeUpdateEventInterval: number
    readonly playing: boolean
    readonly status: string
    replace: (source: ExpoVideoSource) => void
    seekBy?: (seconds: number) => void
    play: () => void
    pause: () => void
    addListener: {
      (
        event: 'statusChange',
        listener: (payload: { status: string; error?: unknown }) => void,
      ): {
        remove: () => void
      }
      (
        event: 'timeUpdate',
        listener: (payload: { bufferedPosition: number; currentTime: number }) => void,
      ): { remove: () => void }
    }
  }
}

interface PlaybackStatusLoaded {
  isLoaded: true
  isBuffering?: boolean
  positionMillis: number
  durationMillis?: number
  playableDurationMillis?: number
}

interface PlaybackStatusUnloaded {
  isLoaded: false
}

type PlaybackStatus = PlaybackStatusLoaded | PlaybackStatusUnloaded

interface ExpoAvPlaybackRef {
  playAsync: () => Promise<unknown>
  pauseAsync: () => Promise<unknown>
  setStatusAsync: (status: { isMuted?: boolean }) => Promise<unknown>
  setRateAsync: (rate: number, shouldCorrectPitch: boolean) => Promise<unknown>
  setPositionAsync: (position: number) => Promise<unknown>
  getStatusAsync: () => Promise<PlaybackStatus>
}

interface ExpoAvModule {
  Video: React.ComponentType<{
    ref?: React.RefObject<ExpoAvPlaybackRef | null>
    source: { uri: string }
    shouldPlay?: boolean
    isLooping?: boolean
    isMuted?: boolean
    rate?: number
    shouldCorrectPitch?: boolean
    resizeMode?: string
    usePoster?: boolean
    posterSource?: { uri: string }
    useNativeControls?: boolean
    onPlaybackStatusUpdate?: (status: PlaybackStatus) => void
    onReadyForDisplay?: (() => void) | undefined
    onError?: (() => void) | undefined
    style?: StyleProp<ViewStyle>
  }>
  ResizeMode: {
    COVER: string
    CONTAIN: string
  }
}

const isHlsUri = (uri: string) => /\.m3u8($|[?#])/i.test(uri)

// On Android the forward buffer is both the min and max ExoPlayer buffer and the "resume after a
// stall" threshold equals minBufferForPlayback, so a 5s / 0.35s pair re-stalls right after every
// rebuffer. The playing reel gets enough runway to ride out short bandwidth dips; warm (paused)
// neighbours only need the first few 2s segments, and a bigger target there would just compete
// with the playing reel for bandwidth.
const REEL_BUFFER_OPTIONS: VideoBufferOptions = {
  minBufferForPlayback: 1.5,
  preferredForwardBufferDuration: 12,
  prioritizeTimeOverSizeThreshold: true,
  waitsToMinimizeStalling: true,
}

const WARM_REEL_BUFFER_OPTIONS: VideoBufferOptions = {
  ...REEL_BUFFER_OPTIONS,
  preferredForwardBufferDuration: 6,
}

// Feed players are driven by the playback coordinator, which believes a reel is playing once it
// issued play(). Android can pause a player behind its back (transient audio focus loss never
// auto-resumes) or leave it buffering forever, so the active feed player watches itself.
const STALL_WATCHDOG_INTERVAL_MS = 500
const PAUSED_RECOVERY_DELAY_MS = 1200
const STUCK_LOADING_RECOVERY_DELAY_MS = 8000
const MAX_STUCK_LOADING_RECOVERIES = 2

const buildExpoVideoSource = (uri: string): ExpoVideoSource => {
  const playbackUri = getReelPlaybackVideoUri(uri)
  const useCaching = shouldUseNativeReelVideoCaching(uri)

  if (isHlsUri(uri)) {
    return {
      uri: playbackUri,
      contentType: 'hls',
      useCaching,
    }
  }

  return {
    uri: playbackUri,
    useCaching,
  }
}

let expoVideoModule: ExpoVideoModule | null = null
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
  expoVideoModule = require('expo-video') as ExpoVideoModule
} catch {
  expoVideoModule = null
}

let expoAvModule: ExpoAvModule | null | undefined
const getExpoAvModule = () => {
  if (expoAvModule !== undefined) {
    return expoAvModule
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    expoAvModule = require('expo-av') as ExpoAvModule
  } catch {
    expoAvModule = null
  }

  return expoAvModule
}

const posterStyle = StyleSheet.create({
  fill: {
    ...StyleSheet.absoluteFillObject,
  },
})

const ORIENTATION_CONTENT_FIT_CACHE_LIMIT = 128
const orientationContentFitCache = new Map<string, ContentFit>()

const getCachedOrientationContentFit = (posterUri: string | undefined, enabled: boolean) => {
  if (!enabled || !posterUri) {
    return undefined
  }

  return orientationContentFitCache.get(posterUri)
}

const cacheOrientationContentFit = (posterUri: string, contentFit: ContentFit) => {
  orientationContentFitCache.delete(posterUri)
  orientationContentFitCache.set(posterUri, contentFit)

  while (orientationContentFitCache.size > ORIENTATION_CONTENT_FIT_CACHE_LIMIT) {
    const oldestPosterUri = orientationContentFitCache.keys().next().value
    if (typeof oldestPosterUri !== 'string') {
      break
    }

    orientationContentFitCache.delete(oldestPosterUri)
  }
}

const useOrientationAwareContentFit = (
  requestedContentFit: ContentFit,
  posterUri?: string,
  enabled = true,
): ContentFit => {
  const cachedContentFit = getCachedOrientationContentFit(posterUri, enabled)
  const [resolvedContentFit, setResolvedContentFit] = useState<ContentFit>(
    cachedContentFit ?? requestedContentFit,
  )

  useEffect(() => {
    if (!enabled || requestedContentFit === 'contain' || !posterUri) {
      setResolvedContentFit(requestedContentFit)
      return
    }

    const cachedFit = getCachedOrientationContentFit(posterUri, enabled)
    if (cachedFit) {
      setResolvedContentFit(cachedFit)
      return
    }

    setResolvedContentFit(requestedContentFit)

    let active = true

    ReactNativeImage.getSize(
      posterUri,
      (width, height) => {
        if (!active || width <= 0 || height <= 0) {
          return
        }

        const aspectRatio = width / height
        const nextContentFit = aspectRatio >= 0.9 ? 'contain' : 'cover'
        cacheOrientationContentFit(posterUri, nextContentFit)
        setResolvedContentFit(nextContentFit)
      },
      () => undefined,
    )

    return () => {
      active = false
    }
  }, [enabled, posterUri, requestedContentFit])

  return cachedContentFit ?? resolvedContentFit
}

const ExpoVideoPlayer = forwardRef<ReelVideoHandle, ReelVideoProps>(function ExpoVideoPlayer(
  {
    uri,
    posterUri,
    shouldPlay,
    playbackRate = 1,
    loop = false,
    muted = false,
    nativeControls = false,
    contentFit = 'cover',
    style,
    resetOnPause = false,
    externallyManagedPlayback = false,
    onReady,
    onError,
    onProgress,
  },
  ref,
) {
  const [hasRenderedFrame, setHasRenderedFrame] = useState(false)
  const hasRenderedFrameRef = useRef(false)
  const hasCalledReadyRef = useRef(false)
  const isBufferingRef = useRef(false)
  const pendingSeekSecondsRef = useRef<number | null>(null)
  const { VideoView: VideoViewComponent, useVideoPlayer } = expoVideoModule as ExpoVideoModule
  const videoSource = useMemo(() => buildExpoVideoSource(uri), [uri])

  const player = useVideoPlayer(videoSource, (videoPlayer) => {
    videoPlayer.loop = loop
    videoPlayer.muted = muted
    // Android defaults preservesPitch to false, so 2x reels played an octave higher.
    videoPlayer.preservesPitch = true
    videoPlayer.playbackRate = playbackRate
    videoPlayer.bufferOptions = shouldPlay ? REEL_BUFFER_OPTIONS : WARM_REEL_BUFFER_OPTIONS
    videoPlayer.timeUpdateEventInterval = 0.25
    videoPlayer.pause()
  })

  const applyPendingSeek = useCallback(() => {
    const pendingSeekSeconds = pendingSeekSecondsRef.current
    if (pendingSeekSeconds === null) {
      return
    }

    const safeDuration =
      Number.isFinite(player.duration) && player.duration > 0 ? player.duration : Infinity
    player.currentTime = Math.max(0, Math.min(safeDuration, pendingSeekSeconds))
    pendingSeekSecondsRef.current = null
  }, [player])

  useImperativeHandle(
    ref,
    () => ({
      pause: () => {
        player.pause()
      },
      play: () => {
        player.play()
      },
      setMuted: (nextMuted: boolean) => {
        player.muted = nextMuted
      },
      seekBy: (seconds: number) => {
        if (typeof player.seekBy === 'function') {
          player.seekBy(seconds)
          return
        }

        player.currentTime = Math.max(0, player.currentTime + seconds)
      },
      seekTo: (seconds: number) => {
        pendingSeekSecondsRef.current = Math.max(0, seconds)
        if (
          hasRenderedFrameRef.current ||
          (Number.isFinite(player.duration) && player.duration > 0)
        ) {
          applyPendingSeek()
        }
      },
    }),
    [applyPendingSeek, player],
  )

  const notifyReady = useCallback(() => {
    if (hasCalledReadyRef.current) {
      return
    }

    applyPendingSeek()
    hasCalledReadyRef.current = true
    onReady?.()
  }, [applyPendingSeek, onReady])

  useEffect(() => {
    setHasRenderedFrame(false)
    hasRenderedFrameRef.current = false
    hasCalledReadyRef.current = false
    isBufferingRef.current = false
  }, [uri])

  useEffect(() => {
    if (shouldPlay && hasRenderedFrame) {
      notifyReady()
    }
  }, [hasRenderedFrame, notifyReady, shouldPlay])

  useEffect(() => {
    player.loop = loop
    player.muted = muted
    player.preservesPitch = true
    player.playbackRate = playbackRate
    player.bufferOptions = shouldPlay ? REEL_BUFFER_OPTIONS : WARM_REEL_BUFFER_OPTIONS
    player.timeUpdateEventInterval = 0.25

    if (externallyManagedPlayback) {
      return
    }

    if (shouldPlay) {
      player.play()
      return
    }

    player.pause()

    if (resetOnPause) {
      player.currentTime = 0
    }
  }, [externallyManagedPlayback, loop, muted, playbackRate, player, resetOnPause, shouldPlay])

  useEffect(() => {
    if (!shouldPlay || !externallyManagedPlayback) {
      return undefined
    }

    let notPlayingSince: number | null = null
    let loadingSince: number | null = null
    let stuckLoadingRecoveries = 0

    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') {
        notPlayingSince = null
        loadingSince = null
        return
      }

      const now = Date.now()
      const status = player.status

      if (player.playing || status === 'error' || status === 'idle') {
        notPlayingSince = null
        loadingSince = null
        return
      }

      if (status === 'loading') {
        notPlayingSince = null
        loadingSince ??= now

        if (
          now - loadingSince >= STUCK_LOADING_RECOVERY_DELAY_MS &&
          stuckLoadingRecoveries < MAX_STUCK_LOADING_RECOVERIES
        ) {
          stuckLoadingRecoveries += 1
          loadingSince = null
          const resumeAt = player.currentTime
          console.warn('[ReelVideo] reloading player stuck buffering', { resumeAt })
          player.replace(videoSource)
          if (Number.isFinite(resumeAt) && resumeAt > 0.5) {
            player.currentTime = resumeAt
          }
          player.play()
        }
        return
      }

      loadingSince = null
      notPlayingSince ??= now

      if (now - notPlayingSince >= PAUSED_RECOVERY_DELAY_MS) {
        notPlayingSince = null
        console.warn('[ReelVideo] resuming player paused outside the coordinator')
        player.play()
      }
    }, STALL_WATCHDOG_INTERVAL_MS)

    return () => {
      clearInterval(timer)
    }
  }, [externallyManagedPlayback, player, shouldPlay, videoSource])

  useEffect(() => {
    const statusSubscription = player.addListener('statusChange', ({ status, error }) => {
      isBufferingRef.current = status === 'loading'

      onProgress?.({
        bufferedPosition: player.bufferedPosition,
        currentTime: player.currentTime,
        duration: player.duration,
        isBuffering: isBufferingRef.current,
      })

      if (status === 'error' || error) {
        onError?.()
      }
    })

    const timeSubscription = player.addListener(
      'timeUpdate',
      ({ bufferedPosition, currentTime }) => {
        onProgress?.({
          bufferedPosition,
          currentTime,
          duration: player.duration,
          isBuffering: isBufferingRef.current,
        })
      },
    )

    return () => {
      statusSubscription.remove()
      timeSubscription.remove()
    }
  }, [notifyReady, onError, onProgress, player])

  return (
    <>
      {posterUri && !hasRenderedFrame ? (
        <Image
          contentFit={contentFit}
          source={{ uri: posterUri }}
          style={posterStyle.fill}
          transition={0}
        />
      ) : null}

      <VideoViewComponent
        player={player}
        contentFit={contentFit}
        nativeControls={nativeControls}
        onFirstFrameRender={() => {
          hasRenderedFrameRef.current = true
          setHasRenderedFrame(true)
          isBufferingRef.current = false

          onProgress?.({
            currentTime: player.currentTime,
            duration: player.duration,
            bufferedPosition: player.bufferedPosition,
            isBuffering: false,
          })

          notifyReady()
        }}
        surfaceType="textureView"
        style={style}
      />
    </>
  )
})

const ExpoAvPlayer = forwardRef<ReelVideoHandle, ReelVideoProps>(function ExpoAvPlayer(
  {
    uri,
    posterUri,
    shouldPlay,
    playbackRate = 1,
    loop = false,
    muted = false,
    nativeControls = false,
    contentFit = 'cover',
    style,
    resetOnPause = false,
    externallyManagedPlayback = false,
    onReady,
    onError,
    onProgress,
  },
  ref,
) {
  const { ResizeMode, Video: VideoComponent } = getExpoAvModule() as ExpoAvModule
  const videoRef = useRef<ExpoAvPlaybackRef | null>(null)
  const pendingSeekSecondsRef = useRef<number | null>(null)

  const applyPendingSeek = useCallback(async () => {
    const pendingSeekSeconds = pendingSeekSecondsRef.current
    const currentVideo = videoRef.current
    if (pendingSeekSeconds === null || !currentVideo) {
      return
    }

    try {
      const status = await currentVideo.getStatusAsync()
      if (!status.isLoaded) {
        return
      }

      const durationMillis =
        typeof status.durationMillis === 'number' ? status.durationMillis : Infinity
      await currentVideo.setPositionAsync(
        Math.max(0, Math.min(durationMillis, pendingSeekSeconds * 1000)),
      )
      pendingSeekSecondsRef.current = null
    } catch {
      // Keep the pending seek so onReadyForDisplay can retry it.
    }
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      pause: () => {
        void videoRef.current?.pauseAsync().catch(() => undefined)
      },
      play: () => {
        void videoRef.current?.playAsync().catch(() => undefined)
      },
      setMuted: (nextMuted: boolean) => {
        void videoRef.current?.setStatusAsync({ isMuted: nextMuted }).catch(() => undefined)
      },
      seekBy: (seconds: number) => {
        void videoRef.current
          ?.getStatusAsync()
          .then((status) => {
            if (!status.isLoaded) {
              return
            }

            const durationMillis =
              typeof status.durationMillis === 'number' ? status.durationMillis : Infinity
            const nextPositionMillis = Math.max(
              0,
              Math.min(durationMillis, status.positionMillis + seconds * 1000),
            )

            return videoRef.current?.setPositionAsync(nextPositionMillis)
          })
          .catch(() => undefined)
      },
      seekTo: (seconds: number) => {
        pendingSeekSecondsRef.current = Math.max(0, seconds)
        void applyPendingSeek()
      },
    }),
    [applyPendingSeek],
  )

  useEffect(() => {
    void videoRef.current?.setRateAsync(playbackRate, true).catch(() => undefined)
  }, [playbackRate, uri])

  useEffect(() => {
    if (externallyManagedPlayback) {
      return
    }

    if (shouldPlay) {
      void videoRef.current?.playAsync().catch(() => undefined)
      return
    }

    void videoRef.current?.pauseAsync().catch(() => undefined)

    if (resetOnPause) {
      void videoRef.current?.setPositionAsync(0).catch(() => undefined)
    }
  }, [externallyManagedPlayback, resetOnPause, shouldPlay, uri])

  return (
    <VideoComponent
      ref={videoRef}
      source={{ uri }}
      shouldPlay={externallyManagedPlayback ? false : shouldPlay}
      isLooping={loop}
      isMuted={muted}
      rate={playbackRate}
      shouldCorrectPitch
      resizeMode={contentFit === 'contain' ? ResizeMode.CONTAIN : ResizeMode.COVER}
      usePoster={!!posterUri}
      {...(posterUri ? { posterSource: { uri: posterUri } } : {})}
      useNativeControls={nativeControls}
      onPlaybackStatusUpdate={(status) => {
        if (!status.isLoaded) {
          return
        }

        onProgress?.({
          bufferedPosition:
            typeof status.playableDurationMillis === 'number'
              ? status.playableDurationMillis / 1000
              : undefined,
          currentTime: status.positionMillis / 1000,
          duration: typeof status.durationMillis === 'number' ? status.durationMillis / 1000 : 0,
          isBuffering: status.isBuffering,
        })
      }}
      onReadyForDisplay={() => {
        void applyPendingSeek().finally(() => {
          onReady?.()
        })
      }}
      onError={onError}
      style={style}
    />
  )
})

export const ReelVideo = forwardRef<ReelVideoHandle, ReelVideoProps>(
  function ReelVideo(props, ref) {
    const requestedContentFit = props.contentFit ?? 'cover'
    const contentFit = useOrientationAwareContentFit(
      requestedContentFit,
      props.posterUri,
      !props.disableOrientationAwareContentFit,
    )
    const resolvedProps = { ...props, contentFit }

    if (expoVideoModule) {
      return <ExpoVideoPlayer {...resolvedProps} ref={ref} />
    }

    if (getExpoAvModule()) {
      return <ExpoAvPlayer {...resolvedProps} ref={ref} />
    }

    return props.posterUri ? (
      <Image
        contentFit={contentFit}
        source={{ uri: props.posterUri }}
        style={posterStyle.fill}
        transition={0}
      />
    ) : null
  },
)
