import * as VideoThumbnails from 'expo-video-thumbnails'

import { getTrimDurationMs } from './reel-trim-geometry'
import { stripHashtagsFromCaption } from './reels'

import type { ReelEditState, ReelTrim, StoredAsset, TimelineFrame } from '../types/reel-creator'
import type { ReelEditPayload } from '../types/reel.types'

export type CreatorVideoOrientation = 'PORTRAIT' | 'LANDSCAPE' | 'SQUARE'
export type ReelContentFit = 'cover' | 'contain'

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

export const formatTrimClock = (timeMs: number) => {
  const safeSeconds = Math.max(0, Math.round(timeMs / 1000))
  const minutes = Math.floor(safeSeconds / 60)
  const seconds = safeSeconds % 60

  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

export const buildDerivedTitle = (caption: string) => {
  const normalized = stripHashtagsFromCaption(caption).replace(/\s+/g, ' ').trim()

  if (!normalized) {
    return 'Velora Reel'
  }

  return normalized.length > 72 ? `${normalized.slice(0, 69).trimEnd()}...` : normalized
}

export const getComposerToken = (value: string) => {
  const match = value.match(/(^|\s)([#@][^\s#@]*)$/)
  return match ? match[2] : null
}

export const replaceComposerToken = (value: string, nextToken: string) => {
  const match = value.match(/(^|\s)([#@][^\s#@]*)$/)

  if (!match) {
    return `${value}${value.length > 0 && !value.endsWith(' ') ? ' ' : ''}${nextToken} `
  }

  const token = match[2]
  return `${value.slice(0, value.length - token.length)}${nextToken} `
}

export const getVideoDurationMs = (asset: StoredAsset | null, fallbackSeconds: number) => {
  if (Number.isFinite(fallbackSeconds) && fallbackSeconds > 0) {
    return Math.round(fallbackSeconds * 1000)
  }

  return asset?.duration && Number.isFinite(asset.duration) && asset.duration > 0
    ? Math.round(asset.duration)
    : 0
}

export const getCreatorVideoOrientation = (
  asset: Pick<StoredAsset, 'width' | 'height'> | null,
): CreatorVideoOrientation | null => {
  const width = asset?.width ?? 0
  const height = asset?.height ?? 0

  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null
  }

  const aspectRatio = width / height

  if (aspectRatio >= 1.1) {
    return 'LANDSCAPE'
  }

  if (aspectRatio <= 0.9) {
    return 'PORTRAIT'
  }

  return 'SQUARE'
}

export const getCreatorPreviewContentFit = (
  asset: Pick<StoredAsset, 'width' | 'height'> | null,
): ReelContentFit => (getCreatorVideoOrientation(asset) === 'PORTRAIT' ? 'cover' : 'contain')

/**
 * A just-published reel has no shape from the server yet, so the phone's own copy
 * supplies it. Without this a landscape clip is cropped to fill a portrait screen.
 */
export const withLocalSourceShape = <T extends { sourceOrientation?: CreatorVideoOrientation }>(
  reel: T,
  width?: number,
  height?: number,
): T & { sourceAspectRatio?: number } => {
  if (reel.sourceOrientation) return reel
  const orientation = getCreatorVideoOrientation({ width: width ?? 0, height: height ?? 0 })
  if (!orientation) return reel
  return {
    ...reel,
    sourceOrientation: orientation,
    sourceAspectRatio: Number(width) / Number(height),
  }
}

export const getOrientationMessage = (asset: StoredAsset | null) => {
  const orientation = getCreatorVideoOrientation(asset)

  if (orientation === 'PORTRAIT') {
    return 'Ready for full-screen playback'
  }

  if (orientation === 'LANDSCAPE') {
    return 'Full landscape frame will be preserved'
  }

  if (orientation === 'SQUARE') {
    return 'Full square frame will be preserved'
  }

  return 'Full frame will be preserved'
}

export const getNearestFrame = (frames: TimelineFrame[], timeMs: number) => {
  if (frames.length === 0) {
    return null
  }

  return frames.reduce((closest, frame) =>
    Math.abs(frame.timeMs - timeMs) < Math.abs(closest.timeMs - timeMs) ? frame : closest,
  )
}

export const getTrimmedThumbnailFrame = (
  frames: TimelineFrame[],
  trim: { startMs: number; endMs: number } | null | undefined,
) => {
  if (!trim) {
    return frames[0] ?? null
  }

  const framesInsideTrim = frames.filter(
    (frame) => frame.timeMs >= trim.startMs && frame.timeMs < trim.endMs,
  )

  return framesInsideTrim.length > 0 ? getNearestFrame(framesInsideTrim, trim.startMs) : null
}

export const buildReelEditPayload = (editState: ReelEditState): ReelEditPayload => {
  const trimPayload = editState.trim ? { trim: editState.trim } : {}

  if (editState.framing === 'crop' && editState.crop) {
    return { framing: 'crop', crop: editState.crop, ...trimPayload }
  }

  return { framing: 'fit', ...trimPayload }
}

export const getClientObservedDurationMs = (
  trim: ReelTrim | null | undefined,
  sourceDurationMs: number,
) => (trim ? getTrimDurationMs(trim, sourceDurationMs) : sourceDurationMs)

export const snapRatio = (ratio: number) => {
  const snapPoints = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]
  const nearestPoint = snapPoints.reduce((closest, point) =>
    Math.abs(point - ratio) < Math.abs(closest - ratio) ? point : closest,
  )

  return Math.abs(nearestPoint - ratio) < 0.02 ? nearestPoint : ratio
}

export async function buildTimelineFrames(asset: StoredAsset): Promise<TimelineFrame[]> {
  const durationMs =
    asset.duration && Number.isFinite(asset.duration) && asset.duration > 0
      ? Math.round(asset.duration)
      : 0
  const frameCount = durationMs > 0 ? Math.min(12, Math.max(8, Math.ceil(durationMs / 4000))) : 1
  const thumbnailTimes =
    durationMs > 0
      ? Array.from(
          new Set(
            Array.from({ length: frameCount }, (_, index) =>
              Math.round((durationMs * index) / Math.max(1, frameCount - 1)),
            ),
          ),
        )
      : [0]

  const results = await Promise.allSettled(
    thumbnailTimes.map(async (timeMs) => {
      const thumbnail = await VideoThumbnails.getThumbnailAsync(asset.uri, {
        quality: 0.3,
        time: timeMs,
      })

      return {
        uri: thumbnail.uri,
        timeMs,
      }
    }),
  )

  return results
    .filter(
      (result): result is PromiseFulfilledResult<TimelineFrame> => result.status === 'fulfilled',
    )
    .map((result) => result.value)
}
