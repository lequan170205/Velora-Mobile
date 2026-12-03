import { Ionicons, MaterialIcons } from '@expo/vector-icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { useRouter } from 'expo-router'
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  AppState,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'

import { useOfflineReelVideoSource } from '@/hooks/useOfflineReelVideoSource'
import type { BottomSheetModal } from '@gorhom/bottom-sheet'

import { commentCount } from '../../api/reelComments.api'
import { reelsApi } from '../../api/reels.api'
import { queryKeys } from '../../constants/queryKeys'
import { colors } from '../../constants/theme'
import { useAskBotAboutReel } from '../../hooks/useAskBotAboutReel'
import {
  useReelDetail,
  prefetchReelSeriesEpisodes,
  useReelProcessingStatus,
  useDeleteReel,
  useReprocessReel,
} from '../../hooks/useReels'
import { useReelSubtitles } from '../../hooks/useReelSubtitles'
import { authTokenSession } from '../../lib/auth/tokenSession'
import { CHAT_SHARED_REEL_FALLBACK_ID_PREFIX } from '../../lib/chatReels'
import {
  pinAuthorizedLocalReelPlayback,
  unpinAuthorizedLocalReelPlayback,
} from '../../lib/localReelPlayback'
import { promptReport } from '../../lib/moderation/promptReport'
import { getInitials } from '../../lib/profile'
import { withLocalSourceShape } from '../../lib/reel-creator'
import {
  isCurrentReelPlayerCallback,
  queueReelInitialSeek,
} from '../../lib/reelPlaybackCoordinator'
import {
  isReelMediaFailed,
  isReelMediaProcessing,
  isReelPlayable,
  mergeReelProcessingStatus,
} from '../../lib/reelProcessing'
import {
  createPlaybackCandidateAttempts,
  tryPlaybackCandidate,
} from '../../lib/reelPublishRecovery'
import { buildReelAskQuestions, canAskBotAboutReel } from '../../lib/reels/reelAskQuestions'
import {
  canBoostReelSpeed,
  getReelTouchZone,
  REEL_SPEED_BOOST_RATE,
} from '../../lib/reelSpeedBoost'
import { getReplacementStreamUrl } from '../../lib/reelStreamUrl'
import { getActiveSubtitleText } from '../../lib/reelSubtitles'
import { useAuthStore } from '../../stores/authStore'

import { CommittedCropPreview } from './create/crop-preview'
import { TrimmedReelVideo } from './create/trimmed-reel-video'
import { DeleteReelModal } from './DeleteReelModal'
import { ReelActionsMenu } from './ReelActionsMenu'
import { ReelCommentsSheet } from './ReelCommentsSheet'
import { ReelLoadingRail } from './ReelLoadingRail'
import { ReelPlaybackOptionsSheet } from './ReelPlaybackOptionsSheet'
import { ReelShareSheet } from './ReelShareSheet'
import { ReelVideo } from './ReelVideo'
import { useReelCommentsSheet } from './useReelCommentsSheet'

import type { ReelVideoHandle, ReelVideoProgress } from './ReelVideo'
import type { ReelCaptionLanguage, ReelPlaybackSpeed } from '../../lib/reelPlaybackPreferences'
import type { Reel, ReelTranscriptSegment } from '../../types/reel.types'

interface ReelFeedItemProps {
  description?: string | undefined
  reel: Reel
  height: number
  isActive: boolean
  shouldWarmVideo?: boolean | undefined
  offlineVideoCachePriority?: number | undefined
  enableStatusPolling?: boolean | undefined
  hideCaption?: boolean | undefined
  isMuted: boolean
  clearDisplay: boolean
  liveTranscriptionEnabled: boolean
  playbackSpeed: ReelPlaybackSpeed
  captionLanguage: ReelCaptionLanguage
  bottomContentInset?: number | undefined
  isSeriesPlayback?: boolean | undefined
  onOpenSeriesEpisodes?: (() => void) | undefined
  seriesEpisodeCount?: number | undefined
  onToggleMuted: () => void
  onClearDisplay: () => void
  onRestoreDisplay: () => void
  onLiveTranscriptionChange: (enabled: boolean) => void
  onPlaybackSpeedChange: (speed: ReelPlaybackSpeed) => void
  onCaptionLanguageChange: (language: ReelCaptionLanguage) => void
  onDeleted?: ((reelId: string) => void) | undefined
  onIntentionalPauseChange?: ((paused: boolean) => void) | undefined
  onPlaybackProgress?:
    | ((
        reelId: string,
        progress: ReelVideoProgress,
        state: { isPlaying: boolean; isReady: boolean },
      ) => void)
    | undefined
  onTimelineInteractionChange?: ((isInteracting: boolean) => void) | undefined
  onPlayerChange?: ((reelId: string, player: ReelVideoHandle | null) => void) | undefined
  onCommentsOpenChange?: ((open: boolean) => void) | undefined
}

type ReelWithLocalThumbnail = Reel & {
  localThumbnailUri?: string
}

const SCRUBBER_TOUCH_ZONE_HEIGHT = 48
const SCRUBBER_EDGE_GUTTER = 24
const METADATA_GAP_ABOVE_SCRUB_RAIL = 24
const TIMELINE_ACTIVE_HEIGHT = 10
const TIMELINE_CHIP_WIDTH = 74
const TIMELINE_CHIP_BOTTOM_OFFSET = 4
const TIMELINE_MOTION_EASING = Easing.bezier(0.22, 1, 0.36, 1)
const TIMELINE_PLAYBACK_EASING = Easing.linear
const clamp = (value: number, min: number, max: number) => {
  'worklet'

  return Math.min(max, Math.max(min, value))
}
const mapScrubTouchX = (touchX: number, trackWidth: number) => {
  'worklet'

  const touchWidth = Math.max(trackWidth - SCRUBBER_EDGE_GUTTER * 2, 1)
  return clamp((touchX / touchWidth) * trackWidth, 0, trackWidth)
}
const formatPlaybackTime = (value: number) => {
  const safeValue = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  const minutes = Math.floor(safeValue / 60)
  const seconds = safeValue % 60

  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

const TRANSCRIPT_WORDS_PER_CUE = 6
const TRANSCRIPT_SILENCE_HIDE_SECONDS = 0.18
const TRANSCRIPT_PHRASE_GAP_SECONDS = 0.35

const normalizeTranscriptSegments = (rawSegments: unknown): ReelTranscriptSegment[] => {
  let segments: unknown = rawSegments
  if (typeof segments === 'string') {
    try {
      segments = JSON.parse(segments)
    } catch {
      segments = undefined
    }
  }

  if (Array.isArray(segments) && segments.length > 0) {
    const parsed = segments
      .map((seg, idx): ReelTranscriptSegment | null => {
        if (!seg || typeof seg !== 'object') return null
        const s = seg as Record<string, unknown>
        const text = typeof s.text === 'string' ? s.text : typeof s.word === 'string' ? s.word : ''
        const start =
          typeof s.start === 'number'
            ? s.start
            : typeof s.startTime === 'number'
              ? s.startTime
              : typeof s.start_time === 'number'
                ? s.start_time
                : Number(s.start ?? s.startTime ?? s.start_time)
        const end =
          typeof s.end === 'number'
            ? s.end
            : typeof s.endTime === 'number'
              ? s.endTime
              : typeof s.end_time === 'number'
                ? s.end_time
                : Number(s.end ?? s.endTime ?? s.end_time)

        if (!text || Number.isNaN(start) || Number.isNaN(end)) {
          return null
        }

        return {
          id: typeof s.id === 'number' ? s.id : idx,
          start,
          end,
          text,
        }
      })
      .filter((s): s is ReelTranscriptSegment => s !== null)

    if (parsed.length > 0) {
      return parsed
    }
  }

  return []
}

const getTimedTranscriptWords = (segments: ReelTranscriptSegment[] | undefined) => {
  const safeSegments = normalizeTranscriptSegments(segments)
  return safeSegments.flatMap((segment) => {
    const words = (segment.text || '').trim().split(/\s+/).filter(Boolean)
    if (words.length === 0) return []
    if (words.length === 1) {
      return [{ text: words[0], start: segment.start, end: segment.end }]
    }

    const duration = Math.max(0.001, segment.end - segment.start)
    return words.map((text, index) => ({
      text,
      start: segment.start + (duration * index) / words.length,
      end: segment.start + (duration * (index + 1)) / words.length,
    }))
  })
}

const getActiveTranscriptText = (
  segments: ReelTranscriptSegment[] | undefined,
  position: number,
) => {
  const words = getTimedTranscriptWords(segments)
  if (words.length === 0) return ''

  let chunkStart = 0
  while (chunkStart < words.length) {
    let chunkEnd = chunkStart
    while (
      chunkEnd + 1 < words.length &&
      chunkEnd + 1 - chunkStart < TRANSCRIPT_WORDS_PER_CUE &&
      words[chunkEnd + 1].start - words[chunkEnd].end <= TRANSCRIPT_PHRASE_GAP_SECONDS
    ) {
      chunkEnd += 1
    }

    const cueStartTime = words[chunkStart].start
    const cueEndTime = words[chunkEnd].end
    const nextWord = words[chunkEnd + 1]
    const nextCueStart = nextWord ? nextWord.start : Infinity
    const cueHideTime = Math.min(cueEndTime + TRANSCRIPT_SILENCE_HIDE_SECONDS, nextCueStart)

    if (position >= cueStartTime && position < cueHideTime) {
      return words
        .slice(chunkStart, chunkEnd + 1)
        .map((word) => word.text)
        .join(' ')
    }

    if (position < cueStartTime) {
      break
    }

    chunkStart = chunkEnd + 1
  }

  return ''
}

const styles = StyleSheet.create({
  containedMediaFrame: {
    overflow: 'hidden',
    width: '100%',
  },
  fill: {
    ...StyleSheet.absoluteFillObject,
  },
  immersiveBackground: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.8,
  },
  immersiveBackgroundDim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(5, 5, 5, 0.34)',
  },
  mediaStage: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  metadataShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  transcriptOverlay: {
    alignSelf: 'flex-start',
    marginBottom: 10,
    maxWidth: '100%',
  },
  video: {
    backgroundColor: colors.reel.canvasDark,
    height: '100%',
    width: '100%',
  },
  videoOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.reel.canvasDark,
  },
})

