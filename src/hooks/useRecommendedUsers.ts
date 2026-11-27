import { useInfiniteQuery } from '@tanstack/react-query'
import { useMemo, useRef } from 'react'

import { userApi } from '../api/user.api'
import { queryKeys } from '../constants/queryKeys'
import { RecommendationSession } from '../lib/recommendationSession'
import {
  filterAcceptedFriendsFromRecommendedContacts,
  filterBlockedUsers,
} from '../lib/recommendedContacts'
import { useAuthStore } from '../stores/authStore'

import { useBlockedUserIds, useFriends } from './useFriends'

import type { RecommendedPublicUserProfile } from '../types/user.types'

// Matches the backend's offset ceiling.
const MAX_RECOMMENDED_USERS_OFFSET = 300

const normalizeRecommendedUsersLimit = (limit?: number) => {
  if (!Number.isFinite(limit)) {
    return 20
  }

  return Math.min(30, Math.max(1, Math.floor(limit ?? 20)))
}

export function useRecommendedUsers(params: { enabled?: boolean; limit?: number } = {}) {
  const userId = useAuthStore((state) => state.user?.id)
  const { data: acceptedFriends = [] } = useFriends(undefined, { enabled: false })
  const blockedUsers = useBlockedUserIds({ enabled: false })
  const recommendationSessionRef = useRef<RecommendationSession | null>(null)

  if (!recommendationSessionRef.current) {
    recommendationSessionRef.current = new RecommendationSession(userId)
  }

  const feedSessionId = recommendationSessionRef.current.getFeedSessionId(userId)
  const limit = normalizeRecommendedUsersLimit(params.limit)

  const query = useInfiniteQuery({
    queryKey: queryKeys.users.recommended({ userId: userId ?? null, feedSessionId, limit }),
    queryFn: ({ pageParam }) =>
      userApi.recommended({ limit, feedSessionId, ...(pageParam ? { offset: pageParam } : {}) }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages, lastOffset) => {
      const nextOffset = lastOffset + limit
      if (lastPage.length < limit || nextOffset > MAX_RECOMMENDED_USERS_OFFSET) {
        return undefined
      }

      // A backend without offset paging repeats the first page: stop instead of looping.
      const earlierIds = new Set(allPages.slice(0, -1).flatMap((page) => page.map((u) => u.id)))
      return lastPage.every((user) => earlierIds.has(user.id)) ? undefined : nextOffset
    },
    enabled: params.enabled ?? true,
    staleTime: 2 * 60_000,
  })

  const allUsers = useMemo<RecommendedPublicUserProfile[] | undefined>(() => {
    if (!query.data) {
      return undefined
    }

    const seen = new Set<string>()
    return query.data.pages.flat().filter((user) => {
      if (seen.has(user.id)) {
        return false
      }
      seen.add(user.id)
      return true
    })
  }, [query.data])

  const visibleUsers = allUsers
    ? filterBlockedUsers(
        filterAcceptedFriendsFromRecommendedContacts(allUsers, acceptedFriends),
        blockedUsers.blockedUserIds,
      )
    : undefined

  return {
    ...query,
    data: visibleUsers,
    feedSessionId,
  }
}
