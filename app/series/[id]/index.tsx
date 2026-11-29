import { MaterialIcons } from '@expo/vector-icons'
import {
  BottomSheetBackdrop,
  BottomSheetFlatList,
  BottomSheetModal,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet'
import { isAxiosError } from 'axios'
import { Image } from 'expo-image'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native'
import { Pressable } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import {
  CustomTabBarSurface,
  getDockedTabBarHeight,
  PROFILE_TAB_INDEX,
  REELS_TAB_INDEX,
} from '../../../src/components/navigation/CustomTabBar'
import { ReelsViewer } from '../../../src/components/reels/ReelsViewer'
import { useCloseSheetOnBack } from '../../../src/hooks/useCloseSheetOnBack'
import { useReelSeriesEpisodes } from '../../../src/hooks/useReels'
import { createThemedStyles, useThemeColors } from '../../../src/hooks/useThemeColors'
import { useAuthStore } from '../../../src/stores/authStore'

const firstParam = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value)
const EPISODE_ROW_HEIGHT = 94
const EPISODE_ITEM_HEIGHT = EPISODE_ROW_HEIGHT + 10
const EPISODE_PREFETCH_DISTANCE = EPISODE_ITEM_HEIGHT * 3
const EPISODE_NEXT_PREFETCH_THRESHOLD = 0.75
const EPISODE_START_PREFETCH_THRESHOLD = 1.5
const ACTIVE_EPISODE_LEADING_ROWS = 2
// Keep the row under the user's thumb in place when earlier episodes are prepended.
const EPISODE_LIST_VISIBLE_CONTENT_POSITION = { minIndexForVisible: 0 }
// Settle delay after a drag ends without momentum before the list is considered idle.
const EPISODE_LIST_IDLE_DELAY_MS = 150
const EPISODE_SHEET_SNAP_POINTS = ['55%', '85%']

const formatViews = (count?: number) => {
  if (!count || count <= 0) return '0'
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return String(count)
}

const EpisodeCardSkeleton = () => {
  const styles = useStyles()
  return (
    <View style={styles.episodeRow} accessibilityLabel="Loading episodes">
      <View style={[styles.episodeThumbnail, styles.episodeSkeletonBlock]} />
      <View style={styles.episodeText}>
        <View style={[styles.episodeSkeletonLine, styles.episodeSkeletonLineWide]} />
        <View style={[styles.episodeSkeletonLine, styles.episodeSkeletonLineShort]} />
      </View>
    </View>
  )
}

