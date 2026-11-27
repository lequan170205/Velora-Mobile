import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { conversationApi } from '../api/conversation.api'
import { queryKeys } from '../constants/queryKeys'
import { mergeUnknownConversationsIntoCache } from '../lib/chatMessageCache'
import { normalizeSearchText } from '../lib/searchText'

import type { Conversation } from '../types/conversation.types'

/** Conversations the inbox asks for at a time. */
export const CONVERSATION_PAGE_SIZE = 20
/** The server caps one page here, and the inbox never keeps more than this loaded. */
export const MAX_CONVERSATIONS_LOADED = 200
const SEARCH_DEBOUNCE_MS = 280

const getLastMessageAtMs = (conversation: Conversation) =>
  Date.parse(conversation.lastMessageAt ?? '') || 0

const getOldestConversation = (conversations: Conversation[]) =>
  conversations.reduce<Conversation | null>(
    (oldest, current) =>
      // `<=` so equal times resolve to the later one, which is also the later one the server sent.
      !oldest || getLastMessageAtMs(current) <= getLastMessageAtMs(oldest) ? current : oldest,
    null,
  )

// Id of the last conversation of the newest-first run the server has handed over so far. Paging
// continues from here, not from the oldest cached conversation: a conversation added out of order
// (opened from a search result) can be older than the loaded run and would make paging skip the
// chats in between.
let pagingCursorId: string | null = null

export const getConversationsQueryOptions = () => ({
  queryKey: queryKeys.conversations.all,
  // A refetch asks for as many conversations as are already loaded, so refreshing the inbox (or a
  // socket-driven invalidation) never throws away pages the user scrolled through.
  queryFn: async ({ client }: { client: ReturnType<typeof useQueryClient> }) => {
    const cached = client.getQueryData<Conversation[]>(queryKeys.conversations.all) ?? []
    const limit = Math.min(
      Math.max(CONVERSATION_PAGE_SIZE, cached.length),
      MAX_CONVERSATIONS_LOADED,
    )
    const fresh = await conversationApi.getAll({ limit })
    pagingCursorId = getOldestConversation(fresh)?.id ?? null

    if (fresh.length < limit) {
      return fresh
    }

    // The page is full, so older chats exist beyond it. Keep the ones added out of order.
    const oldestFresh = getOldestConversation(fresh)
    const oldestFreshAt = oldestFresh ? getLastMessageAtMs(oldestFresh) : 0
    const freshIds = new Set(fresh.map((conversation) => conversation.id))
    const extras = cached.filter(
      (conversation) =>
        !freshIds.has(conversation.id) && getLastMessageAtMs(conversation) <= oldestFreshAt,
    )
    return extras.length ? [...fresh, ...extras] : fresh
  },
  staleTime: 0,
  refetchOnMount: 'always' as const,
  refetchOnReconnect: true,
})

/**
 * Makes sure one conversation is in the inbox cache before its chat opens. The inbox only holds
 * the newest pages, so an old chat (reopened from a profile, the people rail or the AI entry) would
 * otherwise open without its name, photo or members.
 */
export async function ensureConversationInCache(
  queryClient: ReturnType<typeof useQueryClient>,
  conversationId: string,
) {
  const cached = queryClient.getQueryData<Conversation[]>(queryKeys.conversations.all)
  if (cached?.some((conversation) => conversation.id === conversationId)) return

  try {
    const conversation = await conversationApi.getById(conversationId)
    if (conversation?.id) {
      mergeUnknownConversationsIntoCache(queryClient, [conversation])
    }
  } catch {
    // The chat still opens; it fills in once the inbox refreshes.
  }
}

export function useConversations() {
  return useQuery(getConversationsQueryOptions())
}

/**
 * Infinite loading on top of the flat conversation cache: older pages are fetched by cursor and
 * appended to the same list every other screen already reads.
 */
