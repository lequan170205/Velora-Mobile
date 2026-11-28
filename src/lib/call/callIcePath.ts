// Reads which ICE candidate pair a WebRTC transport selected, so telemetry
// can show whether a call went direct or through the TURN relay, and over
// which protocol the phone reached the relay. Only candidate types and
// protocols are kept: no address, port or other identifying detail.

export type CallIceCandidateType = 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown'

export type CallIcePath = {
  transport: 'send' | 'recv'
  localCandidateType: CallIceCandidateType
  remoteCandidateType: CallIceCandidateType
  protocol: 'udp' | 'tcp' | 'unknown'
  /** Protocol between the phone and the TURN server; null unless relayed. */
  relayProtocol: 'udp' | 'tcp' | 'tls' | 'unknown' | null
}

type StatsEntry = Record<string, unknown> & { type?: unknown; id?: unknown }
export type CallIceStatsReport = {
  forEach: (callback: (value: StatsEntry) => void) => void
  get: (id: string) => StatsEntry | undefined
}

const candidateType = (value: unknown): CallIceCandidateType =>
  value === 'host' || value === 'srflx' || value === 'prflx' || value === 'relay'
    ? value
    : 'unknown'

const transportProtocol = (value: unknown): CallIcePath['protocol'] => {
  const protocol = typeof value === 'string' ? value.toLowerCase() : ''
  return protocol === 'udp' || protocol === 'tcp' ? protocol : 'unknown'
}

const relayProtocol = (value: unknown): NonNullable<CallIcePath['relayProtocol']> => {
  const protocol = typeof value === 'string' ? value.toLowerCase() : ''
  return protocol === 'udp' || protocol === 'tcp' || protocol === 'tls' ? protocol : 'unknown'
}

export const selectedCallIcePath = (
  report: CallIceStatsReport,
  transport: CallIcePath['transport'],
): CallIcePath | null => {
  const entries: StatsEntry[] = []
  report.forEach((entry) => entries.push(entry))
  const transportEntry = entries.find(
    (entry) => entry.type === 'transport' && typeof entry.selectedCandidatePairId === 'string',
  )
  // Older WebRTC builds omit the transport entry and flag the pair instead.
  const pair: StatsEntry | undefined =
    (transportEntry ? report.get(transportEntry.selectedCandidatePairId as string) : undefined) ??
    entries.find(
      (entry) =>
        entry.type === 'candidate-pair' &&
        entry.state === 'succeeded' &&
        (entry.selected === true || entry.nominated === true),
    )
  if (!pair || typeof pair.localCandidateId !== 'string') return null
  const local = report.get(pair.localCandidateId)
  if (!local) return null
  const remote =
    typeof pair.remoteCandidateId === 'string' ? report.get(pair.remoteCandidateId) : undefined
  const localCandidateType = candidateType(local.candidateType)
  return {
    transport,
    localCandidateType,
    remoteCandidateType: candidateType(remote?.candidateType),
    protocol: transportProtocol(local.protocol),
    relayProtocol: localCandidateType === 'relay' ? relayProtocol(local.relayProtocol) : null,
  }
}
