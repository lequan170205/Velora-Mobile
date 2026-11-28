import type {
  Reel,
  ReelIndexStatus,
  ReelMediaStatus,
  ReelProcessingState,
  ReelProcessingStatusResponse,
  ReelTranscriptSegment,
} from '../types/reel.types'

export type NormalizedReelProcessingState = {
  mediaStatus: ReelMediaStatus
  indexStatus: ReelIndexStatus
  isPlayable: boolean
  isSemanticReady: boolean
}

export type ReelPlaybackAvailability =
  | 'local_available'
  | 'queued'
  | 'processing'
  | 'remote_ready'
  | 'indexing'
  | 'completed'
  | 'index_failed'
  | 'media_failed'

type ReelProcessingStateInput = Pick<Reel, 'status' | 'streamUrl'> & {
  mediaStatus?: ReelMediaStatus | undefined
  indexStatus?: ReelIndexStatus | undefined
  hlsMasterKey?: string | undefined
  hlsMasterUrl?: string | undefined
}

const MEDIA_STATUSES: ReelMediaStatus[] = [
  'PENDING',
  'PROBING',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
]
const INDEX_STATUSES: ReelIndexStatus[] = [
  'NOT_REQUESTED',
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'DEGRADED',
  'FAILED',
]

const isMediaStatus = (value: unknown): value is ReelMediaStatus =>
  typeof value === 'string' && MEDIA_STATUSES.includes(value as ReelMediaStatus)

const isIndexStatus = (value: unknown): value is ReelIndexStatus =>
  typeof value === 'string' && INDEX_STATUSES.includes(value as ReelIndexStatus)

