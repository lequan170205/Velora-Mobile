const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const { loadTypeScriptModule } = require('./chat-timeline-test-utils.cjs')

const root = path.join(__dirname, '..')
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')

const home = loadTypeScriptModule({
  filename: path.join(root, 'src/lib/inboxHome.ts'),
  mocks: {
    './searchText': loadTypeScriptModule({ filename: path.join(root, 'src/lib/searchText.ts') }),
  },
})

const direct = (id, otherId, extra = {}) => ({
  id,
  isGroup: false,
  participants: [{ id: 'me' }, { id: otherId, fullName: `Name ${otherId}` }],
  ...extra,
})

test('an empty inbox only offers what the friend list allows', () => {
  const variant = (friendCount, requestCount = 0, hasFriendsError = false) =>
    home.getInboxEmptyVariant({ friendCount, requestCount, hasFriendsError })

  assert.equal(variant(undefined), 'loading')
  assert.equal(variant(undefined, 0, true), 'unknown')
  assert.equal(variant(0), 'no-friends')
  assert.equal(variant(0, 2), 'has-requests')
  assert.equal(variant(3, 2), 'has-friends')
})

test('a user without friends is sent to find people instead of creating a group', () => {
  assert.equal(home.getHeaderAction(0), 'find-people')
  assert.equal(home.getHeaderAction(1), 'new-group')
  assert.equal(home.getHeaderAction(undefined), 'new-group')
})

test('inbox filters keep unread conversations or groups', () => {
  const list = [
    direct('a', 'u1', { unreadCount: 2 }),
    direct('b', 'u2', { unreadCount: 0 }),
    { id: 'g', isGroup: true },
  ]
  const ids = (filter) => home.filterInboxConversations(list, filter).map((item) => item.id)

  assert.deepEqual(ids('all'), ['a', 'b', 'g'])
  assert.deepEqual(ids('unread'), ['a'])
  assert.deepEqual(ids('groups'), ['g'])
})

test('the people rail lists each person once, online first, without the bot', () => {
  const rail = home.buildPeopleRail({
    conversations: [direct('a', 'u1'), direct('bot', 'bot'), { id: 'g', isGroup: true }],
    currentUserId: 'me',
    friends: [
      { id: 'u2', name: 'Offline friend' },
      { id: 'u1', name: 'Chatting friend', username: 'chatting' },
      { id: 'u3', name: 'Online friend' },
    ],
    onlineUserIds: new Set(['u3']),
    excludedUserId: 'bot',
  })

  assert.deepEqual(
    rail.map((person) => person.id),
    ['u3', 'u1', 'u2'],
  )
  assert.equal(rail[1].conversationId, 'a')
  assert.equal(rail[1].username, 'chatting')
})

test('the greeting follows the time of day', () => {
  const at = (hour) => home.getGreeting(new Date(2026, 0, 1, hour))

  assert.equal(at(5), 'Good morning')
  assert.equal(at(12), 'Good afternoon')
  assert.equal(at(18), 'Good evening')
  assert.equal(at(2), 'Good evening')
})

test('the inbox header sits above the list so it cannot cover the refresh spinner', () => {
  const inbox = read('app/(tabs)/index.tsx')
  assert.match(inbox, /<HomeHeader \{\.\.\.headerProps\} topInset=\{insets\.top\} \/>\s*<FlashList/)
  assert.match(inbox, /<RefreshControl/)
  assert.doesNotMatch(inbox, /position: 'absolute'/)
})

test('single-line inputs do not set a line height, which sinks typed text on iOS', () => {
  for (const file of [
    'src/components/auth/AuthField.tsx',
    'src/components/common/AppSearchBar.tsx',
  ]) {
    const input = read(file).match(/<(?:App)?TextInput\b[\s\S]*?\/>/)[0]
    assert.doesNotMatch(input, /\btext-(?:xs2|sm2|base2|base|md|lg|xl)\b(?!-)/, file)
  }
})

test('the inbox list stays where it is and its rows do not animate in place', () => {
  const inbox = read('app/(tabs)/index.tsx')
  assert.match(inbox, /maintainVisibleContentPosition=\{\{ disabled: true \}\}/)
  assert.doesNotMatch(read('src/components/chat/ConversationItem.tsx'), /entering=/)
})

test('third-party components get className support', () => {
  const interop = read('src/lib/nativewindInterop.ts')
  for (const name of ['LinearGradient', 'BlurView', 'BottomSheetView', 'BottomSheetScrollView']) {
    assert.match(interop, new RegExp(`cssInterop\\(${name},`), name)
  }
  assert.match(read('app/_layout.tsx'), /import '\.\.\/src\/lib\/nativewindInterop'/)
})

test('pull-to-refresh spinners follow the pull, not background refetches', () => {
  for (const file of [
    'app/(tabs)/profile.tsx',
    'app/(tabs)/friends.tsx',
    'app/users/[username].tsx',
    'app/series/index.tsx',
  ]) {
    const source = read(file)
    assert.match(source, /useManualRefresh\(\w+, listRef\)/, file)
    assert.doesNotMatch(source, /refreshing=\{[^}]*(?:isRefetching|isFetching)/, file)
  }
})

