const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const read = (file) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')
const compiled = ts.transpileModule(read('src/lib/reelCommentsStage.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText
const loaded = { exports: {} }
new Function('module', 'exports', compiled)(loaded, loaded.exports)
const { getReelCommentsStageLayout } = loaded.exports

const screen = { stageHeight: 800, sheetTop: 340, topInset: 40 }
const pictureTop = (mediaHeight, { scale, shift }) =>
  screen.stageHeight / 2 + shift - (mediaHeight * scale) / 2

test('a landscape video keeps the full width and moves under the status bar', () => {
  const layout = getReelCommentsStageLayout({ ...screen, mediaHeight: 190 })
  assert.equal(layout.scale, 1)
  assert.equal(pictureTop(190, layout), 48)
})

test('a portrait video shrinks to fit above the sheet', () => {
  const layout = getReelCommentsStageLayout({ ...screen, mediaHeight: 800 })
  assert.equal(layout.scale, 0.355)
  assert.equal(pictureTop(800, layout), 48)
})

test('a letterboxed video fills the width by cutting off only the padding', () => {
  const source = read('src/components/reels/ReelFeedItem.tsx')
  assert.match(source, /isContainedPlayback && !hasKnownMediaAspect \? 'contain' : 'cover'/)
  assert.equal(source.match(/contentFit=\{mediaContentFit\}/g).length, 3)
})