type ReelPlaybackContentFit = 'cover' | 'contain'

const getStablePlaybackContentFit = (reel: Reel): ReelPlaybackContentFit | null => {
  if (reel.edit?.framing === 'crop') {
    return 'cover'
  }

  if (reel.sourceOrientation === 'LANDSCAPE') {
    return 'contain'
  }

  if (reel.playbackPresentation === 'FIT_WITH_LETTERBOX') {
    return 'contain'
  }

  if (reel.playbackPresentation === 'PORTRAIT_COVER') {
    return 'cover'
  }

  if (reel.edit?.framing !== 'fit') {
    if (reel.sourceOrientation === 'PORTRAIT' || reel.sourceOrientation === 'SQUARE') {
      return 'cover'
    }

    return null
  }

  if (reel.sourceOrientation === 'PORTRAIT') {
    return 'cover'
  }

  if (reel.sourceOrientation === 'SQUARE') {
    return 'contain'
  }

  if (
    typeof reel.sourceAspectRatio === 'number' &&
    Number.isFinite(reel.sourceAspectRatio) &&
    reel.sourceAspectRatio > 0
  ) {
    return reel.sourceAspectRatio >= 0.9 ? 'contain' : 'cover'
  }

  return null
}

const getPlaybackState = (reel: Reel, streamUrl?: string | null, isLocalPlayback = false) => {
  if (isLocalPlayback && streamUrl) {
    return { isPlayable: true, label: null }
  }

  if (Boolean(streamUrl) && isReelPlayable({ ...reel, streamUrl: streamUrl ?? reel.streamUrl })) {
    return { isPlayable: true, label: null }
  }

  if (isReelMediaFailed(reel)) {
    return { isPlayable: false, label: 'Failed' }
  }

  return { isPlayable: false, label: reel.mediaStatus === 'PENDING' ? 'Queued' : 'Processing' }
}

const normalizeProgress = (value?: number | null) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }

  const percentValue = value <= 1 ? value * 100 : value
  return Math.min(100, Math.max(0, Math.round(percentValue)))
}

const getAuthorHandle = (username?: string | null) => {
  const normalized = username?.trim().replace(/^@+/, '')

  return normalized || null
}

