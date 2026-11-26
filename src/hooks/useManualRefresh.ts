import { useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'

import type { RefObject } from 'react'

interface ScrollableList {
  scrollToOffset: (params: { offset: number; animated?: boolean }) => void
}

/**
 * Pull-to-refresh state that follows only the user's pull. Binding a RefreshControl to a query's
 * `isRefetching` lets background refetches open the spinner, which iOS can leave stuck on screen.
 *
 * Leaving the screen right after a pull also strands iOS with the list pulled down, so coming back
 * closes the spinner and returns the list to the top.
 */
export function useManualRefresh(
  refresh: () => Promise<unknown>,
  listRef: RefObject<ScrollableList | null>,
) {
  const [isRefreshing, setIsRefreshing] = useState(false)
  const isPulledRef = useRef(false)

  useFocusEffect(
    useCallback(() => {
      if (!isPulledRef.current) return undefined

      isPulledRef.current = false
      setIsRefreshing(false)
      // Wait until the screen is attached again, or the scroll is ignored.
      const timeoutId = setTimeout(() => {
        listRef.current?.scrollToOffset({ offset: 0, animated: false })
      }, 50)

      return () => clearTimeout(timeoutId)
    }, [listRef]),
  )

  const onRefresh = useCallback(() => {
    isPulledRef.current = true
    setIsRefreshing(true)
    void refresh()
      .catch((error) => console.warn('[Refresh] Failed to refresh', error))
      .finally(() => setIsRefreshing(false))
  }, [refresh])

  return { isRefreshing, onRefresh }
}
