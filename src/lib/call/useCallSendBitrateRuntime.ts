import { useEffect, useRef } from 'react'

import { SEND_QUALITY_SAMPLE_INTERVAL_MS } from './callConstants'
import { createSendBitrateController } from './callSendQuality'

import type { SendProducer } from './callSendQuality'
import type { CallTelemetrySession } from './callTelemetry'
import type * as MediasoupTypes from 'mediasoup-client/types'

type MutableRef<T> = { current: T }

type CallProducerRef = MutableRef<MediasoupTypes.Producer<Record<string, unknown>> | null>

type CallSendBitrateRuntimeOptions = {
  callId: string | null
  callPhase: string
  audioProducerRef: CallProducerRef
  videoProducerRef: CallProducerRef
  telemetrySessionRef: MutableRef<CallTelemetrySession | null>
}

export const useCallSendBitrateRuntime = ({
  callId,
  callPhase,
  audioProducerRef,
  videoProducerRef,
  telemetrySessionRef,
}: CallSendBitrateRuntimeOptions) => {
  // Outlives the effect: a reconnect leaves and re-enters 'active' within the
  // same call, and the producers may still carry the weak level.
  const controllerRef = useRef<{
    callId: string
    controller: ReturnType<typeof createSendBitrateController>
  } | null>(null)

  useEffect(() => {
    if (callPhase !== 'active' || !callId) return

    if (controllerRef.current?.callId !== callId) {
      controllerRef.current = {
        callId,
        controller: createSendBitrateController({
          getAudioProducer: () => audioProducerRef.current as SendProducer | null,
          getVideoProducer: () => videoProducerRef.current as SendProducer | null,
          onApplied: (kind, level, sample) => {
            telemetrySessionRef.current?.record(`send_${kind}_bitrate_${level}`, {
              outcome: 'succeeded',
              metrics: {
                packetLossRate: sample.packetLossRate,
                roundTripTimeMs: sample.roundTripTimeMs,
              },
            })
          },
          onFailed: (kind, error) => {
            telemetrySessionRef.current?.record(`send_${kind}_bitrate_failed`, {
              outcome: 'failed',
              error,
            })
          },
        }),
      }
    }

    const { controller } = controllerRef.current
    const interval = setInterval(() => {
      void controller.tick()
    }, SEND_QUALITY_SAMPLE_INTERVAL_MS)

    return () => {
      clearInterval(interval)
    }
  }, [audioProducerRef, callId, callPhase, telemetrySessionRef, videoProducerRef])
}
