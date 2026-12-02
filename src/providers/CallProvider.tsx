import { useQueryClient } from '@tanstack/react-query'
import * as Crypto from 'expo-crypto'
import { useRouter } from 'expo-router'
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { mediaDevices } from 'react-native-webrtc'

import {
  ATOMIC_INCOMING_CALL_ACCEPT_ENABLED,
  CALL_JOINED_TIMEOUT_MS,
  CALL_SETUP_CANCELLED_ERROR,
  getOutgoingRingWaitTimeoutMs,
  INCOMING_ACCEPT_ACK_TIMEOUT_MS,
  INCOMING_ACCEPT_MAX_ATTEMPTS,
  INCOMING_ACCEPT_RETRY_DELAY_MS,
  PEER_LEFT_GRACE_MS,
  RECONNECT_RECOVERY_TIMEOUT_MS,
  REMOTE_AUDIO_WAIT_FALLBACK_MS,
  RTC_QUALITY_SAMPLE_INTERVAL_MS,
  SOCKET_DISCONNECT_GRACE_MS,
  SOCKET_RECONNECT_RETRY_MS,
  VIDEO_STATE_MAX_ATTEMPTS,
  VIDEO_STATE_RETRY_DELAY_MAX_MS,
  VIDEO_STATE_RETRY_DELAY_MS,
  VIDEO_STATE_UPDATED_TIMEOUT_MS,
} from '../lib/call/callConstants'
import { safeCallErrorCode, shortCallId } from '../lib/call/callDebug'
import { rememberTerminalCall, type CallLifecycleTerminalState } from '../lib/call/callLifecycle'
import { createCallOutcomeBuffer, type CallOutcomeBuffer } from '../lib/call/callOutcomeBuffer'
import {
  cameraConstraints,
  getAcceptIncomingCallFailureCode,
  getCallEndedMessage,
  getCallRejectedMessage,
  getGroupCallIdentityPatch,
  getGroupInvitationPatch,
  invitationTerminalKey,
  getPeerInfoFromConversation,
  getRemoteSetupFailureReason,
  isBusyPhase,
  isCallSetupCancelledError,
  isTerminalRemoteMediaError,
  toAudioRouteTelemetry,
  toAudioSessionRestoreCode,
  toNativeIncomingCallPayload,
} from '../lib/call/callPolicies'
import {
  clearTimeoutMap,
  clearTimeoutMapEntry,
  clearTimeoutRef,
} from '../lib/call/callRuntimeCleanup'
import {
  clearPrewarmedCallSocketCredentials,
  clearWaitRegistry,
  createCallRequestId,
  createCallSocket,
  emitAndWaitForEvent,
  isCallWaitCancelledError,
  type CallWaitRegistry,
  waitForEventWhere,
} from '../lib/call/callSocket'
import { CallTelemetrySession, flushCallTelemetry } from '../lib/call/callTelemetry'
import {
  deriveRemoteVideoStateFromRegistry,
  boundedRetryDelay,
  isRemoteVideoProducerCurrent,
  reconcileRemoteVideoProducerTombstones,
  shouldApplyRemoteVideoRevision,
} from '../lib/call/callVideoState'
import { groupWinnerAction } from '../lib/call/groupWinnerAction'
import { type RtcQualityCounters, type RtcQualityStreak } from '../lib/call/rtcStats'
import { useCallLocalMediaRuntime } from '../lib/call/useCallLocalMediaRuntime'
import {
  useCallMediaTransportRuntime,
  type RemoteConsumerRetryState,
} from '../lib/call/useCallMediaTransportRuntime'
import { useCallQualityRuntime } from '../lib/call/useCallQualityRuntime'
import { useCallRecoveryRuntime } from '../lib/call/useCallRecoveryRuntime'
import { useCallSendBitrateRuntime } from '../lib/call/useCallSendBitrateRuntime'
import { useCallSocketRuntime } from '../lib/call/useCallSocketRuntime'
import {
  useNativeAudioSessionRuntime,
  type AudioSessionWaiter,
} from '../lib/call/useNativeAudioSessionRuntime'
import { useNativeCallActions } from '../lib/call/useNativeCallActions'
import {
  veloraSystemCalls,
  type AudioSessionActivatedEvent,
  type AudioSessionConfiguredEvent,
  type AudioSessionRestoredEvent,
  type NativeCallPayload,
} from '../lib/systemCalls/veloraSystemCalls'
import { useAuthStore } from '../stores/authStore'
import { useCallStore } from '../stores/callStore'

import type { CallStateResponse } from '../api/call.api'
// VIDEO_CALL_1TO1_PROVIDER_PATCH
import type {
  AudioBitrateProfile,
  CallAnsweredPayload,
  CallRingingPayload,
  CallEndedPayload,
  CallJoinedPayload,
  CallSocketReadyPayload,
  CallRejectedPayload,
  CallSocket,
  CallType,
  CallTypeChangedPayload,
  GroupMicStateChangedPayload,
  GroupCallIdentityChangedPayload,
  GroupInvitationStatePayload,
  IncomingCallPayload,
  IncomingCallAcceptancePayload,
  LocalVideoSyncState,
  NewPeerPayload,
  NewProducerPayload,
  PeerLeftPayload,
  ProducerClosedPayload,
  ProducerClosedAckPayload,
  RemoteVideoState,
  StartCallInput,
  UseCallValue,
  VideoStateChangedPayload,
} from '../types/call.types'
import type { Device as MediasoupDevice } from 'mediasoup-client'
import type * as MediasoupTypes from 'mediasoup-client/types'
import type { MediaStreamTrack, MediaStream } from 'react-native-webrtc'

type CachedMediasoupDevice = {
  device: MediasoupDevice
  rtpCapabilitiesKey: string
}

type PendingLocalVideoProducerClosure = {
  callId: string
  producerId: string
}

type PendingServerEndIntent = {
  callId: string
  accountId: string
  reason?: string
  actionId?: string
  acceptingIncomingCall: boolean
  invitationId?: string
  expiresAtMs: number
}

const SERVER_END_INTENT_TTL_MS = 60_000

const debugCall = (...args: Parameters<typeof console.warn>) => {
  if (__DEV__) {
    console.warn(...args)
  }
}

const CALL_ACCOUNT_CHANGED_ERROR = 'call_account_changed'

const terminalLifecycleStateFor = (
  reason: string,
  options?: { telemetryError?: unknown; telemetryErrorCode?: string },
): CallLifecycleTerminalState => {
  const signal = `${reason} ${options?.telemetryErrorCode ?? ''}`.toLowerCase()

  if (signal.includes('answered_elsewhere')) return 'answered_elsewhere'
  if (signal.includes('cancel')) return 'cancelled'
  if (
    signal.includes('reject') ||
    signal.includes('declin') ||
    signal.includes('busy') ||
    signal.includes('permission_denied')
  ) {
    return 'rejected'
  }
  if (signal.includes('expire') || signal.includes('no_answer') || signal.includes('timeout')) {
    return 'expired'
  }
  if (
    options?.telemetryError ||
    signal.includes('fail') ||
    signal.includes('error') ||
    signal.includes('disconnect') ||
    signal.includes('media_unavailable') ||
    signal.includes('unauthorized') ||
    signal.includes('auth_lost')
  ) {
    return 'failed'
  }

  return 'ended'
}

const CallContext = createContext<UseCallValue>({
  inviteGroupMember: async () => {
    throw new Error('Call provider unavailable')
  },
  startVoiceCall: async () => {},
  joinGroupCall: async () => {},
  startVideoCall: async () => {},
  acceptIncomingCall: async () => {},
  rejectIncomingCall: async () => {},
  endCall: async () => {},
  toggleMute: () => {},
  toggleSpeaker: () => {},
  toggleCamera: async () => {},
  switchCamera: async () => {},
  switchCallType: async () => {},
  recordCallScreenVisible: () => {},
  dismissCallError: () => {},
})

export const useCall = () => useContext(CallContext)

