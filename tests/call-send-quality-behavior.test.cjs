const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')

const loadTypeScriptModule = (file, mocks = {}) => {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loadedModule = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(
    (specifier) => (Object.hasOwn(mocks, specifier) ? mocks[specifier] : require(specifier)),
    loadedModule,
    loadedModule.exports,
  )
  return loadedModule.exports
}

const constants = loadTypeScriptModule('src/lib/call/callConstants.ts')
const sendQuality = loadTypeScriptModule('src/lib/call/callSendQuality.ts', {
  './callConstants': constants,
  './rtcStats': loadTypeScriptModule('src/lib/call/rtcStats.ts'),
})

const report = (remote) =>
  new Map([
    ['o', { id: 'o', type: 'outbound-rtp', kind: 'audio', packetsSent: remote.sent ?? 100 }],
    ['r', { id: 'r', type: 'remote-inbound-rtp', kind: 'audio', ...remote }],
  ])

const fakeProducer = () => {
  const producer = {
    closed: false,
    remote: { fractionLost: 0, roundTripTime: 0.05 },
    applied: [],
    failures: 0,
    getStats: async () => report(producer.remote),
    setRtpEncodingParameters: async (encoding) => {
      if (producer.failures > 0) {
        producer.failures -= 1
        throw new Error('not supported')
      }
      producer.applied.push(encoding)
    },
  }
  return producer
}

const setup = () => {
  const refs = { audio: fakeProducer(), video: null, now: 0, failed: [] }
  const controller = sendQuality.createSendBitrateController({
    getAudioProducer: () => refs.audio,
    getVideoProducer: () => refs.video,
    onApplied: () => {},
    onFailed: (kind) => refs.failed.push(kind),
    now: () => refs.now,
  })
  const run = async (count) => {
    for (let index = 0; index < count; index += 1) await controller.tick()
  }
  return { refs, controller, run }
}

const lossy = { fractionLost: 0.1, roundTripTime: 0.05 }
const clean = { fractionLost: 0, roundTripTime: 0.05 }

test('a healthy link never touches the encoders', async () => {
  const { refs, run } = setup()
  refs.video = fakeProducer()
  await run(10)
  assert.deepEqual(refs.audio.applied, [])
  assert.deepEqual(refs.video.applied, [])
})

test('two lossy samples lower voice and camera, one does not', async () => {
  const { refs, run } = setup()
  refs.video = fakeProducer()
  refs.audio.remote = lossy
  await run(1)
  assert.deepEqual(refs.audio.applied, [])
  await run(3)
  assert.deepEqual(refs.audio.applied, [constants.SEND_AUDIO_ENCODING.weak])
  assert.deepEqual(refs.video.applied, [constants.SEND_VIDEO_ENCODING.weak])
})

test('a long round trip alone counts as weak', async () => {
  const { refs, controller, run } = setup()
  refs.audio.remote = { fractionLost: 0, roundTripTime: 0.6 }
  await run(2)
  assert.equal(controller.getLevel(), 'weak')
})

test('recovery needs a full healthy streak', async () => {
  const { refs, run } = setup()
  refs.audio.remote = lossy
  await run(2)
  refs.audio.remote = clean
  await run(constants.SEND_QUALITY_RECOVER_SAMPLE_COUNT - 1)
  assert.equal(refs.audio.applied.length, 1)
  await run(1)
  assert.deepEqual(refs.audio.applied.at(-1), constants.SEND_AUDIO_ENCODING.normal)
})

test('a camera turned on while the link is weak starts at the weak level', async () => {
  const { refs, run } = setup()
  refs.audio.remote = lossy
  await run(2)
  refs.video = fakeProducer()
  await run(1)
  assert.deepEqual(refs.video.applied, [constants.SEND_VIDEO_ENCODING.weak])
})

test('a failed change is retried only after the delay', async () => {
  const { refs, run } = setup()
  refs.audio.remote = lossy
  refs.audio.failures = 1
  await run(4)
  assert.deepEqual(refs.failed, ['audio'])
  assert.deepEqual(refs.audio.applied, [])
  refs.now = constants.SEND_BITRATE_RETRY_DELAY_MS
  await run(1)
  assert.deepEqual(refs.audio.applied, [constants.SEND_AUDIO_ENCODING.weak])
})

test('loss falls back to the counters when the report has no fraction', () => {
  const first = sendQuality.readSendLinkSample(report({ sent: 100, packetsLost: 0 }), null)
  assert.equal(first.sample.packetLossRate, null)
  const second = sendQuality.readSendLinkSample(
    report({ sent: 200, packetsLost: 10 }),
    first.counters,
  )
  assert.equal(second.sample.packetLossRate, 0.1)
})

test('the call provider runs the sender side bitrate loop', () => {
  const provider = fs.readFileSync(path.join(root, 'src/providers/CallProvider.tsx'), 'utf8')
  assert.match(provider, /useCallSendBitrateRuntime\(\{\n {4}callId,\n {4}callPhase,/)
})
