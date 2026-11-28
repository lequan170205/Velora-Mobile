const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')

const load = (relative) => {
  const file = path.join(root, relative)
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: file,
  }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(require, loaded, loaded.exports)
  return loaded.exports
}

const { createCallOutcomeBuffer } = load('src/lib/call/callOutcomeBuffer.ts')
const { selectedCallIcePath } = load('src/lib/call/callIcePath.ts')

test('an answer that arrives before call_joined is kept for the caller', () => {
  const socket = new EventEmitter()
  const buffer = createCallOutcomeBuffer(socket)

  // 28 Nov 2026, call 6242d91a: the callee answered 5 s before the caller
  // received call_joined, and the caller kept ringing.
  socket.emit('call_answered', { callId: 'call-1', userId: 'callee' })
  socket.emit('call_ended', { callId: 'call-1' })

  assert.equal(buffer.take('call-1'), 'answered')
  assert.equal(buffer.take('other-call'), undefined)
  buffer.stop()
  assert.equal(socket.listenerCount('call_answered'), 0)
  assert.equal(socket.listenerCount('call_ended'), 0)
  assert.equal(socket.listenerCount('call_rejected'), 0)
  assert.equal(buffer.take('call-1'), undefined)
})

test('a decline before call_joined is kept as rejected', () => {
  const socket = new EventEmitter()
  const buffer = createCallOutcomeBuffer(socket)
  socket.emit('call_rejected', { callId: 'call-2' })
  assert.equal(buffer.take('call-2'), 'rejected')
  buffer.stop()
  buffer.stop()
})

test('the outgoing call checks the buffer before it waits and always stops it', () => {
  const source = fs.readFileSync(path.join(root, 'src/providers/CallProvider.tsx'), 'utf8')
  const start = source.indexOf(
    'if (!lateJoinRequest) outcomeBuffer = createCallOutcomeBuffer(socket)',
  )
  const initiate = source.indexOf("'initiate_call',", start)
  const take = source.indexOf('outcomeBuffer?.take(joined.callId)', initiate)
  assert.ok(start > 0 && initiate > start, 'buffer starts before initiate_call is sent')
  assert.ok(take > initiate, 'buffered outcome is used once the call id is known')
  assert.ok(
    source.split('outcomeBuffer?.stop()').length - 1 >= 2,
    'buffer is stopped on every path',
  )
})

const report = (entries) => {
  const map = new Map(entries.map((entry) => [entry.id, entry]))
  return { forEach: (fn) => map.forEach((value) => fn(value)), get: (id) => map.get(id) }
}

test('a call relayed through TURN over TLS is reported as relay/tls', () => {
  const path_ = selectedCallIcePath(
    report([
      { id: 'T1', type: 'transport', selectedCandidatePairId: 'CP1' },
      { id: 'CP1', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R1' },
      {
        id: 'L1',
        type: 'local-candidate',
        candidateType: 'relay',
        protocol: 'udp',
        relayProtocol: 'tls',
        address: '203.0.113.7',
      },
      { id: 'R1', type: 'remote-candidate', candidateType: 'host', protocol: 'udp' },
    ]),
    'recv',
  )
  assert.deepEqual(path_, {
    transport: 'recv',
    localCandidateType: 'relay',
    remoteCandidateType: 'host',
    protocol: 'udp',
    relayProtocol: 'tls',
  })
  assert.equal(JSON.stringify(path_).includes('203.0.113.7'), false, 'no address is kept')
})

test('a direct call found through a nominated pair has no relay protocol', () => {
  const path_ = selectedCallIcePath(
    report([
      { id: 'CPx', type: 'candidate-pair', state: 'in-progress', localCandidateId: 'Lx' },
      {
        id: 'CP2',
        type: 'candidate-pair',
        state: 'succeeded',
        nominated: true,
        localCandidateId: 'L2',
        remoteCandidateId: 'R2',
      },
      { id: 'L2', type: 'local-candidate', candidateType: 'srflx', protocol: 'UDP' },
      { id: 'R2', type: 'remote-candidate', candidateType: 'host' },
    ]),
    'send',
  )
  assert.deepEqual(path_, {
    transport: 'send',
    localCandidateType: 'srflx',
    remoteCandidateType: 'host',
    protocol: 'udp',
    relayProtocol: null,
  })
})

test('no selected pair yields no path', () => {
  assert.equal(selectedCallIcePath(report([{ id: 'x', type: 'codec' }]), 'recv'), null)
})