export function CallProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const { isAuthenticated, isLoading, user } = useAuthStore()
  const currentUserId = user?.id ?? null
  const callPhase = useCallStore((state) => state.phase)
  const callId = useCallStore((state) => state.callId)

  const socketRef = useRef<CallSocket | null>(null)
  const waitRegistryRef = useRef<CallWaitRegistry>(new Set())
  const deviceRef = useRef<MediasoupDevice | null>(null)
  const sendTransportRef = useRef<MediasoupTypes.Transport<Record<string, unknown>> | null>(null)
  const recvTransportRef = useRef<MediasoupTypes.Transport<Record<string, unknown>> | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const ringingPreviewStreamRef = useRef<MediaStream | null>(null)
  const remoteStreamRef = useRef<MediaStream | null>(null)
  const audioProducerRef = useRef<MediasoupTypes.Producer<Record<string, unknown>> | null>(null)
  const videoProducerRef = useRef<MediasoupTypes.Producer<Record<string, unknown>> | null>(null)
  const pendingLocalVideoProducerClosuresRef = useRef(
    new Map<string, PendingLocalVideoProducerClosure>(),
  )
  const inFlightLocalVideoProducerClosuresRef = useRef(new Set<string>())
  const localVideoProducerClosurePromisesRef = useRef(new Map<string, Promise<void>>())
  const pendingServerEndIntentsRef = useRef(new Map<string, PendingServerEndIntent>())
  const cachedDeviceRef = useRef<CachedMediasoupDevice | null>(null)
  const consumerMapRef = useRef<Map<string, MediasoupTypes.Consumer<Record<string, unknown>>>>(
    new Map(),
  )
  const connectedTransportIdsRef = useRef<Set<string>>(new Set())
  const queuedRemoteProducerMapRef = useRef<Map<string, NewProducerPayload>>(new Map())
  const handledRemoteProducerIdsRef = useRef<Set<string>>(new Set())
  const remoteVideoEnabledByProducerRef = useRef<Map<string, boolean>>(new Map())
  const remoteVideoRevisionByProducerRef = useRef<Map<string, number>>(new Map())
  // Prevent delayed events from a closed producer from recreating remote
  // video state. Tombstones live until a snapshot/new_producer proves the id
  // is current again.
  const closedRemoteVideoProducerIdsRef = useRef<Set<string>>(new Set())
  const remoteVideoSnapshotReadyRef = useRef(false)
  const localVideoStateRef = useRef<LocalVideoSyncState>({
    desiredEnabled: false,
    confirmedEnabled: false,
    revision: 0,
    pendingActionId: null,
  })
  const consumingProducerIdsRef = useRef<Set<string>>(new Set())
  const retryingProducerIdsRef = useRef<Set<string>>(new Set())
  const remoteConsumerRetryStateRef = useRef<Map<string, RemoteConsumerRetryState>>(new Map())
  const activeCallIdRef = useRef<string | null>(null)
  const terminalCallIdsRef = useRef(new Set<string>())
  const telemetrySessionRef = useRef<CallTelemetrySession | null>(null)
  const rtcQualityCountersRef = useRef<RtcQualityCounters | null>(null)
  const rtcQualityStreakRef = useRef<RtcQualityStreak>({ degraded: 0, healthy: 0 })
  const callScreenTelemetryCallIdsRef = useRef<Set<string>>(new Set())
  const prewarmCredentialOwnerRef = useRef<string | null>(currentUserId)
  const incomingAudioBitrateProfileRef = useRef<AudioBitrateProfile>('normal')
  const incomingAudioBitrateUpdateInFlightRef = useRef(false)
  const incomingAudioBitrateRetryAfterMsRef = useRef(0)
  const audioFlowingRef = useRef(false)
  const audioFlowConfirmationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const callSetupGenerationRef = useRef(0)
  // Monotonic connection epoch used only for correlating safe diagnostics.
  // A reconnect on the same Socket.IO object is still a new generation.
  const socketGenerationRef = useRef(0)
  const incomingAnswerActionRef = useRef<{ callId: string; actionId: string } | null>(null)
  const currentAnswerAction = useCallback((callId: string) => {
    const action = incomingAnswerActionRef.current
    return action?.callId === callId ? { actionId: action.actionId } : {}
  }, [])
  const getGroupAnswerActionId = useCallback(
    (callId: string) => currentAnswerAction(callId).actionId,
    [currentAnswerAction],
  )
  const recordGroupMicProducer = useCallback(
    (payload: NewProducerPayload) => {
      const state = useCallStore.getState()
      if (
        !state.isGroupCall ||
        state.callId !== payload.callId ||
        payload.kind !== 'audio' ||
        payload.userId === currentUserId
      )
        return
      const previous = state.groupMicStates[payload.userId]
      const revision = payload.revision ?? 0
      if (
        previous?.producerId === payload.producerId &&
        (previous.revision > revision ||
          (previous.revision === revision &&
            previous.enabled !== null &&
            (payload.revision === undefined || payload.paused === undefined)))
      )
        return
      useCallStore.getState().patch({
        groupMicStates: {
          ...state.groupMicStates,
          [payload.userId]: {
            producerId: payload.producerId,
            enabled:
              payload.revision === undefined || payload.paused === undefined
                ? null
                : !payload.paused,
            revision,
          },
        },
      })
    },
    [currentUserId],
  )
  const outgoingStartInFlightRef = useRef(false)
  const teardownInProgressRef = useRef(false)
  const callAnsweredRef = useRef(false)
  const routerRtpCapabilitiesRef = useRef<Record<string, unknown> | null>(null)
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const activeAtMsRef = useRef<number | null>(null)
  const remoteAudioFallbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const peerLeftTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const groupInvitationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reconnectRecoveryInFlightRef = useRef(false)
  const controlPlaneRecoveringRef = useRef(false)
  const reconnectModeRef = useRef<'local' | 'peer' | null>(null)
  const nativeActionRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const socketDisconnectGraceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const socketReconnectRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mediaTransportDisconnectTimeoutsRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  )
  const mediaTransportStateHandlerRef = useRef<
    ((payload: { callId: string; transportId: string; state: string }) => void) | null
  >(null)
  const processingNativeActionIdsRef = useRef(new Set<string>())
  const completedNativeActionIdsRef = useRef(new Set<string>())
  const audioSessionWaitersRef = useRef(new Map<string, AudioSessionWaiter>())
  const acceptingIncomingCallIdRef = useRef<string | null>(null)
  const authRestorePromiseRef = useRef<Promise<void> | null>(null)
  const socketConnectPromiseRef = useRef<Promise<CallSocket> | null>(null)
  const callSocketPromisesRef = useRef(new Map<string, Promise<CallSocket>>())
  const callSocketAuthenticatedRef = useRef(false)
  const cameraPausedByBackgroundRef = useRef(false)
  const lastAppStateRef = useRef(AppState.currentState)

  const clearNativeActionRetryTimeout = useCallback(() => {
    clearTimeoutRef(nativeActionRetryTimeoutRef)
  }, [])

  const clearSocketDisconnectGraceTimeout = useCallback(() => {
    clearTimeoutRef(socketDisconnectGraceTimeoutRef)
    clearTimeoutRef(socketReconnectRetryTimeoutRef)
  }, [])

  const clearMediaTransportDisconnectTimeout = useCallback((transportId: string) => {
    clearTimeoutMapEntry(mediaTransportDisconnectTimeoutsRef.current, transportId)
  }, [])

  const clearMediaTransportDisconnectTimeouts = useCallback(() => {
    clearTimeoutMap(mediaTransportDisconnectTimeoutsRef.current)
  }, [])

  const clearRemoteConsumerRetryState = useCallback(() => {
    for (const retry of remoteConsumerRetryStateRef.current.values()) {
      clearTimeout(retry.timeoutId)
    }
    remoteConsumerRetryStateRef.current.clear()
    retryingProducerIdsRef.current.clear()
  }, [])

  const beginCallSetup = useCallback(() => {
    clearRemoteConsumerRetryState()
    callSetupGenerationRef.current += 1
    return callSetupGenerationRef.current
  }, [clearRemoteConsumerRetryState])

  const invalidateCallSetup = useCallback(() => {
    clearRemoteConsumerRetryState()
    callSetupGenerationRef.current += 1
  }, [clearRemoteConsumerRetryState])

  const isCallSetupCurrent = useCallback((setupToken: number, expectedCallId: string) => {
    const currentCallId = activeCallIdRef.current ?? useCallStore.getState().callId

    return (
      setupToken === callSetupGenerationRef.current &&
      currentCallId === expectedCallId &&
      useCallStore.getState().callId === expectedCallId
    )
  }, [])

  const assertCallSetupCurrent = useCallback(
    (setupToken: number, expectedCallId: string) => {
      if (!isCallSetupCurrent(setupToken, expectedCallId)) {
        throw new Error(CALL_SETUP_CANCELLED_ERROR)
      }
    },
    [isCallSetupCurrent],
  )

  const isCurrentCallAccount = useCallback(() => {
    const auth = useAuthStore.getState()

    return Boolean(currentUserId && auth.isAuthenticated && auth.user?.id === currentUserId)
  }, [currentUserId])

  const {
    waitForConfiguredAudioSession,
    cancelAudioSessionWait,
    cancelAllAudioSessionWaits,
    enableDefaultVideoSpeaker,
    toggleSpeaker,
  } = useNativeAudioSessionRuntime({
    audioSessionWaitersRef,
    telemetrySessionRef,
    assertCallSetupCurrent,
    isCallSetupCurrent,
  })

  const getCurrentCallId = useCallback(
    () => activeCallIdRef.current ?? useCallStore.getState().callId,
    [],
  )

  const isCurrentCall = useCallback(
    (payloadCallId: string) => payloadCallId === getCurrentCallId(),
    [getCurrentCallId],
  )

  const stopTimer = useCallback((options?: { resetDuration?: boolean }) => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current)
      timerIntervalRef.current = null
    }

    activeAtMsRef.current = null
    if (options?.resetDuration !== false) {
      useCallStore.getState().setDurationSec(0)
    }
  }, [])

  const startTimer = useCallback(
    (initialDurationSec = 0) => {
      stopTimer()
      activeAtMsRef.current = Date.now() - initialDurationSec * 1000
      useCallStore.getState().setDurationSec(initialDurationSec)

      timerIntervalRef.current = setInterval(() => {
        const startedAtMs = activeAtMsRef.current
        if (!startedAtMs) {
          return
        }

        useCallStore
          .getState()
          .setDurationSec(Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)))
      }, 1000)
    },
    [stopTimer],
  )

  const clearRemoteAudioFallback = useCallback(() => {
    clearTimeoutRef(remoteAudioFallbackTimeoutRef)
  }, [])

  const clearAudioFlowConfirmation = useCallback(() => {
    clearTimeoutRef(audioFlowConfirmationTimeoutRef)
  }, [])

  const { scheduleRtcStatsLog, sampleRtcQuality, confirmAudioFlow } = useCallQualityRuntime({
    socketRef,
    recvTransportRef,
    connectedTransportIdsRef,
    waitRegistryRef,
    telemetrySessionRef,
    consumerMapRef,
    rtcQualityCountersRef,
    rtcQualityStreakRef,
    incomingAudioBitrateProfileRef,
    incomingAudioBitrateUpdateInFlightRef,
    incomingAudioBitrateRetryAfterMsRef,
    audioFlowingRef,
    audioFlowConfirmationTimeoutRef,
    activeCallIdRef,
    clearAudioFlowConfirmation,
  })

  const clearPeerLeftFallback = useCallback(() => {
    clearTimeoutRef(peerLeftTimeoutRef)
  }, [])

  const clearGroupInvitationTimeout = useCallback(() => {
    clearTimeoutRef(groupInvitationTimeoutRef)
  }, [])

  const clearReconnectTimeout = useCallback(() => {
    clearTimeoutRef(reconnectTimeoutRef)
  }, [])

  const armRemoteAudioFallback = useCallback(() => {
    clearRemoteAudioFallback()
    remoteAudioFallbackTimeoutRef.current = setTimeout(() => {
      const state = useCallStore.getState()
      if (state.phase === 'active' && state.remoteAudioState !== 'connected') {
        useCallStore.getState().patch({ remoteAudioState: 'waiting' })
      }
    }, REMOTE_AUDIO_WAIT_FALLBACK_MS)
  }, [clearRemoteAudioFallback])

  const presentError = useCallback((message: string) => {
    useCallStore.getState().patch({ error: message })
  }, [])

  const flushPendingLocalVideoProducerClosures = useCallback((): Promise<void> => {
    const socket = socketRef.current
    if (!socket?.connected) return Promise.resolve()

    const tasks: Promise<void>[] = []

    for (const [key, entry] of pendingLocalVideoProducerClosuresRef.current) {
      const existingTask = localVideoProducerClosurePromisesRef.current.get(key)
      if (existingTask) {
        tasks.push(existingTask)
        continue
      }
      if (inFlightLocalVideoProducerClosuresRef.current.has(key)) continue
      // Remove before emitting so repeated reconnect/render callbacks cannot
      // issue duplicate cleanup commands. A disconnected socket puts the
      // entry back for the next authenticated socket generation.
      pendingLocalVideoProducerClosuresRef.current.delete(key)
      inFlightLocalVideoProducerClosuresRef.current.add(key)
      const task = (async () => {
        for (let attempt = 0; attempt < VIDEO_STATE_MAX_ATTEMPTS; attempt += 1) {
          if (!socket.connected || teardownInProgressRef.current) {
            if (!socket.connected) {
              pendingLocalVideoProducerClosuresRef.current.set(key, entry)
            }
            return
          }

          const requestId = createCallRequestId('close_producer')
          try {
            await emitAndWaitForEvent<'close_producer', 'producer_closed_ack'>(
              socket,
              'close_producer',
              {
                callId: entry.callId,
                producerId: entry.producerId,
                kind: 'video',
                requestId,
              },
              {
                event: 'producer_closed_ack',
                timeoutMs: VIDEO_STATE_UPDATED_TIMEOUT_MS,
                registry: waitRegistryRef.current,
                requestId,
                filter: (payload: ProducerClosedAckPayload) =>
                  payload.callId === entry.callId &&
                  payload.producerId === entry.producerId &&
                  payload.kind === 'video' &&
                  payload.requestId === requestId,
              },
            )
            pendingLocalVideoProducerClosuresRef.current.delete(key)
            return
          } catch (error) {
            if (isTerminalRemoteMediaError(error) || !socket.connected) {
              if (!socket.connected) {
                pendingLocalVideoProducerClosuresRef.current.set(key, entry)
              }
              return
            }
            if (teardownInProgressRef.current) return
            if (attempt === VIDEO_STATE_MAX_ATTEMPTS - 1) {
              // Keep a transiently failed cleanup queued. A later authenticated
              // socket generation must get another chance before a new local
              // producer is allowed to use the same call/kind slot.
              pendingLocalVideoProducerClosuresRef.current.set(key, entry)
              debugCall(
                '[Call] local_video_producer_close_failed',
                JSON.stringify({
                  callId: shortCallId(entry.callId),
                  producerId: shortCallId(entry.producerId),
                  socketGeneration: socketGenerationRef.current,
                  errorCode: safeCallErrorCode(error),
                  attempt: attempt + 1,
                }),
              )
              return
            }
            await new Promise<void>((resolve) =>
              setTimeout(
                resolve,
                boundedRetryDelay(
                  attempt,
                  VIDEO_STATE_RETRY_DELAY_MS,
                  VIDEO_STATE_RETRY_DELAY_MAX_MS,
                ),
              ),
            )
          }
        }
      })()
      localVideoProducerClosurePromisesRef.current.set(key, task)
      task.then(
        () => {
          inFlightLocalVideoProducerClosuresRef.current.delete(key)
          if (localVideoProducerClosurePromisesRef.current.get(key) === task) {
            localVideoProducerClosurePromisesRef.current.delete(key)
          }
        },
        () => {
          inFlightLocalVideoProducerClosuresRef.current.delete(key)
          if (localVideoProducerClosurePromisesRef.current.get(key) === task) {
            localVideoProducerClosurePromisesRef.current.delete(key)
          }
        },
      )
      tasks.push(task)
    }

    return Promise.all(tasks).then(() => undefined)
  }, [
    inFlightLocalVideoProducerClosuresRef,
    localVideoProducerClosurePromisesRef,
    pendingLocalVideoProducerClosuresRef,
    socketGenerationRef,
    socketRef,
    teardownInProgressRef,
    waitRegistryRef,
  ])

  const waitForLocalVideoProducerClosures = useCallback(
    async (callId: string): Promise<boolean> => {
      await flushPendingLocalVideoProducerClosures()
      const prefix = `${callId}:`
      const tasks = [...localVideoProducerClosurePromisesRef.current.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([, task]) => task)
      if (tasks.length > 0) {
        await Promise.allSettled(tasks)
      }
      return ![...pendingLocalVideoProducerClosuresRef.current.keys()].some((key) =>
        key.startsWith(prefix),
      )
    },
    [flushPendingLocalVideoProducerClosures, localVideoProducerClosurePromisesRef],
  )

  const requestCloseLocalVideoProducer = useCallback(
    (callId: string, producerId: string): Promise<void> => {
      const key = `${callId}:${producerId}`
      pendingLocalVideoProducerClosuresRef.current.set(key, { callId, producerId })
      void flushPendingLocalVideoProducerClosures()
      return localVideoProducerClosurePromisesRef.current.get(key) ?? Promise.resolve()
    },
    [
      flushPendingLocalVideoProducerClosures,
      localVideoProducerClosurePromisesRef,
      pendingLocalVideoProducerClosuresRef,
    ],
  )

  const requestCloseRemoteConsumer = useCallback((callId: string, consumerId: string) => {
    const socket = socketRef.current
    if (!socket?.connected || !callSocketAuthenticatedRef.current) return

    socket.emit('close_consumer', {
      callId,
      consumerId,
      requestId: createCallRequestId('close-consumer'),
    })
  }, [])

  const flushPendingServerEndIntents = useCallback((socket: CallSocket | null) => {
    if (!socket?.connected || !callSocketAuthenticatedRef.current) return

    const accountId = useAuthStore.getState().user?.id
    if (!accountId) return

    const now = Date.now()
    for (const [callId, intent] of pendingServerEndIntentsRef.current) {
      if (intent.expiresAtMs <= now || intent.accountId !== accountId) {
        pendingServerEndIntentsRef.current.delete(callId)
        continue
      }

      if (intent.acceptingIncomingCall) {
        socket.emit('reject_call', {
          callId,
          reason: intent.reason ?? 'cancelled',
          ...(intent.invitationId ? { invitationId: intent.invitationId } : {}),
        })
      }
      socket.emit('leave_call', {
        callId,
        ...(intent.reason ? { reason: intent.reason } : {}),
        ...(intent.actionId ? { actionId: intent.actionId } : {}),
      })

      // A guest leave confirms with call_left; host/1:1 end confirms with
      // call_ended. Retry only while the matching intent remains pending.
    }
  }, [])

  const resetRuntimeRefs = useCallback(
    (options?: { preserveActiveCall?: boolean }) => {
      clearAudioFlowConfirmation()
      clearRemoteAudioFallback()
      clearPeerLeftFallback()
      clearGroupInvitationTimeout()
      clearReconnectTimeout()
      clearMediaTransportDisconnectTimeouts()
      clearWaitRegistry(waitRegistryRef.current)
      connectedTransportIdsRef.current.clear()
      if (options?.preserveActiveCall) {
        reconcileRemoteVideoProducerTombstones(
          closedRemoteVideoProducerIdsRef.current,
          [
            ...remoteVideoEnabledByProducerRef.current.keys(),
            ...[...consumerMapRef.current.values()]
              .filter((consumer) => consumer.kind === 'video')
              .map((consumer) => consumer.producerId),
          ],
          new Set(),
        )
      } else {
        closedRemoteVideoProducerIdsRef.current.clear()
      }
      queuedRemoteProducerMapRef.current.clear()
      handledRemoteProducerIdsRef.current.clear()
      remoteVideoEnabledByProducerRef.current.clear()
      remoteVideoRevisionByProducerRef.current.clear()
      remoteVideoSnapshotReadyRef.current = false
      if (!options?.preserveActiveCall) {
        localVideoStateRef.current = {
          desiredEnabled: false,
          confirmedEnabled: false,
          revision: 0,
          pendingActionId: null,
        }
        pendingLocalVideoProducerClosuresRef.current.clear()
        inFlightLocalVideoProducerClosuresRef.current.clear()
        localVideoProducerClosurePromisesRef.current.clear()
      }
      consumingProducerIdsRef.current.clear()
      clearRemoteConsumerRetryState()
      audioFlowingRef.current = false
      rtcQualityCountersRef.current = null
      rtcQualityStreakRef.current = { degraded: 0, healthy: 0 }
      incomingAudioBitrateProfileRef.current = 'normal'
      incomingAudioBitrateUpdateInFlightRef.current = false
      incomingAudioBitrateRetryAfterMsRef.current = 0
      consumerMapRef.current.clear()
      deviceRef.current = null
      sendTransportRef.current = null
      recvTransportRef.current = null
      localStreamRef.current = null
      ringingPreviewStreamRef.current = null
      remoteStreamRef.current = null
      audioProducerRef.current = null
      videoProducerRef.current = null
      cameraPausedByBackgroundRef.current = false
      routerRtpCapabilitiesRef.current = null
      reconnectRecoveryInFlightRef.current = false
      controlPlaneRecoveringRef.current = false
      reconnectModeRef.current = null

      if (!options?.preserveActiveCall) {
        activeCallIdRef.current = null
        callAnsweredRef.current = false
        incomingAnswerActionRef.current = null
      }
    },
    [
      clearAudioFlowConfirmation,
      clearGroupInvitationTimeout,
      clearMediaTransportDisconnectTimeouts,
      clearPeerLeftFallback,
      clearReconnectTimeout,
      clearRemoteAudioFallback,
      clearRemoteConsumerRetryState,
      localVideoProducerClosurePromisesRef,
    ],
  )

  const disposeMediaRuntime = useCallback(
    (options?: { preserveActiveCall?: boolean }) => {
      const currentConsumers = [...consumerMapRef.current.values()]
      const currentAudioProducer = audioProducerRef.current
      const currentVideoProducer = videoProducerRef.current
      const currentPreviewStream = ringingPreviewStreamRef.current
      const currentSendTransport = sendTransportRef.current
      const currentRecvTransport = recvTransportRef.current
      const localStream = localStreamRef.current
      const remoteStream = remoteStreamRef.current

      if (currentVideoProducer) {
        const endingCallId = activeCallIdRef.current ?? useCallStore.getState().callId
        if (endingCallId) {
          requestCloseLocalVideoProducer(endingCallId, currentVideoProducer.id)
        }
      }

      currentConsumers.forEach((consumer) => {
        try {
          consumer.close()
        } catch {
          console.warn('[Call] Failed to close consumer during teardown')
        }
      })

      for (const producer of [currentAudioProducer, currentVideoProducer]) {
        if (!producer) continue
        try {
          producer.close()
        } catch {
          console.warn('[Call] Failed to close producer during teardown')
        }
      }

      if (currentSendTransport) {
        try {
          currentSendTransport.close()
        } catch {
          console.warn('[Call] Failed to close send transport during teardown')
        }
      }

      if (currentRecvTransport) {
        try {
          currentRecvTransport.close()
        } catch {
          console.warn('[Call] Failed to close recv transport during teardown')
        }
      }

      localStream?.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          console.warn('[Call] Failed to stop local track during teardown')
        }
      })
      currentPreviewStream?.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          console.warn('[Call] Failed to stop camera preview during teardown')
        }
      })

      remoteStream?.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          console.warn('[Call] Failed to stop remote track during teardown')
        }
      })

      resetRuntimeRefs(options)
    },
    [requestCloseLocalVideoProducer, resetRuntimeRefs],
  )

  const resetRemoteConsumerRuntime = useCallback(() => {
    const currentConsumers = [...consumerMapRef.current.values()]
    const remoteStream = remoteStreamRef.current
    const callId = activeCallIdRef.current ?? useCallStore.getState().callId

    // Recovery intentionally discards media consumers. Remember every video
    // producer that was present before the discard so a delayed event from
    // the old generation cannot repopulate the registry while rejoin is in
    // flight. The authoritative rejoin snapshot/new_producer handler clears
    // tombstones for producers that are current again.
    reconcileRemoteVideoProducerTombstones(
      closedRemoteVideoProducerIdsRef.current,
      [
        ...remoteVideoEnabledByProducerRef.current.keys(),
        ...currentConsumers
          .filter((consumer) => consumer.kind === 'video')
          .map((consumer) => consumer.producerId),
      ],
      new Set(),
    )

    currentConsumers.forEach((consumer) => {
      if (callId) {
        requestCloseRemoteConsumer(callId, consumer.id)
      }
      try {
        consumer.close()
      } catch {
        console.warn('[Call] Failed to close remote consumer during peer reconnect cleanup')
      }
    })

    remoteStream?.getTracks().forEach((track) => {
      try {
        track.stop()
      } catch {
        console.warn('[Call] Failed to stop remote track during peer reconnect cleanup')
      }
    })

    consumerMapRef.current.clear()
    handledRemoteProducerIdsRef.current.clear()
    consumingProducerIdsRef.current.clear()
    clearRemoteConsumerRetryState()
    queuedRemoteProducerMapRef.current.clear()
    remoteVideoEnabledByProducerRef.current.clear()
    remoteVideoRevisionByProducerRef.current.clear()
    remoteVideoSnapshotReadyRef.current = false
    remoteStreamRef.current = null
    useCallStore.getState().patch({
      remoteStreamUrl: null,
      remoteAudioState: 'waiting',
      remoteVideoState: useCallStore.getState().callType === 'VIDEO' ? 'waiting' : 'idle',
    })
  }, [clearRemoteConsumerRetryState, requestCloseRemoteConsumer])

  const pruneStaleGroupConsumers = useCallback(
    (activeProducerIds: Set<string>) => {
      const callId = activeCallIdRef.current
      const remoteStream = remoteStreamRef.current
      let removed = false
      for (const [consumerId, consumer] of consumerMapRef.current) {
        if (
          activeProducerIds.has(consumer.producerId) &&
          !consumer.closed &&
          consumer.track.readyState !== 'ended'
        )
          continue
        if (callId) requestCloseRemoteConsumer(callId, consumerId)
        try {
          remoteStream?.removeTrack(consumer.track as unknown as MediaStreamTrack)
        } catch {
          // The track may already have been detached by a concurrent close.
        }
        try {
          consumer.close()
        } catch {
          // The native consumer may already be closed after the socket gap.
        }
        consumerMapRef.current.delete(consumerId)
        removed = true
      }
      const liveConsumerProducerIds = new Set(
        [...consumerMapRef.current.values()].map((consumer) => consumer.producerId),
      )
      for (const producerId of handledRemoteProducerIdsRef.current) {
        if (!liveConsumerProducerIds.has(producerId))
          handledRemoteProducerIdsRef.current.delete(producerId)
      }
      for (const producerId of queuedRemoteProducerMapRef.current.keys()) {
        if (!activeProducerIds.has(producerId))
          queuedRemoteProducerMapRef.current.delete(producerId)
      }
      if (removed) {
        useCallStore.getState().patch({
          remoteStreamUrl: remoteStream?.toURL() ?? null,
          remoteAudioState: [...consumerMapRef.current.values()].some(
            (consumer) => consumer.kind === 'audio',
          )
            ? 'connected'
            : 'waiting',
        })
      }
    },
    [requestCloseRemoteConsumer],
  )

  const deriveRemoteVideoState = useCallback((): RemoteVideoState => {
    const state = useCallStore.getState()
    if (state.callType !== 'VIDEO') return 'idle'
    if (!remoteVideoSnapshotReadyRef.current) return 'waiting'

    return deriveRemoteVideoStateFromRegistry({
      callType: state.callType,
      snapshotReady: remoteVideoSnapshotReadyRef.current,
      registry: [...remoteVideoEnabledByProducerRef.current.entries()].map(
        ([producerId, enabled]) => ({
          enabled,
          revision: remoteVideoRevisionByProducerRef.current.get(producerId) ?? 0,
          consumerReady: [...consumerMapRef.current.values()].some(
            (consumer) =>
              consumer.kind === 'video' && consumer.producerId === producerId && !consumer.closed,
          ),
          closed: false,
        }),
      ),
    })
  }, [])

  const markRemoteVideoSnapshotReady = useCallback(
    (ready: boolean) => {
      remoteVideoSnapshotReadyRef.current = ready
      if (useCallStore.getState().callType === 'VIDEO') {
        useCallStore.getState().patch({ remoteVideoState: deriveRemoteVideoState() })
      }
    },
    [deriveRemoteVideoState],
  )

  const reconcileRemoteVideoSnapshot = useCallback(
    (activeProducerIds: Set<string>) => {
      const remoteStream = remoteStreamRef.current
      reconcileRemoteVideoProducerTombstones(
        closedRemoteVideoProducerIdsRef.current,
        [
          ...remoteVideoEnabledByProducerRef.current.keys(),
          ...[...consumerMapRef.current.values()]
            .filter((consumer) => consumer.kind === 'video')
            .map((consumer) => consumer.producerId),
          ...[...queuedRemoteProducerMapRef.current.entries()]
            .filter(([, payload]) => payload.kind === 'video')
            .map(([producerId]) => producerId),
        ],
        activeProducerIds,
      )
      for (const [consumerId, consumer] of consumerMapRef.current.entries()) {
        if (consumer.kind !== 'video' || activeProducerIds.has(consumer.producerId)) continue
        try {
          remoteStream?.removeTrack(consumer.track as unknown as MediaStreamTrack)
        } catch {
          // Best-effort media cleanup; the native resource may already be closed.
        }
        try {
          consumer.close()
        } catch {
          // Best-effort media cleanup; the native resource may already be closed.
        }
        consumerMapRef.current.delete(consumerId)
        handledRemoteProducerIdsRef.current.delete(consumer.producerId)
      }
      for (const producerId of remoteVideoEnabledByProducerRef.current.keys()) {
        if (!activeProducerIds.has(producerId)) {
          remoteVideoEnabledByProducerRef.current.delete(producerId)
          remoteVideoRevisionByProducerRef.current.delete(producerId)
        }
      }
      for (const [producerId, payload] of queuedRemoteProducerMapRef.current) {
        if (payload.kind === 'video' && !activeProducerIds.has(producerId)) {
          queuedRemoteProducerMapRef.current.delete(producerId)
        }
      }
      for (const producerId of activeProducerIds) {
        for (const [consumerId, consumer] of consumerMapRef.current.entries()) {
          if (consumer.kind === 'video' && consumer.producerId === producerId && consumer.closed) {
            consumerMapRef.current.delete(consumerId)
          }
        }
        const liveConsumer = [...consumerMapRef.current.values()].some(
          (consumer) =>
            consumer.kind === 'video' && consumer.producerId === producerId && !consumer.closed,
        )
        if (!liveConsumer) handledRemoteProducerIdsRef.current.delete(producerId)
      }
      useCallStore.getState().patch({
        remoteStreamUrl: remoteStream?.toURL() ?? null,
        remoteVideoState: deriveRemoteVideoState(),
      })
    },
    [deriveRemoteVideoState],
  )

  const teardownOnce = useCallback(
    async (
      reason: string,
      options?: {
        errorMessage?: string | null
        telemetryError?: unknown
        telemetryErrorCode?: string
      },
    ) => {
      if (teardownInProgressRef.current) {
        return
      }

      teardownInProgressRef.current = true
      invalidateCallSetup()
      clearGroupInvitationTimeout()
      clearSocketDisconnectGraceTimeout()
      const endingCallId = activeCallIdRef.current ?? useCallStore.getState().callId
      if (endingCallId && currentUserId && useCallStore.getState().isGroupCall) {
        void groupWinnerAction.clear(currentUserId, endingCallId).catch(() => undefined)
      }
      debugCall(
        '[Call] teardown_requested',
        JSON.stringify({
          callId: shortCallId(endingCallId),
          source: reason,
          reason: options?.telemetryErrorCode ?? reason,
          socketGeneration: socketGenerationRef.current,
        }),
      )
      telemetrySessionRef.current?.record('teardown_requested', {
        outcome: 'started',
        ...(options?.telemetryErrorCode ? { errorCode: options.telemetryErrorCode } : {}),
      })
      const terminalLifecycleState = terminalLifecycleStateFor(reason, options)
      telemetrySessionRef.current?.recordLifecycle(terminalLifecycleState, {
        eventType: 'terminal',
        outcome: terminalLifecycleState === 'failed' ? 'failed' : 'ended',
        ...(options?.telemetryErrorCode ? { errorCode: options.telemetryErrorCode } : {}),
      })
      telemetrySessionRef.current?.terminal(
        reason,
        options?.telemetryError ??
          (options?.errorMessage ? new Error(options.errorMessage) : undefined),
        options?.telemetryErrorCode,
      )
      telemetrySessionRef.current = null
      rtcQualityCountersRef.current = null
      if (acceptingIncomingCallIdRef.current === endingCallId) {
        acceptingIncomingCallIdRef.current = null
      }
      if (incomingAnswerActionRef.current?.callId === endingCallId) {
        incomingAnswerActionRef.current = null
      }
      if (endingCallId) {
        cancelAudioSessionWait(endingCallId)
        callScreenTelemetryCallIdsRef.current.delete(endingCallId)
      }
      stopTimer()
      if (endingCallId) {
        if (terminalLifecycleState === 'failed') {
          void veloraSystemCalls.reportCallFailed(endingCallId)
        } else {
          void veloraSystemCalls.endCall(endingCallId)
        }
      }
      disposeMediaRuntime()
      useCallStore.getState().reset()

      if (options?.errorMessage) {
        useCallStore.getState().patch({ error: options.errorMessage })
      }

      teardownInProgressRef.current = false
      debugCall(`[Call] Teardown completed (${reason})`)
    },
    [
      cancelAudioSessionWait,
      callScreenTelemetryCallIdsRef,
      clearGroupInvitationTimeout,
      clearSocketDisconnectGraceTimeout,
      currentUserId,
      disposeMediaRuntime,
      invalidateCallSetup,
      stopTimer,
    ],
  )

  const teardownRecoveryFailure = useCallback(
    async (reason: string) => {
      const socket = socketRef.current
      const callId = activeCallIdRef.current ?? useCallStore.getState().callId

      if (socket?.connected && callId) {
        socket.emit('leave_call', {
          callId,
          reason: 'disconnected',
          ...currentAnswerAction(callId),
        })
      }

      await teardownOnce(reason, {
        errorMessage: 'Call connection was lost',
      })
    },
    [currentAnswerAction, teardownOnce],
  )

  const leaveCallFromLifecycle = useCallback(
    async (reason: string) => {
      const state = useCallStore.getState()
      if (!['active', 'reconnecting'].includes(state.phase) || !state.callId) {
        return
      }

      const socket = socketRef.current
      if (socket?.connected) {
        socket.emit('leave_call', {
          callId: state.callId,
          reason,
          ...currentAnswerAction(state.callId),
        })
      }

      await teardownOnce(`lifecycle_${reason}`)
    },
    [currentAnswerAction, teardownOnce],
  )

  const armReconnectTimeout = useCallback(
    (reason: string, timeoutMs = RECONNECT_RECOVERY_TIMEOUT_MS) => {
      clearReconnectTimeout()
      reconnectTimeoutRef.current = setTimeout(() => {
        void teardownRecoveryFailure(reason)
      }, timeoutMs)
    },
    [clearReconnectTimeout, teardownRecoveryFailure],
  )

  const {
    ensureMicPermission,
    ensureCameraPermission,
    stopRingingPreview,
    emitLocalVideoState,
    deactivateLocalVideo,
    activateLocalVideo,
    clearRemoteVideoRuntime,
    toggleMute,
    synchronizeLocalGroupMicState,
    toggleCamera,
    switchCamera,
    synchronizeLocalVideoState,
  } = useCallLocalMediaRuntime({
    socketRef,
    socketGenerationRef,
    waitRegistryRef,
    deviceRef,
    sendTransportRef,
    localStreamRef,
    ringingPreviewStreamRef,
    remoteStreamRef,
    audioProducerRef,
    videoProducerRef,
    getGroupAnswerActionId,
    localVideoStateRef,
    consumerMapRef,
    handledRemoteProducerIdsRef,
    queuedRemoteProducerMapRef,
    remoteVideoEnabledByProducerRef,
    remoteVideoRevisionByProducerRef,
    remoteVideoSnapshotReadyRef,
    cameraPausedByBackgroundRef,
    callSetupGenerationRef,
    isCallSetupCurrent,
    closeLocalVideoProducer: requestCloseLocalVideoProducer,
    waitForLocalVideoProducerClosures,
    presentError,
  })

  const handleTerminalCall = useCallback(
    (payload: CallEndedPayload, source: 'live' | 'socket_ready_replay') => {
      const state = useCallStore.getState()
      if (
        payload.invitationId &&
        state.callId === payload.callId &&
        state.groupInvitationId &&
        state.groupInvitationId !== payload.invitationId
      )
        return
      rememberTerminalCall(
        terminalCallIdsRef.current,
        payload.invitationId
          ? invitationTerminalKey(payload.callId, payload.invitationId)
          : payload.callId,
      )
      // A PushKit cold launch can have a native CallKit call even while the JS call store
      // is still idle. Always end the native system call by callId before checking JS state.
      veloraSystemCalls.dismissIncomingCall(
        payload.callId,
        payload.invitationId ?? payload.groupInvitationIds?.[currentUserId ?? ''],
      )
      pendingServerEndIntentsRef.current.delete(payload.callId)

      if (!isCurrentCall(payload.callId)) {
        debugCall(
          '[Call] terminal_call_dismissed_without_js_state',
          JSON.stringify({
            callId: shortCallId(payload.callId),
            reason: payload.reason,
            source,
            socketGeneration: socketGenerationRef.current,
          }),
        )
        return
      }

      clearPeerLeftFallback()
      void teardownOnce(source === 'live' ? 'call_ended' : 'call_ended_replayed', {
        errorMessage: getCallEndedMessage(payload, state),
        telemetryErrorCode: payload.reason,
      })
    },
    [clearPeerLeftFallback, currentUserId, isCurrentCall, socketGenerationRef, teardownOnce],
  )

  const { ensureCallSocketConnected, ensureSocketConnected, restorePreActiveCallMembership } =
    useCallSocketRuntime({
      socketRef,
      socketGenerationRef,
      waitRegistryRef,
      activeCallIdRef,
      telemetrySessionRef,
      acceptingIncomingCallIdRef,
      incomingAnswerActionRef,
      authRestorePromiseRef,
      socketConnectPromiseRef,
      callSocketPromisesRef,
      callSocketAuthenticatedRef,
      handleTerminalCall,
    })

  const { consumeRemoteProducer, postAnswerSetup } = useCallMediaTransportRuntime({
    currentUserId,
    socketRef,
    socketGenerationRef,
    waitRegistryRef,
    deviceRef,
    sendTransportRef,
    recvTransportRef,
    localStreamRef,
    remoteStreamRef,
    audioProducerRef,
    recordGroupMicProducer,
    cachedDeviceRef,
    consumerMapRef,
    connectedTransportIdsRef,
    queuedRemoteProducerMapRef,
    handledRemoteProducerIdsRef,
    remoteVideoEnabledByProducerRef,
    remoteVideoRevisionByProducerRef,
    closedRemoteVideoProducerIdsRef,
    remoteVideoSnapshotReadyRef,
    deriveRemoteVideoState,
    markRemoteVideoSnapshotReady,
    reconcileRemoteVideoSnapshot,
    consumingProducerIdsRef,
    retryingProducerIdsRef,
    remoteConsumerRetryStateRef,
    routerRtpCapabilitiesRef,
    reconnectModeRef,
    cameraPausedByBackgroundRef,
    telemetrySessionRef,
    callAnsweredRef,
    callSetupGenerationRef,
    mediaTransportStateHandlerRef,
    getCurrentCallId,
    assertCallSetupCurrent,
    isCallSetupCurrent,
    closeRemoteConsumer: requestCloseRemoteConsumer,
    clearReconnectTimeout,
    clearRemoteAudioFallback,
    confirmAudioFlow,
    scheduleRtcStatsLog,
    startTimer,
    teardownOnce,
    stopRingingPreview,
    armRemoteAudioFallback,
    ensureLocalVideoProducer: activateLocalVideo,
  })

  const {
    recoverActiveCall,
    beginReconnectRecovery,
    handleMediaTransportStateChange,
    handlePeerReconnecting,
    handlePeerReconnected,
  } = useCallRecoveryRuntime({
    isAuthenticated,
    currentUserId,
    socketRef,
    socketGenerationRef,
    waitRegistryRef,
    sendTransportRef,
    recvTransportRef,
    videoProducerRef,
    audioProducerRef,
    consumerMapRef,
    localVideoStateRef,
    remoteVideoEnabledByProducerRef,
    remoteVideoRevisionByProducerRef,
    remoteVideoSnapshotReadyRef,
    markRemoteVideoSnapshotReady,
    reconcileRemoteVideoSnapshot,
    connectedTransportIdsRef,
    activeCallIdRef,
    callAnsweredRef,
    incomingAnswerActionRef,
    telemetrySessionRef,
    reconnectRecoveryInFlightRef,
    controlPlaneRecoveringRef,
    reconnectModeRef,
    teardownInProgressRef,
    mediaTransportDisconnectTimeoutsRef,
    activateLocalVideo,
    synchronizeLocalVideoState,
    synchronizeLocalGroupMicState,
    deactivateLocalVideo,
    clearRemoteVideoRuntime,
    consumeRemoteProducer,
    invalidateCallSetup,
    disposeMediaRuntime,
    beginCallSetup,
    postAnswerSetup,
    assertCallSetupCurrent,
    clearReconnectTimeout,
    startTimer,
    markNativeCallActive: (callId) => veloraSystemCalls.setCallActive(callId),
    armReconnectTimeout,
    teardownRecoveryFailure,
    stopTimer,
    isCurrentCall,
    clearMediaTransportDisconnectTimeout,
    clearRemoteAudioFallback,
    resetRemoteConsumerRuntime,
    pruneStaleGroupConsumers,
  })

  useEffect(() => {
    mediaTransportStateHandlerRef.current = handleMediaTransportStateChange

    return () => {
      if (mediaTransportStateHandlerRef.current === handleMediaTransportStateChange) {
        mediaTransportStateHandlerRef.current = null
      }
    }
  }, [handleMediaTransportStateChange])

  const rejectIncomingCall = useCallback(async () => {
    const state = useCallStore.getState()
    const callId = state.callId
    let socket = socketRef.current

    if (!socket?.connected && callId) {
      try {
        socket = await ensureCallSocketConnected(callId)
      } catch {
        socket = null
      }
    }

    if (socket?.connected && callId) {
      socket.emit('reject_call', {
        callId,
        ...(state.groupInvitationId ? { invitationId: state.groupInvitationId } : {}),
      })
    }

    if (callId) {
      veloraSystemCalls.dismissIncomingCall(callId, state.groupInvitationId ?? undefined)
    }
    if (
      !callId ||
      !isCurrentCall(callId) ||
      useCallStore.getState().groupInvitationId !== state.groupInvitationId
    )
      return
    await teardownOnce('reject_incoming_call')
  }, [ensureCallSocketConnected, isCurrentCall, teardownOnce])

  const armGroupInvitationTimeout = useCallback(
    (
      payload: Pick<
        IncomingCallPayload,
        'callId' | 'invitationId' | 'expiresAt' | 'isGroupCall' | 'ringTimeoutMs'
      >,
    ) => {
      clearGroupInvitationTimeout()
      if (!payload.isGroupCall) return
      const expiresAtMs = Date.parse(payload.expiresAt)
      const timeoutMs = Number.isFinite(expiresAtMs)
        ? Math.max(0, expiresAtMs - Date.now())
        : payload.ringTimeoutMs

      groupInvitationTimeoutRef.current = setTimeout(() => {
        const state = useCallStore.getState()
        if (
          state.callId !== payload.callId ||
          state.phase !== 'incoming_ringing' ||
          state.groupInvitationId !== (payload.invitationId ?? payload.callId)
        )
          return
        void veloraSystemCalls.dismissIncomingCall(
          payload.callId,
          payload.invitationId ?? payload.callId,
        )
        void teardownOnce('group_invitation_expired')
      }, timeoutMs)
    },
    [clearGroupInvitationTimeout, teardownOnce],
  )

  const emitIncomingAcceptTerminalIntent = useCallback(
    (
      socket: CallSocket,
      callId: string,
      reason?: string,
      invitationId?: string | null,
      actionId?: string,
    ) => {
      // `leave_call` is only authorized once the accepting transition has
      // added this callee to the session. Send the terminal reject as well so
      // the request wins when it races before that mutation; if activation won
      // first, the leave command ends the now-active call.
      socket.emit('reject_call', {
        callId,
        reason: reason ?? 'cancelled',
        ...(invitationId ? { invitationId } : {}),
      })
      socket.emit('leave_call', {
        callId,
        ...(reason ? { reason } : {}),
        ...(actionId ? { actionId } : currentAnswerAction(callId)),
      })
    },
    [currentAnswerAction],
  )

  const endCall = useCallback(
    async (reason?: string) => {
      const socket = socketRef.current
      const state = useCallStore.getState()
      const callId = state.callId

      if (!callId) {
        return
      }

      clearGroupInvitationTimeout()

      useCallStore.getState().patch({ phase: 'ending' })
      const wasAcceptingIncomingCall = acceptingIncomingCallIdRef.current === callId
      const accountId = useAuthStore.getState().user?.id ?? currentUserId

      if (accountId) {
        pendingServerEndIntentsRef.current.set(callId, {
          callId,
          accountId,
          ...(reason ? { reason } : {}),
          ...currentAnswerAction(callId),
          acceptingIncomingCall: wasAcceptingIncomingCall,
          ...(state.groupInvitationId ? { invitationId: state.groupInvitationId } : {}),
          expiresAtMs: Date.now() + SERVER_END_INTENT_TTL_MS,
        })
        flushPendingServerEndIntents(socket)

        if (!socket?.connected || !callSocketAuthenticatedRef.current) {
          // Keep the terminal command independent from local teardown. If the
          // first authenticated reconnect loses the packet, socket_ready will
          // replay it again until the server confirms call_ended.
          void ensureCallSocketConnected(callId)
            .then((connectedSocket) => {
              if (useAuthStore.getState().user?.id !== accountId) return
              flushPendingServerEndIntents(connectedSocket)
            })
            .catch(() => undefined)
        }
      }

      await teardownOnce('end_call')
    },
    [
      clearGroupInvitationTimeout,
      currentAnswerAction,
      currentUserId,
      ensureCallSocketConnected,
      flushPendingServerEndIntents,
      teardownOnce,
    ],
  )

  const recordCallScreenVisible = useCallback((visibleCallId: string) => {
    const activeCallId = activeCallIdRef.current ?? useCallStore.getState().callId
    if (
      activeCallId !== visibleCallId ||
      callScreenTelemetryCallIdsRef.current.has(visibleCallId)
    ) {
      return
    }

    callScreenTelemetryCallIdsRef.current.add(visibleCallId)
    telemetrySessionRef.current?.record('call_screen_visible', { outcome: 'succeeded' })
  }, [])

  const inviteGroupMember = useCallback<UseCallValue['inviteGroupMember']>(
    async (userId, requestId) => {
      const state = useCallStore.getState()
      const accountId = useAuthStore.getState().user?.id
      if (!state.callId || !state.isGroupCall || state.phase !== 'active')
        throw new Error('The group call is not ready')
      const socket = await ensureCallSocketConnected(state.callId)
      const current = useCallStore.getState()
      if (
        current.callId !== state.callId ||
        current.phase !== 'active' ||
        useAuthStore.getState().user?.id !== accountId
      )
        throw new Error('The group call changed')
      return emitAndWaitForEvent(
        socket,
        'invite_group_member',
        { callId: state.callId, userId, requestId },
        {
          event: 'group_member_invited',
          timeoutMs: 10_000,
          registry: waitRegistryRef.current,
          requestId,
          filter: (result) =>
            result.callId === state.callId &&
            result.userId === userId &&
            result.requestId === requestId,
        },
      )
    },
    [ensureCallSocketConnected],
  )

  const handleIncomingCall = useCallback(
    async (payload: IncomingCallPayload) => {
      if (
        !currentUserId ||
        terminalCallIdsRef.current.has(payload.callId) ||
        terminalCallIdsRef.current.has(invitationTerminalKey(payload.callId, payload.invitationId))
      ) {
        return
      }

      const currentState = useCallStore.getState()

      if (currentState.callId === payload.callId) {
        return
      }

      if (outgoingStartInFlightRef.current || isBusyPhase(currentState.phase)) {
        // One busy device must not decline a group invitation for every
        // signed-in device. The server decides account-level busy on accept.
        if (!payload.isGroupCall) {
          socketRef.current?.emit('reject_call', {
            callId: payload.callId,
            reason: 'busy',
          })
        }
        return
      }

      const peerInfo = getPeerInfoFromConversation({
        conversationId: payload.conversationId,
        currentUserId,
        fallbackPeerUserId: payload.initiatorId,
        queryClient,
      })
      const nativePayload = toNativeIncomingCallPayload(payload)

      activeCallIdRef.current = payload.callId
      callAnsweredRef.current = false
      routerRtpCapabilitiesRef.current = null
      useCallStore.getState().patch({
        phase: 'incoming_ringing',
        direction: 'incoming',
        callId: payload.callId,
        conversationId: payload.conversationId,
        peerUserId: peerInfo.peerUserId,
        peerName:
          (payload.isGroupCall ? payload.groupName : payload.initiatorDisplayName) ||
          peerInfo.peerName ||
          'Unknown',
        peerAvatarUrl:
          (payload.isGroupCall ? payload.groupAvatarUrl : payload.initiatorAvatarUrl) ??
          peerInfo.peerAvatarUrl,
        isGroupCall: payload.isGroupCall === true,
        groupIdentityRevision: -1,
        groupInvitationId: payload.isGroupCall ? (payload.invitationId ?? payload.callId) : null,
        groupHostUserId: payload.isGroupCall ? payload.initiatorId : null,
        groupInvitationRevision: -1,
        groupInvitations: {},
        groupParticipantIds: [],
        groupReconnectingUserIds: [],
        callType: payload.callType,
        muted: false,
        cameraEnabled: false,
        cameraFacing: 'user',
        remoteAudioState: 'idle',
        remoteVideoState: payload.callType === 'VIDEO' ? 'waiting' : 'idle',
        localStreamUrl: null,
        remoteStreamUrl: null,
        reconnectDeadlineMs: null,
        error: null,
        durationSec: 0,
      })
      void veloraSystemCalls.presentIncomingCall(nativePayload)
      armGroupInvitationTimeout(payload)
      // Tell the caller this device is ringing ("Ringing" instead of "Calling").
      socketRef.current?.emit('call_ringing', { callId: payload.callId })
    },
    [armGroupInvitationTimeout, currentUserId, queryClient],
  )

  const prepareIncomingCallFromPayload = useCallback(
    (callState: CallStateResponse | IncomingCallPayload | NativeCallPayload) => {
      if (
        !currentUserId ||
        terminalCallIdsRef.current.has(callState.callId) ||
        terminalCallIdsRef.current.has(
          invitationTerminalKey(callState.callId, callState.invitationId),
        )
      ) {
        return false
      }

      const peerInfo = getPeerInfoFromConversation({
        conversationId: callState.conversationId,
        currentUserId,
        fallbackPeerUserId: callState.initiatorId,
        queryClient,
      })

      activeCallIdRef.current = callState.callId
      callAnsweredRef.current = false
      routerRtpCapabilitiesRef.current = null
      useCallStore.getState().patch({
        phase: 'incoming_ringing',
        direction: 'incoming',
        callId: callState.callId,
        conversationId: callState.conversationId,
        peerUserId: peerInfo.peerUserId,
        peerName:
          (callState.isGroupCall ? callState.groupName : callState.initiatorDisplayName) ||
          peerInfo.peerName ||
          'Unknown',
        peerAvatarUrl:
          (callState.isGroupCall ? callState.groupAvatarUrl : callState.initiatorAvatarUrl) ??
          peerInfo.peerAvatarUrl,
        isGroupCall: callState.isGroupCall === true,
        groupIdentityRevision: -1,
        groupInvitationId: callState.isGroupCall
          ? (callState.invitationId ?? callState.callId)
          : null,
        groupHostUserId: callState.isGroupCall ? callState.initiatorId : null,
        groupInvitationRevision: -1,
        groupInvitations: {},
        groupParticipantIds: [],
        groupReconnectingUserIds: [],
        callType: callState.callType,
        muted: false,
        cameraEnabled: false,
        cameraFacing: 'user',
        remoteAudioState: 'idle',
        remoteVideoState: callState.callType === 'VIDEO' ? 'waiting' : 'idle',
        localStreamUrl: null,
        remoteStreamUrl: null,
        reconnectDeadlineMs: null,
        error: null,
        durationSec: 0,
      })
      armGroupInvitationTimeout(callState)

      return true
    },
    [armGroupInvitationTimeout, currentUserId, queryClient],
  )

  const prepareIncomingCallFromState = useCallback(
    (callState: CallStateResponse) => prepareIncomingCallFromPayload(callState),
    [prepareIncomingCallFromPayload],
  )

  const resumeAcceptedCall = useCallback(
    async (callState: CallStateResponse, answerActionId?: string) => {
      if (callState.status !== 'active' || !prepareIncomingCallFromState(callState)) {
        return false
      }

      if (callState.isGroupCall && currentUserId && callState.initiatorId !== currentUserId) {
        const winningActionId =
          answerActionId ?? (await groupWinnerAction.load(currentUserId, callState.callId))
        if (!winningActionId) {
          await teardownOnce('group_rejoin_proof_missing')
          return false
        }
        if (answerActionId) {
          await groupWinnerAction.save(currentUserId, callState.callId, answerActionId)
        }
        incomingAnswerActionRef.current = { callId: callState.callId, actionId: winningActionId }
      }

      const resumedCallId = callState.callId
      const telemetry = new CallTelemetrySession('incoming')
      telemetrySessionRef.current = telemetry
      telemetry.record('call_recovery_started', { outcome: 'started' })
      telemetry.recordLifecycle('active', { outcome: 'succeeded' })

      useCallStore.getState().patch({
        phase: 'reconnecting',
        reconnectDeadlineMs: Date.now() + RECONNECT_RECOVERY_TIMEOUT_MS,
      })
      // A cold-start resume has no prior socket lifecycle to arm recovery for
      // us. Mark it as a local recovery and give it the same bounded window as
      // a live reconnect so a lost rejoin acknowledgement cannot leave CallKit
      // active indefinitely.
      reconnectModeRef.current = 'local'
      armReconnectTimeout('native_resume_timeout')
      router.replace(`/call/${resumedCallId}` as never)

      try {
        const setupToken = beginCallSetup()
        await ensureCallSocketConnected(resumedCallId)
        assertCallSetupCurrent(setupToken, resumedCallId)
        await waitForConfiguredAudioSession(setupToken, resumedCallId)
        assertCallSetupCurrent(setupToken, resumedCallId)
        await recoverActiveCall()

        const resumedState = useCallStore.getState()
        const isActive = resumedState.callId === resumedCallId && resumedState.phase === 'active'
        if (!isActive && isCurrentCall(resumedCallId)) {
          await teardownRecoveryFailure('native_resume_incomplete')
        }
        return isActive
      } catch (error) {
        if (isCurrentCall(resumedCallId)) {
          await teardownRecoveryFailure('native_resume_failed')
        }
        return false
      }
    },
    [
      assertCallSetupCurrent,
      armReconnectTimeout,
      beginCallSetup,
      currentUserId,
      ensureCallSocketConnected,
      isCurrentCall,
      prepareIncomingCallFromState,
      reconnectModeRef,
      recoverActiveCall,
      router,
      teardownOnce,
      teardownRecoveryFailure,
      waitForConfiguredAudioSession,
    ],
  )

  const acceptIncomingCall = useCallback(
    async (source: 'native' | 'ui' = 'ui', actionId?: string) => {
      const state = useCallStore.getState()
      let socket = socketRef.current
      const callId = state.callId

      if (!callId) {
        return
      }

      clearGroupInvitationTimeout()

      if (acceptingIncomingCallIdRef.current === callId) {
        return
      }

      const existingAction = incomingAnswerActionRef.current
      const incomingActionId =
        actionId ??
        (existingAction?.callId === callId ? existingAction.actionId : `ui:${Crypto.randomUUID()}`)
      incomingAnswerActionRef.current = { callId, actionId: incomingActionId }
      let nativeAnswerCompleted = false
      const completeNativeAnswer = (success: boolean, reason?: string) => {
        if (source !== 'native' || nativeAnswerCompleted) return true
        nativeAnswerCompleted = true
        return veloraSystemCalls.completePendingAnswer(incomingActionId, success, reason)
      }
      const abandonForAccountChange = async () => {
        completeNativeAnswer(false, 'account_changed')
        if (
          isCurrentCall(callId) &&
          useCallStore.getState().groupInvitationId === state.groupInvitationId
        ) {
          await teardownOnce('accept_incoming_call_account_changed')
        } else {
          void veloraSystemCalls.dismissIncomingCall(callId, state.groupInvitationId ?? undefined)
        }
      }
      const assertCurrentCallAccount = () => {
        if (!isCurrentCallAccount()) {
          throw new Error(CALL_ACCOUNT_CHANGED_ERROR)
        }
      }

      if (!isCurrentCallAccount()) {
        await abandonForAccountChange()
        return
      }

      acceptingIncomingCallIdRef.current = callId
      const setupToken = beginCallSetup()

      const telemetry = new CallTelemetrySession('incoming')
      telemetrySessionRef.current = telemetry
      telemetry.record('call_attempt', { outcome: 'started' })
      telemetry.recordLifecycle('ringing', { outcome: 'started' })
      telemetry.record('auth_ready', { outcome: 'succeeded' })
      if (source === 'native') {
        telemetry.record('native_answer_received', { outcome: 'succeeded' })
      }
      telemetry.recordLifecycle('answer_requested', { outcome: 'started' })

      try {
        const nativeAudioState = await veloraSystemCalls.getNativeAudioSessionState()
        debugCall(
          '[Call] audio_snapshot_loaded',
          JSON.stringify({
            callId: shortCallId(callId),
            source,
            activated: nativeAudioState.isActivated === true,
            audioEnabled: nativeAudioState.isAudioEnabled === true,
            hasError: Boolean(nativeAudioState.errorCode),
          }),
        )
        telemetry.record('audio_snapshot_loaded', { outcome: 'succeeded' })
        if (nativeAudioState.isActivated && nativeAudioState.isAudioEnabled) {
          debugCall(
            '[Call] audio_already_active',
            JSON.stringify({ callId: shortCallId(callId), source }),
          )
          telemetry.record('audio_already_active', { outcome: 'succeeded' })
        } else {
          telemetry.record('waiting_for_audio_activation', { outcome: 'started' })
        }
      } catch (error) {
        telemetry.record('audio_snapshot_loaded', { outcome: 'failed', error })
      }

      try {
        assertCurrentCallAccount()
      } catch {
        await abandonForAccountChange()
        return
      }

      if (!isCallSetupCurrent(setupToken, callId)) {
        completeNativeAnswer(false, 'setup_cancelled')
        return
      }

      try {
        socket = await ensureCallSocketConnected(callId)
        assertCallSetupCurrent(setupToken, callId)
        assertCurrentCallAccount()
        telemetry.record('socket_connected', { outcome: 'succeeded' })
      } catch (error) {
        if (error instanceof Error && error.message === CALL_ACCOUNT_CHANGED_ERROR) {
          await abandonForAccountChange()
          return
        }
        if (!isCallSetupCurrent(setupToken, callId)) {
          completeNativeAnswer(false, 'setup_cancelled')
          return
        }
        const errorCode = getAcceptIncomingCallFailureCode(error)
        completeNativeAnswer(false, errorCode)
        telemetry.record('socket_connected', { outcome: 'failed', error })
        telemetry.record('accept_call_failed', { outcome: 'failed', error, errorCode })
        debugCall(
          '[Call] accept_call_failed',
          JSON.stringify({ callId: shortCallId(callId), errorCode }),
        )
        await teardownOnce('accept_incoming_call_socket_failed', {
          errorMessage: 'Unable to set up the call',
          telemetryError: error,
          telemetryErrorCode: errorCode,
        })
        return
      }

      let hasPermission: boolean
      try {
        hasPermission = await ensureMicPermission()
        assertCallSetupCurrent(setupToken, callId)
        assertCurrentCallAccount()
      } catch (error) {
        if (error instanceof Error && error.message === CALL_ACCOUNT_CHANGED_ERROR) {
          await abandonForAccountChange()
          return
        }
        if (!isCallSetupCurrent(setupToken, callId)) {
          completeNativeAnswer(false, 'setup_cancelled')
          return
        }
        const errorCode = getAcceptIncomingCallFailureCode(error)
        completeNativeAnswer(false, errorCode)
        telemetry.record('microphone_permission', { outcome: 'failed', error })
        telemetry.record('accept_call_failed', { outcome: 'failed', error, errorCode })
        await teardownOnce('accept_incoming_call_permission_failed', {
          errorMessage: 'Velora needs microphone access to place calls',
          telemetryError: error,
          telemetryErrorCode: errorCode,
        })
        return
      }
      if (!hasPermission) {
        completeNativeAnswer(false, 'microphone_permission_denied')
        telemetry.record('microphone_permission', {
          outcome: 'failed',
          error: new Error('microphone permission denied'),
        })
        telemetry.record('accept_call_failed', {
          outcome: 'failed',
          error: new Error('microphone permission denied'),
          errorCode: 'server_rejected',
        })
        if (!state.isGroupCall) {
          socket.emit('reject_call', {
            callId,
            reason: 'mic_permission_denied',
          })
        }
        await teardownOnce('accept_incoming_call_permission_denied', {
          errorMessage: 'Velora needs microphone access to place calls',
          telemetryError: new Error('microphone permission denied'),
          telemetryErrorCode: 'server_rejected',
        })
        return
      }
      telemetry.record('microphone_permission', { outcome: 'succeeded' })

      if (state.callType === 'VIDEO') {
        let cameraGranted = false
        try {
          cameraGranted = await ensureCameraPermission()
          assertCallSetupCurrent(setupToken, callId)
          assertCurrentCallAccount()
        } catch (error) {
          if (error instanceof Error && error.message === CALL_ACCOUNT_CHANGED_ERROR) {
            await abandonForAccountChange()
            return
          }
          if (!isCallSetupCurrent(setupToken, callId)) {
            completeNativeAnswer(false, 'setup_cancelled')
            return
          }
          telemetry.record('camera_permission', { outcome: 'failed', error })
        }
        if (!cameraGranted) {
          completeNativeAnswer(false, 'camera_permission_denied')
          socket.emit('reject_call', { callId, reason: 'camera_permission_denied' })
          await teardownOnce('accept_video_call_camera_permission_denied', {
            errorMessage: 'Velora needs camera access for video calls',
          })
          return
        }
        telemetry.record('camera_permission', { outcome: 'succeeded' })
      }

      let joinedCall = false
      let acceptRequestSent = false

      try {
        telemetry.recordLifecycle('server_accepting', { outcome: 'started' })
        let acceptance: IncomingCallAcceptancePayload | null = null
        if (ATOMIC_INCOMING_CALL_ACCEPT_ENABLED || state.isGroupCall) {
          for (let attempt = 1; attempt <= INCOMING_ACCEPT_MAX_ATTEMPTS; attempt += 1) {
            try {
              acceptRequestSent = true
              acceptance = await emitAndWaitForEvent<
                'accept_incoming_call',
                'incoming_call_acceptance'
              >(
                socket,
                'accept_incoming_call',
                {
                  callId,
                  actionId: incomingActionId,
                  ...(state.groupInvitationId ? { invitationId: state.groupInvitationId } : {}),
                },
                {
                  event: 'incoming_call_acceptance',
                  timeoutMs: INCOMING_ACCEPT_ACK_TIMEOUT_MS,
                  registry: waitRegistryRef.current,
                  filter: (payload) => payload.callId === callId,
                },
              )
              assertCallSetupCurrent(setupToken, callId)
              assertCurrentCallAccount()
              break
            } catch (error) {
              if (isCallSetupCancelledError(error)) throw error

              const errorCode = getAcceptIncomingCallFailureCode(error)
              const canRetryAck =
                attempt < INCOMING_ACCEPT_MAX_ATTEMPTS &&
                (errorCode === 'accept_timeout' || errorCode === 'network_unavailable')
              telemetry.record('server_accept_ack_attempt_failed', {
                outcome: 'failed',
                error,
                errorCode,
              })
              if (!canRetryAck) throw error

              telemetry.record('server_accept_ack_retry', {
                outcome: 'started',
                errorCode,
              })
              await new Promise<void>((resolve) => {
                setTimeout(resolve, INCOMING_ACCEPT_RETRY_DELAY_MS)
              })
              assertCallSetupCurrent(setupToken, callId)
              assertCurrentCallAccount()
            }
          }
        } else {
          // Compatibility rollback is deliberately selected before any atomic
          // request is sent. Never fall back after an uncertain atomic ACK:
          // doing so would create a second answer contender for one tap.
          telemetry.record('legacy_accept_rollback_mode', { outcome: 'started' })
          acceptRequestSent = true
          const legacyJoined = await emitAndWaitForEvent<'join_call', 'call_joined'>(
            socket,
            'join_call',
            { callId },
            {
              event: 'call_joined',
              timeoutMs: CALL_JOINED_TIMEOUT_MS,
              registry: waitRegistryRef.current,
              filter: (payload) => payload.callId === callId && payload.role === 'guest',
            },
          )
          assertCallSetupCurrent(setupToken, callId)
          assertCurrentCallAccount()
          await emitAndWaitForEvent<'answer_call', 'call_answered'>(
            socket,
            'answer_call',
            { callId, actionId: incomingActionId },
            {
              event: 'call_answered',
              timeoutMs: CALL_JOINED_TIMEOUT_MS,
              registry: waitRegistryRef.current,
              filter: (payload) => payload.callId === callId,
            },
          )
          assertCallSetupCurrent(setupToken, callId)
          assertCurrentCallAccount()
          acceptance = {
            callId: legacyJoined.callId,
            outcome: 'accepted',
            role: 'guest',
            session: legacyJoined.session,
            rtpCapabilities: legacyJoined.rtpCapabilities,
            ...(legacyJoined.activeProducers
              ? { activeProducers: legacyJoined.activeProducers }
              : {}),
            ...(legacyJoined.noAnswerTimeoutMs !== undefined
              ? { noAnswerTimeoutMs: legacyJoined.noAnswerTimeoutMs }
              : {}),
            telemetryToken: legacyJoined.telemetryToken,
          }
        }

        if (!acceptance) {
          throw new Error('incoming_call_acceptance_ack_missing')
        }

        if (
          acceptance.outcome === 'answered_elsewhere' ||
          acceptance.outcome === 'terminal' ||
          acceptance.outcome === 'expired' ||
          acceptance.outcome === 'unauthorized' ||
          acceptance.outcome === 'busy' ||
          acceptance.outcome === 'media_unavailable'
        ) {
          completeNativeAnswer(false, acceptance.outcome)
          if (
            state.isGroupCall &&
            acceptance.outcome === 'media_unavailable' &&
            !acceptance.reservationReleased &&
            !acceptance.retryable
          ) {
            if (socket.connected) {
              emitIncomingAcceptTerminalIntent(
                socket,
                callId,
                'media_unavailable',
                state.groupInvitationId,
                incomingActionId,
              )
            } else {
              void ensureCallSocketConnected(callId)
                .then((connectedSocket) => {
                  if (useAuthStore.getState().user?.id === currentUserId) {
                    emitIncomingAcceptTerminalIntent(
                      connectedSocket,
                      callId,
                      'media_unavailable',
                      state.groupInvitationId,
                      incomingActionId,
                    )
                  }
                })
                .catch(() => undefined)
            }
          }
          await teardownOnce('accept_incoming_call_not_available', {
            telemetryErrorCode: acceptance.outcome,
          })
          return
        }

        if (
          !acceptance.session ||
          !acceptance.role ||
          !acceptance.rtpCapabilities ||
          !acceptance.telemetryToken
        ) {
          throw new Error('incoming_call_acceptance_payload_incomplete')
        }

        const joined: CallJoinedPayload = {
          callId: acceptance.callId,
          role: acceptance.role,
          session: acceptance.session,
          rtpCapabilities: acceptance.rtpCapabilities,
          telemetryToken: acceptance.telemetryToken,
          ...(acceptance.activeProducers ? { activeProducers: acceptance.activeProducers } : {}),
          ...(acceptance.noAnswerTimeoutMs !== undefined
            ? { noAnswerTimeoutMs: acceptance.noAnswerTimeoutMs }
            : {}),
        }

        joinedCall = true
        if (joined.session.isGroupCall && currentUserId) {
          await groupWinnerAction.save(currentUserId, callId, incomingActionId)
          assertCurrentCallAccount()
        }
        telemetry.attachCall(joined.telemetryToken)
        telemetry.record('server_accept_ack', { outcome: 'succeeded' })
        telemetry.record('call_joined', { outcome: 'succeeded' })
        telemetry.record('accept_call_started', { outcome: 'started' })
        debugCall(
          '[Call] accept_call_started',
          JSON.stringify({ callId: shortCallId(callId), source }),
        )

        callAnsweredRef.current = true
        telemetry.record('accept_call_succeeded', { outcome: 'succeeded' })
        telemetry.recordLifecycle('active', { outcome: 'succeeded' })
        debugCall(
          '[Call] accept_call_succeeded',
          JSON.stringify({ callId: shortCallId(callId), source }),
        )

        useCallStore.getState().patch({
          phase: 'connecting',
          isGroupCall: joined.session.isGroupCall === true,
          groupParticipantIds: joined.session.isGroupCall ? joined.session.participantIds : [],
          ...getGroupInvitationPatch(useCallStore.getState(), {
            callId: joined.callId,
            lifecycleRevision: joined.session.lifecycleRevision ?? 0,
            invitations: joined.session.groupInvitations ?? {},
          }),
          groupReconnectingUserIds: [],
          ...getGroupCallIdentityPatch(useCallStore.getState(), {
            callId: joined.session.callId,
            conversationId: joined.session.conversationId,
            groupName: joined.session.groupName || 'Group call',
            groupAvatarUrl: joined.session.groupAvatarUrl ?? null,
            groupIdentityRevision: joined.session.groupIdentityRevision ?? 0,
          }),
          remoteAudioState: 'idle',
          remoteVideoState: state.callType === 'VIDEO' ? 'waiting' : 'idle',
          localStreamUrl: null,
          remoteStreamUrl: null,
          reconnectDeadlineMs: null,
        })
        router.push(`/call/${callId}` as never)

        if (!completeNativeAnswer(true)) {
          throw new Error('native_answer_action_unavailable')
        }
        if (source === 'native') {
          telemetry.record('callkit_fulfilled', { outcome: 'succeeded' })
        }

        debugCall('[Call] Waiting for configured native audio session...')
        if (
          veloraSystemCalls.isIosSimulator &&
          !veloraSystemCalls.activateSimulatorAudioSession(callId)
        ) {
          throw new Error('simulator_audio_session_activation_failed')
        }
        const audioSessionConfiguration = await waitForConfiguredAudioSession(setupToken, callId)
        assertCallSetupCurrent(setupToken, callId)
        assertCurrentCallAccount()
        const audioRoute = toAudioRouteTelemetry(audioSessionConfiguration)
        telemetry.record('native_audio_configured', {
          outcome: 'succeeded',
          ...(audioRoute ? { details: { audioRoute } } : {}),
        })

        telemetry.record('media_setup_started', { outcome: 'started' })
        await postAnswerSetup(joined, { setupToken })
        assertCallSetupCurrent(setupToken, callId)
        assertCurrentCallAccount()
        if (state.callType === 'VIDEO') {
          enableDefaultVideoSpeaker(audioSessionConfiguration)
        }
        if (!veloraSystemCalls.setCallActive(callId)) {
          throw new Error('Native call is no longer active')
        }
        telemetry.record('control_plane_active', { outcome: 'succeeded' })
      } catch (error) {
        if (error instanceof Error && error.message === CALL_ACCOUNT_CHANGED_ERROR) {
          await abandonForAccountChange()
          return
        }
        if (isCallSetupCancelledError(error)) {
          completeNativeAnswer(false, 'setup_cancelled')
          return
        }

        const errorCode = getAcceptIncomingCallFailureCode(error)
        completeNativeAnswer(false, errorCode)
        debugCall(
          '[Call] accept_call_failed',
          JSON.stringify({
            callId: shortCallId(callId),
            errorCode,
            errorCodeDetail: safeCallErrorCode(error),
          }),
        )
        if (joinedCall && socket?.connected) {
          socket.emit('leave_call', {
            callId,
            reason: getRemoteSetupFailureReason(errorCode),
            ...currentAnswerAction(callId),
          })
        } else if (acceptRequestSent) {
          // A timeout says only that this client did not observe the ACK; the
          // server may already have activated the exact action id. End both
          // possible server states rather than leaving a connected ghost call.
          const endReason = getRemoteSetupFailureReason(errorCode)
          const abortUncertainAccept = (connectedSocket: CallSocket) => {
            emitIncomingAcceptTerminalIntent(
              connectedSocket,
              callId,
              endReason,
              state.groupInvitationId,
              incomingActionId,
            )
          }
          if (socket?.connected) {
            abortUncertainAccept(socket)
          } else {
            void ensureCallSocketConnected(callId)
              .then((connectedSocket) => {
                if (useAuthStore.getState().user?.id !== currentUserId) return
                abortUncertainAccept(connectedSocket)
              })
              .catch(() => undefined)
          }
        }
        telemetry.record('setup_failed', { outcome: 'failed', error, errorCode })
        telemetry.record('accept_call_failed', { outcome: 'failed', error, errorCode })
        await teardownOnce('accept_incoming_call_failed', {
          errorMessage: 'Unable to set up the call',
          telemetryError: error,
          telemetryErrorCode: errorCode,
        })
      }
    },
    [
      assertCallSetupCurrent,
      beginCallSetup,
      clearGroupInvitationTimeout,
      currentAnswerAction,
      currentUserId,
      ensureMicPermission,
      ensureCameraPermission,
      ensureCallSocketConnected,
      enableDefaultVideoSpeaker,
      emitIncomingAcceptTerminalIntent,
      postAnswerSetup,
      router,
      teardownOnce,
      waitForConfiguredAudioSession,
      isCallSetupCurrent,
      isCurrentCall,
      isCurrentCallAccount,
    ],
  )

  const startCall = useCallback(
    async (input: StartCallInput & { joinCallId?: string }, callType: CallType) => {
      if (
        !currentUserId ||
        outgoingStartInFlightRef.current ||
        isBusyPhase(useCallStore.getState().phase)
      ) {
        return
      }
      outgoingStartInFlightRef.current = true
      const setupToken = beginCallSetup()
      const assertOutgoingAttemptCurrent = () => {
        if (
          setupToken !== callSetupGenerationRef.current ||
          !outgoingStartInFlightRef.current ||
          useCallStore.getState().phase !== 'idle'
        ) {
          throw new Error(CALL_SETUP_CANCELLED_ERROR)
        }
      }

      const telemetry = new CallTelemetrySession('outgoing')
      let lateJoinSocket: CallSocket | null = null
      let outcomeBuffer: CallOutcomeBuffer | null = null
      telemetrySessionRef.current = telemetry
      telemetry.record('call_attempt', { outcome: 'started' })
      telemetry.recordLifecycle('ringing', { outcome: 'started' })

      try {
        const micGranted = await ensureMicPermission()
        assertOutgoingAttemptCurrent()
        if (!micGranted) throw new Error('microphone permission denied')
        telemetry.record('microphone_permission', { outcome: 'succeeded' })

        if (callType === 'VIDEO') {
          const cameraGranted = await ensureCameraPermission()
          assertOutgoingAttemptCurrent()
          if (!cameraGranted) throw new Error('camera permission denied')
          telemetry.record('camera_permission', { outcome: 'succeeded' })

          const preview = await mediaDevices.getUserMedia({
            audio: false,
            video: cameraConstraints('user'),
          })
          try {
            assertOutgoingAttemptCurrent()
          } catch (error) {
            preview.getTracks().forEach((track) => track.stop())
            throw error
          }
          const previewTrack = preview.getVideoTracks()[0]
          if (!previewTrack) {
            preview.getTracks().forEach((track) => track.stop())
            throw new Error('camera preview unavailable')
          }
          ringingPreviewStreamRef.current = preview
          useCallStore.getState().patch({
            cameraEnabled: true,
            cameraFacing: 'user',
            hasCameraPermission: true,
            localStreamUrl: preview.toURL(),
          })
        }

        const socket = await ensureSocketConnected()
        assertOutgoingAttemptCurrent()
        telemetry.record('socket_connected', { outcome: 'succeeded' })
        const lateJoinRequest = input.joinCallId
          ? {
              callId: input.joinCallId,
              actionId:
                (await groupWinnerAction.load(currentUserId, input.joinCallId)) ??
                `join:${Crypto.randomUUID()}`,
            }
          : null
        if (lateJoinRequest) {
          // The server may commit before its ACK reaches us. Persist the same
          // action before sending so a retry or cold start cannot lose proof.
          await groupWinnerAction.save(
            currentUserId,
            lateJoinRequest.callId,
            lateJoinRequest.actionId,
          )
          assertOutgoingAttemptCurrent()
          lateJoinSocket = socket
        }
        // The callee can answer, decline or hang up before call_joined reaches
        // this caller; keep those outcomes instead of missing them.
        if (!lateJoinRequest) outcomeBuffer = createCallOutcomeBuffer(socket)
        const joined = lateJoinRequest
          ? await emitAndWaitForEvent<'join_group_call', 'call_joined'>(
              socket,
              'join_group_call',
              lateJoinRequest,
              {
                event: 'call_joined',
                timeoutMs: CALL_JOINED_TIMEOUT_MS,
                registry: waitRegistryRef.current,
                filter: (payload) =>
                  payload.callId === input.joinCallId &&
                  payload.role === 'guest' &&
                  payload.session.isGroupCall === true &&
                  payload.session.conversationId === input.conversationId,
              },
            )
          : await emitAndWaitForEvent<'initiate_call', 'call_joined'>(
              socket,
              'initiate_call',
              {
                conversationId: input.conversationId,
                ...(input.peerUserId ? { targetUserId: input.peerUserId } : {}),
                ...(input.selectedInviteeIds
                  ? { selectedInviteeIds: input.selectedInviteeIds }
                  : {}),
                callType,
              },
              {
                event: 'call_joined',
                timeoutMs: CALL_JOINED_TIMEOUT_MS,
                registry: waitRegistryRef.current,
                filter: (payload) =>
                  payload.role === 'host' &&
                  payload.session.conversationId === input.conversationId &&
                  payload.session.initiatorId === currentUserId &&
                  (input.isGroupCall
                    ? payload.session.isGroupCall === true
                    : payload.session.targetUserId === input.peerUserId) &&
                  payload.session.callType === callType,
              },
            )
        assertOutgoingAttemptCurrent()

        activeCallIdRef.current = joined.callId
        if (lateJoinRequest) {
          pendingServerEndIntentsRef.current.delete(joined.callId)
          incomingAnswerActionRef.current = {
            callId: joined.callId,
            actionId: lateJoinRequest.actionId,
          }
        }
        assertOutgoingAttemptCurrent()
        telemetry.attachCall(joined.telemetryToken)
        telemetry.record('call_joined', { outcome: 'succeeded' })
        callAnsweredRef.current = false
        const nativeRegistrationId = lateJoinRequest
          ? (joined.session.groupInvitations?.[currentUserId]?.invitationId ?? joined.callId)
          : joined.callId
        const nativeRegistration = await veloraSystemCalls.registerOutgoingCall({
          callId: nativeRegistrationId,
          ...(lateJoinRequest ? { roomCallId: joined.callId, isGroupCall: true } : {}),
          conversationId: input.conversationId,
          peerName: joined.session.isGroupCall
            ? joined.session.groupName || 'Group call'
            : (input.peerName ?? 'Unknown'),
          callType,
          accountId: currentUserId,
        })
        try {
          assertOutgoingAttemptCurrent()
        } catch (error) {
          await veloraSystemCalls.endCall(nativeRegistrationId).catch(() => undefined)
          throw error
        }
        if (!nativeRegistration.success) throw new Error('native_outgoing_registration_failed')
        useCallStore.getState().patch({
          phase: 'outgoing_ringing',
          direction: 'outgoing',
          remoteRinging: false,
          groupHostUserId: joined.session.isGroupCall ? joined.session.initiatorId : null,
          groupInvitationId: lateJoinRequest ? nativeRegistrationId : null,
          callId: joined.callId,
          conversationId: input.conversationId,
          peerUserId: input.peerUserId ?? null,
          peerName: joined.session.isGroupCall
            ? joined.session.groupName || 'Group call'
            : (input.peerName ?? 'Unknown'),
          peerAvatarUrl: joined.session.isGroupCall
            ? (joined.session.groupAvatarUrl ?? null)
            : (input.peerAvatarUrl ?? null),
          isGroupCall: joined.session.isGroupCall === true,
          groupIdentityRevision: joined.session.isGroupCall
            ? (joined.session.groupIdentityRevision ?? 0)
            : -1,
          groupParticipantIds: joined.session.isGroupCall ? joined.session.participantIds : [],
          groupInvitations: joined.session.groupInvitations ?? {},
          groupInvitationRevision: joined.session.lifecycleRevision ?? 0,
          groupReconnectingUserIds: [],
          callType,
          muted: false,
          cameraEnabled: callType === 'VIDEO',
          remoteAudioState: 'idle',
          remoteVideoState: callType === 'VIDEO' ? 'waiting' : 'idle',
          localStreamUrl:
            callType === 'VIDEO' ? (ringingPreviewStreamRef.current?.toURL() ?? null) : null,
          remoteStreamUrl: null,
          reconnectDeadlineMs: null,
          error: null,
          durationSec: 0,
        })
        router.push(`/call/${joined.callId}` as never)

        const answerWaitRegistry: CallWaitRegistry = new Set()
        const cancelAnswerWaits = () => clearWaitRegistry(answerWaitRegistry)
        waitRegistryRef.current.add(cancelAnswerWaits)
        const answerWaitTimeoutMs = getOutgoingRingWaitTimeoutMs(joined.noAnswerTimeoutMs)
        let answerOutcome: 'answered' | 'ended' | 'rejected'
        try {
          answerOutcome = joined.session.isGroupCall
            ? 'answered'
            : (outcomeBuffer?.take(joined.callId) ??
              (await Promise.race([
                waitForEventWhere(socket, 'call_answered', {
                  timeoutMs: answerWaitTimeoutMs,
                  registry: answerWaitRegistry,
                  filter: (payload: CallAnsweredPayload) => payload.callId === joined.callId,
                }).then(() => 'answered' as const),
                waitForEventWhere(socket, 'call_ended', {
                  timeoutMs: answerWaitTimeoutMs,
                  registry: answerWaitRegistry,
                  filter: (payload) => payload.callId === joined.callId,
                }).then(() => 'ended' as const),
                waitForEventWhere(socket, 'call_rejected', {
                  timeoutMs: answerWaitTimeoutMs,
                  registry: answerWaitRegistry,
                  filter: (payload) => payload.callId === joined.callId,
                }).then(() => 'rejected' as const),
              ])))
        } finally {
          waitRegistryRef.current.delete(cancelAnswerWaits)
          clearWaitRegistry(answerWaitRegistry)
          outcomeBuffer?.stop()
        }
        if (answerOutcome !== 'answered') return

        callAnsweredRef.current = true
        telemetry.record('call_answered_ack', { outcome: 'succeeded' })
        telemetry.recordLifecycle('answer_requested', { outcome: 'succeeded' })
        telemetry.recordLifecycle('server_accepting', { outcome: 'succeeded' })
        telemetry.recordLifecycle('active', { outcome: 'succeeded' })
        useCallStore.getState().patch({ phase: 'connecting', reconnectDeadlineMs: null })
        stopRingingPreview()

        if (
          veloraSystemCalls.isIosSimulator &&
          !veloraSystemCalls.activateSimulatorAudioSession(joined.callId)
        ) {
          throw new Error('simulator_audio_session_activation_failed')
        }
        const audioSessionConfiguration = await waitForConfiguredAudioSession(
          setupToken,
          joined.callId,
        )
        assertCallSetupCurrent(setupToken, joined.callId)
        const audioRoute = toAudioRouteTelemetry(audioSessionConfiguration)
        telemetry.record('native_audio_configured', {
          outcome: 'succeeded',
          ...(audioRoute ? { details: { audioRoute } } : {}),
        })

        await postAnswerSetup(joined, { setupToken })
        assertCallSetupCurrent(setupToken, joined.callId)
        if (callType === 'VIDEO') {
          enableDefaultVideoSpeaker(audioSessionConfiguration)
        }
        if (!veloraSystemCalls.setCallActive(joined.callId)) {
          throw new Error('Native call is no longer active')
        }
        telemetry.record('control_plane_active', { outcome: 'succeeded' })
      } catch (error) {
        // A lost ACK can hide a committed join. Disconnecting this call socket
        // makes the server's bounded disconnect cleanup revoke the ghost seat.
        if (lateJoinSocket && !activeCallIdRef.current) lateJoinSocket.disconnect()
        if (isCallSetupCancelledError(error)) {
          stopRingingPreview()
          return
        }
        stopRingingPreview()
        const activeCallId = activeCallIdRef.current
        if (socketRef.current?.connected && activeCallId) {
          socketRef.current.emit('leave_call', {
            callId: activeCallId,
            reason: 'timeout',
            ...currentAnswerAction(activeCallId),
          })
        }
        telemetry.record('setup_failed', { outcome: 'failed', error })
        if (!activeCallId) {
          const errorCode = getAcceptIncomingCallFailureCode(error)
          telemetry.recordLifecycle('failed', {
            eventType: 'terminal',
            outcome: 'failed',
            error,
            errorCode,
          })
          telemetry.terminal('start_call_failed', error, errorCode)
          telemetrySessionRef.current = null
          useCallStore.getState().patch({ phase: 'idle' })
          presentError(
            input.joinCallId && error instanceof Error && /group call is full/i.test(error.message)
              ? 'This group call is full'
              : input.joinCallId
                ? 'Unable to join this group call'
                : input.selectedInviteeIds
                  ? 'Unable to start the selected group call. Check membership and try again.'
                  : error instanceof Error && /camera/i.test(error.message)
                    ? 'Velora needs camera access for video calls'
                    : 'Velora needs microphone access to place calls',
          )
          return
        }
        await teardownOnce('start_call_failed', { errorMessage: 'Unable to set up the call' })
      } finally {
        outcomeBuffer?.stop()
        outgoingStartInFlightRef.current = false
      }
    },
    [
      assertCallSetupCurrent,
      beginCallSetup,
      currentAnswerAction,
      currentUserId,
      ensureCameraPermission,
      ensureMicPermission,
      ensureSocketConnected,
      enableDefaultVideoSpeaker,
      postAnswerSetup,
      presentError,
      router,
      stopRingingPreview,
      teardownOnce,
      waitForConfiguredAudioSession,
    ],
  )

  const startVoiceCall = useCallback(
    (input: StartCallInput) => startCall(input, 'VOICE'),
    [startCall],
  )
  const joinGroupCall = useCallback(
    async (input: { callId: string; conversationId: string; groupName: string }) => {
      const ringing = useCallStore.getState()
      if (
        ringing.phase === 'incoming_ringing' &&
        ringing.isGroupCall &&
        ringing.callId === input.callId
      ) {
        // Joining from the chat while this invitation still rings: stop the
        // local ringing without declining; the late join supersedes the
        // invitation on the server and stops it on the user's other devices.
        void veloraSystemCalls.dismissIncomingCall(
          input.callId,
          ringing.groupInvitationId ?? input.callId,
        )
        await teardownOnce('group_invitation_joined_from_chat')
      }
      await startCall(
        {
          conversationId: input.conversationId,
          peerName: input.groupName,
          isGroupCall: true,
          joinCallId: input.callId,
        },
        'VOICE',
      )
    },
    [startCall, teardownOnce],
  )
  const startVideoCall = useCallback(
    (input: StartCallInput) => startCall(input, 'VIDEO'),
    [startCall],
  )

  const { processNativeCallAction, processPendingNativeCallAction } = useNativeCallActions({
    isLoading,
    isAuthenticated,
    currentUserId,
    processingNativeActionIdsRef,
    completedNativeActionIdsRef,
    acceptingIncomingCallIdRef,
    outgoingStartInFlightRef,
    nativeActionRetryTimeoutRef,
    clearNativeActionRetryTimeout,
    isCurrentCall,
    teardownOnce,
    prepareIncomingCallFromState,
    prepareIncomingCallFromPayload,
    resumeAcceptedCall,
    acceptIncomingCall,
    endCall,
    ensureCallSocketConnected,
    rejectIncomingCall,
  })

  const switchCallType = useCallback(
    async (nextCallType: CallType) => {
      const state = useCallStore.getState()
      const socket = socketRef.current
      if (state.phase !== 'active' || !state.callId || !socket?.connected) return
      if (state.callType === nextCallType) return
      const callId = state.callId
      const setupToken = callSetupGenerationRef.current
      const isCallTypeSwitchCurrent = () => {
        const currentState = useCallStore.getState()
        return (
          isCallSetupCurrent(setupToken, callId) &&
          currentState.phase === 'active' &&
          currentState.callId === callId
        )
      }

      if (nextCallType === 'VIDEO') {
        let granted = false
        try {
          granted = await ensureCameraPermission()
        } catch {
          if (isCallTypeSwitchCurrent()) {
            presentError('Velora needs camera access for video calls')
          }
          return
        }
        if (!isCallTypeSwitchCurrent()) return
        if (!granted) {
          presentError('Velora needs camera access for video calls')
          return
        }
      }

      try {
        await emitAndWaitForEvent(
          socket,
          'set_call_type',
          { callId: state.callId, callType: nextCallType },
          {
            event: 'call_type_changed',
            timeoutMs: CALL_JOINED_TIMEOUT_MS,
            registry: waitRegistryRef.current,
            filter: (payload: CallTypeChangedPayload) =>
              payload.callId === state.callId && payload.callType === nextCallType,
          },
        )
      } catch (error) {
        if (isCallWaitCancelledError(error) || !isCallTypeSwitchCurrent()) return
        presentError('Unable to change call type')
        return
      }

      if (!isCallTypeSwitchCurrent()) return
      useCallStore.getState().patch({
        callType: nextCallType,
        remoteVideoState: nextCallType === 'VIDEO' ? 'waiting' : 'idle',
      })
      if (nextCallType === 'VIDEO') {
        try {
          await activateLocalVideo({ requestPermission: false, source: 'user' })
        } catch {
          if (isCallTypeSwitchCurrent()) presentError('Unable to enable video')
          return
        }
        if (!isCallTypeSwitchCurrent()) return
        const nativeAudioSessionState = await veloraSystemCalls
          .getNativeAudioSessionState()
          .catch(() => undefined)
        if (!isCallTypeSwitchCurrent()) return
        enableDefaultVideoSpeaker(nativeAudioSessionState)
      } else {
        deactivateLocalVideo()
        clearRemoteVideoRuntime('idle')
      }
    },
    [
      activateLocalVideo,
      clearRemoteVideoRuntime,
      deactivateLocalVideo,
      enableDefaultVideoSpeaker,
      ensureCameraPermission,
      isCallSetupCurrent,
      presentError,
    ],
  )

  const dismissCallError = useCallback(() => {
    useCallStore.getState().patch({ error: null })
  }, [])

  useEffect(() => {
    if ((callPhase !== 'active' && callPhase !== 'reconnecting') || !callId) {
      return
    }

    const handlePageExit = () => {
      void leaveCallFromLifecycle('app_closed')
    }

    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      return
    }

    window.addEventListener('pagehide', handlePageExit)
    window.addEventListener('beforeunload', handlePageExit)

    return () => {
      window.removeEventListener('pagehide', handlePageExit)
      window.removeEventListener('beforeunload', handlePageExit)
    }
  }, [callId, callPhase, leaveCallFromLifecycle])

  // Swiping the app away on Android destroys the activity and unmounts this
  // provider, while the call service keeps the process (and the microphone)
  // alive. Treat it as leaving the call. This effect is declared before the
  // socket cleanup below so its unmount runs while the socket is still open.
  const leaveCallFromLifecycleRef = useRef(leaveCallFromLifecycle)
  leaveCallFromLifecycleRef.current = leaveCallFromLifecycle
  useEffect(
    () => () => {
      if (Platform.OS !== 'android') return
      void leaveCallFromLifecycleRef.current('app_closed')
    },
    [],
  )

  useEffect(() => {
    const subscription = veloraSystemCalls.addCallActionListener((action) => {
      void processNativeCallAction(action)
    })

    return () => {
      subscription.remove()
    }
  }, [processNativeCallAction])

  useEffect(() => {
    const subscription = veloraSystemCalls.addAudioSessionActivatedListener(
      (event: AudioSessionActivatedEvent) => {
        debugCall(
          '[Call] Native audio session activated',
          JSON.stringify({
            at: event.at,
            timestampMs: event.timestampMs,
            category: event.category,
            mode: event.mode,
          }),
        )
      },
    )

    return () => {
      subscription.remove()
    }
  }, [])

  useEffect(() => {
    const subscription = veloraSystemCalls.addAudioSessionConfiguredListener(
      (event: AudioSessionConfiguredEvent) => {
        debugCall(
          '[Call] Native audio session configured',
          JSON.stringify({
            at: event.at,
            timestampMs: event.timestampMs,
            category: event.category,
            mode: event.mode,
            outputRouteTypes: event.outputRouteTypes,
            inputRouteTypes: event.inputRouteTypes,
            forcedSpeaker: event.forcedSpeaker,
            errorCode: event.errorCode ? safeCallErrorCode({ code: event.errorCode }) : undefined,
            routeErrorCode: event.routeErrorCode
              ? safeCallErrorCode({ code: event.routeErrorCode })
              : undefined,
          }),
        )
      },
    )

    return () => {
      subscription.remove()
    }
  }, [])

  useEffect(() => {
    const subscription = veloraSystemCalls.addAudioSessionRestoredListener(
      (event: AudioSessionRestoredEvent) => {
        debugCall('[Call] Native audio session restored', JSON.stringify(event))
        const audioRoute = toAudioRouteTelemetry({ configured: true, ...event })
        telemetrySessionRef.current?.record('audio_session_restored', {
          outcome: event.errorCode ? 'failed' : 'succeeded',
          errorCode: toAudioSessionRestoreCode(event),
          ...(audioRoute ? { details: { audioRoute } } : {}),
        })
      },
    )

    return () => {
      subscription.remove()
    }
  }, [])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = lastAppStateRef.current
      lastAppStateRef.current = nextState
      const callState = useCallStore.getState()
      const localVideoTrack =
        localStreamRef.current?.getVideoTracks()[0] ??
        ringingPreviewStreamRef.current?.getVideoTracks()[0]

      if (nextState !== 'active') {
        if (
          (nextState === 'background' || nextState === 'inactive') &&
          callState.callType === 'VIDEO' &&
          callState.cameraEnabled &&
          localVideoTrack
        ) {
          localVideoTrack.enabled = false
          void emitLocalVideoState(false)
          cameraPausedByBackgroundRef.current = true
        }
        return
      }

      if (
        previousState !== 'active' &&
        cameraPausedByBackgroundRef.current &&
        callState.callType === 'VIDEO'
      ) {
        if (localVideoTrack) {
          localVideoTrack.enabled = true
          void emitLocalVideoState(true).then((applied) => {
            const currentState = useCallStore.getState()
            if (
              applied &&
              currentState.phase === 'active' &&
              currentState.callType === 'VIDEO' &&
              currentState.callId === callState.callId
            ) {
              cameraPausedByBackgroundRef.current = false
              return
            }
            localVideoTrack.enabled = false
            // A foreground transition can race a short socket outage. Keep
            // the newest desired intent so the next authenticated rejoin can
            // reconcile it; only clear it when a connected command actually
            // failed or the call is no longer current.
            if (socketRef.current?.connected) {
              localVideoStateRef.current.desiredEnabled = false
            } else {
              localVideoStateRef.current.desiredEnabled = true
              cameraPausedByBackgroundRef.current = true
            }
          })
        } else {
          void activateLocalVideo({ requestPermission: false, source: 'foreground' })
            .then((activated) => {
              if (activated) cameraPausedByBackgroundRef.current = false
            })
            .catch(() => {
              const currentState = useCallStore.getState()
              if (
                socketRef.current?.connected &&
                currentState.phase === 'active' &&
                currentState.callType === 'VIDEO'
              ) {
                presentError('Unable to restore video')
              }
            })
        }
      }

      // Notification/full-screen actions are persisted by the Android receiver before
      // MainActivity is brought forward. The live native event may be missed while JS is
      // suspended, so always replay the persisted action when the app becomes active.
      processPendingNativeCallAction('app_resume')

      const resumedCallId = activeCallIdRef.current ?? useCallStore.getState().callId
      if (!resumedCallId) {
        return
      }

      void veloraSystemCalls
        .getNativeAudioSessionState()
        .then((state) => {
          debugCall(
            '[Call] audio_snapshot_loaded',
            JSON.stringify({
              callId: shortCallId(resumedCallId),
              source: 'app_resume',
              activated: state.isActivated === true,
              audioEnabled: state.isAudioEnabled === true,
              hasError: Boolean(state.errorCode),
            }),
          )
          telemetrySessionRef.current?.record('audio_snapshot_loaded', { outcome: 'succeeded' })
        })
        .catch(() => undefined)
    })

    return () => {
      subscription.remove()
    }
  }, [
    activateLocalVideo,
    emitLocalVideoState,
    presentError,
    processPendingNativeCallAction,
    socketRef,
  ])

  useEffect(() => {
    void flushCallTelemetry()
    const interval = setInterval(() => {
      void flushCallTelemetry()
    }, 15_000)
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void flushCallTelemetry()
      }
    })

    return () => {
      clearInterval(interval)
      appStateSubscription.remove()
    }
  }, [])

  useEffect(() => {
    if (callPhase !== 'active' || !callId) {
      return
    }

    rtcQualityCountersRef.current = null
    rtcQualityStreakRef.current = { degraded: 0, healthy: 0 }
    void sampleRtcQuality()
    const interval = setInterval(() => {
      void sampleRtcQuality()
    }, RTC_QUALITY_SAMPLE_INTERVAL_MS)

    return () => {
      clearInterval(interval)
    }
  }, [callId, callPhase, sampleRtcQuality])

  useCallSendBitrateRuntime({
    callId,
    callPhase,
    audioProducerRef,
    videoProducerRef,
    telemetrySessionRef,
  })

  useEffect(() => {
    if (isLoading || !isAuthenticated || !currentUserId) {
      return
    }

    processPendingNativeCallAction('auth_ready')
  }, [currentUserId, isAuthenticated, isLoading, processPendingNativeCallAction])

  useEffect(() => {
    const previousUserId = prewarmCredentialOwnerRef.current
    if (previousUserId && previousUserId !== currentUserId) {
      clearPrewarmedCallSocketCredentials(previousUserId)
      // An authenticated account switch does not pass through the signed-out
      // branch below. Tear down every old-account resource before a new
      // socket can be authenticated, otherwise a stale CallKit/media action
      // could continue using account A after account B is visible.
      invalidateCallSetup()
      clearWaitRegistry(waitRegistryRef.current)
      socketRef.current?.removeAllListeners()
      socketRef.current?.disconnect()
      socketRef.current = null
      callSocketPromisesRef.current.clear()
      socketConnectPromiseRef.current = null
      authRestorePromiseRef.current = null
      callSocketAuthenticatedRef.current = false
      pendingServerEndIntentsRef.current.clear()
      void teardownOnce('auth_account_changed')
    }
    prewarmCredentialOwnerRef.current = currentUserId
  }, [currentUserId, invalidateCallSetup, teardownOnce])

  useEffect(() => {
    if (isLoading) {
      return
    }

    if (!isAuthenticated || !currentUserId) {
      clearPrewarmedCallSocketCredentials()
      const pendingNativeAction = veloraSystemCalls.getPendingCallAction()?.action
      const pendingNativeAnswer =
        pendingNativeAction === 'answer' || pendingNativeAction === 'resume'
      const authHydrationError = useAuthStore.getState().authHydrationError
      if (pendingNativeAnswer && authHydrationError === 'network') {
        return
      }

      socketRef.current?.removeAllListeners()
      socketRef.current?.disconnect()
      socketRef.current = null
      pendingServerEndIntentsRef.current.clear()
      void teardownOnce('auth_lost')
      return
    }

    let socket: CallSocket

    try {
      socket = socketRef.current ?? createCallSocket()
    } catch (error) {
      presentError('Unable to set up the call')
      return
    }

    socketRef.current = socket

    const handleSocketReady = (payload?: CallSocketReadyPayload) => {
      callSocketAuthenticatedRef.current = true
      flushPendingLocalVideoProducerClosures()
      ;(payload?.recentTerminalCalls ?? []).forEach((terminalCall) => {
        handleTerminalCall(terminalCall, 'socket_ready_replay')
      })
      flushPendingServerEndIntents(socket)
      // A call that arrived by push is already ringing here; let the caller know now that the socket is up.
      const ringing = useCallStore.getState()
      if (ringing.phase === 'incoming_ringing' && ringing.callId) {
        socket.emit('call_ringing', { callId: ringing.callId })
      }
    }

    const handleConnect = () => {
      socketGenerationRef.current += 1
      if (
        controlPlaneRecoveringRef.current ||
        (useCallStore.getState().phase === 'reconnecting' && reconnectModeRef.current === 'local')
      ) {
        clearSocketDisconnectGraceTimeout()
        // `connect` fires before the namespace authentication handshake can
        // deliver `call_socket_ready`. The recovery is started by the
        // authenticated ensure-call-socket promise; only use this fast path
        // when the ready marker has already arrived.
        if (callSocketAuthenticatedRef.current) void recoverActiveCall()
      }
    }

    const handleDisconnect = (reason: string) => {
      const state = useCallStore.getState()
      const { callId: disconnectedCallId, phase } = state
      callSocketAuthenticatedRef.current = false
      debugCall(
        '[Call] socket_disconnected',
        JSON.stringify({
          callId: shortCallId(disconnectedCallId),
          reason,
          socketGeneration: socketGenerationRef.current,
        }),
      )
      telemetrySessionRef.current?.record('socket_disconnected', {
        outcome: 'failed',
        errorCode: reason === 'io server disconnect' ? 'socket_auth_failed' : 'network_unavailable',
      })

      if (phase === 'reconnecting') {
        if (reconnectModeRef.current === 'peer') {
          beginReconnectRecovery()
        }
        return
      }

      if (phase === 'active') {
        // A Socket.IO reconnect is a control-plane event. Keep existing
        // mediasoup transports and native audio alive while the socket
        // authenticates and rejoins the call room.
        controlPlaneRecoveringRef.current = true
      }

      if (!isBusyPhase(phase) || !disconnectedCallId) {
        return
      }

      telemetrySessionRef.current?.record('socket_reconnect_started', { outcome: 'started' })
      debugCall(
        '[Call] socket_reconnect_started',
        JSON.stringify({
          callId: shortCallId(disconnectedCallId),
          reason,
          socketGeneration: socketGenerationRef.current,
        }),
      )
      clearSocketDisconnectGraceTimeout()
      socketDisconnectGraceTimeoutRef.current = setTimeout(() => {
        if (callSocketAuthenticatedRef.current || !isCurrentCall(disconnectedCallId)) {
          return
        }

        telemetrySessionRef.current?.record('socket_reconnect_failed', {
          outcome: 'failed',
          errorCode: 'reconnect_exhausted',
        })
        void teardownOnce('socket_disconnect_grace_expired', {
          errorMessage: 'The call was interrupted',
          telemetryError: new Error('reconnect_exhausted'),
          telemetryErrorCode: 'reconnect_exhausted',
        })
      }, SOCKET_DISCONNECT_GRACE_MS)

      // An attempt made while the network is still down fails at once (the
      // socket token request cannot reach the server), so keep retrying until
      // the grace window closes instead of letting one failure end the call.
      const reconnectDeadlineMs = Date.now() + SOCKET_DISCONNECT_GRACE_MS
      const attemptReconnect = () => {
        void ensureCallSocketConnected(disconnectedCallId)
          .then(async (connectedSocket) => {
            await restorePreActiveCallMembership(connectedSocket, disconnectedCallId)
            const restoredState = useCallStore.getState()
            if (restoredState.callId !== disconnectedCallId || !isBusyPhase(restoredState.phase)) {
              return
            }
            clearSocketDisconnectGraceTimeout()
            telemetrySessionRef.current?.record('socket_reconnect_succeeded', {
              outcome: 'succeeded',
            })
            debugCall(
              '[Call] socket_reconnect_succeeded',
              JSON.stringify({
                callId: shortCallId(disconnectedCallId),
                socketGeneration: socketGenerationRef.current,
              }),
            )
            if (
              controlPlaneRecoveringRef.current ||
              useCallStore.getState().phase === 'reconnecting'
            ) {
              void recoverActiveCall()
            }
          })
          .catch((error) => {
            if (!isCurrentCall(disconnectedCallId)) return
            telemetrySessionRef.current?.record('socket_reconnect_failed', {
              outcome: 'failed',
              error,
              errorCode: getAcceptIncomingCallFailureCode(error),
            })
            if (
              callSocketAuthenticatedRef.current ||
              Date.now() + SOCKET_RECONNECT_RETRY_MS >= reconnectDeadlineMs
            ) {
              return
            }
            clearTimeoutRef(socketReconnectRetryTimeoutRef)
            socketReconnectRetryTimeoutRef.current = setTimeout(() => {
              socketReconnectRetryTimeoutRef.current = null
              if (
                callSocketAuthenticatedRef.current ||
                !isCurrentCall(disconnectedCallId) ||
                !isBusyPhase(useCallStore.getState().phase)
              ) {
                return
              }
              debugCall(
                '[Call] socket_reconnect_retry',
                JSON.stringify({ callId: shortCallId(disconnectedCallId) }),
              )
              attemptReconnect()
            }, SOCKET_RECONNECT_RETRY_MS)
          })
      }
      attemptReconnect()
    }

    const handleCallRejected = (payload: CallRejectedPayload) => {
      const state = useCallStore.getState()
      if (
        state.isGroupCall &&
        state.callId === payload.callId &&
        (payload.invitationId ?? payload.callId) !== state.groupInvitationId
      )
        return
      if (payload.isGroupCall || (state.isGroupCall && state.callId === payload.callId)) {
        rememberTerminalCall(
          terminalCallIdsRef.current,
          invitationTerminalKey(payload.callId, payload.invitationId),
        )
      } else rememberTerminalCall(terminalCallIdsRef.current, payload.callId)
      veloraSystemCalls.dismissIncomingCall(
        payload.callId,
        payload.invitationId ?? (payload.isGroupCall ? payload.callId : undefined),
      )
      if (!isCurrentCall(payload.callId)) {
        return
      }

      void teardownOnce('call_rejected', {
        errorMessage: getCallRejectedMessage(payload),
        telemetryErrorCode: payload.reason,
      })
    }

    const handleCallEnded = (payload: CallEndedPayload) => {
      handleTerminalCall(payload, 'live')
    }

    const handleProducerClosed = (payload: ProducerClosedPayload) => {
      if (!isCurrentCall(payload.callId)) return
      if (payload.kind === 'audio') {
        const state = useCallStore.getState()
        const ownerId = Object.keys(state.groupMicStates).find(
          (userId) => state.groupMicStates[userId]?.producerId === payload.producerId,
        )
        if (ownerId) {
          const groupMicStates = { ...state.groupMicStates }
          delete groupMicStates[ownerId]
          useCallStore.getState().patch({ groupMicStates })
        }
      }
      const remoteStream = remoteStreamRef.current
      if (payload.kind === 'video') {
        closedRemoteVideoProducerIdsRef.current.add(payload.producerId)
      }
      handledRemoteProducerIdsRef.current.delete(payload.producerId)
      queuedRemoteProducerMapRef.current.delete(payload.producerId)
      remoteVideoEnabledByProducerRef.current.delete(payload.producerId)
      remoteVideoRevisionByProducerRef.current.delete(payload.producerId)
      const entry = [...consumerMapRef.current.entries()].find(
        ([, consumer]) => consumer.producerId === payload.producerId,
      )
      if (!entry) {
        useCallStore.getState().patch({
          remoteStreamUrl: remoteStream?.toURL() ?? null,
          ...(payload.kind === 'video' ? { remoteVideoState: deriveRemoteVideoState() } : {}),
        })
        return
      }
      const [consumerId, consumer] = entry
      try {
        remoteStream?.removeTrack(consumer.track as unknown as MediaStreamTrack)
      } catch {
        // Best-effort media cleanup; the native resource may already be closed.
      }
      try {
        consumer.close()
      } catch {
        // Best-effort media cleanup; the native resource may already be closed.
      }
      consumerMapRef.current.delete(consumerId)
      useCallStore.getState().patch({
        remoteStreamUrl: remoteStream?.toURL() ?? null,
        ...(payload.kind === 'audio' && useCallStore.getState().isGroupCall
          ? {
              remoteAudioState: [...consumerMapRef.current.values()].some(
                (remaining) => remaining.kind === 'audio',
              )
                ? 'connected'
                : 'waiting',
            }
          : {}),
        ...(payload.kind === 'video' ? { remoteVideoState: deriveRemoteVideoState() } : {}),
      })
    }

    const handleCallTypeChanged = (payload: CallTypeChangedPayload) => {
      if (!isCurrentCall(payload.callId)) return
      veloraSystemCalls.setCallType(payload.callId, payload.callType)
      useCallStore.getState().patch({
        callType: payload.callType,
        remoteVideoState: payload.callType === 'VIDEO' ? 'waiting' : 'idle',
      })
      reconcileRemoteVideoProducerTombstones(
        closedRemoteVideoProducerIdsRef.current,
        [
          ...remoteVideoEnabledByProducerRef.current.keys(),
          ...[...consumerMapRef.current.values()]
            .filter((consumer) => consumer.kind === 'video')
            .map((consumer) => consumer.producerId),
        ],
        new Set(),
      )
      remoteVideoEnabledByProducerRef.current.clear()
      remoteVideoRevisionByProducerRef.current.clear()
      for (const [producerId, producer] of queuedRemoteProducerMapRef.current) {
        if (producer.kind === 'video') queuedRemoteProducerMapRef.current.delete(producerId)
      }
      // A live call-type transition is itself an authoritative boundary. The
      // old producer set has been discarded above, so VIDEO can immediately
      // derive from the next producer/state event without waiting for a
      // rejoin-only snapshot that will never arrive on this path.
      markRemoteVideoSnapshotReady(payload.callType === 'VIDEO')
      if (payload.callType === 'VOICE') {
        deactivateLocalVideo()
        clearRemoteVideoRuntime('idle')
      }
    }

    const handleVideoStateChanged = (payload: VideoStateChangedPayload) => {
      if (!isCurrentCall(payload.callId) || payload.userId === currentUserId) return
      if (
        !isRemoteVideoProducerCurrent(closedRemoteVideoProducerIdsRef.current, payload.producerId)
      ) {
        return
      }

      const currentRevision = remoteVideoRevisionByProducerRef.current.get(payload.producerId)
      if (payload.revision === undefined && currentRevision !== undefined && currentRevision > 0) {
        return
      }
      if (
        payload.revision !== undefined &&
        !shouldApplyRemoteVideoRevision(
          currentRevision,
          payload.revision,
          remoteVideoEnabledByProducerRef.current.get(payload.producerId),
          payload.enabled,
        )
      ) {
        return
      }
      remoteVideoEnabledByProducerRef.current.set(payload.producerId, payload.enabled)
      if (payload.revision !== undefined) {
        remoteVideoRevisionByProducerRef.current.set(payload.producerId, payload.revision)
      } else if (currentRevision === undefined) {
        remoteVideoRevisionByProducerRef.current.set(payload.producerId, 0)
      }
      const videoConsumer = [...consumerMapRef.current.values()].find(
        (consumer) => consumer.producerId === payload.producerId && consumer.kind === 'video',
      )

      if (videoConsumer && !videoConsumer.closed) {
        if (payload.enabled) videoConsumer.resume()
        else videoConsumer.pause()
      }

      useCallStore.getState().patch({
        remoteVideoState: deriveRemoteVideoState(),
      })
    }

    const handlePeerLeft = (payload: PeerLeftPayload) => {
      if (!isCurrentCall(payload.callId)) {
        return
      }

      const state = useCallStore.getState()
      if (state.isGroupCall) {
        const groupMicStates = { ...state.groupMicStates }
        delete groupMicStates[payload.userId]
        useCallStore.getState().patch({
          groupParticipantIds: state.groupParticipantIds.filter((id) => id !== payload.userId),
          groupReconnectingUserIds: state.groupReconnectingUserIds.filter(
            (id) => id !== payload.userId,
          ),
          groupMicStates,
        })
        return
      }

      clearPeerLeftFallback()
      peerLeftTimeoutRef.current = setTimeout(() => {
        void teardownOnce('peer_left', {
          errorMessage: 'The call was interrupted',
        })
      }, PEER_LEFT_GRACE_MS)
    }

    const handleIncomingCallEvent = (payload: IncomingCallPayload) => {
      void handleIncomingCall(payload)
    }

    const handleNewProducer = (payload: NewProducerPayload) => {
      if (payload.kind === 'video') {
        closedRemoteVideoProducerIdsRef.current.delete(payload.producerId)
      }
      void consumeRemoteProducer(payload)
    }

    const handleGroupCallIdentityChanged = (payload: GroupCallIdentityChangedPayload) => {
      const patch = getGroupCallIdentityPatch(useCallStore.getState(), payload)
      if (patch) useCallStore.getState().patch(patch)
    }

    const handleGroupMicStateChanged = (payload: GroupMicStateChangedPayload) => {
      if (!isCurrentCall(payload.callId) || payload.userId === currentUserId) return
      const state = useCallStore.getState()
      if (!state.isGroupCall) return
      const previous = state.groupMicStates[payload.userId]
      if (
        !previous ||
        previous.producerId !== payload.producerId ||
        previous.revision >= payload.revision
      )
        return
      useCallStore.getState().patch({
        groupMicStates: {
          ...state.groupMicStates,
          [payload.userId]: {
            producerId: payload.producerId,
            enabled: payload.enabled,
            revision: payload.revision,
          },
        },
      })
    }

    const handleNewPeer = (payload: NewPeerPayload) => {
      if (!isCurrentCall(payload.callId)) return
      const state = useCallStore.getState()
      if (!state.isGroupCall || state.groupParticipantIds.includes(payload.userId)) return
      useCallStore.getState().patch({
        groupParticipantIds: [...state.groupParticipantIds, payload.userId],
        groupReconnectingUserIds: state.groupReconnectingUserIds.filter(
          (id) => id !== payload.userId,
        ),
      })
    }

    const handleCallRinging = (payload: CallRingingPayload) => {
      const state = useCallStore.getState()
      if (state.direction !== 'outgoing' || state.callId !== payload.callId || state.remoteRinging)
        return
      useCallStore.getState().patch({ remoteRinging: true })
    }

    const handleCallAnswered = (payload: CallAnsweredPayload) => {
      const current = useCallStore.getState()
      if (
        current.isGroupCall &&
        current.callId === payload.callId &&
        payload.answeredElsewhere &&
        (payload.invitationId ?? payload.callId) !== current.groupInvitationId
      )
        return
      if (!isCurrentCall(payload.callId)) return

      const state = useCallStore.getState()
      const localIncomingAction = incomingAnswerActionRef.current
      const otherDeviceWon = Boolean(
        localIncomingAction &&
        acceptingIncomingCallIdRef.current === payload.callId &&
        localIncomingAction.callId === payload.callId &&
        (payload.answeredElsewhere ||
          (payload.answerActionId && localIncomingAction.actionId !== payload.answerActionId)),
      )

      // The atomic accept ACK can be delayed or lost. If another device that
      // shares this account won, do not wait for the local retry timeout: fail
      // the pending CallKit action and cancel this setup generation now. Group
      // calls use a device-directed flag so the winner's rejoin action stays private.
      if (otherDeviceWon && localIncomingAction) {
        veloraSystemCalls.completePendingAnswer(
          localIncomingAction.actionId,
          false,
          'answered_elsewhere',
        )
        void teardownOnce('answered_elsewhere', {
          telemetryErrorCode: 'answered_elsewhere',
        })
        return
      }

      // A second device under the same recipient account can answer before
      // this device has tapped Answer. That device is not in the call room,
      // so the gateway also sends this event to the recipient's user room.
      // Resolve this incoming UI immediately instead of waiting for APNs.
      if (state.phase === 'incoming_ringing' && !acceptingIncomingCallIdRef.current) {
        void veloraSystemCalls.dismissIncomingCall(payload.callId)
        void teardownOnce('answered_elsewhere', {
          telemetryErrorCode: 'answered_elsewhere',
        })
        return
      }

      callAnsweredRef.current = true
    }

    const handleCallLeft = (payload: { callId: string; actionId?: string }) => {
      const pending = pendingServerEndIntentsRef.current.get(payload.callId)
      if (pending && pending.actionId === payload.actionId) {
        pendingServerEndIntentsRef.current.delete(payload.callId)
      }
    }

    const handleGroupInvitationState = (payload: GroupInvitationStatePayload) => {
      const patch = getGroupInvitationPatch(useCallStore.getState(), payload)
      if (patch) useCallStore.getState().patch(patch)
    }

    socket.on('connect', handleConnect)
    socket.on('call_socket_ready', handleSocketReady)
    socket.on('disconnect', handleDisconnect)
    socket.on('incoming_call', handleIncomingCallEvent)
    socket.on('new_peer', handleNewPeer)
    socket.on('new_producer', handleNewProducer)
    socket.on('group_mic_state_changed', handleGroupMicStateChanged)
    socket.on('group_call_identity_changed', handleGroupCallIdentityChanged)
    socket.on('group_invitation_state', handleGroupInvitationState)
    socket.on('producer_closed', handleProducerClosed)
    socket.on('call_type_changed', handleCallTypeChanged)
    socket.on('video_state_changed', handleVideoStateChanged)
    socket.on('call_answered', handleCallAnswered)
    socket.on('call_ringing', handleCallRinging)
    socket.on('call_rejected', handleCallRejected)
    socket.on('peer_reconnecting', handlePeerReconnecting)
    socket.on('peer_reconnected', handlePeerReconnected)
    socket.on('peer_left', handlePeerLeft)
    socket.on('call_ended', handleCallEnded)
    socket.on('call_left', handleCallLeft)

    void ensureCallSocketConnected('runtime').catch(() => undefined)

    return () => {
      socket.off('connect', handleConnect)
      socket.off('call_socket_ready', handleSocketReady)
      socket.off('disconnect', handleDisconnect)
      socket.off('call_rejected', handleCallRejected)
      socket.off('peer_reconnecting', handlePeerReconnecting)
      socket.off('peer_reconnected', handlePeerReconnected)
      socket.off('peer_left', handlePeerLeft)
      socket.off('call_ended', handleCallEnded)
      socket.off('call_left', handleCallLeft)
      socket.off('incoming_call', handleIncomingCallEvent)
      socket.off('new_peer', handleNewPeer)
      socket.off('new_producer', handleNewProducer)
      socket.off('group_mic_state_changed', handleGroupMicStateChanged)
      socket.off('group_call_identity_changed', handleGroupCallIdentityChanged)
      socket.off('group_invitation_state', handleGroupInvitationState)
      socket.off('producer_closed', handleProducerClosed)
      socket.off('call_type_changed', handleCallTypeChanged)
      socket.off('video_state_changed', handleVideoStateChanged)
      socket.off('call_answered', handleCallAnswered)
      socket.off('call_ringing', handleCallRinging)
    }
  }, [
    consumeRemoteProducer,
    currentUserId,
    activateLocalVideo,
    clearRemoteVideoRuntime,
    deriveRemoteVideoState,
    deactivateLocalVideo,
    flushPendingLocalVideoProducerClosures,
    flushPendingServerEndIntents,
    beginReconnectRecovery,
    clearSocketDisconnectGraceTimeout,
    controlPlaneRecoveringRef,
    handlePeerReconnected,
    handlePeerReconnecting,
    handleIncomingCall,
    handleTerminalCall,
    ensureCallSocketConnected,
    isAuthenticated,
    isCurrentCall,
    isLoading,
    handledRemoteProducerIdsRef,
    markRemoteVideoSnapshotReady,
    presentError,
    queuedRemoteProducerMapRef,
    recoverActiveCall,
    remoteVideoEnabledByProducerRef,
    remoteVideoRevisionByProducerRef,
    restorePreActiveCallMembership,
    teardownOnce,
    clearPeerLeftFallback,
  ])

  useEffect(() => {
    const waitRegistry = waitRegistryRef.current
    const callSocketPromises = callSocketPromisesRef.current
    const pendingServerEndIntents = pendingServerEndIntentsRef.current

    return () => {
      invalidateCallSetup()
      outgoingStartInFlightRef.current = false
      socketRef.current?.removeAllListeners()
      socketRef.current?.disconnect()
      socketRef.current = null
      clearSocketDisconnectGraceTimeout()
      callSocketPromises.clear()
      socketConnectPromiseRef.current = null
      callSocketAuthenticatedRef.current = false
      pendingServerEndIntents.clear()
      stopTimer()
      clearNativeActionRetryTimeout()
      clearRemoteAudioFallback()
      clearPeerLeftFallback()
      clearGroupInvitationTimeout()
      clearMediaTransportDisconnectTimeouts()
      clearWaitRegistry(waitRegistry)
      cancelAllAudioSessionWaits()
    }
  }, [
    clearNativeActionRetryTimeout,
    cancelAllAudioSessionWaits,
    clearMediaTransportDisconnectTimeouts,
    clearGroupInvitationTimeout,
    clearPeerLeftFallback,
    clearRemoteAudioFallback,
    clearSocketDisconnectGraceTimeout,
    invalidateCallSetup,
    stopTimer,
  ])

  const value = useMemo<UseCallValue>(
    () => ({
      inviteGroupMember,
      startVoiceCall,
      joinGroupCall,
      startVideoCall,
      acceptIncomingCall,
      rejectIncomingCall,
      endCall,
      toggleMute,
      toggleSpeaker,
      toggleCamera,
      switchCamera,
      switchCallType,
      recordCallScreenVisible,
      dismissCallError,
    }),
    [
      inviteGroupMember,
      acceptIncomingCall,
      dismissCallError,
      endCall,
      rejectIncomingCall,
      startVoiceCall,
      joinGroupCall,
      startVideoCall,
      toggleMute,
      toggleSpeaker,
      toggleCamera,
      switchCamera,
      switchCallType,
      recordCallScreenVisible,
    ],
  )

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>
}