export const isHlsReelUrl = (uri?: string | null) => Boolean(uri && /\.m3u8($|[?#])/i.test(uri))

const remoteHlsUrl = (reel: {
  hlsMasterUrl?: string | undefined
  streamUrl?: string | undefined
}) =>
  [reel.hlsMasterUrl, reel.streamUrl].find(
    (uri) => uri && /^https?:\/\//i.test(uri) && isHlsReelUrl(uri),
  )

export const normalizeTranscriptSegments = (rawSegments: unknown): ReelTranscriptSegment[] => {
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
      .map((raw, index): ReelTranscriptSegment | null => {
        if (!raw || typeof raw !== 'object') {
          return null
        }

        const candidate = raw as Record<string, unknown>
        const rawStart = candidate.start ?? candidate.startTime ?? candidate.start_time
        const rawEnd = candidate.end ?? candidate.endTime ?? candidate.end_time
        const start = typeof rawStart === 'number' ? rawStart : parseFloat(String(rawStart))
        const end = typeof rawEnd === 'number' ? rawEnd : parseFloat(String(rawEnd))

        const rawText =
          candidate.text ??
          candidate.word ??
          candidate.content ??
          candidate.transcript ??
          candidate.caption
        const text = typeof rawText === 'string' ? rawText.trim() : ''

        if (!Number.isFinite(start) || !Number.isFinite(end) || !text) {
          return null
        }

        return {
          id: typeof candidate.id === 'number' ? candidate.id : index,
          start: Math.max(0, start),
          end: Math.max(start, end),
          text,
        }
      })
      .filter((segment): segment is ReelTranscriptSegment => segment !== null)

    if (parsed.length > 0) {
      return parsed
    }
  }

  return []
}

export const mapLegacyProcessingStatusToMediaStatus = (
  status?: ReelProcessingState | null,
): ReelMediaStatus => {
  switch (status) {
    case 'COMPLETED':
      return 'COMPLETED'
    case 'FAILED':
      return 'FAILED'
    case 'PROCESSING':
      return 'PROCESSING'
    case 'PENDING':
    default:
      return 'PENDING'
  }
}

export const deriveLegacyIndexStatus = (status?: ReelProcessingState | null): ReelIndexStatus =>
  status === 'COMPLETED' ? 'COMPLETED' : 'NOT_REQUESTED'

const toLegacyProcessingStatus = (mediaStatus: ReelMediaStatus): ReelProcessingState => {
  switch (mediaStatus) {
    case 'COMPLETED':
      return 'COMPLETED'
    case 'FAILED':
      return 'FAILED'
    case 'PENDING':
    case 'PROBING':
      return 'PENDING'
    case 'PROCESSING':
    default:
      return 'PROCESSING'
  }
}

export const normalizeReelProcessingState = (
  reel: ReelProcessingStateInput,
): NormalizedReelProcessingState => {
  const mediaStatus: ReelMediaStatus = isMediaStatus(reel.mediaStatus)
    ? reel.mediaStatus
    : mapLegacyProcessingStatusToMediaStatus(reel.status)
  const indexStatus: ReelIndexStatus = isIndexStatus(reel.indexStatus)
    ? reel.indexStatus
    : deriveLegacyIndexStatus(reel.status)

  return {
    mediaStatus,
    indexStatus,
    isPlayable:
      mediaStatus === 'COMPLETED' && Boolean(remoteHlsUrl(reel) || isHlsReelUrl(reel.hlsMasterKey)),
    isSemanticReady: indexStatus === 'COMPLETED',
  }
}

export const normalizeReelApiResponse = <T extends Reel>(reel: T): T => {
  const processing = normalizeReelProcessingState(reel)
  const hlsMasterUrl = processing.mediaStatus === 'COMPLETED' ? remoteHlsUrl(reel) : undefined
  const transcriptSegments = reel.transcriptSegments
    ? normalizeTranscriptSegments(reel.transcriptSegments)
    : undefined

  // The feed once served `tags: {}` (a server cache re-encoded [] as {}), and every screen calling
  // tags.map crashed the app. Keep tags a string array whatever the server sends.
  const tags: unknown = reel.tags
  const safeTags = Array.isArray(tags)
    ? tags.filter((tag): tag is string => typeof tag === 'string')
    : []

  return {
    ...reel,
    tags: safeTags,
    status: toLegacyProcessingStatus(processing.mediaStatus),
    mediaStatus: processing.mediaStatus,
    indexStatus: processing.indexStatus,
    hlsMasterUrl,
    streamUrl: hlsMasterUrl ?? '',
    ...(transcriptSegments && transcriptSegments.length > 0 ? { transcriptSegments } : {}),
  } as T
}

export const normalizeReelProcessingStatusResponse = (
  status: ReelProcessingStatusResponse,
): ReelProcessingStatusResponse => {
  const normalized = normalizeReelProcessingState({
    status: status.status ?? 'PENDING',
    mediaStatus: status.mediaStatus,
    indexStatus: status.indexStatus,
    hlsMasterKey: status.hlsMasterKey,
    hlsMasterUrl: status.hlsMasterUrl,
    streamUrl: status.streamUrl ?? '',
  })
  const hlsMasterUrl = normalized.mediaStatus === 'COMPLETED' ? remoteHlsUrl(status) : undefined

  return {
    ...status,
    status: toLegacyProcessingStatus(normalized.mediaStatus),
    mediaStatus: normalized.mediaStatus,
    indexStatus: normalized.indexStatus,
    hlsMasterUrl: hlsMasterUrl ?? '',
    streamUrl: hlsMasterUrl ?? '',
  }
}

export const mergeReelProcessingStatus = <T extends Reel>(
  reel: T,
  status: ReelProcessingStatusResponse,
): T => {
  const normalizedStatus = normalizeReelProcessingStatusResponse(status)
  const processing = normalizeReelProcessingState({
    status: normalizedStatus.status ?? 'PENDING',
    ...(normalizedStatus.mediaStatus ? { mediaStatus: normalizedStatus.mediaStatus } : {}),
    ...(normalizedStatus.indexStatus ? { indexStatus: normalizedStatus.indexStatus } : {}),
    ...(normalizedStatus.hlsMasterKey ? { hlsMasterKey: normalizedStatus.hlsMasterKey } : {}),
    ...(normalizedStatus.hlsMasterUrl ? { hlsMasterUrl: normalizedStatus.hlsMasterUrl } : {}),
    streamUrl: normalizedStatus.streamUrl ?? reel.streamUrl,
  })
  const merged = normalizeReelApiResponse({
    ...reel,
    id: normalizedStatus.reelId || reel.id,
    ...(normalizedStatus.mediaKey ? { mediaKey: normalizedStatus.mediaKey } : {}),
    ...(normalizedStatus.thumbnailKey ? { thumbnailKey: normalizedStatus.thumbnailKey } : {}),
    ...(normalizedStatus.thumbnailUrl ? { thumbnailUrl: normalizedStatus.thumbnailUrl } : {}),
    ...(normalizedStatus.streamUrl ? { streamUrl: normalizedStatus.streamUrl } : {}),
    ...(normalizedStatus.hlsMasterKey ? { hlsMasterKey: normalizedStatus.hlsMasterKey } : {}),
    ...(normalizedStatus.hlsMasterUrl ? { hlsMasterUrl: normalizedStatus.hlsMasterUrl } : {}),
    ...(normalizedStatus.mediaStage ? { mediaStage: normalizedStatus.mediaStage } : {}),
    ...(normalizedStatus.mediaMessage ? { mediaMessage: normalizedStatus.mediaMessage } : {}),
    ...(typeof normalizedStatus.mediaProgress === 'number'
      ? { mediaProgress: normalizedStatus.mediaProgress }
      : {}),
    ...(normalizedStatus.indexStage ? { indexStage: normalizedStatus.indexStage } : {}),
    ...(normalizedStatus.indexMessage ? { indexMessage: normalizedStatus.indexMessage } : {}),
    ...(typeof normalizedStatus.indexProgress === 'number'
      ? { indexProgress: normalizedStatus.indexProgress }
      : {}),
    mediaStatus: processing.mediaStatus,
    indexStatus: processing.indexStatus,
    ...(normalizedStatus.stage
      ? { stage: normalizedStatus.stage, processingStage: normalizedStatus.stage }
      : {}),
    ...(normalizedStatus.message
      ? { message: normalizedStatus.message, processingMessage: normalizedStatus.message }
      : {}),
    ...(typeof normalizedStatus.progress === 'number'
      ? { progress: normalizedStatus.progress, processingProgress: normalizedStatus.progress }
      : {}),
  })

  return merged as T
}

export const isReelPlayable = (reel: Reel) => normalizeReelProcessingState(reel).isPlayable
export const isRemoteReelPlaybackReady = (reel: Reel) => {
  const normalized = normalizeReelProcessingState(reel)
  return normalized.mediaStatus === 'COMPLETED' && Boolean(remoteHlsUrl(reel))
}
export const getReelPlaybackAvailability = (
  reel: Reel,
  localAvailable = false,
): ReelPlaybackAvailability => {
  if (localAvailable) {
    return 'local_available'
  }

  const normalized = normalizeReelProcessingState(reel)
  if (normalized.mediaStatus === 'FAILED') {
    return 'media_failed'
  }

  if (normalized.mediaStatus === 'PENDING') {
    return 'queued'
  }

  if (normalized.mediaStatus === 'PROBING' || normalized.mediaStatus === 'PROCESSING') {
    return 'processing'
  }

  if (normalized.indexStatus === 'PENDING' || normalized.indexStatus === 'PROCESSING') {
    return 'indexing'
  }

  if (normalized.indexStatus === 'FAILED' || normalized.indexStatus === 'DEGRADED') {
    return 'index_failed'
  }

  return normalized.mediaStatus === 'COMPLETED' ? 'completed' : 'remote_ready'
}
export const isReelMediaProcessing = (reel: Reel) => {
  const { mediaStatus } = normalizeReelProcessingState(reel)
  return mediaStatus === 'PENDING' || mediaStatus === 'PROBING' || mediaStatus === 'PROCESSING'
}
export const isReelMediaFailed = (reel: Reel) =>
  normalizeReelProcessingState(reel).mediaStatus === 'FAILED'
export const isReelIndexing = (reel: Reel) => {
  const { indexStatus } = normalizeReelProcessingState(reel)
  return indexStatus === 'PENDING' || indexStatus === 'PROCESSING'
}
export const isReelSemanticReady = (reel: Reel) =>
  normalizeReelProcessingState(reel).isSemanticReady
export const isReelSemanticUnavailable = (reel: Reel) => {
  const { indexStatus } = normalizeReelProcessingState(reel)
  return indexStatus === 'DEGRADED' || indexStatus === 'FAILED'
}
export const isLongVideo = (reel: Reel) => reel.sourceLengthClass === 'LONG'
export const isLandscapeVideo = (reel: Reel) => reel.sourceOrientation === 'LANDSCAPE'
export const shouldOpenDedicatedPlayer = (reel: Reel) => isLongVideo(reel)
