const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')

const loadReelCreator = () => {
  const compiled = ts.transpileModule(read('src/lib/reel-creator.ts'), {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS },
  }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(() => ({}), loaded, loaded.exports)
  return loaded.exports
}

test('a just-published reel takes its shape from the phone copy', () => {
  const { withLocalSourceShape } = loadReelCreator()
  assert.equal(withLocalSourceShape({}, 2340, 1080).sourceOrientation, 'LANDSCAPE')
  assert.equal(withLocalSourceShape({}, 2340, 1080).sourceAspectRatio, 2340 / 1080)
  assert.equal(withLocalSourceShape({}, 1080, 1920).sourceOrientation, 'PORTRAIT')
})

test('the server shape wins, and unknown sizes change nothing', () => {
  const { withLocalSourceShape } = loadReelCreator()
  const known = { sourceOrientation: 'PORTRAIT' }
  assert.equal(withLocalSourceShape(known, 2340, 1080), known)
  const unknown = {}
  assert.equal(withLocalSourceShape(unknown, undefined, undefined), unknown)
})

test('a rejected upload shows as failed even while the phone copy plays', () => {
  const source = read('src/components/reels/ReelFeedItem.tsx')
  assert.match(source, /const isFailed = isReelMediaFailed\(displayReel\)\n/)
  assert.match(source, /isFailed \|\|\s*hasPlaybackError \? \(/)
  assert.match(source, /getStablePlaybackContentFit\(shapedReel\)/)
})