export function useConversationsPaging(conversations: Conversation[] | undefined) {
  const queryClient = useQueryClient()
  const [hasMore, setHasMore] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const inFlightRef = useRef(false)

  const loadedCount = conversations?.length ?? 0
  // A first page that is not full means there is nothing older.
  const canLoadMore =
    hasMore && loadedCount >= CONVERSATION_PAGE_SIZE && loadedCount < MAX_CONVERSATIONS_LOADED

  const loadMore = useCallback(async () => {
    if (inFlightRef.current || !canLoadMore) return

    const current = queryClient.getQueryData<Conversation[]>(queryKeys.conversations.all)
    const cursor = pagingCursorId ?? (current ? getOldestConversation(current)?.id : null)
    if (!cursor) return

    inFlightRef.current = true
    setIsLoadingMore(true)
    setLoadFailed(false)
    try {
      const page = await conversationApi.getAll({ cursor, limit: CONVERSATION_PAGE_SIZE })
      if (page.length < CONVERSATION_PAGE_SIZE) {
        setHasMore(false)
      }
      if (page.length) {
        pagingCursorId = getOldestConversation(page)?.id ?? pagingCursorId
        queryClient.setQueryData<Conversation[] | undefined>(queryKeys.conversations.all, (old) => {
          const existing = old ?? []
          const seen = new Set(existing.map((conversation) => conversation.id))
          return [...existing, ...page.filter((conversation) => !seen.has(conversation.id))]
        })
      }
    } catch {
      // Keep what is loaded. Background loading pauses; the next scroll tries again.
      setLoadFailed(true)
    } finally {
      inFlightRef.current = false
      setIsLoadingMore(false)
    }
  }, [canLoadMore, queryClient])

  return { hasMore: canLoadMore, isLoadingMore, loadFailed, loadMore }
}

/**
 * Server-side conversation search: matches group names and the other person in a direct chat,
 * ignoring accents and case, across the whole inbox rather than only what is loaded.
 */
export function useConversationSearch(rawQuery: string) {
  const queryClient = useQueryClient()
  const trimmed = rawQuery.trim()
  const [debounced, setDebounced] = useState(trimmed)

  useEffect(() => {
    if (!trimmed) {
      setDebounced('')
      return
    }
    const timer = setTimeout(() => setDebounced(trimmed), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [trimmed])

  const searchText = normalizeSearchText(debounced)
  const enabled = searchText.length > 0

  const query = useInfiniteQuery({
    queryKey: ['conversations', 'search', searchText] as const,
    queryFn: ({ pageParam }) =>
      conversationApi.getAll({
        limit: CONVERSATION_PAGE_SIZE,
        search: debounced,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: Conversation[]) =>
      lastPage.length >= CONVERSATION_PAGE_SIZE ? lastPage[lastPage.length - 1]?.id : undefined,
    enabled,
    staleTime: 30_000,
    gcTime: 60_000,
    retry: 1,
  })

  const results = useMemo(() => {
    const seen = new Set<string>()
    return (query.data?.pages ?? []).flat().filter((conversation) => {
      if (seen.has(conversation.id)) return false
      seen.add(conversation.id)
      return true
    })
  }, [query.data?.pages])

  // The chat screen reads names and members from the inbox cache, so a result the inbox has not
  // loaded yet is added there before it can be opened.
  useEffect(() => {
    mergeUnknownConversationsIntoCache(queryClient, results)
  }, [queryClient, results])

  return {
    fetchNextPage: query.fetchNextPage,
    hasNextPage: Boolean(query.hasNextPage),
    isError: query.isError && !results.length,
    isFetchingNextPage: query.isFetchingNextPage,
    // True from the first keystroke until the server answered for the text on screen.
    // A paused (offline) or never-started query is not waiting on anything.
    isPending:
      trimmed.length > 0 &&
      (trimmed !== debounced || (enabled && query.isPending && query.fetchStatus !== 'paused')),
    isSearching: trimmed.length > 0,
    results,
  }
}
