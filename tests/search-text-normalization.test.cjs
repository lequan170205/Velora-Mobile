const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const root = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

// Mirrors src/lib/searchText.ts so the matching rule itself is exercised.
const normalizeSearchText = (value) =>
  (value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim()

test('accent-insensitive search matches Vietnamese names typed without diacritics', () => {
  assert.equal(normalizeSearchText('đệ của anh quân 2').includes('quan'), true)
  assert.equal(normalizeSearchText('Nguyễn Tài').includes('nguyen tai'), true)
  assert.equal(normalizeSearchText('ĐỖ').includes('do'), true)
  assert.equal(normalizeSearchText(null), '')
})

test('the shared normalizer stays in sync with its test copy', () => {
  const source = read('src/lib/searchText.ts')
  assert.match(source, /\.normalize\('NFD'\)/)
  assert.match(source, /replace\(\/đ\/gi, 'd'\)/)
})

test('conversation list and new-group search use the accent-insensitive matcher', () => {
  assert.match(
    read('app/(tabs)/index.tsx'),
    /conversationMatchesSearch\(conversation, deferredSearchQuery, viewerId\)/,
  )
  assert.match(read('src/lib/inboxHome.ts'), /normalizeSearchText\(query\)/)
  assert.match(read('app/conversation/new-group.tsx'), /normalizeSearchText\(searchQuery\)/)
})

test('call history keeps the duration outside the truncating label', () => {
  const calls = read('app/(tabs)/calls.tsx')
  assert.match(calls, /\{presentation\.title\}/)
  assert.match(calls, /flex-shrink-0[^>]*>\s*\{` · \$\{presentation\.detail\}`\}/)
})

test('inbox never claims to be empty while the first conversations fetch is paused', () => {
  const inbox = read('app/(tabs)/index.tsx')
  assert.match(inbox, /fetchStatus === 'paused'/)
  assert.match(inbox, /if \(isLoading \|\| \(isWaitingForFirstFetch && !isOfflineWithoutInbox\)\)/)
  // Once the phone is known to be offline, say so instead of loading forever.
  assert.match(inbox, /if \(isError \|\| isOfflineWithoutInbox\)/)
})

test('replying to your own message reads "You replied to yourself"', () => {
  const source = read('src/lib/replyPreview.ts')
  assert.match(source, /export const getReplyHeaderText/)
  assert.match(source, /'You replied to yourself'/)
  assert.match(read('src/components/chat/MessageBubbleImpl.tsx'), /getReplyHeaderText\(/)
  assert.match(
    read('src/components/chat/MessageContextMenu/MessageContextMenu.tsx'),
    /getReplyHeaderText\(/,
  )
  assert.doesNotMatch(read('src/components/chat/MessageBubbleImpl.tsx'), /\} replied to \{/)
})

test('conversation list API rejects a non-array body instead of returning null', () => {
  const api = read('src/api/conversation.api.ts')
  assert.match(
    api,
    /if \(!Array\.isArray\(response\.data\)\) \{\s*throw new Error\('Invalid conversations response'\)/,
  )
})
