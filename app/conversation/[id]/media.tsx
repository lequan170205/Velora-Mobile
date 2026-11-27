import { MaterialIcons } from '@expo/vector-icons'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { conversationApi } from '../../../src/api/conversation.api'
import { AppPressable, AppText } from '../../../src/components/base'
import { SafeTouchableOpacity } from '../../../src/components/common/SafeTouchableOpacity'
import { queryKeys } from '../../../src/constants/queryKeys'
import { saveGalleryItemWithFeedback } from '../../../src/hooks/conversation/useConversationMediaViewerRuntime'
import { useConversationMetadata } from '../../../src/hooks/conversation/useConversationMetadata'
import { useThemeColors } from '../../../src/hooks/useThemeColors'
import { cn } from '../../../src/lib/cn'
import { buildConversationMediaGalleryItems } from '../../../src/lib/conversation/conversationPresentationPolicies'
import { formatDurationLabel } from '../../../src/lib/reels'
import { useChatMediaViewer } from '../../../src/providers/ChatMediaViewerProvider'
import { useAuthStore } from '../../../src/stores/authStore'
import { useRecalledMessageStore } from '../../../src/stores/recalledMessageStore'

import type { ChatMediaGalleryItem } from '../../../src/components/chat/ChatMediaViewer'
import type { Message } from '../../../src/types/conversation.types'

type MediaFilter = 'all' | 'image' | 'video'

const FILTERS: { label: string; value: MediaFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Photos', value: 'image' },
  { label: 'Videos', value: 'video' },
]

const PAGE_LIMIT = 50
const COLUMNS = 3
const GAP = 3
// Chats are mostly text, so one page can hold no media at all. Keep paging in the background until
// the grid has something to show, but never run away on a huge text-only history.
const MIN_ITEMS_BEFORE_IDLE = 24
const MAX_AUTO_PAGES = 8

const getCreatedAtMs = (message: Message) => {
  const value = Date.parse(message.createdAt)
  return Number.isNaN(value) ? 0 : value
}