test('a person is named by display name before the email handle', () => {
  const { getPersonName } = loadTypeScriptModule({
    filename: path.join(root, 'src/lib/personName.ts'),
  })

  assert.equal(getPersonName({ fullName: 'Hieu Nguyen', email: 'x@y.z' }), 'Hieu Nguyen')
  assert.equal(getPersonName({ name: ' Tài ', fullName: 'Other' }), 'Tài')
  assert.equal(getPersonName({ email: 'handle@y.z' }), 'handle')
  assert.equal(getPersonName(null), '')
})

test('a search matches a named group by its name and a chat by the other person, ignoring accents', () => {
  const { conversationMatchesSearch } = home
  const group = {
    id: 'g',
    isGroup: true,
    name: 'Nhóm học pilot',
    participants: [{ id: 'me' }, { id: 'a', fullName: 'Lê Anh Quân' }],
  }
  const chat = (participant) => ({
    id: 'c',
    isGroup: false,
    participants: [{ id: 'me', fullName: 'Me Myself' }, participant],
  })

  assert.equal(conversationMatchesSearch(group, 'nhom HOC', 'me'), true)
  // A named group is found by its name, not by who is in it.
  assert.equal(conversationMatchesSearch(group, 'quan', 'me'), false)
  assert.equal(
    conversationMatchesSearch(chat({ id: 'a', fullName: 'Lê Anh Quân' }), 'quan', 'me'),
    true,
  )
  assert.equal(
    conversationMatchesSearch(chat({ id: 'a', email: 'quan.le@x.io' }), 'quan.le', 'me'),
    true,
  )
  assert.equal(
    conversationMatchesSearch(chat({ id: 'a', username: 'de_anh' }), 'de_anh', 'me'),
    true,
  )
  // Never matches the viewer's own name.
  assert.equal(conversationMatchesSearch(chat({ id: 'a', fullName: 'Lan' }), 'myself', 'me'), false)
  // An unnamed group falls back to its members.
  assert.equal(
    conversationMatchesSearch(
      { id: 'u', isGroup: true, participants: [{ id: 'me' }, { id: 'b', name: 'Đệ Của Anh' }] },
      'de cua',
      'me',
    ),
    true,
  )
  assert.equal(conversationMatchesSearch(group, '   ', 'me'), true)
})

test('Shared media never spins forever, refreshes on every visit and keeps a filtered view useful', () => {
  const screen = read('app/conversation/[id]/media.tsx')

  // Paging in the background has a budget, and an empty grid past it offers a way to go on.
  assert.match(screen, /loadedPages < pageBudget/)
  assert.match(screen, /Look further back/)
  // An empty filtered view keeps looking while older messages remain, so it is never just blank.
  assert.match(screen, /visibleItems\.length === 0/)
  // Cached pages show at once but every visit checks for new or recalled media.
  assert.match(screen, /refetchOnMount: 'always'/)
  assert.match(screen, /staleTime: 0/)
  // Pressable style functions lost their size under NativeWind inside the grid.
  assert.doesNotMatch(screen, /style=\{\(\{ pressed/)
})

test('recalled media leaves an open viewer and the grid, and older media can join an open viewer', () => {
  const store = loadTypeScriptModule({
    filename: path.join(root, 'src/stores/recalledMessageStore.ts'),
    mocks: {
      zustand: {
        create: () => (initializer) => {
          let state
          const set = (patch) => {
            state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
          }
          state = initializer(set, () => state)
          const hook = () => state
          hook.getState = () => state
          return hook
        },
      },
    },
  })
  const { useRecalledMessageStore } = store
  assert.equal(useRecalledMessageStore.getState().recalledMessageIds.has('m1'), false)
  useRecalledMessageStore.getState().markRecalled('m1')
  assert.equal(useRecalledMessageStore.getState().recalledMessageIds.has('m1'), true)
  const before = useRecalledMessageStore.getState().recalledMessageIds
  useRecalledMessageStore.getState().markRecalled('m1')
  assert.equal(useRecalledMessageStore.getState().recalledMessageIds, before)

  assert.match(
    read('src/providers/SocketProvider.tsx'),
    /useRecalledMessageStore\.getState\(\)\.markRecalled\(messageId\)/,
  )
  const provider = read('src/providers/ChatMediaViewerProvider.tsx')
  assert.match(provider, /recalledMessageIds\.has\(item\.message\.id\)/)
  assert.match(provider, /replaceViewerItems/)
  assert.match(read('src/components/chat/ChatMediaViewer.tsx'), /onReachOldest\(\)/)
  // The Native gesture around the pager swallowed horizontal swipes on Android.
  assert.match(
    read('src/components/chat/ChatMediaViewer.tsx'),
    /Platform\.OS === 'android'\s*\? dismissGesture/,
  )
})
