const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')

const compiled = ts.transpileModule(read('src/lib/reelStreamUrl.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText
const loaded = { exports: {} }
new Function('module', 'exports', compiled)(loaded, loaded.exports)
const { getReplacementStreamUrl } = loaded.exports

const saved = 'https://cdn.example.com/reels/u/upload/master.m3u8'
const current = 'https://cdn.example.com/reels/u/upload/attempt/master.m3u8'

test('the server URL replaces a different saved URL', () => {
  assert.equal(getReplacementStreamUrl(saved, current), current)
})

test('nothing is replaced without two different remote URLs', () => {
  assert.equal(getReplacementStreamUrl(current, current), null)
  assert.equal(getReplacementStreamUrl(saved, ''), null)
  assert.equal(getReplacementStreamUrl('', current), null)
  assert.equal(getReplacementStreamUrl('file:///reels/local.mp4', current), null)
})

test('the player restarts when the saved URL is replaced', () => {
  const item = read('src/components/reels/ReelFeedItem.tsx')

  assert.match(item, /getReplacementStreamUrl\(reel\.streamUrl, reelDetail\.streamUrl\)/)
  assert.match(item, /const playbackIdentity = `[^`]*\$\{replacementStreamUrl \?\? ''\}`/)
})