export default function ReelSeriesScreen() {
  const colors = useThemeColors()
  const styles = useStyles()

  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { height: windowHeight } = useWindowDimensions()
  const tabBarHeight = getDockedTabBarHeight(insets.bottom)
  const params = useLocalSearchParams<{
    id?: string | string[]
    reelId?: string | string[]
  }>()
  const seriesId = firstParam(params.id)
  const requestedReelId = firstParam(params.reelId)
  const userId = useAuthStore((state) => state.user?.id)
  const {
    series,
    episodes,
    isPending,
    isError,
    error,
    refetch,
    hasNextPage,
    hasPreviousPage,
    isFetchingNextPage,
    isFetchingPreviousPage,
    fetchNextPage,
    fetchPreviousPage,
  } = useReelSeriesEpisodes(seriesId, requestedReelId)
  const isOwner = Boolean(series && userId === series.ownerId)
  const activeTabIndex = isOwner ? PROFILE_TAB_INDEX : REELS_TAB_INDEX
  const episodesDrawerRef = useRef<BottomSheetModal>(null)
  const pendingSelectedReelIdRef = useRef<string | null>(null)
  const shouldManageAfterDismissRef = useRef(false)
  const isFetchingPreviousEpisodesRef = useRef(false)
  const pendingPreviousEpisodesRequestRef = useRef(false)
  const isEpisodeListScrollingRef = useRef(false)
  const episodeListIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasPagerReportedActiveRef = useRef(false)
  const [episodeSheetSession, setEpisodeSheetSession] = useState(0)
  const [episodeSheetIndex, setEpisodeSheetIndex] = useState(0)
  const closeSheetOnBack = useCloseSheetOnBack(episodesDrawerRef)
  const handleEpisodeSheetChange = useCallback(
    (index: number) => {
      setEpisodeSheetIndex(index)
      closeSheetOnBack(index)
    },
    [closeSheetOnBack],
  )
  const collapsedSheetScrollBuffer = episodeSheetIndex === 0 ? windowHeight * 0.3 : 0

  const initialReelId = useMemo(() => {
    if (!episodes.length) {
      return undefined
    }

    if (requestedReelId && episodes.some((reel) => reel.id === requestedReelId)) {
      return requestedReelId
    }

    return episodes[0]?.id
  }, [episodes, requestedReelId])

  const [selectedReelId, setSelectedReelId] = useState<string | undefined>(initialReelId)
  const [playingReelId, setPlayingReelId] = useState<string | undefined>(requestedReelId)
  const selectedEpisodeId =
    selectedReelId && episodes.some((reel) => reel.id === selectedReelId)
      ? selectedReelId
      : initialReelId
  const activeReelId =
    playingReelId && episodes.some((reel) => reel.id === playingReelId)
      ? playingReelId
      : selectedEpisodeId
  const displayedPlayingReelId = useMemo(() => {
    const preferredReelId = hasPagerReportedActiveRef.current ? playingReelId : selectedEpisodeId

    if (preferredReelId && episodes.some((reel) => reel.id === preferredReelId)) {
      return preferredReelId
    }

    if (playingReelId && episodes.some((reel) => reel.id === playingReelId)) {
      return playingReelId
    }

    return episodes[0]?.id
  }, [episodes, playingReelId, selectedEpisodeId])
  // Inserting rows above a list that is still flinging fights the fling's own scroll position and
  // makes the list flash to another episode. The sheet list therefore shows a snapshot of the
  // episodes that is only refreshed while the list is idle.
  const [sheetEpisodes, setSheetEpisodes] = useState(episodes)
  const latestEpisodesRef = useRef(episodes)
  latestEpisodesRef.current = episodes
  useEffect(() => {
    if (!isEpisodeListScrollingRef.current) {
      setSheetEpisodes(episodes)
    }
  }, [episodes])

  const sheetPlayingEpisodeIndex = Math.max(
    0,
    displayedPlayingReelId
      ? sheetEpisodes.findIndex((reel) => reel.id === displayedPlayingReelId)
      : 0,
  )
  const activeEpisodeInitialIndex = Math.max(
    0,
    sheetPlayingEpisodeIndex - ACTIVE_EPISODE_LEADING_ROWS,
  )

  const activeReelIdRef = useRef(activeReelId)

  useEffect(() => {
    activeReelIdRef.current = activeReelId
  }, [activeReelId])

  useEffect(() => {
    if (initialReelId && !playingReelId) {
      setPlayingReelId(initialReelId)
    }
  }, [initialReelId, playingReelId])

  useEffect(() => {
    if (initialReelId && selectedReelId !== selectedEpisodeId) {
      setSelectedReelId(selectedEpisodeId)
    }
  }, [initialReelId, selectedEpisodeId, selectedReelId])

  useEffect(() => {
    if (!isPending && (isError || !series)) {
      const isNotFound = isAxiosError(error) && error.response?.status === 404
      if (isNotFound) {
        if (router.canDismiss()) {
          router.dismissAll()
        }
        router.replace('/(tabs)/profile' as never)
      }
    }
  }, [error, isError, isPending, router, series])

  const handleTabSelect = useCallback(
    (_nextIndex: number, routeName: string) => {
      if (routeName === 'index') {
        router.replace('/')
        return true
      }

      router.replace(`/${routeName}` as never)
      return true
    },
    [router],
  )

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={0.46}
        pressBehavior="close"
      />
    ),
    [],
  )

  const handleEpisodeSheetDismiss = useCallback(() => {
    const pendingSelectedReelId = pendingSelectedReelIdRef.current
    pendingSelectedReelIdRef.current = null
    if (pendingSelectedReelId) {
      activeReelIdRef.current = pendingSelectedReelId
      setPlayingReelId(pendingSelectedReelId)
      setSelectedReelId(pendingSelectedReelId)
    }

    if (shouldManageAfterDismissRef.current && series) {
      shouldManageAfterDismissRef.current = false
      router.push({
        pathname: '/series/[id]/manage' as never,
        params: { id: series.id },
      })
      return
    }
  }, [router, series])

  const handleOpenEpisodes = useCallback(() => {
    isEpisodeListScrollingRef.current = false
    setSheetEpisodes(latestEpisodesRef.current)
    setEpisodeSheetSession((current) => current + 1)
    episodesDrawerRef.current?.present()
  }, [])

  const handleEpisodeSelect = useCallback((reelId: string) => {
    pendingSelectedReelIdRef.current = reelId
    episodesDrawerRef.current?.dismiss()
  }, [])

  const handleManageFromSheet = useCallback(() => {
    if (!series) return
    shouldManageAfterDismissRef.current = true
    episodesDrawerRef.current?.dismiss()
  }, [series])

  const requestPreviousEpisodes = useCallback(() => {
    if (!hasPreviousPage || isFetchingPreviousPage || isFetchingPreviousEpisodesRef.current) {
      return
    }

    if (isFetchingNextPage) {
      pendingPreviousEpisodesRequestRef.current = true
      return
    }

    pendingPreviousEpisodesRequestRef.current = false
    isFetchingPreviousEpisodesRef.current = true
    void fetchPreviousPage()
      .catch(() => undefined)
      .finally(() => {
        isFetchingPreviousEpisodesRef.current = false
      })
  }, [fetchPreviousPage, hasPreviousPage, isFetchingNextPage, isFetchingPreviousPage])

  useEffect(() => {
    if (!isFetchingNextPage && pendingPreviousEpisodesRequestRef.current) {
      requestPreviousEpisodes()
    }
  }, [isFetchingNextPage, requestPreviousEpisodes])

  // Earlier episodes are inserted above the viewport; `maintainVisibleContentPosition` on the list
  // keeps the visible row fixed natively, so no manual scroll correction is needed here.
  const handleListScrollEnd = useCallback(
    (offsetY: number) => {
      if (offsetY <= EPISODE_PREFETCH_DISTANCE) {
        requestPreviousEpisodes()
      }
    },
    [requestPreviousEpisodes],
  )

  const markEpisodeListIdle = useCallback(() => {
    if (episodeListIdleTimerRef.current) {
      clearTimeout(episodeListIdleTimerRef.current)
      episodeListIdleTimerRef.current = null
    }
    isEpisodeListScrollingRef.current = false
    setSheetEpisodes(latestEpisodesRef.current)
  }, [])

  const markEpisodeListScrolling = useCallback(() => {
    if (episodeListIdleTimerRef.current) {
      clearTimeout(episodeListIdleTimerRef.current)
      episodeListIdleTimerRef.current = null
    }
    isEpisodeListScrollingRef.current = true
  }, [])

  useEffect(
    () => () => {
      if (episodeListIdleTimerRef.current) {
        clearTimeout(episodeListIdleTimerRef.current)
      }
    },
    [],
  )

  const handleEpisodeListScrollEndDrag = useCallback(
    (offsetY: number) => {
      // A fling reports momentum next; otherwise the list is idle shortly after the drag ends.
      if (episodeListIdleTimerRef.current) {
        clearTimeout(episodeListIdleTimerRef.current)
      }
      episodeListIdleTimerRef.current = setTimeout(markEpisodeListIdle, EPISODE_LIST_IDLE_DELAY_MS)
      handleListScrollEnd(offsetY)
    },
    [handleListScrollEnd, markEpisodeListIdle],
  )

  const handleEpisodeListMomentumEnd = useCallback(
    (offsetY: number) => {
      markEpisodeListIdle()
      handleListScrollEnd(offsetY)
    },
    [handleListScrollEnd, markEpisodeListIdle],
  )

  const handleContextPageRequest = useCallback(
    (direction: 'previous' | 'next') => {
      if (direction === 'previous') {
        requestPreviousEpisodes()
      } else if (
        direction === 'next' &&
        hasNextPage &&
        !isFetchingNextPage &&
        !isFetchingPreviousPage
      ) {
        void fetchNextPage()
      }
    },
    [
      fetchNextPage,
      hasNextPage,
      isFetchingNextPage,
      isFetchingPreviousPage,
      requestPreviousEpisodes,
    ],
  )

  if (isPending) {
    return (
      <View className="flex-1 items-center justify-center bg-reel-canvas-dark px-6">
        <StatusBar style="light" />
        <ActivityIndicator color={colors.brand.secondary} />
        <Text className="mt-4 font-heading text-xl text-white">Loading series</Text>
      </View>
    )
  }

  const shouldHideCachedSeries =
    isError && isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)

  if (!series || shouldHideCachedSeries) {
    const isNotFound = isAxiosError(error) && error.response?.status === 404

    return (
      <View
        className="flex-1 items-center justify-center bg-reel-canvas-dark px-6"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <StatusBar style="light" />
        <TouchableOpacity
          accessibilityLabel="Go back"
          accessibilityRole="button"
          className="absolute left-5 h-11 w-11 items-center justify-center rounded-full"
          style={{ top: insets.top + 18 }}
          activeOpacity={0.72}
          onPress={() => router.back()}
        >
          <MaterialIcons name="arrow-back" size={26} color={colors.text.inverse} />
        </TouchableOpacity>

        <MaterialIcons name="video-library" size={40} color={colors.brand.secondary} />
        <Text className="mt-4 text-center font-heading text-xl text-white">
          {isNotFound ? 'Series not found' : 'Series unavailable'}
        </Text>
        <Text className="font-sans mt-2 max-w-[300px] text-center text-base2 leading-6 text-white/70">
          {isNotFound
            ? 'This series is unavailable or you no longer have access to it.'
            : 'Velora could not load this series right now.'}
        </Text>
        {!isNotFound ? (
          <TouchableOpacity
            accessibilityLabel="Try loading series again"
            accessibilityRole="button"
            className="mt-6 h-11 items-center justify-center rounded-full bg-brand px-6"
            activeOpacity={0.84}
            onPress={() => void refetch()}
          >
            <Text className="font-semibold text-white">Try again</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    )
  }

  if (!initialReelId) {
    return (
      <View
        className="flex-1 items-center justify-center bg-reel-canvas-dark px-6"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <StatusBar style="light" />
        <TouchableOpacity
          accessibilityLabel="Go back"
          accessibilityRole="button"
          className="absolute left-5 h-11 w-11 items-center justify-center rounded-full"
          style={{ top: insets.top + 18 }}
          activeOpacity={0.72}
          onPress={() => {
            if (router.canGoBack()) {
              router.back()
            } else {
              router.replace('/(tabs)/profile' as never)
            }
          }}
        >
          <MaterialIcons name="arrow-back" size={26} color={colors.text.inverse} />
        </TouchableOpacity>
        <MaterialIcons name="video-library" size={40} color={colors.brand.secondary} />
        <Text className="mt-4 text-center font-heading text-xl text-white">{series.title}</Text>
        <Text className="font-sans mt-2 text-center text-base2 text-white/70">
          This series has no episodes yet.
        </Text>
        {isOwner ? (
          <View className="mt-6 flex-row gap-3">
            <TouchableOpacity
              accessibilityLabel="Add episodes"
              accessibilityRole="button"
              className="min-h-11 flex-row items-center justify-center rounded-full bg-brand px-5"
              activeOpacity={0.84}
              onPress={() =>
                router.push({
                  pathname: '/series/[id]/manage' as never,
                  params: { id: series.id, openPicker: 'true' },
                })
              }
            >
              <MaterialIcons name="add" size={18} color={colors.text.inverse} />
              <Text className="ml-1.5 font-semibold text-white">Add episodes</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="Manage series"
              accessibilityRole="button"
              className="min-h-11 flex-row items-center justify-center rounded-full border border-white/20 bg-white/10 px-5"
              activeOpacity={0.84}
              onPress={() =>
                router.push({ pathname: '/series/[id]/manage' as never, params: { id: series.id } })
              }
            >
              <MaterialIcons name="settings" size={18} color={colors.text.inverse} />
              <Text className="ml-1.5 font-semibold text-white">Manage</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    )
  }

  return (
    <View className="flex-1 bg-reel-canvas-dark">
      <ReelsViewer
        mode="context"
        contextItems={episodes}
        reelId={selectedEpisodeId}
        headerTitle={series.title}
        headerRight={
          isOwner ? (
            <TouchableOpacity
              accessibilityLabel="Manage series"
              accessibilityRole="button"
              className="h-11 w-11 items-center justify-center rounded-full"
              activeOpacity={0.72}
              onPress={() =>
                router.push({
                  pathname: '/series/[id]/manage' as never,
                  params: { id: series.id },
                })
              }
            >
              <MaterialIcons name="settings" size={24} color={colors.text.inverse} />
            </TouchableOpacity>
          ) : undefined
        }
        onActiveReelChange={(reel) => {
          activeReelIdRef.current = reel.id
          hasPagerReportedActiveRef.current = true
          setPlayingReelId(reel.id)
        }}
        eventSource="DIRECT"
        bottomContentInset={tabBarHeight}
        tabBarHeight={tabBarHeight}
        isSeriesPlayback
        onOpenSeriesEpisodes={handleOpenEpisodes}
        seriesEpisodeCount={series.episodeCount}
        hasPreviousContextPage={hasPreviousPage}
        hasNextContextPage={hasNextPage}
        isFetchingContextPage={isFetchingPreviousPage || isFetchingNextPage}
        onContextPageRequest={handleContextPageRequest}
      />

      {/* Docked bottom navigation tab bar */}
      <CustomTabBarSurface
        activeIndex={activeTabIndex}
        forceDarkTheme
        onTabSelect={handleTabSelect}
      />

      {/* TikTok-style Episodes Drawer */}
      <BottomSheetModal
        ref={episodesDrawerRef}
        snapPoints={EPISODE_SHEET_SNAP_POINTS}
        index={0}
        enableDynamicSizing={false}
        enableContentPanningGesture={false}
        enablePanDownToClose
        onChange={handleEpisodeSheetChange}
        backdropComponent={renderBackdrop}
        backgroundStyle={styles.sheetBackground}
        handleIndicatorStyle={styles.handleIndicator}
        onDismiss={handleEpisodeSheetDismiss}
      >
        <View className="flex-1">
          <View
            className="relative flex-row items-center justify-center px-5 pb-3.5 pt-1"
            style={{ zIndex: 1, elevation: 1 }}
          >
            <View className="items-center px-3">
              <Text
                className="font-heading text-base font-bold text-text-primary text-center"
                numberOfLines={1}
              >
                {series.title}
              </Text>
              <Text className="font-sans text-xs2 text-text-secondary text-center mt-0.5">
                {series.episodeCount} {series.episodeCount === 1 ? 'episode' : 'episodes'}
              </Text>
            </View>

            {isOwner ? (
              <TouchableOpacity
                accessibilityLabel="Manage series"
                accessibilityRole="button"
                className="absolute right-5 h-9 items-center justify-center rounded-full bg-surface-muted px-3.5"
                activeOpacity={0.76}
                onPress={handleManageFromSheet}
              >
                <Text className="text-xs2 font-bold text-text-primary">Manage</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {series.description?.trim() ? (
            <View className="bg-surface-muted/60 px-5 py-2.5">
              <Text className="font-sans text-xs2 leading-4 text-text-secondary" numberOfLines={2}>
                {series.description.trim()}
              </Text>
            </View>
          ) : null}

          <View style={styles.episodeListContainer}>
            <BottomSheetFlatList
              key={`${displayedPlayingReelId ?? 'episodes'}:${episodeSheetSession}`}
              data={sheetEpisodes}
              style={styles.episodeList}
              initialScrollIndex={activeEpisodeInitialIndex}
              getItemLayout={(_, index) => ({
                length: EPISODE_ITEM_HEIGHT,
                offset: 12 + EPISODE_ITEM_HEIGHT * index,
                index,
              })}
              keyExtractor={(reel) => reel.id}
              initialNumToRender={6}
              maxToRenderPerBatch={6}
              windowSize={5}
              contentContainerStyle={{
                paddingHorizontal: 16,
                paddingTop: 12,
                // Gorhom sizes scrollables to the highest snap point; the collapsed sheet clips 30%.
                paddingBottom: insets.bottom + 24 + collapsedSheetScrollBuffer,
              }}
              showsVerticalScrollIndicator={false}
              maintainVisibleContentPosition={EPISODE_LIST_VISIBLE_CONTENT_POSITION}
              renderItem={({ item: reel, index }) => {
                const isCurrent = reel.id === displayedPlayingReelId
                const cover = reel.thumbnailUrl || reel.localThumbnailUri
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Play episode ${reel.series?.episodeNumber ?? index + 1}`}
                    style={[styles.episodeRow, isCurrent && styles.currentEpisodeRow]}
                    onPress={() => handleEpisodeSelect(reel.id)}
                  >
                    <View style={styles.episodeThumbnail}>
                      {cover ? (
                        <Image
                          source={{ uri: cover }}
                          contentFit="cover"
                          style={styles.episodeImage}
                          transition={150}
                        />
                      ) : (
                        <View style={styles.episodeFallback}>
                          <MaterialIcons name="movie" size={20} color={colors.text.tertiary} />
                        </View>
                      )}
                      <View style={styles.episodeBadge}>
                        <Text className="text-[9px] font-bold text-white">
                          Ep {reel.series?.episodeNumber ?? index + 1}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.episodeText}>
                      <Text
                        className="font-heading text-sm2 font-semibold text-text-primary"
                        style={styles.episodeTitle}
                        numberOfLines={2}
                      >
                        {reel.title?.trim() ||
                          reel.description?.trim() ||
                          `Episode ${reel.series?.episodeNumber ?? index + 1}`}
                      </Text>
                      {isCurrent ? (
                        <View style={styles.episodeStatus}>
                          <MaterialIcons name="play-arrow" size={14} color={colors.brand.primary} />
                          <Text className="ml-0.5 text-xs2 font-bold text-brand">Playing</Text>
                        </View>
                      ) : (
                        <Text
                          className="font-sans mt-1 text-xs2 text-text-muted"
                          style={styles.episodeMeta}
                        >
                          {formatViews(reel.viewCount)} {reel.viewCount === 1 ? 'view' : 'views'}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                )
              }}
              onEndReached={() => {
                if (hasNextPage && !isFetchingNextPage && !isFetchingPreviousPage) {
                  void fetchNextPage()
                }
              }}
              onEndReachedThreshold={EPISODE_NEXT_PREFETCH_THRESHOLD}
              ListFooterComponent={isFetchingNextPage ? <EpisodeCardSkeleton /> : null}
              // Start loading earlier episodes before the user reaches the top of the list.
              onStartReached={requestPreviousEpisodes}
              onStartReachedThreshold={EPISODE_START_PREFETCH_THRESHOLD}
              onScrollBeginDrag={markEpisodeListScrolling}
              onScrollEndDrag={(event) =>
                handleEpisodeListScrollEndDrag(event.nativeEvent.contentOffset.y)
              }
              onMomentumScrollBegin={markEpisodeListScrolling}
              onMomentumScrollEnd={(event) =>
                handleEpisodeListMomentumEnd(event.nativeEvent.contentOffset.y)
              }
            />
            {/* Overlay, not a list header: a header changes the scroll content height and shifts the list. */}
            {isFetchingPreviousPage ? (
              <View
                accessibilityLabel="Loading earlier episodes"
                pointerEvents="none"
                style={styles.previousEpisodesLoading}
              >
                <View style={styles.previousEpisodesLoadingBadge}>
                  <ActivityIndicator color={colors.brand.primary} size="small" />
                </View>
              </View>
            ) : null}
          </View>
        </View>
      </BottomSheetModal>
    </View>
  )
}

const useStyles = createThemedStyles((colors) => ({
  currentEpisodeRow: {
    backgroundColor: colors.surface.accent,
    borderColor: colors.brand.primary,
  },
  episodeBadge: {
    backgroundColor: 'rgba(0,0,0,0.75)',
    borderRadius: 4,
    bottom: 4,
    left: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
    position: 'absolute',
  },
  episodeFallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  episodeImage: {
    height: '100%',
    width: '100%',
  },
  episodeList: {
    flex: 1,
  },
  episodeListContainer: {
    flex: 1,
  },
  episodeMeta: {
    marginTop: 4,
  },
  episodeRow: {
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: colors.surface.muted,
    borderColor: 'transparent',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    marginBottom: 10,
    minHeight: EPISODE_ROW_HEIGHT,
    padding: 10,
    width: '100%',
  },
  episodeSkeletonBlock: {
    backgroundColor: colors.border.light,
    opacity: 0.72,
  },
  episodeSkeletonLine: {
    backgroundColor: colors.border.light,
    borderRadius: 6,
    height: 12,
    marginBottom: 8,
    opacity: 0.72,
  },
  episodeSkeletonLineShort: {
    width: '38%',
  },
  episodeSkeletonLineWide: {
    width: '76%',
  },
  episodeStatus: {
    alignItems: 'center',
    flexDirection: 'row',
    marginTop: 4,
  },
  episodeText: {
    flex: 1,
    justifyContent: 'center',
    marginLeft: 12,
    minWidth: 0,
    paddingVertical: 2,
  },
  episodeThumbnail: {
    backgroundColor: colors.border.light,
    borderRadius: 10,
    flexShrink: 0,
    height: 72,
    overflow: 'hidden',
    position: 'relative',
    width: 54,
  },
  episodeTitle: {
    flexShrink: 1,
  },
  handleIndicator: {
    backgroundColor: colors.border.strong,
    width: 56,
  },
  previousEpisodesLoading: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 8,
  },
  previousEpisodesLoadingBadge: {
    alignItems: 'center',
    backgroundColor: colors.surface.modal,
    borderRadius: 18,
    elevation: 3,
    height: 36,
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { height: 2, width: 0 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    width: 36,
  },
  sheetBackground: {
    backgroundColor: colors.surface.modal,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
  },
}))
