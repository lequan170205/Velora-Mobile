const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

function load(file) {
  const compiled = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', compiled)(module, module.exports)
  return module.exports
}

const { buildReelAskQuestions, canAskBotAboutReel } = load('src/lib/reels/reelAskQuestions.ts')

test('offers three questions, with a time-range summary for long reels', () => {
  const short = buildReelAskQuestions(45)
  const long = buildReelAskQuestions(600)
  assert.equal(short.length, 3)
  assert.equal(new Set(short).size, 3)
  assert.ok(short.includes('What is said at the start?'))
  assert.ok(long.includes('Summarize the first 2 minutes.'))
  // Duration is 0 until the player loads; the short-reel set is the safe default.
  assert.deepEqual(buildReelAskQuestions(0), short)
})

test('offers questions only for a processed and indexed reel', () => {
  assert.equal(canAskBotAboutReel({ status: 'COMPLETED', indexStatus: 'COMPLETED' }), true)
  assert.equal(canAskBotAboutReel({ status: 'COMPLETED', indexStatus: 'DEGRADED' }), true)
  assert.equal(canAskBotAboutReel({ status: 'COMPLETED' }), true)
  assert.equal(canAskBotAboutReel({ status: 'PROCESSING', indexStatus: 'COMPLETED' }), false)
  assert.equal(canAskBotAboutReel({ status: 'COMPLETED', indexStatus: 'PROCESSING' }), false)
  assert.equal(canAskBotAboutReel({ status: 'COMPLETED', indexStatus: 'FAILED' }), false)
})

test('shares the reel with the bot before sending the question', () => {
  const source = read('src/hooks/useAskBotAboutReel.ts')
  const share = source.indexOf('await shareReel.mutateAsync(')
  const send = source.indexOf('await conversationApi.sendMessage(')
  assert.ok(share > 0 && send > share, 'reel share must be awaited before the question is sent')
  assert.match(source, /type: 'text'/)
  // The reply target scopes the answer to this reel, not to reels shared earlier in the chat.
  assert.match(source, /replyToId: share\.messageId/)
  assert.match(source, /openConversation\(conversationId\)/)
})

test('asks for AI data consent before anything is shared or sent', () => {
  const source = read('src/hooks/useAskBotAboutReel.ts')
  const declined = source.indexOf('!(await requestAiDataConsent(userId))) return null')
  assert.ok(declined > 0 && declined < source.indexOf('await resolveBotConversation()'))
  assert.ok(declined < source.indexOf('await shareReel.mutateAsync('))
  assert.match(source, /if \(!result\) return/)
})

test('comments sheet shows the questions under the description, above the comments', () => {
  const source = read('src/components/reels/ReelCommentsSheet.tsx')
  const header = source.indexOf('<ReelDetailsHeader details={details} />')
  const chips = source.indexOf('<AskBotQuestions', header)
  const comments = source.indexOf('<CommentList', header)
  assert.ok(header > 0 && chips > header && comments > chips)
  // Wrapped, not a sideways scroll: a horizontal list inside the sheet loses its swipe to the sheet.
  assert.match(source, /flex-row flex-wrap/)
  assert.doesNotMatch(source, /<ScrollView\s+horizontal/)
  assert.match(source, /min-h-\[44px\]/)
  assert.match(source, /disabled=\{pendingQuestion !== null\}/)
})

test('questions written for the reel come from the server once the comments are open', () => {
  const api = read('src/api/reels.api.ts')
  assert.match(api, /\/content\/reels\/\$\{id\}\/ask-questions/)
  const feed = read('src/components/reels/ReelFeedItem.tsx')
  assert.match(feed, /enabled: Boolean\(user\?\.id\) && canAskBot && comments\.isOpen/)
  // Generic questions stay as the fallback when the server has none.
  assert.match(feed, /reelAskQuestions\.data\?\.length\s*\?\s*reelAskQuestions\.data\s*:\s*buildReelAskQuestions/)
})
