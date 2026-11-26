import type { InfiniteData, QueryClient } from '@tanstack/react-query'

import { queryKeys } from '../constants/queryKeys'

import type { ReelFeedListItem } from '../types/reel.types'

type ReelFeedPage = {
  items: ReelFeedListItem[]
  nextCursor?: string | null
}

type ReelFeedData = InfiniteData<ReelFeedPage, string | undefined>

const VIEWER_REEL_FEED_SUBKEYS = new Set(['list', 'recommended', 'friends', 'series-episodes'])

export const removeCreatorReelsFromViewerFeedCaches = (
  queryClient: QueryClient,
  viewerId: string,
  creatorId: string,
) => {
  queryClient.setQueriesData<ReelFeedData>(
    {
      queryKey: queryKeys.reels.viewerFeeds(viewerId),
      predicate: (query) =>
        typeof query.queryKey[2] === 'string' && VIEWER_REEL_FEED_SUBKEYS.has(query.queryKey[2]),
    },
    (data) => {
      if (!data || !Array.isArray(data.pages)) {
        return data
      }

      return {
        ...data,
        pages: data.pages.map((page) =>
          page && Array.isArray(page.items)
            ? {
                ...page,
                items: page.items.filter((reel) => reel.userId !== creatorId),
              }
            : page,
        ),
      }
    },
  )
}
