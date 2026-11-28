import type { CallSocket } from '../../types/call.types'

export type CallOutcome = 'answered' | 'ended' | 'rejected'

// The server rings the callee before it acknowledges initiate_call to the
// caller, and the app registers the native call before it starts waiting for
// the answer. A call_answered, call_ended or call_rejected that arrives in
// either gap used to be lost, which left the caller ringing while the callee
// sat in a silent call. Listen from before initiate_call and keep the first
// outcome per call until the caller knows its call id.
export const createCallOutcomeBuffer = (socket: CallSocket) => {
  const outcomes = new Map<string, CallOutcome>()
  const remember = (outcome: CallOutcome) => (payload: { callId?: string } | undefined) => {
    const callId = payload?.callId
    if (callId && !outcomes.has(callId)) outcomes.set(callId, outcome)
  }
  const onAnswered = remember('answered')
  const onEnded = remember('ended')
  const onRejected = remember('rejected')
  socket.on('call_answered', onAnswered)
  socket.on('call_ended', onEnded)
  socket.on('call_rejected', onRejected)
  let stopped = false
  return {
    take: (callId: string): CallOutcome | undefined => outcomes.get(callId),
    stop: () => {
      if (stopped) return
      stopped = true
      socket.off('call_answered', onAnswered)
      socket.off('call_ended', onEnded)
      socket.off('call_rejected', onRejected)
      outcomes.clear()
    },
  }
}

export type CallOutcomeBuffer = ReturnType<typeof createCallOutcomeBuffer>
