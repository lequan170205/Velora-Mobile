const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

function load(file) {
  const compiled = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', compiled)(module, module.exports)
  return module.exports
}

const { findReferencedReelMessage } = load('src/lib/ai/botReelReference.ts')

const reel = (id, createdAt, extra = {}) => ({
  id,
  type: 'reel',
  createdAt,
  media: { reelId: `reel-${id}` },
  ...extra,
})
const messages = [
  reel('new', '2026-11-29T10:00:00Z'),
  { id: 'text', type: 'text', createdAt: '2026-11-29T11:00:00Z' },
  reel('old', '2026-11-26T10:00:00Z'),
]

test('a question about "this reel" targets the newest shared reel', () => {
  for (const question of [
    'What is this reel about?',
    'Who appears in THAT video?',
    'video này nói gì?',
    '这个视频讲了什么？',
  ]) {
    assert.equal(findReferencedReelMessage(question, messages)?.id, 'new', question)
  }
})

test('other questions keep the whole chat in scope', () => {
  for (const question of [
    'recommend some reels about naruto drama',
    'Compare these reels',
    'Which reel mentions the prince?',
    'Do you remember which reel we discussed?',
  ]) {
    assert.equal(findReferencedReelMessage(question, messages), undefined, question)
  }
})

test('a recalled reel is never targeted', () => {
  const recalled = [reel('gone', '2026-11-29T12:00:00Z', { isRecalled: true }), ...messages]
  assert.equal(findReferencedReelMessage('What is this reel about?', recalled)?.id, 'new')
  assert.equal(findReferencedReelMessage('What is this reel about?', []), undefined)
})

test('the bot chat composer sends the reply target only in the Velora AI chat', () => {
  const source = read('src/hooks/conversation/useConversationComposerRuntime.ts')
  assert.match(source, /botConversationIds\.has\(conversationId\)/)
  assert.match(source, /findReferencedReelMessage\(/)
})
