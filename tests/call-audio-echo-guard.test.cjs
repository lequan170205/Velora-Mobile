const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')

const iosModule = read('modules/velora-system-calls/ios/VeloraSystemCallsModule.swift')
const androidModule = read(
  'modules/velora-system-calls/android/src/main/java/expo/modules/velorasystemcalls/VeloraSystemCallsModule.kt',
)
const androidAudioMode = read(
  'modules/velora-system-calls/android/src/main/java/expo/modules/velorasystemcalls/VeloraCallAudioMode.kt',
)
const callProvider = read('src/providers/CallProvider.tsx')

const sliceBetween = (source, start, end) => {
  const from = source.indexOf(start)
  assert.notEqual(from, -1, `missing ${start}`)
  const to = source.indexOf(end, from + start.length)
  assert.notEqual(to, -1, `missing ${end} after ${start}`)
  return source.slice(from, to)
}

function loadRestoreCode() {
  const source = read('src/lib/call/callPolicies.ts')
  const fn = sliceBetween(
    source,
    'export const toAudioSessionRestoreCode',
    '\nexport const toAudioRouteTelemetry',
  )
  const compiled = ts.transpileModule(fn, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', compiled)(module, module.exports)
  return module.exports.toAudioSessionRestoreCode
}

test('iOS watches the call audio session for as long as it is configured', () => {
  const configure = sliceBetween(
    iosModule,
    'private func configureWebRtcAudioSession',
    'private func startAudioSessionGuard',
  )
  assert.match(configure, /isAudioSessionConfigured = true[\s\S]*startAudioSessionGuard\(\)/)

  const reset = sliceBetween(iosModule, 'private func resetAudioConfigurationState', '}')
  assert.match(reset, /stopAudioSessionGuard\(\)/)

  const start = sliceBetween(
    iosModule,
    'private func startAudioSessionGuard',
    'private func stopAudioSessionGuard',
  )
  assert.match(start, /AVAudioSession\.routeChangeNotification/)
  assert.match(start, /Timer\(timeInterval:/)
})

test('iOS puts playAndRecord/voiceChat back and only then restores the speaker', () => {
  const enforce = sliceBetween(
    iosModule,
    'private func enforceCallAudioSession',
    'private func resetAudioConfigurationState',
  )
  assert.match(enforce, /guard isAudioSessionConfigured, isNativeAudioSessionActivated/)
  assert.match(enforce, /guard fromCategory != \.playAndRecord \|\| fromMode != \.voiceChat else/)
  assert.match(enforce, /configuration\.mode = AVAudioSession\.Mode\.voiceChat\.rawValue/)
  assert.match(
    enforce,
    /errorCode == nil, speakerOverrideEnabled[\s\S]*overrideOutputAudioPort\(\.speaker\)/,
  )
  assert.match(enforce, /maxAudioSessionRestoresPerActivation/)
  assert.match(enforce, /eventSink\?\(audioSessionRestoredEvent, payload\)/)
  assert.match(iosModule, /audioSessionRestoredEvent\n\s*\)/)
})

test('a restored session is recorded on the current call telemetry', () => {
  assert.match(callProvider, /addAudioSessionRestoredListener/)
  assert.match(
    callProvider,
    /telemetrySessionRef\.current\?\.record\('audio_session_restored', \{[\s\S]*errorCode: toAudioSessionRestoreCode\(event\)/,
  )
})

test('restore code names the session that took over and fits the telemetry limit', () => {
  const toAudioSessionRestoreCode = loadRestoreCode()
  assert.equal(
    toAudioSessionRestoreCode({ fromCategory: 'Playback', fromMode: 'MoviePlayback' }),
    'from_Playback_MoviePlayback',
  )
  assert.equal(
    toAudioSessionRestoreCode({
      fromCategory: 'SoloAmbient',
      fromMode: 'Default',
      errorCode: 'audio_session_restore_failed',
    }),
    'from_SoloAmbient_Default_audiosessionrestorefaile',
  )
  assert.equal(
    toAudioSessionRestoreCode({ fromCategory: '', fromMode: '' }),
    'from_unknown_unknown',
  )
  assert.ok(
    toAudioSessionRestoreCode({
      fromCategory: 'x'.repeat(200),
      fromMode: 'y'.repeat(200),
      errorCode: 'z'.repeat(200),
    }).length <= 80,
  )
})

test('Android switches to communication mode while a call is active', () => {
  const setActive = sliceBetween(
    androidModule,
    'Function("setCallActive")',
    'Function("setCallType")',
  )
  assert.match(setActive, /if \(active\) \{\s*VeloraCallAudioMode\.enter\(context, callId\)/)
  for (const name of ['endCall', 'reportCallFailed', 'dismissIncomingCall']) {
    const fn = sliceBetween(androidModule, `Function("${name}")`, '}')
    assert.match(fn, /VeloraCallAudioMode\.leave\(context, callId\)/, name)
  }
  assert.match(
    androidModule,
    /Function\("setSpeakerEnabled"\) \{ enabled: Boolean ->\s*VeloraCallAudioMode\.setSpeaker\(context, enabled\)/,
  )

  assert.match(androidAudioMode, /audioManager\.mode = AudioManager\.MODE_IN_COMMUNICATION/)
  const leave = sliceBetween(androidAudioMode, 'fun leave', 'fun setSpeaker')
  assert.match(leave, /if \(activeCallId != callId\) return/)
})
