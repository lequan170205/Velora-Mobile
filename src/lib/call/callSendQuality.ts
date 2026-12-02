import {
  SEND_AUDIO_ENCODING,
  SEND_BITRATE_RETRY_DELAY_MS,
  SEND_QUALITY_DEGRADED_PACKET_LOSS_RATE,
  SEND_QUALITY_DEGRADED_ROUND_TRIP_MS,
  SEND_QUALITY_DEGRADE_SAMPLE_COUNT,
  SEND_QUALITY_HEALTHY_PACKET_LOSS_RATE,
  SEND_QUALITY_HEALTHY_ROUND_TRIP_MS,
  SEND_QUALITY_RECOVER_SAMPLE_COUNT,
  SEND_VIDEO_ENCODING,
} from './callConstants'
import { normalizeRtcStatsEntries, pickRtcStat } from './rtcStats'

export type SendQualityLevel = 'normal' | 'weak'

export type SendLinkCounters = { packetsSent: number | null; packetsLost: number | null }

export type SendLinkSample = {
  packetLossRate: number | null
  roundTripTimeMs: number | null
}

export type SendEncoding = {
  maxBitrate: number
  maxFramerate?: number
  scaleResolutionDownBy?: number
}

export type SendProducer = {
  closed?: boolean
  getStats: () => Promise<unknown>
  setRtpEncodingParameters: (encoding: SendEncoding) => Promise<void>
}

const asNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/** What the far end reports about the media this phone sends. */
export const readSendLinkSample = (
  report: unknown,
  previous: SendLinkCounters | null,
): { sample: SendLinkSample; counters: SendLinkCounters } => {
  const entries = normalizeRtcStatsEntries(report)
  const outbound = pickRtcStat(entries, 'outbound-rtp')
  const remote = pickRtcStat(entries, 'remote-inbound-rtp')
  const candidatePair = entries.find(
    (entry) =>
      entry.type === 'candidate-pair' &&
      (entry.selected === true || entry.nominated === true || entry.state === 'succeeded'),
  )
  const counters = {
    packetsSent: asNumber(outbound?.packetsSent),
    packetsLost: asNumber(remote?.packetsLost),
  }

  // Clamped because telemetry rejects a whole batch with an out-of-range rate.
  const fraction = asNumber(remote?.fractionLost)
  let packetLossRate = fraction === null ? null : Math.min(1, Math.max(0, fraction))
  if (
    packetLossRate === null &&
    previous &&
    counters.packetsSent !== null &&
    counters.packetsLost !== null &&
    previous.packetsSent !== null &&
    previous.packetsLost !== null &&
    counters.packetsSent > previous.packetsSent
  ) {
    const lost = Math.max(0, counters.packetsLost - previous.packetsLost)
    packetLossRate = Math.min(1, lost / (counters.packetsSent - previous.packetsSent))
  }

  const roundTripTime =
    asNumber(remote?.roundTripTime) ?? asNumber(candidatePair?.currentRoundTripTime)

  return {
    sample: {
      packetLossRate,
      roundTripTimeMs: roundTripTime === null ? null : roundTripTime * 1000,
    },
    counters,
  }
}

export type SendQualityState = {
  level: SendQualityLevel
  degraded: number
  healthy: number
}

export const initialSendQualityState = (): SendQualityState => ({
  level: 'normal',
  degraded: 0,
  healthy: 0,
})

export const nextSendQualityState = (
  state: SendQualityState,
  { packetLossRate, roundTripTimeMs }: SendLinkSample,
): SendQualityState => {
  const isDegraded =
    (packetLossRate !== null && packetLossRate >= SEND_QUALITY_DEGRADED_PACKET_LOSS_RATE) ||
    (roundTripTimeMs !== null && roundTripTimeMs >= SEND_QUALITY_DEGRADED_ROUND_TRIP_MS)
  const isHealthy =
    packetLossRate !== null &&
    packetLossRate < SEND_QUALITY_HEALTHY_PACKET_LOSS_RATE &&
    (roundTripTimeMs === null || roundTripTimeMs < SEND_QUALITY_HEALTHY_ROUND_TRIP_MS)

  if (isDegraded) {
    const degraded = state.degraded + 1
    return degraded >= SEND_QUALITY_DEGRADE_SAMPLE_COUNT
      ? { level: 'weak', degraded: 0, healthy: 0 }
      : { level: state.level, degraded, healthy: 0 }
  }
  if (isHealthy) {
    const healthy = state.healthy + 1
    return healthy >= SEND_QUALITY_RECOVER_SAMPLE_COUNT
      ? { level: 'normal', degraded: 0, healthy: 0 }
      : { level: state.level, degraded: 0, healthy }
  }
  return { level: state.level, degraded: 0, healthy: 0 }
}

type SendBitrateControllerOptions = {
  getAudioProducer: () => SendProducer | null
  getVideoProducer: () => SendProducer | null
  onApplied: (kind: 'audio' | 'video', level: SendQualityLevel, sample: SendLinkSample) => void
  onFailed: (kind: 'audio' | 'video', error: unknown) => void
  now?: () => number
}

/**
 * Keeps the state for one call. The audio producer is what gets measured: it
 * exists for the whole call and shares its transport with the camera.
 */
export const createSendBitrateController = ({
  getAudioProducer,
  getVideoProducer,
  onApplied,
  onFailed,
  now = Date.now,
}: SendBitrateControllerOptions) => {
  let state = initialSendQualityState()
  let counters: SendLinkCounters | null = null
  let measured: SendProducer | null = null
  let busy = false
  // Keyed by producer, so a camera turned on while the link is weak, or a
  // producer rebuilt after a reconnect, still gets the current level.
  const applied = new WeakMap<SendProducer, SendQualityLevel>()
  const retryAfter = new WeakMap<SendProducer, number>()

  const apply = async (
    kind: 'audio' | 'video',
    producer: SendProducer | null,
    sample: SendLinkSample,
  ) => {
    if (!producer || producer.closed) return
    // A new producer already sends at the normal level.
    if ((applied.get(producer) ?? 'normal') === state.level) return
    if (now() < (retryAfter.get(producer) ?? 0)) return

    const level = state.level
    const encodings = kind === 'audio' ? SEND_AUDIO_ENCODING : SEND_VIDEO_ENCODING
    try {
      await producer.setRtpEncodingParameters({ ...encodings[level] })
      applied.set(producer, level)
      onApplied(kind, level, sample)
    } catch (error) {
      retryAfter.set(producer, now() + SEND_BITRATE_RETRY_DELAY_MS)
      if (!producer.closed) onFailed(kind, error)
    }
  }

  const tick = async () => {
    const audio = getAudioProducer()
    if (busy || !audio || audio.closed) return
    busy = true
    try {
      if (audio !== measured) {
        measured = audio
        counters = null
      }
      const reading = readSendLinkSample(await audio.getStats(), counters)
      counters = reading.counters
      state = nextSendQualityState(state, reading.sample)
      await apply('audio', audio, reading.sample)
      await apply('video', getVideoProducer(), reading.sample)
    } catch {
      // Stats are best effort and must never affect call media.
    } finally {
      busy = false
    }
  }

  return { tick, getLevel: () => state.level }
}
