import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { getGlobalSearch } from '../api/search.api'
import { queryKeys } from '../constants/queryKeys'
import { filterBlockedUsers } from '../lib/recommendedContacts'

import { useBlockedUserIds } from './useFriends'

import type { GlobalSearchParams, PublicUserProfile } from '../types/search.types'

export function useGlobalSearch(params: GlobalSearchParams & { enabled?: boolean }) {
  const normalizedQuery = params.q.trim()
  const normalizedType = params.type ?? 'all'
  const isEnabled = normalizedQuery.length > 0 && (params.enabled ?? true)
  const blockedUsers = useBlockedUserIds({ enabled: isEnabled })

  const query = useQuery({
    queryKey: queryKeys.search.global(normalizedQuery, normalizedType, params.limit),
    queryFn: () =>
      getGlobalSearch({
        q: normalizedQuery,
        type: normalizedType,
        ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
      }),
    enabled: isEnabled,
    staleTime: 30_000,
  })

  const data = query.data
  const filteredData = (() => {
    if (!data || !blockedUsers.isVisibilityReady) {
      return undefined
    }

    const users = filterBlockedUsers(data.users, blockedUsers.blockedUserIds)
    const reels = data.reels.filter((reel) => !blockedUsers.blockedUserIds.has(reel.userId))

    return {
      ...data,
      users,
      reels,
      counts: { users: users.length, reels: reels.length, tags: data.tags.length },
    }
  })()

  return {
    ...query,
    data: filteredData,
    isError: query.isError || blockedUsers.isError,
    isLoading: query.isLoading || blockedUsers.isLoading,
  }
}

/** Cursor-paged account search for the Accounts tab. */
export function useUserSearch(params: { q: string; limit?: number; enabled?: boolean }) {
  const normalizedQuery = params.q.trim()
  const isEnabled = normalizedQuery.length > 0 && (params.enabled ?? true)
  const blockedUsers = useBlockedUserIds({ enabled: isEnabled })

  const query = useInfiniteQuery({
    queryKey: queryKeys.search.users(normalizedQuery, params.limit),
    queryFn: ({ pageParam }) =>
      getGlobalSearch({
        q: normalizedQuery,
        type: 'users',
        ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: isEnabled,
    staleTime: 30_000,
  })

  const users = useMemo<PublicUserProfile[] | undefined>(() => {
    if (!query.data || !blockedUsers.isVisibilityReady) {
      return undefined
    }

    const seen = new Set<string>()
    const allUsers = query.data.pages
      .flatMap((page) => page.users)
      .filter((user) => {
        if (seen.has(user.id)) {
          return false
        }
        seen.add(user.id)
        return true
      })

    return filterBlockedUsers(allUsers, blockedUsers.blockedUserIds)
  }, [blockedUsers.blockedUserIds, blockedUsers.isVisibilityReady, query.data])

  return {
    ...query,
    users,
    isError: query.isError || blockedUsers.isError,
    isLoading: query.isLoading || blockedUsers.isLoading,
  }
}