export default function ConversationMediaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const conversationId = String(id)
  const router = useRouter()
  const colors = useThemeColors()
  const { width } = useWindowDimensions()
  const user = useAuthStore((state) => state.user)
  const { closeViewer, openViewer, replaceViewerItems } = useChatMediaViewer()
  const { displayName, participantsMap } = useConversationMetadata({
    conversationId,
    currentUserId: user?.id ?? null,
  })
  const [filter, setFilter] = useState<MediaFilter>('all')
  const listRef = useRef<FlatList<ChatMediaGalleryItem>>(null)
  const changeFilter = useCallback((next: MediaFilter) => {
    setFilter(next)
    listRef.current?.scrollToOffset({ animated: false, offset: 0 })
  }, [])

  const query = useInfiniteQuery({
    getNextPageParam: (lastPage: Message[]) => {
      // A short page is the end of the history.
      if (lastPage.length < PAGE_LIMIT) return undefined
      const oldest = lastPage.reduce((a, b) => (getCreatedAtMs(b) < getCreatedAtMs(a) ? b : a))
      return oldest.id
    },
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      conversationApi.getMessages(conversationId, {
        limit: PAGE_LIMIT,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    queryKey: ['conversations', conversationId, 'sharedMedia'],
    // Cached pages show at once, but every visit checks for media sent or recalled since.
    refetchOnMount: 'always',
    staleTime: 0,
  })

  const queryClient = useQueryClient()
  const { refetch } = query
  const recalledMessageIds = useRecalledMessageStore((state) => state.recalledMessageIds)

  // Realtime: the chat's own message cache is updated by the socket for new and recalled
  // messages, so refresh the grid when the set of photos and videos in it changes.
  const mediaSignatureRef = useRef<string | null>(null)
  useEffect(() => {
    const chatKey = queryKeys.conversations.messages(conversationId)
    const readSignature = () => {
      const data = queryClient.getQueryData<unknown>(chatKey) as
        { pages?: Message[][] } | Message[] | undefined
      const messages = Array.isArray(data) ? data : (data?.pages ?? []).flat()
      return messages
        .filter(
          (message) =>
            (message.type === 'image' || message.type === 'video') &&
            message.isRecalled !== true &&
            message.is_recalled !== true,
        )
        .map((message) => message.id)
        .sort()
        .join(',')
    }
    mediaSignatureRef.current = readSignature()

    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.query.queryKey.join('/') !== chatKey.join('/')) return

      const next = readSignature()
      if (next === mediaSignatureRef.current) return
      mediaSignatureRef.current = next

      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void refetch(), 600)
    })

    return () => {
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }, [conversationId, queryClient, refetch])

  const [isRefreshing, setIsRefreshing] = useState(false)
  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true)
    try {
      await refetch()
    } finally {
      setIsRefreshing(false)
    }
  }, [refetch])

  // `buildConversationMediaGalleryItems` wants newest-first messages and returns oldest-first
  // items, the order the viewer pages in.
  const galleryItems = useMemo<ChatMediaGalleryItem[]>(() => {
    const messages = (query.data?.pages ?? []).flat()
    const seen = new Set<string>()
    const unique = messages.filter((message) => {
      if (seen.has(message.id)) return false
      seen.add(message.id)
      return true
    })
    unique.sort((a, b) => getCreatedAtMs(b) - getCreatedAtMs(a))

    return buildConversationMediaGalleryItems(
      unique.filter((message) => !recalledMessageIds.has(message.id)),
    ).map((item) => {
      const participant = participantsMap.get(item.message.senderId)
      const senderName = participant?.fullName?.trim() || participant?.name?.trim()
      const senderPicture = participant?.picture ?? item.message.sender?.picture ?? undefined
      return {
        ...item,
        isOwn: Boolean(user?.id) && item.message.senderId === user?.id,
        ...(senderName ? { senderName } : {}),
        ...(senderPicture ? { senderPicture } : {}),
      }
    })
  }, [participantsMap, query.data?.pages, recalledMessageIds, user?.id])

  const visibleItems = useMemo(() => {
    const filtered =
      filter === 'all' ? galleryItems : galleryItems.filter((item) => item.type === filter)
    return [...filtered].reverse()
  }, [filter, galleryItems])

  const photoCount = useMemo(
    () => galleryItems.filter((item) => item.type === 'image').length,
    [galleryItems],
  )
  const videoCount = galleryItems.length - photoCount

  const loadedPages = query.data?.pages.length ?? 0
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = query
  const hasNextPageRef = useRef(false)
  hasNextPageRef.current = Boolean(hasNextPage)
  // Chats are mostly text, so a page can hold no media at all. Keep paging in the background while
  // the grid has little to show, within a budget; "Look further back" raises the budget.
  const [pageBudget, setPageBudget] = useState(MAX_AUTO_PAGES)
  const wantsMore =
    Boolean(hasNextPage) &&
    (galleryItems.length < MIN_ITEMS_BEFORE_IDLE || visibleItems.length === 0)
  const canAutoLoad = wantsMore && loadedPages > 0 && loadedPages < pageBudget
  useEffect(() => {
    if (canAutoLoad && !isFetchingNextPage) {
      void fetchNextPage()
    }
  }, [canAutoLoad, fetchNextPage, isFetchingNextPage, loadedPages])
  const isLookingBack = isFetchingNextPage || canAutoLoad

  useEffect(() => closeViewer, [closeViewer])

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage()
    }
  }, [fetchNextPage, hasNextPage, isFetchingNextPage])

  const ownerKey = `shared-media:${conversationId}`
  const viewerOpenRef = useRef(false)
  // Older media loaded while the viewer is open joins it without closing it.
  useEffect(() => {
    if (viewerOpenRef.current) {
      replaceViewerItems(ownerKey, [...visibleItems].reverse())
    }
  }, [ownerKey, replaceViewerItems, visibleItems])

  // The viewer asks for older media when the user nears the oldest one it has. Media can be
  // sparse, so keep reading older pages until something new turns up or the history ends.
  const visibleCountRef = useRef(0)
  visibleCountRef.current = visibleItems.length
  const olderRequestRef = useRef<{ count: number; pages: number } | null>(null)
  useEffect(() => {
    const request = olderRequestRef.current
    if (!request || isFetchingNextPage) return

    if (visibleItems.length > request.count || !hasNextPage || request.pages >= MAX_AUTO_PAGES) {
      olderRequestRef.current = null
      return
    }

    request.pages += 1
    void fetchNextPage()
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, loadedPages, visibleItems.length])
  const handleViewerReachOldest = useCallback(() => {
    if (olderRequestRef.current || !hasNextPageRef.current) return
    olderRequestRef.current = { count: visibleCountRef.current, pages: 1 }
    void fetchNextPage()
  }, [fetchNextPage])

  const handleOpen = useCallback(
    (item: ChatMediaGalleryItem) => {
      // The viewer pages oldest -> newest, matching the unfiltered/filtered order it was built in.
      viewerOpenRef.current = true
      openViewer({
        autoplayVideo: false,
        conversationTitle: displayName,
        items: [...visibleItems].reverse(),
        messageId: item.id,
        onReachOldest: handleViewerReachOldest,
        onSave: saveGalleryItemWithFeedback,
        ownerKey,
      })
    },
    [displayName, handleViewerReachOldest, openViewer, ownerKey, visibleItems],
  )

  const tileSize = Math.floor((width - GAP * (COLUMNS - 1)) / COLUMNS)

  const renderItem = useCallback(
    ({ item }: { item: ChatMediaGalleryItem }) => {
      const thumbUri = item.posterUri ?? (item.type === 'image' ? item.uri : null)
      const durationLabel =
        item.type === 'video' ? formatDurationLabel(item.message.media?.durationMs) : null

      return (
        <Pressable
          accessibilityLabel={item.type === 'video' ? 'Open video' : 'Open photo'}
          accessibilityRole="imagebutton"
          onPress={() => handleOpen(item)}
          // Static style on purpose: a style function on a Pressable inside a FlatList cell
          // rendered zero-size tiles under NativeWind on Android.
          style={{ backgroundColor: colors.surface.muted, height: tileSize, width: tileSize }}
        >
          {thumbUri ? (
            <Image
              cachePolicy="memory-disk"
              contentFit="cover"
              recyclingKey={item.id}
              source={{ uri: thumbUri }}
              style={StyleSheet.absoluteFill}
              transition={120}
            />
          ) : (
            <View style={styles.tileFallback}>
              <MaterialIcons color={colors.text.tertiary} name="videocam" size={28} />
            </View>
          )}
          {item.type === 'video' ? (
            <View pointerEvents="none" style={styles.videoBadge}>
              <MaterialIcons color="#FFFFFF" name="play-arrow" size={14} />
              {durationLabel ? (
                <AppText style={styles.videoBadgeText}>{durationLabel}</AppText>
              ) : null}
            </View>
          ) : null}
        </Pressable>
      )
    },
    [colors.surface.muted, colors.text.tertiary, handleOpen, tileSize],
  )

  const isInitialLoading = query.isLoading
  const emptyNoun = filter === 'image' ? 'photos' : filter === 'video' ? 'videos' : 'media'
  // While older messages are still unread the chat may have some: only claim "none" at the end.
  const emptyTitle = hasNextPage ? `No recent ${emptyNoun}` : `No shared ${emptyNoun} yet`
  const subtitle = query.data
    ? `${photoCount} photo${photoCount === 1 ? '' : 's'} · ${videoCount} video${videoCount === 1 ? '' : 's'}${
        hasNextPage ? '+' : ''
      }`
    : ' '

  return (
    <SafeAreaView className="flex-1 bg-bg-primary">
      <View className="flex-row items-center border-b border-border-light px-3 py-2">
        <SafeTouchableOpacity
          accessibilityLabel="Back"
          accessibilityRole="button"
          activeOpacity={0.75}
          className="h-11 w-11 items-center justify-center"
          onPress={() => router.back()}
        >
          <MaterialIcons color={colors.text.primary} name="chevron-left" size={26} />
        </SafeTouchableOpacity>
        <View className="flex-1">
          <AppText className="text-md font-semibold text-text-primary">Shared media</AppText>
          <AppText className="font-sans text-xs2 text-text-muted" numberOfLines={1}>
            {subtitle}
          </AppText>
        </View>
      </View>

      <View className="flex-row gap-2 px-5 pb-3 pt-3">
        {FILTERS.map((option) => {
          const isActive = option.value === filter
          return (
            <AppPressable
              accessibilityLabel={option.label}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              className={cn(
                'h-9 items-center justify-center rounded-full px-4',
                isActive ? 'bg-brand' : 'bg-surface-muted',
              )}
              key={option.value}
              onPress={() => changeFilter(option.value)}
            >
              <AppText
                className={cn(
                  'text-sm2 font-semibold',
                  isActive ? 'text-white' : 'text-text-secondary',
                )}
              >
                {option.label}
              </AppText>
            </AppPressable>
          )
        })}
      </View>

      {isInitialLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : query.isError && !visibleItems.length ? (
        <View className="flex-1 items-center justify-center px-10">
          <MaterialIcons color={colors.text.tertiary} name="cloud-off" size={40} />
          <AppText className="mt-3 text-center text-md font-semibold text-text-primary">
            Couldn’t load media
          </AppText>
          <AppPressable
            accessibilityRole="button"
            className="mt-4 h-10 items-center justify-center rounded-full bg-brand px-5"
            onPress={() => void query.refetch()}
          >
            <AppText className="text-sm2 font-semibold text-white">Try again</AppText>
          </AppPressable>
        </View>
      ) : !visibleItems.length ? (
        isLookingBack ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={colors.brand.primary} />
            <AppText className="font-sans mt-3 text-sm2 text-text-muted">
              Looking through this chat…
            </AppText>
          </View>
        ) : (
          <View className="flex-1 items-center justify-center px-10">
            <View className="h-16 w-16 items-center justify-center rounded-3xl bg-surface-accent">
              <MaterialIcons color={colors.brand.primary} name="photo-library" size={30} />
            </View>
            <AppText className="mt-4 text-center text-md font-semibold text-text-primary">
              {emptyTitle}
            </AppText>
            <AppText className="font-sans mt-1 text-center text-sm2 text-text-muted">
              {hasNextPage
                ? 'Nothing in the most recent messages. Older ones may still have some.'
                : 'Photos and videos sent in this chat will appear here.'}
            </AppText>
            {hasNextPage ? (
              <AppPressable
                accessibilityRole="button"
                className="mt-5 h-10 items-center justify-center rounded-full bg-brand px-5"
                onPress={() => setPageBudget((budget) => budget + MAX_AUTO_PAGES)}
              >
                <AppText className="text-sm2 font-semibold text-white">Look further back</AppText>
              </AppPressable>
            ) : null}
          </View>
        )
      ) : (
        <FlatList
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={{ gap: GAP, paddingBottom: 24 }}
          data={visibleItems}
          ListFooterComponent={
            isLookingBack ? (
              <View className="items-center py-5">
                <ActivityIndicator color={colors.brand.primary} />
              </View>
            ) : null
          }
          keyExtractor={(item) => item.id}
          numColumns={COLUMNS}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.6}
          ref={listRef}
          refreshControl={
            <RefreshControl
              colors={[colors.brand.primary]}
              onRefresh={() => void handleRefresh()}
              refreshing={isRefreshing}
              tintColor={colors.brand.primary}
            />
          }
          renderItem={renderItem}
          style={styles.list}
        />
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  tileFallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  videoBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    bottom: 6,
    flexDirection: 'row',
    left: 6,
    paddingLeft: 3,
    paddingRight: 7,
    paddingVertical: 2,
    position: 'absolute',
  },
  videoBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
})
