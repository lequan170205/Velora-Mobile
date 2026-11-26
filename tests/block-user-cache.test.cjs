const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { pathToFileURL } = require('node:url')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')

function loadModule(relativePath, deps) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(
    (name) => {
      if (!(name in deps)) throw new Error(`Unexpected dependency ${name} in ${relativePath}`)
      return deps[name]
    },
    module,
    module.exports,
  )
  return module.exports
}

async function loadQueryCore() {
  const queryCorePath = require.resolve('@tanstack/query-core', {
    paths: [path.dirname(require.resolve('@tanstack/react-query/package.json'))],
  })
  return await import(pathToFileURL(queryCorePath).href)
}

test('blocking a user succeeds without throwing when non-feed reel queries are cached', async () => {
  const { QueryClient, MutationObserver } = await loadQueryCore()
  const { queryKeys } = loadModule('src/constants/queryKeys.ts', {})
  const reelFeedCache = loadModule('src/lib/reelFeedCache.ts', {
    '../constants/queryKeys': { queryKeys },
  })
  const friendCache = loadModule('src/lib/friendCache.ts', {
    '../constants/queryKeys': { queryKeys },
    './reelFeedCache': reelFeedCache,
  })

  const viewerId = 'viewer-1'
  const blockedUserId = 'blocked-2'
  const otherUserId = 'other-3'
  const queryClient = new QueryClient()

  // Populate non-paginated queries that share the ['reels', viewerId] prefix.
  queryClient.setQueryData(queryKeys.reels.detail(viewerId, 'reel-1'), {
    id: 'reel-1',
    userId: blockedUserId,
  })
  queryClient.setQueryData(queryKeys.reels.context(viewerId, 'reel-1', { source: 'profile' }), {
    items: [
      { id: 'reel-1', userId: blockedUserId },
      { id: 'reel-2', userId: otherUserId },
    ],
    selectedId: 'reel-1',
    selectedIndex: 0,
  })
  queryClient.setQueryData(queryKeys.reels.subtitles(viewerId, 'reel-1', 'en'), [
    { startMs: 0, endMs: 1000, text: 'hello' },
  ])
  queryClient.setQueryData(queryKeys.reels.status(viewerId, 'reel-1'), {
    mediaStatus: 'COMPLETED',
    indexStatus: 'COMPLETED',
  })
  queryClient.setQueryData(queryKeys.reels.series(viewerId, 'series-1'), null)
  queryClient.setQueryData(queryKeys.reels.pendingCreated(viewerId), [
    { id: 'reel-pending', userId: viewerId },
  ])
  queryClient.setQueryData(queryKeys.reels.comments(viewerId, 'reel-1'), {
    pages: [{ items: [{ id: 'c1', text: 'hi' }], nextCursor: null }],
    pageParams: [null],
  })

  // Populate paginated reel feeds and relationship/search caches.
  queryClient.setQueryData(queryKeys.reels.list(viewerId, { visibility: 'public' }), {
    pages: [
      {
        items: [
          { id: 'reel-1', userId: blockedUserId },
          { id: 'reel-2', userId: otherUserId },
        ],
        nextCursor: null,
      },
    ],
    pageParams: [undefined],
  })
  queryClient.setQueryData(queryKeys.reels.recommended(viewerId, true), {
    pages: [
      {
        items: [
          { id: 'reel-1', userId: blockedUserId },
          { id: 'reel-3', userId: otherUserId },
        ],
      },
    ],
    pageParams: [undefined],
  })
  queryClient.setQueryData(queryKeys.reels.friends(viewerId), {
    pages: [
      {
        items: [
          { id: 'reel-1', userId: blockedUserId },
          { id: 'reel-4', userId: otherUserId },
        ],
      },
    ],
    pageParams: [undefined],
  })
  queryClient.setQueryData(queryKeys.friends.list(viewerId, viewerId), [
    { id: 'f1', status: 'friends', user: { id: blockedUserId, username: 'blocked' } },
    { id: 'f2', status: 'friends', user: { id: otherUserId, username: 'other' } },
  ])
  queryClient.setQueryData(queryKeys.friends.status(viewerId, blockedUserId), {
    status: 'friends',
    id: 'f1',
  })
  queryClient.setQueryData([...queryKeys.search.all, 'global', { q: 'test', type: 'all' }], {
    users: [{ id: blockedUserId }, { id: otherUserId }],
    reels: [
      { id: 'reel-1', userId: blockedUserId },
      { id: 'reel-2', userId: otherUserId },
    ],
    counts: { users: 2, reels: 2 },
  })

  let hookError = null
  let callerSuccessRan = false
  const observer = new MutationObserver(queryClient, {
    mutationFn: async (userId) => ({
      userId,
      blocked: true,
      message: 'User blocked',
    }),
    onSuccess: (_response, userId) => {
      friendCache.removeBlockedUserFromCaches(queryClient, viewerId, userId)
    },
    onError: (error) => {
      hookError = error
    },
  })
  const unsubscribe = observer.subscribe(() => {})

  let result
  try {
    result = await observer.mutate(blockedUserId, {
      onSuccess: () => {
        callerSuccessRan = true
      },
    })
  } finally {
    unsubscribe()
  }

  assert.deepEqual(result, {
    userId: blockedUserId,
    blocked: true,
    message: 'User blocked',
  })
  assert.equal(hookError, null)
  assert.equal(callerSuccessRan, true)

  assert.deepEqual(
    queryClient
      .getQueryData(queryKeys.reels.list(viewerId, { visibility: 'public' }))
      .pages[0].items.map((r) => r.id),
    ['reel-2'],
  )
  assert.deepEqual(
    queryClient.getQueryData(queryKeys.reels.recommended(viewerId, true)).pages[0].items.map((r) => r.id),
    ['reel-3'],
  )
  assert.deepEqual(
    queryClient.getQueryData(queryKeys.reels.friends(viewerId)).pages[0].items.map((r) => r.id),
    ['reel-4'],
  )
  assert.deepEqual(queryClient.getQueryData(queryKeys.friends.status(viewerId, blockedUserId)), {
    status: 'none',
  })
  assert.deepEqual(
    queryClient.getQueryData(queryKeys.friends.list(viewerId, viewerId)).map((f) => f.user.id),
    [otherUserId],
  )
  assert.deepEqual(queryClient.getQueryData(queryKeys.reels.subtitles(viewerId, 'reel-1', 'en')), [
    { startMs: 0, endMs: 1000, text: 'hello' },
  ])
  assert.equal(queryClient.getQueryData(queryKeys.reels.detail(viewerId, 'reel-1')), undefined)
})