const ReelFeedItemComponent = function ReelFeedItem({
  description,
  reel,
  height,
  isActive,
  shouldWarmVideo = false,
  offlineVideoCachePriority,
  enableStatusPolling = false,
  hideCaption = false,
  isMuted,
  clearDisplay,
  liveTranscriptionEnabled,
  playbackSpeed,
  captionLanguage,
  bottomContentInset = 0,
  isSeriesPlayback = false,
  onOpenSeriesEpisodes,
  seriesEpisodeCount,
  onToggleMuted,
  onClearDisplay,
  onRestoreDisplay,
  onLiveTranscriptionChange,
  onPlaybackSpeedChange,
  onCaptionLanguageChange,
  onDeleted,
  onIntentionalPauseChange,
  onPlaybackProgress,
  onTimelineInteractionChange,
  onPlayerChange,
  onCommentsOpenChange,
}: ReelFeedItemProps) {
  const router = useRouter()
  const { user } = useAuthStore()
  const { width: windowWidth } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const queryClient = useQueryClient()
  const playbackOptionsSheetRef = useRef<BottomSheetModal>(null)
  const isPlaybackOptionsPresentedRef = useRef(false)
  const [isSpeedBoosted, setIsSpeedBoosted] = useState(false)
  const effectivePlaybackRate = isSpeedBoosted ? REEL_SPEED_BOOST_RATE : playbackSpeed
  const videoRef = useRef<ReelVideoHandle | null>(null)
  const playerIdentityRef = useRef({ playerGeneration: 0, reelId: reel.id, sourceKey: '' })
  const playbackIdentityRef = useRef('')
  const fallbackAttemptsRef = useRef(createPlaybackCandidateAttempts())
  const lastBufferedPositionRef = useRef(0)
  const lastPlaybackPositionRef = useRef(0)
  const isActiveRef = useRef(isActive)
  isActiveRef.current = isActive
  const isPausedByUserRef = useRef(false)
  const lastHandledScrubGestureIdRef = useRef(0)
  const scrubSessionRef = useRef<{
    gestureId: number
    playerGeneration: number
    wasPaused: boolean
    playbackRatio: number
  } | null>(null)
  const [isReady, setIsReady] = useState(false)
  const [bufferedPosition, setBufferedPosition] = useState(0)
  const [durationSeconds, setDurationSeconds] = useState(0)
  const [isPausedByUser, setIsPausedByUserState] = useState(false)
  const [isScrubbing, setIsScrubbing] = useState(false)
  const [hasPlaybackError, setHasPlaybackError] = useState(false)
  const [playbackPosition, setPlaybackPosition] = useState(0)
  const [pendingSeekRatio, setPendingSeekRatio] = useState<number | null>(null)
  const [scrubPosition, setScrubPosition] = useState(0)
  const [scrubberWidth, setScrubberWidth] = useState(0)
  const [showActionsMenu, setShowActionsMenu] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [showShareSheet, setShowShareSheet] = useState(false)
  const comments = useReelCommentsSheet({
    height,
    isActive,
    resetKey: user?.id,
    onOpenChange: onCommentsOpenChange,
  })
  const askBot = useAskBotAboutReel()
  const isCommentsOpen = comments.isOpen
  const [authoritativeCommentCount, setAuthoritativeCommentCount] = useState<number>()
  useEffect(() => {
    setAuthoritativeCommentCount(undefined)
  }, [reel.id, user?.id])
  const { data: processingStatus } = useReelProcessingStatus(reel, {
    enabled: enableStatusPolling,
  })
  // Reels rebuilt from chat/AI-recommendation metadata skip the API normalization and can reach
  // the viewer without a playable HLS URL even though the reel is finished. Processing and failed
  // reels are handled by status polling, so only recover the "done but not playable" case here.
  const needsPlaybackRecovery =
    !isReelPlayable(reel) && !isReelMediaProcessing(reel) && !isReelMediaFailed(reel)
  const shouldFetchReelDetail =
    !reel.id.startsWith(CHAT_SHARED_REEL_FALLBACK_ID_PREFIX) &&
    ((isActive && needsPlaybackRecovery) ||
      (isActive && liveTranscriptionEnabled && !clearDisplay) ||
      (isActive && isCommentsOpen) ||
      !reel.author?.username ||
      !reel.author?.avatarUrl ||
      reel.tags.length === 0 ||
      !reel.description?.trim() ||
      (!reel.sourceOrientation && !reel.playbackPresentation))
  const { data: reelDetail } = useReelDetail(reel.id, {
    enabled: shouldFetchReelDetail,
  })
  const captionsVisible = isActive && liveTranscriptionEnabled && !clearDisplay
  const translatedCaptions = useReelSubtitles(reel.id, captionLanguage, {
    enabled: captionsVisible,
  })
  const deleteReel = useDeleteReel()
  const reprocessReel = useReprocessReel()
  const replacementStreamUrl =
    reelDetail && isReelPlayable(reel) && isReelPlayable(reelDetail)
      ? getReplacementStreamUrl(reel.streamUrl, reelDetail.streamUrl)
      : null
  const displayReel = useMemo<ReelWithLocalThumbnail>(() => {
    const sourceReel = reel as ReelWithLocalThumbnail
    const nextReel: ReelWithLocalThumbnail = processingStatus
      ? mergeReelProcessingStatus(sourceReel, processingStatus)
      : { ...sourceReel }

    nextReel.commentCount =
      authoritativeCommentCount ?? commentCount(sourceReel.commentCount, reelDetail?.commentCount)

    if (
      reelDetail &&
      isReelPlayable(reelDetail) &&
      (!isReelPlayable(nextReel) || replacementStreamUrl)
    ) {
      nextReel.status = reelDetail.status
      if (reelDetail.mediaStatus) {
        nextReel.mediaStatus = reelDetail.mediaStatus
      }
      nextReel.streamUrl = reelDetail.streamUrl
      if (reelDetail.hlsMasterUrl) {
        nextReel.hlsMasterUrl = reelDetail.hlsMasterUrl
      }
      if (reelDetail.hlsMasterKey) {
        nextReel.hlsMasterKey = reelDetail.hlsMasterKey
      }
    }

    if (reelDetail?.title?.trim()) {
      nextReel.title = reelDetail.title
    }

    if (reelDetail?.description?.trim()) {
      nextReel.description = reelDetail.description
    }

    if (reelDetail?.tags.length) {
      nextReel.tags = reelDetail.tags
    }

    if (reelDetail?.author) {
      nextReel.author = {
        ...(nextReel.author ?? {}),
        ...reelDetail.author,
      }
    }

    if (reelDetail?.thumbnailUrl) {
      nextReel.thumbnailUrl = reelDetail.thumbnailUrl
    }

    if (reelDetail?.sourceOrientation && !nextReel.sourceOrientation) {
      nextReel.sourceOrientation = reelDetail.sourceOrientation
    }

    if (
      typeof reelDetail?.sourceAspectRatio === 'number' &&
      Number.isFinite(reelDetail.sourceAspectRatio) &&
      !nextReel.sourceAspectRatio
    ) {
      nextReel.sourceAspectRatio = reelDetail.sourceAspectRatio
    }

    if (typeof reelDetail?.sourceEffectiveWidth === 'number' && !nextReel.sourceEffectiveWidth) {
      nextReel.sourceEffectiveWidth = reelDetail.sourceEffectiveWidth
    }

    if (typeof reelDetail?.sourceEffectiveHeight === 'number' && !nextReel.sourceEffectiveHeight) {
      nextReel.sourceEffectiveHeight = reelDetail.sourceEffectiveHeight
    }

    if (typeof reelDetail?.sourceWidth === 'number' && !nextReel.sourceWidth) {
      nextReel.sourceWidth = reelDetail.sourceWidth
    }

    if (typeof reelDetail?.sourceHeight === 'number' && !nextReel.sourceHeight) {
      nextReel.sourceHeight = reelDetail.sourceHeight
    }

    if (reelDetail?.edit && !nextReel.edit) {
      nextReel.edit = reelDetail.edit
    }

    if (reelDetail?.playbackPresentation && !nextReel.playbackPresentation) {
      nextReel.playbackPresentation = reelDetail.playbackPresentation
    }

    if (reelDetail?.series) {
      nextReel.series = reelDetail.series
    } else if (sourceReel.series && !nextReel.series) {
      nextReel.series = sourceReel.series
    }

    if (reelDetail?.transcriptSegments) {
      const normalizedSegments = normalizeTranscriptSegments(reelDetail.transcriptSegments)
      if (normalizedSegments.length > 0) {
        nextReel.transcriptSegments = normalizedSegments
      }
    } else if (nextReel.transcriptSegments) {
      const normalizedSegments = normalizeTranscriptSegments(nextReel.transcriptSegments)
      if (normalizedSegments.length > 0) {
        nextReel.transcriptSegments = normalizedSegments
      }
    }

    if (reelDetail?.transcript && !nextReel.transcript) {
      nextReel.transcript = reelDetail.transcript
    }

    return nextReel
  }, [authoritativeCommentCount, processingStatus, reel, reelDetail, replacementStreamUrl])
  const canAskBot = canAskBotAboutReel(displayReel)
  // Fetched only once the comments are open: the first request for a reel runs a model on the server.
  const reelAskQuestions = useQuery({
    queryKey: queryKeys.reels.askQuestions(user?.id ?? '', displayReel.id),
    queryFn: () => reelsApi.getAskQuestions(displayReel.id),
    enabled: Boolean(user?.id) && canAskBot && comments.isOpen,
    staleTime: 60 * 60 * 1000,
    retry: 1,
  })
  const askQuestions = reelAskQuestions.data?.length
    ? reelAskQuestions.data
    : buildReelAskQuestions(durationSeconds)

  useEffect(() => {
    const seriesId = displayReel.series?.id
    if (isActive && seriesId && !isSeriesPlayback) {
      void prefetchReelSeriesEpisodes(
        queryClient,
        user?.id ?? 'anonymous',
        seriesId,
        displayReel.id,
      )
    }
  }, [displayReel.id, displayReel.series?.id, isActive, isSeriesPlayback, queryClient, user?.id])
  const offlineVideoSource = useOfflineReelVideoSource(displayReel, {
    enabled: shouldWarmVideo,
    // Keep the native player's online HLS source stable while a background cache finishes.
    // Switching an offscreen player from remote HLS to a local manifest recreates it and
    // causes a visible hitch when the user swipes back.
    preferOffline: false,
    shouldPrepareOfflineVideo: typeof offlineVideoCachePriority === 'number',
    ...(typeof offlineVideoCachePriority === 'number'
      ? { cachePriority: offlineVideoCachePriority }
      : {}),
  })
  const [isUsingRemotePlaybackFallback, setIsUsingRemotePlaybackFallback] = useState(false)
  const [isUsingLocalPlaybackFallback, setIsUsingLocalPlaybackFallback] = useState(false)
  const activePlaybackUriRef = useRef<string | null>(null)

  const playbackIdentity = `${offlineVideoSource.authSessionKey}:${displayReel.id}:${replacementStreamUrl ?? ''}`
  if (playbackIdentityRef.current !== playbackIdentity) {
    playbackIdentityRef.current = playbackIdentity
    activePlaybackUriRef.current = null
    fallbackAttemptsRef.current = createPlaybackCandidateAttempts()
    playerIdentityRef.current = {
      playerGeneration: playerIdentityRef.current.playerGeneration + 1,
      reelId: displayReel.id,
      sourceKey: '',
    }
  }

  useEffect(() => {
    setIsUsingRemotePlaybackFallback(false)
    setIsUsingLocalPlaybackFallback(false)
    setHasPlaybackError(false)
  }, [playbackIdentity])

  if (
    !activePlaybackUriRef.current ||
    (!offlineVideoSource.isOnline &&
      (offlineVideoSource.isOfflineVideoActive || offlineVideoSource.isLocalVideoActive))
  ) {
    activePlaybackUriRef.current =
      offlineVideoSource.isLocalVideoActive && offlineVideoSource.localVideoUri
        ? offlineVideoSource.localVideoUri
        : offlineVideoSource.uri
  }

  useEffect(() => {
    if (
      offlineVideoSource.isOnline &&
      offlineVideoSource.isRemotePlaybackReady &&
      offlineVideoSource.localVideoUri &&
      activePlaybackUriRef.current === offlineVideoSource.localVideoUri
    ) {
      activePlaybackUriRef.current = displayReel.streamUrl
      setIsUsingLocalPlaybackFallback(false)
      setHasPlaybackError(false)
    }
  }, [displayReel.streamUrl, offlineVideoSource])

  const resolvedVideoUri = isUsingRemotePlaybackFallback
    ? displayReel.streamUrl
    : isUsingLocalPlaybackFallback && offlineVideoSource.localVideoUri
      ? offlineVideoSource.localVideoUri
      : activePlaybackUriRef.current || offlineVideoSource.uri
  const videoSourceKey = `${playbackIdentity}:${resolvedVideoUri}`

  if (playerIdentityRef.current.sourceKey !== videoSourceKey) {
    playerIdentityRef.current = {
      playerGeneration: playerIdentityRef.current.playerGeneration + 1,
      reelId: displayReel.id,
      sourceKey: videoSourceKey,
    }
  }

  const playerGeneration = playerIdentityRef.current.playerGeneration
  const pendingSeekTarget = useSharedValue(-1)
  const scrubUpdateSample = useSharedValue(0)
  const scrubGestureId = useSharedValue(0)
  const timelineInteractionProgress = useSharedValue(0)
  const timelinePreviewRatio = useSharedValue(0)
  const uploadRailShimmerProgress = useSharedValue(0)
  const setIsPausedByUser = useCallback(
    (paused: boolean) => {
      isPausedByUserRef.current = paused

      if (paused) {
        cancelAnimation(timelinePreviewRatio)
        videoRef.current?.pause()
      }

      setIsPausedByUserState(paused)
    },
    [timelinePreviewRatio],
  )
  const playbackState = useMemo(
    () =>
      getPlaybackState(
        displayReel,
        resolvedVideoUri,
        resolvedVideoUri === offlineVideoSource.localVideoUri,
      ),
    [displayReel, offlineVideoSource.localVideoUri, resolvedVideoUri],
  )
  const descriptionText = displayReel.description?.trim() || description?.trim()
  const titleText = displayReel.title?.trim()
  const effectiveAuthor =
    displayReel.author ||
    (user && displayReel.userId === user.id
      ? {
          id: user.id,
          username: user.username ?? null,
          displayName: user.fullName ?? null,
          avatarUrl: user.picture ?? null,
          isVerified: false,
        }
      : null)
  const authorHandle = getAuthorHandle(effectiveAuthor?.username)
  const authorDisplayName = effectiveAuthor?.displayName?.trim() || authorHandle || 'Creator'
  const authorNameLine =
    effectiveAuthor?.displayName?.trim() || (authorHandle ? `@${authorHandle}` : 'Creator')
  const authorUsernameLine = authorHandle ? `@${authorHandle}` : authorNameLine
  const canOpenAuthorProfile = Boolean(authorHandle) || displayReel.userId === user?.id
  const captionText = hideCaption ? '' : descriptionText || titleText || 'Shared a new reel.'
  const hashtags = hideCaption
    ? []
    : displayReel.tags
        .map((tag) => tag.trim().replace(/^#/, ''))
        .filter(Boolean)
        .map((tag) => `#${tag}`)
  const hashtagLine = hashtags.join(' ')
  const canOpenDetails =
    Boolean(user?.id) && !displayReel.id.startsWith(CHAT_SHARED_REEL_FALLBACK_ID_PREFIX)
  const canExpandMetadata = captionText.length + (hashtagLine ? hashtagLine.length + 1 : 0) > 36
  const avatarInitials = getInitials(authorDisplayName)
  const pendingSeekPosition =
    pendingSeekRatio !== null && durationSeconds > 0 ? pendingSeekRatio * durationSeconds : null
  const showScrubber = isScrubbing && durationSeconds > 0 && isActive
  const showLoadingRail = isActive && offlineVideoSource.isOfflineVideoUnavailable
  const showPausedControls =
    isPausedByUser &&
    !isCommentsOpen &&
    !isScrubbing &&
    !showLoadingRail &&
    isActive &&
    playbackState.isPlayable &&
    !hasPlaybackError
  const shouldRenderVideo = playbackState.isPlayable && shouldWarmVideo
  const effectivePosition = isScrubbing ? scrubPosition : playbackPosition
  const timelinePosition = pendingSeekPosition ?? effectivePosition
  const spokenTranscriptText = getActiveTranscriptText(
    reelDetail?.transcriptSegments ?? displayReel.transcriptSegments,
    timelinePosition,
  )
  // Translated captions replace the spoken ones; while they load, or if the translation fails, the spoken ones stay.
  const isTranslatedCaptions = captionLanguage !== 'original'
  const captionStatus: 'translating' | 'unavailable' | null =
    !isTranslatedCaptions || !captionsVisible
      ? null
      : translatedCaptions.isLoading
        ? 'translating'
        : translatedCaptions.isError
          ? 'unavailable'
          : null
  // A failed translation is only reported in the playback sheet (with Retry); on the video it would
  // just be noise, so the spoken captions quietly stay instead.
  const isTranslatingCaptions = captionStatus === 'translating'
  const refetchTranslatedCaptions = translatedCaptions.refetch
  const handleRetryTranslatedCaptions = useCallback(() => {
    void refetchTranslatedCaptions()
  }, [refetchTranslatedCaptions])
  const activeTranscriptText =
    isTranslatedCaptions && translatedCaptions.data
      ? getActiveSubtitleText(translatedCaptions.data, timelinePosition)
      : spokenTranscriptText
  const bufferedRatio = durationSeconds > 0 ? clamp(bufferedPosition / durationSeconds, 0, 1) : 0
  const safeBottomContentInset = Math.max(0, bottomContentInset)
  const scrubRailBottom = safeBottomContentInset
  const metadataBottom =
    safeBottomContentInset + (isSeriesPlayback ? 8 : METADATA_GAP_ABOVE_SCRUB_RAIL)
  const timelineLabel = formatPlaybackTime(timelinePosition)
  const timelineChipWidth = TIMELINE_CHIP_WIDTH
  const processingMessage = displayReel.message ?? displayReel.processingMessage
  const processingProgress = normalizeProgress(
    displayReel.progress ?? displayReel.processingProgress,
  )
  // The author's phone copy still plays after the server rejects the upload, so say it failed.
  const isFailed = isReelMediaFailed(displayReel)
  const shouldAnimateUploadRail =
    typeof processingProgress === 'number' && !isFailed && !hasPlaybackError
  const canManageReel = user?.id === displayReel.userId
  const posterUri =
    offlineVideoSource.posterUri ?? displayReel.thumbnailUrl ?? displayReel.localThumbnailUri
  const localPlaybackEdit = displayReel.edit ?? offlineVideoSource.localEdit
  const shapedReel = withLocalSourceShape(
    localPlaybackEdit ? { ...displayReel, edit: localPlaybackEdit } : displayReel,
    offlineVideoSource.localSourceWidth,
    offlineVideoSource.localSourceHeight,
  )
  const stablePlaybackContentFit = getStablePlaybackContentFit(shapedReel)
  const playbackContentFit = stablePlaybackContentFit ?? 'cover'
  const isContainedPlayback = playbackContentFit === 'contain'
  const shouldRenderImmersiveBackground = isContainedPlayback && Boolean(posterUri)
  const containedMediaAspectRatio =
    typeof shapedReel.sourceAspectRatio === 'number' &&
    Number.isFinite(shapedReel.sourceAspectRatio) &&
    shapedReel.sourceAspectRatio > 0
      ? shapedReel.sourceAspectRatio
      : typeof shapedReel.sourceEffectiveWidth === 'number' &&
          typeof shapedReel.sourceEffectiveHeight === 'number' &&
          shapedReel.sourceEffectiveHeight > 0
        ? shapedReel.sourceEffectiveWidth / shapedReel.sourceEffectiveHeight
        : shapedReel.sourceOrientation === 'LANDSCAPE'
          ? 16 / 9
          : 1
  // The server pads renditions to 16:9. Inside a frame of the source's own shape, "cover"
  // trims only that padding, so a wider recording still spans the screen.
  const hasKnownMediaAspect = Boolean(
    shapedReel.sourceAspectRatio ||
    (shapedReel.sourceEffectiveWidth && shapedReel.sourceEffectiveHeight),
  )
  const mediaContentFit: ReelPlaybackContentFit =
    isContainedPlayback && !hasKnownMediaAspect ? 'contain' : 'cover'
  const onScreenMediaHeight = isContainedPlayback ? windowWidth / containedMediaAspectRatio : height
  const setCommentsMediaHeight = comments.setMediaHeight
  useEffect(() => {
    setCommentsMediaHeight(onScreenMediaHeight)
  }, [onScreenMediaHeight, setCommentsMediaHeight])
  const shouldShowVideoLayer = isActive || isReady || playbackPosition > 0
  const isLocalPlaybackSource = resolvedVideoUri === offlineVideoSource.localVideoUri
  useEffect(() => {
    if (!shouldRenderVideo || !isLocalPlaybackSource || !user?.id) return
    const ownerId = user.id
    pinAuthorizedLocalReelPlayback(ownerId, displayReel.id)
    return () => unpinAuthorizedLocalReelPlayback(ownerId, displayReel.id)
  }, [shouldRenderVideo, isLocalPlaybackSource, user?.id, displayReel.id])
  const localSourceWidth =
    displayReel.sourceEffectiveWidth ??
    displayReel.sourceWidth ??
    offlineVideoSource.localSourceWidth ??
    1080
  const localSourceHeight =
    displayReel.sourceEffectiveHeight ??
    displayReel.sourceHeight ??
    offlineVideoSource.localSourceHeight ??
    1920
  const localCrop =
    isLocalPlaybackSource && localPlaybackEdit?.framing === 'crop' ? localPlaybackEdit.crop : null
  const localPlaybackGeometry = localCrop
    ? {
        sourceWidth: localSourceWidth,
        sourceHeight: localSourceHeight,
        viewportWidth: windowWidth,
        viewportHeight: height,
      }
    : null

  const triggerScrubStartHaptic = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined)
  }, [])

  useEffect(() => {
    cancelAnimation(uploadRailShimmerProgress)

    if (!shouldAnimateUploadRail) {
      uploadRailShimmerProgress.value = 0
      return
    }

    uploadRailShimmerProgress.value = 0
    uploadRailShimmerProgress.value = withRepeat(
      withTiming(1, {
        duration: 1050,
        easing: Easing.linear,
      }),
      -1,
      false,
    )

    return () => {
      cancelAnimation(uploadRailShimmerProgress)
    }
  }, [shouldAnimateUploadRail, uploadRailShimmerProgress])

  const uploadRailShimmerStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      uploadRailShimmerProgress.value,
      [0, 0.08, 0.5, 0.92, 1],
      [0, 0.68, 0.4, 0.68, 0],
    ),
    transform: [
      {
        translateX: interpolate(uploadRailShimmerProgress.value, [0, 1], [-56, 280]),
      },
    ],
  }))

  const triggerScrubSettleHaptic = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
  }, [])

  const handleAuthorPress = useCallback(() => {
    if (displayReel.userId === user?.id) {
      router.push('/profile')
      return
    }

    if (authorHandle) {
      router.push(`/users/${authorHandle}`)
    }
  }, [authorHandle, displayReel.userId, router, user?.id])

  const handleSeriesPress = useCallback(() => {
    if (!displayReel.series) {
      return
    }

    router.push(
      `/series/${encodeURIComponent(displayReel.series.id)}?reelId=${encodeURIComponent(displayReel.id)}` as never,
    )
  }, [displayReel.id, displayReel.series, router])

  const handleOpenPlaybackOptions = useCallback(() => {
    if (!isActive || clearDisplay || !playbackState.isPlayable || hasPlaybackError) {
      return
    }

    void Haptics.selectionAsync().catch(() => undefined)
    isPlaybackOptionsPresentedRef.current = true
    playbackOptionsSheetRef.current?.present()
  }, [clearDisplay, hasPlaybackError, isActive, playbackState.isPlayable])

  const handleClosePlaybackOptions = useCallback(() => {
    isPlaybackOptionsPresentedRef.current = false
  }, [])

  // Holding the middle opens the playback options; holding either side plays at 2x until the finger lifts.
  const handlePlaybackSurfaceHold = useCallback(
    (x: number) => {
      if (getReelTouchZone(x, windowWidth) === 'middle') {
        handleOpenPlaybackOptions()
        return
      }

      if (
        !isActive ||
        clearDisplay ||
        !playbackState.isPlayable ||
        hasPlaybackError ||
        !canBoostReelSpeed(playbackSpeed, isPausedByUserRef.current)
      ) {
        return
      }

      void Haptics.selectionAsync().catch(() => undefined)
      setIsSpeedBoosted(true)
    },
    [
      clearDisplay,
      handleOpenPlaybackOptions,
      hasPlaybackError,
      isActive,
      playbackSpeed,
      playbackState.isPlayable,
      windowWidth,
    ],
  )

  const handlePlaybackSurfaceRelease = useCallback(() => {
    setIsSpeedBoosted(false)
  }, [])

  // Never leave a reel sped up once it is no longer the one being watched.
  useEffect(() => {
    if (!isActive || clearDisplay || isCommentsOpen) {
      setIsSpeedBoosted(false)
    }
  }, [clearDisplay, isActive, isCommentsOpen])

  const handlePlaybackSurfaceTap = useCallback(() => {
    if (!isActive || !playbackState.isPlayable || hasPlaybackError) {
      return
    }

    if (clearDisplay) {
      onRestoreDisplay()
      return
    }

    setIsPausedByUser(!isPausedByUserRef.current)
  }, [
    clearDisplay,
    hasPlaybackError,
    isActive,
    onRestoreDisplay,
    playbackState.isPlayable,
    setIsPausedByUser,
  ])

  const playbackLongPressGesture = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(!clearDisplay && !isCommentsOpen && playbackState.isPlayable && !hasPlaybackError)
        .minDuration(450)
        .maxDistance(28)
        .onStart((event) => {
          scheduleOnRN(handlePlaybackSurfaceHold, event.x)
        })
        .onFinalize(() => {
          scheduleOnRN(handlePlaybackSurfaceRelease)
        }),
    [
      clearDisplay,
      handlePlaybackSurfaceHold,
      handlePlaybackSurfaceRelease,
      hasPlaybackError,
      playbackState.isPlayable,
      isCommentsOpen,
    ],
  )

  const playbackTapGesture = useMemo(
    () =>
      Gesture.Tap()
        // Taps while the comments sheet is open belong to the sheet backdrop, not the reel.
        .enabled(playbackState.isPlayable && !hasPlaybackError && !isCommentsOpen)
        .maxDistance(28)
        .onEnd((_event, success) => {
          if (success) {
            scheduleOnRN(handlePlaybackSurfaceTap)
          }
        }),
    [handlePlaybackSurfaceTap, hasPlaybackError, playbackState.isPlayable, isCommentsOpen],
  )

  const playbackSurfaceGesture = useMemo(
    () => Gesture.Exclusive(playbackLongPressGesture, playbackTapGesture),
    [playbackLongPressGesture, playbackTapGesture],
  )

  const handleProgress = ({
    bufferedPosition: nextBufferedPosition,
    currentTime,
    duration,
    isBuffering,
  }: ReelVideoProgress) => {
    onPlaybackProgress?.(
      displayReel.id,
      { bufferedPosition: nextBufferedPosition, currentTime, duration, isBuffering },
      {
        isPlaying: isActive && isReady && !isPausedByUserRef.current && !isBuffering,
        isReady,
      },
    )
    if (duration > 0 && duration !== durationSeconds) {
      setDurationSeconds(duration)
    }

    if (!isPausedByUserRef.current && !isScrubbing && pendingSeekRatio === null && duration > 0) {
      const nextProgressRatio = clamp(currentTime / duration, 0, 1)

      timelinePreviewRatio.value =
        currentTime < lastPlaybackPositionRef.current
          ? nextProgressRatio
          : withTiming(nextProgressRatio, {
              duration: 280,
              easing: TIMELINE_PLAYBACK_EASING,
            })
    }

    const shouldCommitPlaybackPosition =
      currentTime === 0 ||
      currentTime < lastPlaybackPositionRef.current ||
      Math.abs(currentTime - lastPlaybackPositionRef.current) >=
        (liveTranscriptionEnabled ? 0.2 : 0.5)

    if (shouldCommitPlaybackPosition) {
      lastPlaybackPositionRef.current = currentTime
      setPlaybackPosition(currentTime)
    }

    const shouldTrackBufferedPosition =
      pendingSeekTarget.value >= 0 || isScrubbing || pendingSeekRatio !== null

    if (
      shouldTrackBufferedPosition &&
      typeof nextBufferedPosition === 'number' &&
      nextBufferedPosition >= 0 &&
      Math.abs(nextBufferedPosition - lastBufferedPositionRef.current) >= 0.25
    ) {
      lastBufferedPositionRef.current = nextBufferedPosition
      setBufferedPosition(nextBufferedPosition)
    }

    const pendingSeekTargetValue = pendingSeekTarget.value
    const isTargetBuffered =
      pendingSeekTargetValue < 0 ||
      typeof nextBufferedPosition !== 'number' ||
      nextBufferedPosition >= pendingSeekTargetValue - 0.2

    if (
      pendingSeekTargetValue >= 0 &&
      !isScrubbing &&
      Math.abs(currentTime - pendingSeekTargetValue) < 0.45 &&
      isTargetBuffered
    ) {
      pendingSeekTarget.value = -1
      setPendingSeekRatio(null)
      triggerScrubSettleHaptic()
    }
  }

  const isCurrentScrub = useCallback(
    (gestureId: number) =>
      scrubSessionRef.current?.gestureId === gestureId &&
      scrubGestureId.get() === gestureId &&
      scrubSessionRef.current.playerGeneration === playerIdentityRef.current.playerGeneration &&
      isActiveRef.current &&
      AppState.currentState === 'active',
    [scrubGestureId],
  )

  const seekToRatio = useCallback(
    (ratio: number, commitSeek = false) => {
      if (durationSeconds <= 0) {
        return
      }

      const safeRatio = clamp(ratio, 0, 1)
      const nextPosition = safeRatio * durationSeconds
      pendingSeekTarget.value = nextPosition
      setPendingSeekRatio(safeRatio)
      setScrubPosition(nextPosition)
      // Preview during the drag; commit one precise native seek on release.
      if (commitSeek) videoRef.current?.seekTo(nextPosition)
    },
    [durationSeconds, pendingSeekTarget],
  )

  const beginScrub = useCallback(
    (touchX: number, gestureId: number) => {
      if (
        durationSeconds <= 0 ||
        scrubberWidth <= 0 ||
        !isActiveRef.current ||
        AppState.currentState !== 'active' ||
        playerGeneration !== playerIdentityRef.current.playerGeneration ||
        gestureId <= lastHandledScrubGestureIdRef.current ||
        gestureId !== scrubGestureId.get()
      ) {
        return
      }

      lastHandledScrubGestureIdRef.current = gestureId
      scrubSessionRef.current = {
        gestureId,
        playerGeneration,
        wasPaused: scrubSessionRef.current?.wasPaused ?? isPausedByUserRef.current,
        playbackRatio: clamp(lastPlaybackPositionRef.current / durationSeconds, 0, 1),
      }

      setIsPausedByUser(true)
      setIsScrubbing(true)
      triggerScrubStartHaptic()
      seekToRatio(touchX / scrubberWidth)
    },
    [
      durationSeconds,
      playerGeneration,
      scrubGestureId,
      scrubberWidth,
      seekToRatio,
      setIsPausedByUser,
      triggerScrubStartHaptic,
    ],
  )

  const updateScrub = useCallback(
    (touchX: number, gestureId: number) => {
      if (!isCurrentScrub(gestureId) || durationSeconds <= 0 || scrubberWidth <= 0) {
        return
      }

      seekToRatio(touchX / scrubberWidth)
    },
    [durationSeconds, isCurrentScrub, scrubberWidth, seekToRatio],
  )

  const finishScrub = useCallback(
    (touchX: number | undefined, velocityX: number, gestureId: number) => {
      const session = scrubSessionRef.current
      if (!session || !isCurrentScrub(gestureId)) {
        return
      }

      // Consume on RN synchronously; shared-value writes are deferred to the UI runtime.
      scrubSessionRef.current = null

      if (typeof touchX === 'number' && durationSeconds > 0 && scrubberWidth > 0) {
        const baseRatio = clamp(touchX / scrubberWidth, 0, 1)
        const momentumSeconds =
          Math.abs(velocityX) > 260
            ? clamp((velocityX / Math.max(scrubberWidth, 1)) * (durationSeconds * 0.018), -3.5, 3.5)
            : 0
        const nextRatio = clamp(baseRatio + momentumSeconds / Math.max(durationSeconds, 1), 0, 1)
        timelinePreviewRatio.value = withTiming(nextRatio, {
          duration: 90,
          easing: TIMELINE_MOTION_EASING,
        })
        seekToRatio(nextRatio, true)
      } else {
        pendingSeekTarget.value = -1
        setPendingSeekRatio(null)
        timelinePreviewRatio.value =
          durationSeconds > 0 ? clamp(lastPlaybackPositionRef.current / durationSeconds, 0, 1) : 0
      }

      setIsScrubbing(false)

      if (!session.wasPaused) {
        setIsPausedByUser(false)
        // A fast scrub can batch both pause-state updates into one render.
        videoRef.current?.play()
      }
    },
    [
      durationSeconds,
      isCurrentScrub,
      pendingSeekTarget,
      scrubberWidth,
      seekToRatio,
      setIsPausedByUser,
      timelinePreviewRatio,
    ],
  )

  const scrubGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(isActive && playbackState.isPlayable && durationSeconds > 0)
        .averageTouches(true)
        .maxPointers(1)
        .activeOffsetX([-8, 8])
        .failOffsetY([-16, 16])
        .onStart((event) => {
          const trackTouchX = mapScrubTouchX(event.x, scrubberWidth)
          const ratio = scrubberWidth > 0 ? clamp(trackTouchX / scrubberWidth, 0, 1) : 0
          scrubUpdateSample.value = 0
          scrubGestureId.set(scrubGestureId.get() + 1)
          timelinePreviewRatio.value = ratio
          scheduleOnRN(beginScrub, trackTouchX, scrubGestureId.get())
        })
        .onUpdate((event) => {
          const trackTouchX = mapScrubTouchX(event.x, scrubberWidth)
          const ratio = scrubberWidth > 0 ? clamp(trackTouchX / scrubberWidth, 0, 1) : 0
          timelinePreviewRatio.value = ratio
          // Sample only the React timeline labels; the thumb tracks every UI event.
          scrubUpdateSample.value = (scrubUpdateSample.value + 1) % 6
          if (scrubUpdateSample.value === 0) {
            scheduleOnRN(updateScrub, trackTouchX, scrubGestureId.get())
          }
        })
        .onEnd((event, success) => {
          if (!success) return
          const trackTouchX = mapScrubTouchX(event.x, scrubberWidth)
          scheduleOnRN(finishScrub, trackTouchX, event.velocityX, scrubGestureId.get())
        })
        .onFinalize((_event, success) => {
          if (!success) scheduleOnRN(finishScrub, undefined, 0, scrubGestureId.get())
        }),
    [
      beginScrub,
      durationSeconds,
      finishScrub,
      isActive,
      playbackState.isPlayable,
      scrubberWidth,
      scrubGestureId,
      scrubUpdateSample,
      timelinePreviewRatio,
      updateScrub,
    ],
  )

  useEffect(() => {
    timelineInteractionProgress.value = withTiming(showScrubber ? 1 : 0, {
      duration: showScrubber ? 160 : 210,
      easing: TIMELINE_MOTION_EASING,
    })
  }, [showScrubber, timelineInteractionProgress])

  useEffect(() => {
    onTimelineInteractionChange?.(isScrubbing)

    return () => {
      onTimelineInteractionChange?.(false)
    }
  }, [isScrubbing, onTimelineInteractionChange])

  const timelineFillStyle = useAnimatedStyle(() => ({
    width: scrubberWidth * timelinePreviewRatio.value,
  }))

  const timelineOverlayStyle = useAnimatedStyle(() => ({
    opacity: timelineInteractionProgress.value,
    transform: [
      {
        translateY: interpolate(timelineInteractionProgress.value, [0, 1], [6, 0]),
      },
    ],
  }))

  const timelineBaseStyle = useAnimatedStyle(() => ({
    opacity: 1 - timelineInteractionProgress.value,
  }))

  const timelineChipStyle = useAnimatedStyle(() => {
    const maxTranslate = Math.max(8, scrubberWidth - timelineChipWidth - 8)
    const translateX = Math.max(
      8,
      Math.min(maxTranslate, scrubberWidth * timelinePreviewRatio.value - timelineChipWidth / 2),
    )

    return {
      opacity: timelineInteractionProgress.value,
      transform: [
        { translateX },
        { translateY: interpolate(timelineInteractionProgress.value, [0, 1], [8, 0]) },
      ],
    }
  })

  const resetTimelineState = useCallback(
    ({
      includeDuration = false,
      resetReadyState = false,
    }: { includeDuration?: boolean; resetReadyState?: boolean } = {}) => {
      lastHandledScrubGestureIdRef.current = scrubGestureId.get()
      scrubSessionRef.current = null
      pendingSeekTarget.value = -1
      timelinePreviewRatio.value = 0
      timelineInteractionProgress.value = 0
      lastBufferedPositionRef.current = 0
      lastPlaybackPositionRef.current = 0
      setBufferedPosition(0)
      if (includeDuration) {
        setDurationSeconds(0)
      }
      if (resetReadyState) {
        setIsReady(false)
      }
      setHasPlaybackError(false)
      setIsPausedByUser(false)
      setIsScrubbing(false)
      setPendingSeekRatio(null)
      setPlaybackPosition(0)
      setScrubPosition(0)
    },
    [
      pendingSeekTarget,
      scrubGestureId,
      timelineInteractionProgress,
      timelinePreviewRatio,
      setIsPausedByUser,
    ],
  )

  useEffect(() => {
    isActiveRef.current = isActive

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') return

      lastHandledScrubGestureIdRef.current = scrubGestureId.get()
      const session = scrubSessionRef.current
      if (!session) return

      scrubSessionRef.current = null
      if (
        !isActiveRef.current ||
        session.playerGeneration !== playerIdentityRef.current.playerGeneration
      ) {
        return
      }
      pendingSeekTarget.value = -1
      setPendingSeekRatio(null)
      setIsScrubbing(false)
      timelinePreviewRatio.value = session.playbackRatio
      setIsPausedByUser(session.wasPaused)
    })

    return () => {
      isActiveRef.current = false
      lastHandledScrubGestureIdRef.current = scrubGestureId.get()
      scrubSessionRef.current = null
      subscription.remove()
    }
  }, [
    isActive,
    pendingSeekTarget,
    scrubGestureId,
    setIsPausedByUser,
    timelinePreviewRatio,
    videoSourceKey,
  ])

  useEffect(() => {
    resetTimelineState({ includeDuration: true, resetReadyState: true })
  }, [resetTimelineState, videoSourceKey])

  useEffect(() => {
    if (!isActive) {
      if (isPlaybackOptionsPresentedRef.current) {
        playbackOptionsSheetRef.current?.dismiss()
        isPlaybackOptionsPresentedRef.current = false
      }
      resetTimelineState({ resetReadyState: !shouldWarmVideo })
      return
    }

    setHasPlaybackError(false)
  }, [isActive, resetTimelineState, shouldWarmVideo])

  useEffect(() => {
    if (isActive) {
      onIntentionalPauseChange?.(isPausedByUser)
    }
  }, [isActive, isPausedByUser, onIntentionalPauseChange])

  const setVideoRef = useCallback(
    (player: ReelVideoHandle | null) => {
      if (!player && isActiveRef.current && lastPlaybackPositionRef.current > 0) {
        queueReelInitialSeek(displayReel.id, lastPlaybackPositionRef.current)
      }
      videoRef.current = player
      onPlayerChange?.(displayReel.id, player)
    },
    [displayReel.id, onPlayerChange],
  )

  useEffect(
    () => () => {
      onPlayerChange?.(displayReel.id, null)
    },
    [displayReel.id, onPlayerChange],
  )

  const handleVideoReady = () => {
    if (!isCurrentReelPlayerCallback(displayReel.id, playerGeneration, playerIdentityRef.current)) {
      return
    }

    setIsReady(true)
  }

  const handleVideoError = () => {
    if (!isCurrentReelPlayerCallback(displayReel.id, playerGeneration, playerIdentityRef.current)) {
      return
    }

    const currentCandidate = isLocalPlaybackSource
      ? 'local'
      : offlineVideoSource.isOfflineVideoActive
        ? 'offline'
        : 'remote'
    if (!tryPlaybackCandidate(fallbackAttemptsRef.current, currentCandidate)) {
      setHasPlaybackError(true)
      return
    }

    if (
      isLocalPlaybackSource &&
      offlineVideoSource.isRemotePlaybackReady &&
      offlineVideoSource.isOnline &&
      tryPlaybackCandidate(fallbackAttemptsRef.current, 'remote')
    ) {
      setIsUsingLocalPlaybackFallback(false)
      setIsUsingRemotePlaybackFallback(true)
      setHasPlaybackError(false)
      return
    }

    if (
      !isLocalPlaybackSource &&
      offlineVideoSource.isLocalVideoReady &&
      tryPlaybackCandidate(fallbackAttemptsRef.current, 'local')
    ) {
      setIsUsingRemotePlaybackFallback(false)
      setIsUsingLocalPlaybackFallback(true)
      setHasPlaybackError(false)
      return
    }

    setHasPlaybackError(true)
  }

  const handleVideoProgress = (progress: ReelVideoProgress) => {
    if (isCurrentReelPlayerCallback(displayReel.id, playerGeneration, playerIdentityRef.current)) {
      const trim = isLocalPlaybackSource ? localPlaybackEdit?.trim : null
      if (!trim) {
        handleProgress(progress)
        return
      }

      const startSeconds = trim.startMs / 1000
      const endSeconds = trim.endMs / 1000
      const outputDuration = Math.max(0, endSeconds - startSeconds)
      handleProgress({
        ...progress,
        bufferedPosition:
          typeof progress.bufferedPosition === 'number'
            ? Math.max(0, Math.min(outputDuration, progress.bufferedPosition - startSeconds))
            : progress.bufferedPosition,
        currentTime: Math.max(0, Math.min(outputDuration, progress.currentTime - startSeconds)),
        duration: outputDuration || progress.duration,
      })
    }
  }

  return (
    <View className="flex-1 overflow-hidden bg-reel-canvas-dark" style={{ height }}>
      <View className="flex-1 overflow-hidden bg-reel-canvas-dark">
        {shouldRenderImmersiveBackground && posterUri ? (
          <>
            <Image
              pointerEvents="none"
              source={{ uri: posterUri }}
              contentFit="cover"
              blurRadius={24}
              style={styles.immersiveBackground}
            />
            <View pointerEvents="none" style={styles.immersiveBackgroundDim} />
          </>
        ) : null}

        <Animated.View pointerEvents="none" style={[styles.mediaStage, comments.stageStyle]}>
          <View
            style={
              isContainedPlayback
                ? [styles.containedMediaFrame, { aspectRatio: containedMediaAspectRatio }]
                : styles.fill
            }
          >
            {posterUri ? (
              <Image
                source={{ uri: posterUri }}
                contentFit={mediaContentFit}
                style={styles.video}
              />
            ) : (
              <View style={styles.video} />
            )}

            {shouldRenderVideo ? (
              localCrop && localPlaybackGeometry ? (
                <View style={[styles.fill, { opacity: shouldShowVideoLayer ? 1 : 0 }]}>
                  <CommittedCropPreview
                    crop={localCrop}
                    geometry={localPlaybackGeometry}
                    {...(posterUri ? { posterUri } : {})}
                    playbackRange={localPlaybackEdit?.trim}
                    seekRelativeToTrim={Boolean(localPlaybackEdit?.trim)}
                    shouldPlay={isActive && !isPausedByUser && !hasPlaybackError}
                    muted={isMuted || !isActive}
                    playbackRate={effectivePlaybackRate}
                    uri={resolvedVideoUri}
                    videoRef={setVideoRef}
                    externallyManagedPlayback
                    onReady={handleVideoReady}
                    onError={handleVideoError}
                    {...(isActive ? { onProgress: handleVideoProgress } : {})}
                  />
                </View>
              ) : isLocalPlaybackSource ? (
                <TrimmedReelVideo
                  ref={setVideoRef}
                  uri={resolvedVideoUri}
                  {...(posterUri ? { posterUri } : {})}
                  shouldPlay={isActive && !isPausedByUser && !hasPlaybackError}
                  playbackRate={effectivePlaybackRate}
                  loop
                  muted={isMuted || !isActive}
                  contentFit={mediaContentFit}
                  disableOrientationAwareContentFit={stablePlaybackContentFit !== null}
                  playbackRange={localPlaybackEdit?.trim}
                  seekRelativeToTrim={Boolean(localPlaybackEdit?.trim)}
                  resetOnPause={false}
                  externallyManagedPlayback
                  onReady={handleVideoReady}
                  onError={handleVideoError}
                  {...(isActive ? { onProgress: handleVideoProgress } : {})}
                  style={[styles.videoOverlay, { opacity: shouldShowVideoLayer ? 1 : 0 }]}
                />
              ) : (
                <ReelVideo
                  ref={setVideoRef}
                  uri={resolvedVideoUri}
                  {...(posterUri ? { posterUri } : {})}
                  shouldPlay={isActive && !isPausedByUser && !hasPlaybackError}
                  playbackRate={effectivePlaybackRate}
                  loop
                  muted={isMuted || !isActive}
                  contentFit={mediaContentFit}
                  disableOrientationAwareContentFit={stablePlaybackContentFit !== null}
                  resetOnPause={false}
                  externallyManagedPlayback
                  onReady={handleVideoReady}
                  onError={handleVideoError}
                  {...(isActive ? { onProgress: handleVideoProgress } : {})}
                  style={[styles.videoOverlay, { opacity: shouldShowVideoLayer ? 1 : 0 }]}
                />
              )
            ) : null}
          </View>
        </Animated.View>

        {!clearDisplay ? (
          <Animated.View pointerEvents="none" style={[styles.fill, comments.overlayStyle]}>
            <LinearGradient
              colors={['rgba(0,0,0,0.06)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.72)']}
              locations={[0, 0.6, 1]}
              pointerEvents="none"
              style={styles.fill}
            />
          </Animated.View>
        ) : null}

        {playbackState.isPlayable && !hasPlaybackError ? (
          <GestureDetector gesture={playbackSurfaceGesture}>
            <View
              pointerEvents={isActive && !isCommentsOpen ? 'auto' : 'none'}
              style={[
                styles.fill,
                { bottom: clearDisplay ? 0 : scrubRailBottom + SCRUBBER_TOUCH_ZONE_HEIGHT + 10 },
              ]}
            />
          </GestureDetector>
        ) : null}

        {isSpeedBoosted ? (
          <View
            accessibilityLabel={`Playing at ${REEL_SPEED_BOOST_RATE}x speed`}
            accessibilityLiveRegion="polite"
            className="absolute inset-x-0 items-center"
            pointerEvents="none"
            style={{ top: insets.top + 72 }}
          >
            <View className="flex-row items-center rounded-full bg-black/60 px-3.5 py-1.5">
              <Text className="text-sm2 font-semibold text-white">{REEL_SPEED_BOOST_RATE}x</Text>
              <Ionicons
                name="play-forward"
                size={14}
                color={colors.text.inverse}
                style={{ marginLeft: 6 }}
              />
            </View>
          </View>
        ) : null}

        {showPausedControls && !clearDisplay ? (
          <View className="absolute inset-0 items-center justify-center" pointerEvents="box-none">
            <View className="items-center" pointerEvents="box-none">
              <TouchableOpacity
                className="mb-4 h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/40"
                activeOpacity={0.84}
                onPress={onToggleMuted}
              >
                <Ionicons
                  name={isMuted ? 'volume-mute' : 'volume-high'}
                  size={16}
                  color={colors.text.inverse}
                />
              </TouchableOpacity>

              <TouchableOpacity
                className="h-[68px] w-[68px] items-center justify-center rounded-full border border-white/15 bg-black/40"
                activeOpacity={0.84}
                onPress={() => {
                  setIsPausedByUser(false)
                }}
              >
                <Ionicons
                  name="play"
                  size={30}
                  color={colors.text.inverse}
                  style={{ marginLeft: 3 }}
                />
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {isActive && playbackState.isPlayable && !clearDisplay ? (
          <Animated.View
            className="absolute inset-x-0 z-20"
            style={[{ bottom: scrubRailBottom }, comments.overlayStyle]}
            pointerEvents="box-none"
          >
            <View
              className="justify-end"
              onLayout={(event) => {
                setScrubberWidth(event.nativeEvent.layout.width)
              }}
              pointerEvents="none"
              style={{ height: SCRUBBER_TOUCH_ZONE_HEIGHT }}
            >
              <Animated.View
                className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-white/18"
                style={timelineBaseStyle}
              >
                <View
                  className="absolute inset-y-0 left-0 bg-white/24"
                  style={{ width: `${bufferedRatio * 100}%` }}
                />
                <Animated.View
                  className="absolute inset-y-0 left-0 rounded-full bg-white/90"
                  style={timelineFillStyle}
                />
              </Animated.View>

              <Animated.View
                pointerEvents="none"
                className="absolute inset-x-0 bottom-0"
                style={timelineOverlayStyle}
              >
                <Animated.View
                  className="absolute rounded-full bg-black/58 px-3 py-1.5"
                  style={[
                    { bottom: TIMELINE_CHIP_BOTTOM_OFFSET, width: timelineChipWidth },
                    timelineChipStyle,
                  ]}
                >
                  <View className="flex-row items-center justify-center">
                    <Text className="text-xs2 font-medium text-white">{timelineLabel}</Text>
                  </View>
                </Animated.View>

                <View
                  className="absolute inset-x-0 bottom-0 h-[4px] rounded-full bg-white/18"
                  style={{ height: TIMELINE_ACTIVE_HEIGHT }}
                >
                  <View
                    className="absolute inset-y-0 left-0 bg-white/28"
                    style={{ width: `${bufferedRatio * 100}%` }}
                  />
                  <Animated.View
                    className="absolute inset-y-0 left-0 rounded-full bg-white"
                    style={timelineFillStyle}
                  />
                </View>
              </Animated.View>
            </View>
            <GestureDetector gesture={scrubGesture}>
              <View
                className="absolute inset-y-0"
                pointerEvents="box-only"
                style={{ left: SCRUBBER_EDGE_GUTTER, right: SCRUBBER_EDGE_GUTTER }}
              />
            </GestureDetector>
          </Animated.View>
        ) : null}

        {showLoadingRail && !clearDisplay ? (
          <ReelLoadingRail bottomOffset={scrubRailBottom} />
        ) : null}

        {(!playbackState.isPlayable && !offlineVideoSource.isOfflineVideoUnavailable) ||
        isFailed ||
        hasPlaybackError ? (
          <View
            pointerEvents={isFailed || hasPlaybackError ? 'auto' : 'none'}
            className="absolute inset-0 items-center justify-center px-8"
          >
            <View className="w-full max-w-[300px] items-center rounded-[28px] bg-black/60 px-6 py-6">
              {hasPlaybackError ? (
                <>
                  <View className="mb-3 h-12 w-12 items-center justify-center rounded-full bg-white/10">
                    <Ionicons
                      name="alert-circle-outline"
                      size={26}
                      color={colors.brand.secondary}
                    />
                  </View>
                  <Text className="text-center font-heading text-xl text-white">
                    Playback unavailable
                  </Text>
                  <Text className="font-sans mt-2 text-center text-sm2 leading-5 text-white/70">
                    This reel could not be played.
                  </Text>
                  <TouchableOpacity
                    accessibilityLabel="Retry reel playback"
                    accessibilityRole="button"
                    className="mt-4 h-11 items-center justify-center rounded-full bg-brand px-5"
                    activeOpacity={0.84}
                    onPress={() => {
                      fallbackAttemptsRef.current = createPlaybackCandidateAttempts()
                      setIsUsingRemotePlaybackFallback(false)
                      setIsUsingLocalPlaybackFallback(false)
                      setHasPlaybackError(false)
                    }}
                  >
                    <Text className="text-center font-medium text-white">Try again</Text>
                  </TouchableOpacity>
                </>
              ) : isFailed ? (
                <>
                  <View className="mb-3 h-12 w-12 items-center justify-center rounded-full bg-white/10">
                    <Ionicons
                      name="cloud-offline-outline"
                      size={25}
                      color={colors.brand.secondary}
                    />
                  </View>
                  <Text className="text-center font-heading text-xl text-white">Upload failed</Text>
                  <Text className="font-sans mt-2 text-center text-sm2 leading-5 text-white/70">
                    {processingMessage || 'Something went wrong while uploading this reel.'}
                  </Text>

                  {canManageReel ? (
                    <TouchableOpacity
                      accessibilityLabel="Retry reel upload"
                      accessibilityRole="button"
                      className="mt-4 h-11 items-center justify-center rounded-full bg-brand px-5"
                      activeOpacity={0.84}
                      disabled={reprocessReel.isPending}
                      onPress={() => {
                        setHasPlaybackError(false)

                        reprocessReel.mutate(displayReel.id)
                      }}
                      style={reprocessReel.isPending ? { opacity: 0.72 } : undefined}
                    >
                      <Text className="text-center font-medium text-white">
                        {reprocessReel.isPending ? 'Retrying...' : 'Try again'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              ) : typeof processingProgress === 'number' ? (
                <>
                  <View className="mb-3 h-12 w-12 items-center justify-center rounded-full bg-white/10">
                    <Ionicons
                      name="cloud-upload-outline"
                      size={26}
                      color={colors.brand.secondary}
                    />
                  </View>
                  <Text className="text-center font-heading text-xl text-white">Uploading</Text>
                  <View className="mt-4 w-full">
                    <View className="h-2 overflow-hidden rounded-full bg-white/16">
                      <View
                        className="h-full overflow-hidden rounded-full bg-brand"
                        style={{ width: `${processingProgress}%` }}
                      >
                        <Animated.View
                          className="absolute inset-y-0 left-0 w-14 bg-white/35"
                          style={uploadRailShimmerStyle}
                        />
                      </View>
                    </View>
                    <Text className="mt-2 text-center text-base2 font-medium text-white/80">
                      {processingProgress}%
                    </Text>
                  </View>
                </>
              ) : (
                <>
                  <View className="mb-3 h-12 w-12 items-center justify-center rounded-full bg-white/10">
                    <Ionicons name="sync-outline" size={25} color={colors.brand.secondary} />
                  </View>
                  <Text className="text-center font-heading text-xl text-white">Processing</Text>
                  <Text className="font-sans mt-2 text-center text-sm2 leading-5 text-white/70">
                    Your reel is being processed...
                  </Text>
                </>
              )}
            </View>
          </View>
        ) : null}

        <Animated.View
          pointerEvents={clearDisplay ? 'none' : 'box-none'}
          className="absolute inset-x-0 z-30"
          style={[{ bottom: metadataBottom }, comments.overlayStyle]}
        >
          {/* Hidden here, not on the animated parent: the comments overlay style always sets its own opacity and wins over a static one. */}
          <View className="px-4" style={clearDisplay ? { opacity: 0 } : undefined}>
            <View className="flex-row items-end">
              <View className="min-w-0 flex-1 pr-3">
                {/* Laid out in this column rather than positioned from measured heights, so it always
                    sits right above the series chip or the author row, whatever is below them. */}
                {captionsVisible && (activeTranscriptText || isTranslatingCaptions) ? (
                  <View pointerEvents="none" style={styles.transcriptOverlay}>
                    <View className="max-w-full self-start rounded-[12px] bg-black/60 px-3 py-2">
                      {isTranslatingCaptions ? (
                        <Text
                          accessibilityLiveRegion="polite"
                          className="mb-1 text-left text-xs2 font-medium text-white/70"
                        >
                          Translating captions…
                        </Text>
                      ) : null}
                      {activeTranscriptText ? (
                        <Text
                          className="text-left text-base2 font-medium leading-5 text-white"
                          style={{
                            textShadowColor: 'rgba(0, 0, 0, 0.48)',
                            textShadowOffset: { width: 0, height: 1 },
                            textShadowRadius: 2,
                          }}
                        >
                          {activeTranscriptText}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ) : null}

                {displayReel.series && !isSeriesPlayback ? (
                  <TouchableOpacity
                    accessibilityLabel={`Open ${displayReel.series.title}, episode ${displayReel.series.episodeNumber}`}
                    accessibilityRole="button"
                    activeOpacity={0.82}
                    className="-ml-1 mb-2.5 max-w-full self-start flex-row items-center rounded-full border border-white/10 bg-black/55 px-3 py-1.5"
                    onPress={handleSeriesPress}
                  >
                    <Ionicons name="albums-outline" size={14} color="#FFB18E" />
                    <Text
                      className="ml-1.5 flex-shrink text-xs2 font-semibold text-white"
                      numberOfLines={1}
                    >
                      {displayReel.series.title} · Episode {displayReel.series.episodeNumber}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                <View className="flex-row items-center">
                  <TouchableOpacity
                    accessibilityLabel={
                      canOpenAuthorProfile ? `Open ${authorUsernameLine}'s profile` : undefined
                    }
                    accessibilityRole={canOpenAuthorProfile ? 'button' : undefined}
                    activeOpacity={0.84}
                    className="h-8 w-8 items-center justify-center rounded-full"
                    disabled={!canOpenAuthorProfile}
                    hitSlop={6}
                    onPress={handleAuthorPress}
                  >
                    {effectiveAuthor?.avatarUrl ? (
                      <Image
                        source={{ uri: effectiveAuthor.avatarUrl }}
                        contentFit="cover"
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: 16,
                          backgroundColor: colors.media.surface,
                        }}
                      />
                    ) : (
                      <View className="h-8 w-8 items-center justify-center rounded-full bg-[#2F6FED]">
                        <Text className="font-heading text-xs2 text-white">{avatarInitials}</Text>
                      </View>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.84}
                    className="ml-2.5 min-w-0 flex-1 py-1.5"
                    disabled={!canOpenAuthorProfile}
                    onPress={handleAuthorPress}
                  >
                    <Text
                      className="text-sm2 font-semibold text-white"
                      numberOfLines={1}
                      style={styles.metadataShadow}
                    >
                      {authorUsernameLine}
                    </Text>
                  </TouchableOpacity>
                </View>

                {captionText ? (
                  <TouchableOpacity
                    accessibilityLabel="Show reel details and comments"
                    accessibilityRole="button"
                    activeOpacity={0.8}
                    className="mt-2.5 flex-row items-center"
                    disabled={!canOpenDetails}
                    onPress={comments.open}
                  >
                    <Text
                      className="min-w-0 shrink text-sm2 text-white"
                      numberOfLines={canOpenDetails ? 1 : 2}
                      style={styles.metadataShadow}
                    >
                      {captionText}
                      {hashtagLine ? (
                        <Text className="font-semibold text-[#FFB18E]">{` ${hashtagLine}`}</Text>
                      ) : null}
                    </Text>
                    {canOpenDetails && canExpandMetadata ? (
                      <Text
                        className="ml-1 shrink-0 text-sm2 font-semibold text-white/70"
                        style={styles.metadataShadow}
                      >
                        more
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                ) : null}
              </View>

              <View className="ml-auto shrink-0 items-center gap-2.5">
                {user?.id && !displayReel.id.startsWith(CHAT_SHARED_REEL_FALLBACK_ID_PREFIX) ? (
                  <TouchableOpacity
                    accessibilityLabel="Open comments"
                    accessibilityRole="button"
                    className="min-h-11 min-w-11 items-center justify-center"
                    activeOpacity={0.84}
                    onPress={comments.open}
                  >
                    <Ionicons name="chatbubble-outline" size={26} color={colors.text.inverse} />
                    <Text className="text-xs2 font-semibold text-white">
                      {displayReel.commentCount ?? 0}
                    </Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  accessibilityLabel="Share reel"
                  accessibilityRole="button"
                  className="h-11 w-11 items-center justify-center"
                  activeOpacity={0.84}
                  onPress={() => {
                    setShowShareSheet(true)
                  }}
                >
                  <Ionicons name="paper-plane-outline" size={26} color={colors.text.inverse} />
                </TouchableOpacity>

                {canManageReel ? (
                  <TouchableOpacity
                    accessibilityLabel="More reel actions"
                    accessibilityRole="button"
                    className="h-11 w-11 items-center justify-center"
                    activeOpacity={0.84}
                    onPress={() => {
                      setShowActionsMenu(true)
                    }}
                  >
                    <Ionicons name="ellipsis-horizontal" size={22} color={colors.text.inverse} />
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {isSeriesPlayback && onOpenSeriesEpisodes ? (
              <TouchableOpacity
                accessibilityLabel={`Open ${displayReel.series?.title ?? 'series'} episodes list`}
                accessibilityRole="button"
                activeOpacity={0.86}
                className="-mx-1 mt-4 flex-row items-center justify-between rounded-full border border-white/15 bg-[#1C1816]/92 px-4 py-2.5 shadow-lg"
                onPress={onOpenSeriesEpisodes}
              >
                <View className="min-w-0 flex-1 flex-row items-center">
                  <MaterialIcons name="video-library" size={17} color={colors.brand.primary} />
                  {/* Title truncates first; the episode count and chevron never get squeezed. */}
                  <Text
                    className="ml-2 min-w-0 shrink font-heading text-xs2 font-bold text-white"
                    numberOfLines={1}
                  >
                    {displayReel.series?.title}
                  </Text>
                  <Text
                    className="ml-1 shrink-0 font-heading text-xs2 font-bold text-white"
                    numberOfLines={1}
                  >
                    · {seriesEpisodeCount ?? 0}{' '}
                    {(seriesEpisodeCount ?? 0) === 1 ? 'episode' : 'episodes'}
                  </Text>
                </View>
                <View className="ml-3 h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10">
                  <MaterialIcons
                    name="keyboard-arrow-up"
                    size={20}
                    color="rgba(255, 255, 255, 0.85)"
                  />
                </View>
              </TouchableOpacity>
            ) : null}
          </View>
        </Animated.View>

        {user?.id ? (
          <ReelCommentsSheet
            key={`${user.id}:${authTokenSession.getGeneration()}:${displayReel.id}`}
            {...comments.sheetProps}
            reelId={displayReel.id}
            viewerId={user.id}
            reelOwnerId={displayReel.userId}
            details={{
              authorName: authorUsernameLine,
              avatarUrl: effectiveAuthor?.avatarUrl,
              initials: avatarInitials,
              description: hideCaption ? undefined : descriptionText || titleText,
              hashtags,
            }}
            onCommentCountChange={setAuthoritativeCommentCount}
            {...(canAskBot
              ? {
                  askQuestions,
                  askQuestionsLoading: reelAskQuestions.isLoading,
                  pendingAskQuestion: askBot.isPending ? askBot.variables.question : null,
                  onAskQuestion: (question: string) => {
                    if (askBot.isPending) return
                    askBot.mutate(
                      { reel: displayReel, question },
                      {
                        onError: (error) =>
                          Alert.alert(
                            'Could not ask Velora AI',
                            error instanceof Error ? error.message : 'Please try again.',
                          ),
                      },
                    )
                  },
                }
              : {})}
          />
        ) : null}

        <ReelShareSheet
          visible={showShareSheet}
          reel={displayReel}
          onClose={() => {
            setShowShareSheet(false)
          }}
        />

        <ReelActionsMenu
          visible={showActionsMenu}
          onEdit={() => {
            router.push(`/reels/${displayReel.id}/edit`)
          }}
          onDelete={() => {
            setShowDeleteModal(true)
          }}
          onClose={() => {
            setShowActionsMenu(false)
          }}
        />

        <ReelPlaybackOptionsSheet
          sheetRef={playbackOptionsSheetRef}
          transcriptionEnabled={liveTranscriptionEnabled}
          onTranscriptionChange={onLiveTranscriptionChange}
          captionLanguage={captionLanguage}
          onCaptionLanguageChange={onCaptionLanguageChange}
          captionLanguageStatus={
            captionStatus === 'translating'
              ? 'loading'
              : captionStatus === 'unavailable'
                ? 'error'
                : null
          }
          onRetryCaptionLanguage={handleRetryTranslatedCaptions}
          playbackSpeed={playbackSpeed}
          onPlaybackSpeedChange={onPlaybackSpeedChange}
          onClearDisplay={onClearDisplay}
          {...(user?.id && reel.userId && reel.userId !== user.id
            ? {
                onReport: () => {
                  void promptReport('Report reel', {
                    targetType: 'reel',
                    targetId: reel.id,
                    targetUserId: reel.userId,
                  })
                },
              }
            : {})}
          onClose={handleClosePlaybackOptions}
        />

        <DeleteReelModal
          visible={showDeleteModal}
          reel={displayReel}
          isDeleting={deleteReel.isPending}
          onConfirm={() => {
            deleteReel.mutate(displayReel.id, {
              onSuccess: () => {
                setShowDeleteModal(false)
                setShowActionsMenu(false)
                onDeleted?.(displayReel.id)
              },
            })
          }}
          onCancel={() => {
            setShowDeleteModal(false)
          }}
        />
      </View>
    </View>
  )
}

const areReelFeedItemPropsEqual = (previous: ReelFeedItemProps, next: ReelFeedItemProps) =>
  previous.reel === next.reel &&
  previous.description === next.description &&
  previous.height === next.height &&
  previous.isActive === next.isActive &&
  previous.shouldWarmVideo === next.shouldWarmVideo &&
  previous.offlineVideoCachePriority === next.offlineVideoCachePriority &&
  previous.enableStatusPolling === next.enableStatusPolling &&
  previous.hideCaption === next.hideCaption &&
  previous.isMuted === next.isMuted &&
  previous.clearDisplay === next.clearDisplay &&
  previous.liveTranscriptionEnabled === next.liveTranscriptionEnabled &&
  previous.playbackSpeed === next.playbackSpeed &&
  previous.captionLanguage === next.captionLanguage &&
  previous.bottomContentInset === next.bottomContentInset &&
  previous.isSeriesPlayback === next.isSeriesPlayback &&
  previous.onOpenSeriesEpisodes === next.onOpenSeriesEpisodes &&
  previous.seriesEpisodeCount === next.seriesEpisodeCount &&
  previous.onToggleMuted === next.onToggleMuted &&
  previous.onClearDisplay === next.onClearDisplay &&
  previous.onRestoreDisplay === next.onRestoreDisplay &&
  previous.onLiveTranscriptionChange === next.onLiveTranscriptionChange &&
  previous.onPlaybackSpeedChange === next.onPlaybackSpeedChange &&
  previous.onCaptionLanguageChange === next.onCaptionLanguageChange &&
  previous.onDeleted === next.onDeleted &&
  previous.onIntentionalPauseChange === next.onIntentionalPauseChange &&
  previous.onPlaybackProgress === next.onPlaybackProgress &&
  previous.onTimelineInteractionChange === next.onTimelineInteractionChange &&
  previous.onPlayerChange === next.onPlayerChange &&
  previous.onCommentsOpenChange === next.onCommentsOpenChange

export const ReelFeedItem = memo(ReelFeedItemComponent, areReelFeedItemPropsEqual)
