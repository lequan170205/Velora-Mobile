import { MaterialIcons } from '@expo/vector-icons'
import { useIsFocused } from '@react-navigation/native'
import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, AppState, RefreshControl, View } from 'react-native'
import Animated, {
  FadeInDown,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { AppPressable, AppText } from '../../src/components/base'
import { ConversationItem } from '../../src/components/chat/ConversationItem'
import { AppSearchBar } from '../../src/components/common/AppSearchBar'
import { FriendRequestBanner } from '../../src/components/home/FriendRequestBanner'
import { HomeHeader } from '../../src/components/home/HomeHeader'
import { InboxEmptyState } from '../../src/components/home/InboxEmptyState'
import { InboxFilterChips } from '../../src/components/home/InboxFilterChips'
import { PeopleRail } from '../../src/components/home/PeopleRail'
import { getDockedTabBarHeight } from '../../src/components/navigation/CustomTabBar'
import { colors } from '../../src/constants/theme'
import { useBotChat } from '../../src/hooks/useBotChat'
import { useConversationNavigation } from '../../src/hooks/useConversationNavigation'
import {
  useConversations,
  useConversationSearch,
  useConversationsPaging,
} from '../../src/hooks/useConversations'
import { useSendFriendRequest } from '../../src/hooks/useFriendMutations'
import { useFriends, useIncomingFriendRequests } from '../../src/hooks/useFriends'
import { useManualRefresh } from '../../src/hooks/useManualRefresh'
import {
  MESSAGE_CACHE_WARMUP_LIMIT,
  prefetchMessagesForConversations,
} from '../../src/hooks/useMessages'
import { useRecommendedUsers } from '../../src/hooks/useRecommendedUsers'
import { useStartDirectChat } from '../../src/hooks/useStartDirectChat'
import { getNextConversationPreviewRefreshAt } from '../../src/lib/conversationPreviewTime'
import {
  buildPeopleRail,
  conversationMatchesSearch,
  filterInboxConversations,
  getGreeting,
  getHeaderAction,
  getInboxEmptyVariant,
} from '../../src/lib/inboxHome'
import { useNetworkStatus } from '../../src/providers/NetworkProvider'
import { useSocket } from '../../src/providers/SocketProvider'
import { useAuthStore } from '../../src/stores/authStore'
import { useChatStore } from '../../src/stores/chatStore'

import type { HomePerson, InboxFilter } from '../../src/lib/inboxHome'
import type { ChatParticipant, Conversation } from '../../src/types/conversation.types'

const SECTION_ENTERING = FadeInDown.springify()
  .damping(18)
  .stiffness(170)
  .reduceMotion(ReduceMotion.System)
const MAX_RELATIVE_TIME_DELAY_MS = 24 * 60 * 60 * 1000
const BOT_USER_ID = process.env.EXPO_PUBLIC_BOT_USER_ID

const SkeletonRow = React.memo(function SkeletonRow({ delay }: { delay: number }) {
  const opacity = useSharedValue(1)

  useEffect(() => {
    opacity.value = withDelay(
      delay,
      withRepeat(
        withSequence(withTiming(0.45, { duration: 640 }), withTiming(1, { duration: 640 })),
        -1,
        true,
      ),
    )
  }, [delay, opacity])

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))

  return (
    <Animated.View style={style} className="flex-row items-center px-3 py-2.5">
      <View className="h-[52px] w-[52px] rounded-[18px] bg-bg-secondary" />
      <View className="ml-3 flex-1 gap-2.5 overflow-hidden">
        <View className="h-3.5 w-2/5 rounded-full bg-bg-secondary" />
        <View className="h-3 w-3/5 rounded-full bg-bg-secondary" />
      </View>
    </Animated.View>
  )
})

function ConversationListSkeleton() {
  return (
    <View className="mx-2 px-3" pointerEvents="none">
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <SkeletonRow key={row} delay={row * 90} />
      ))}
    </View>
  )
}

function NoMatchingConversations({
  filter,
  onReset,
  query,
}: {
  filter: InboxFilter
  onReset: () => void
  query: string
}) {
  let title = 'No conversations found'
  let description = 'Try another name or clear your search.'
  let icon: React.ComponentProps<typeof MaterialIcons>['name'] = 'search-off'

  if (!query && filter === 'unread') {
    title = 'You’re all caught up'
    description = 'Nothing is waiting to be read.'
    icon = 'done-all'
  } else if (!query && filter === 'groups') {
    title = 'No groups yet'
    description = 'Groups you create or join show up here.'
    icon = 'groups'
  }

  return (
    <View className="mx-5 mt-4 items-center rounded-xl border border-brand-soft bg-surface-accent px-6 py-9">
      <View className="h-12 w-12 items-center justify-center rounded-[18px] border border-brand-soft bg-bg-primary">
        <MaterialIcons name={icon} size={22} color={colors.brand.primary} />
      </View>
      <AppText className="mt-4 text-center font-heading text-lg text-text-primary">{title}</AppText>
      <AppText className="font-sans mt-1.5 text-center text-base2 leading-5 text-text-secondary">
        {description}
      </AppText>
      <AppPressable
        className="mt-6 h-11 items-center justify-center overflow-hidden rounded-[20px] bg-brand px-6"
        activeOpacity={0.82}
        onPress={onReset}
        accessibilityRole="button"
        accessibilityLabel="Show all conversations"
      >
        <AppText className="text-base2 font-semibold text-white">Show all chats</AppText>
      </AppPressable>
    </View>
  )
}

export default function ConversationsScreen() {
  const queryClient = useQueryClient()
  const router = useRouter()
  const isFocused = useIsFocused()
  const insets = useSafeAreaInsets()
  const { data: conversations, isLoading, isError, refetch, fetchStatus } = useConversations()
  const {
    hasMore: hasMoreConversations,
    isLoadingMore: isLoadingMoreConversations,
    loadFailed: conversationsLoadFailed,
    loadMore: loadMoreConversations,
  } = useConversationsPaging(conversations)
  const { isConnected, requestPresence } = useSocket()
  const { isNetworkResolved, isOnline } = useNetworkStatus()
  const { openConversation, prefetchConversation, runConversationEntry } =
    useConversationNavigation()
  const currentUser = useAuthStore((state) => state.user)
  const onlineUserIds = useChatStore((state) => state.onlineUsers)
  const friendsQuery = useFriends()
  const requestsQuery = useIncomingFriendRequests()
  const sendFriendRequest = useSendFriendRequest()
  const { mutateAsync: startBotChat, isPending: isBotLoading } = useBotChat()
  const { startDirectChat, pendingUserId: pendingChatUserId } = useStartDirectChat()

  const [searchQuery, setSearchQuery] = useState('')
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const conversationSearch = useConversationSearch(searchQuery)
  const [relativeTimeTick, setRelativeTimeTick] = useState(() => Date.now())
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [friendNotice, setFriendNotice] = useState<string | null>(null)
  const warmedConversationSignatureRef = useRef('')
  const listRef = useRef<FlashListRef<Conversation>>(null)

  const changeFilter = useCallback((nextFilter: InboxFilter) => {
    setFilter(nextFilter)
    listRef.current?.scrollToOffset({ offset: 0, animated: false })
  }, [])

  const friends = useMemo<HomePerson[] | undefined>(
    () =>
      friendsQuery.data?.map(({ user }) => ({
        id: user.id,
        name: user.fullName || user.username,
        username: user.username,
        picture: user.picture ?? undefined,
      })),
    [friendsQuery.data],
  )
  const requesters = useMemo<HomePerson[]>(
    () =>
      requestsQuery.data?.pages.flatMap((page) =>
        page.items.map(({ user }) => ({
          id: user.id,
          name: user.fullName || user.username,
          username: user.username,
          picture: user.picture ?? undefined,
        })),
      ) ?? [],
    [requestsQuery.data],
  )

  const hasNoConversations = conversations?.length === 0
  const emptyVariant = getInboxEmptyVariant({
    friendCount: friends?.length,
    requestCount: requesters.length,
    hasFriendsError: friendsQuery.isError,
  })
  const shouldSuggestPeople =
    hasNoConversations && (emptyVariant === 'no-friends' || emptyVariant === 'has-requests')
  const suggestionsQuery = useRecommendedUsers({ enabled: shouldSuggestPeople, limit: 10 })
  const suggestions: HomePerson[] = shouldSuggestPeople
    ? (suggestionsQuery.data ?? []).map((user) => ({
        id: user.id,
        name: user.fullName || user.username || 'Velora member',
        username: user.username ?? undefined,
        picture: user.picture ?? undefined,
      }))
    : []

  const people = useMemo(
    () =>
      buildPeopleRail({
        conversations: conversations ?? [],
        currentUserId: currentUser?.id,
        friends: friends ?? [],
        onlineUserIds,
        excludedUserId: BOT_USER_ID,
      }),
    [conversations, currentUser?.id, friends, onlineUserIds],
  )
  // Online friends lead the empty-state orbit and the "say hi" button.
  const friendsOnlineFirst = useMemo(
    () =>
      [...(friends ?? [])].sort(
        (a, b) => Number(onlineUserIds.has(b.id)) - Number(onlineUserIds.has(a.id)),
      ),
    [friends, onlineUserIds],
  )

  const { refetch: refetchFriends } = friendsQuery
  const { refetch: refetchRequests } = requestsQuery
  const { refetch: refetchSuggestions } = suggestionsQuery

  const refreshInbox = useCallback(() => {
    setFriendNotice(null)

    return Promise.allSettled([
      refetch(),
      refetchFriends(),
      refetchRequests(),
      ...(shouldSuggestPeople ? [refetchSuggestions()] : []),
    ])
  }, [refetch, refetchFriends, refetchRequests, refetchSuggestions, shouldSuggestPeople])
  const { isRefreshing, onRefresh: handleRefresh } = useManualRefresh(refreshInbox, listRef)

  // Once the server has answered, search results replace the inbox; until then (and if the search
  // fails) the loaded conversations are filtered here so typing never feels laggy or empty.
  const showServerResults =
    conversationSearch.isSearching && !conversationSearch.isPending && !conversationSearch.isError
  const { results: serverResults } = conversationSearch

  const filteredConversations = useMemo(() => {
    if (!conversations) return []

    const viewerId = useAuthStore.getState().user?.id
    // The server's answer is checked against the same rule, so an older server that ignores the
    // search text can never show unrelated chats.
    const source = showServerResults ? serverResults : conversations
    return filterInboxConversations(source, filter).filter((conversation) =>
      conversationMatchesSearch(conversation, deferredSearchQuery, viewerId),
    )
  }, [conversations, deferredSearchQuery, filter, serverResults, showServerResults])

  // A chip (Unread, Groups) only sees what is loaded, so keep paging in the background until the
  // whole inbox is there (the hook stops at a safety cap or on a failed request). Search does not
  // need this: the server searches everything.
  const isNarrowingInbox = filter !== 'all' && !conversationSearch.isSearching
  useEffect(() => {
    if (
      isNarrowingInbox &&
      hasMoreConversations &&
      !isLoadingMoreConversations &&
      !conversationsLoadFailed
    ) {
      void loadMoreConversations()
    }
  }, [
    conversationsLoadFailed,
    hasMoreConversations,
    isLoadingMoreConversations,
    isNarrowingInbox,
    loadMoreConversations,
  ])

  const unreadConversationCount = useMemo(
    () => filterInboxConversations(conversations ?? [], 'unread').length,
    [conversations],
  )

  const warmConversationIds = useMemo(() => {
    if (!conversations?.length) {
      return []
    }

    return conversations.slice(0, MESSAGE_CACHE_WARMUP_LIMIT).map((conversation) => conversation.id)
  }, [conversations])

  const presenceUserIds = useMemo(() => {
    const partnerIds = (conversations ?? []).flatMap((conversation) => {
      if (conversation.isGroup) {
        return []
      }

      const otherParticipant = conversation.participants?.find(
        (participant: ChatParticipant) => participant.id !== useAuthStore.getState().user?.id,
      )

      return otherParticipant?.id ? [otherParticipant.id] : []
    })

    return [...new Set([...partnerIds, ...(friends ?? []).map((friend) => friend.id)])]
  }, [conversations, friends])

  useEffect(() => {
    if (!warmConversationIds.length) {
      warmedConversationSignatureRef.current = ''
      return
    }

    const signature = warmConversationIds.join(':')
    if (warmedConversationSignatureRef.current === signature) {
      return
    }

    warmedConversationSignatureRef.current = signature
    void prefetchMessagesForConversations(queryClient, warmConversationIds)
  }, [queryClient, warmConversationIds])

  useEffect(() => {
    if (!isConnected || presenceUserIds.length === 0) {
      return
    }

    requestPresence(presenceUserIds)
  }, [isConnected, presenceUserIds, requestPresence])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState !== 'active' || !isFocused) {
        return
      }

      void refetch()
    })

    return () => {
      subscription.remove()
    }
  }, [isFocused, refetch])

  useEffect(() => {
    if (!isFocused) {
      return
    }

    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const scheduleNextTick = () => {
      const now = Date.now()
      const nextRefreshAt = filteredConversations.reduce<number | null>(
        (closestRefreshAt, conversation) => {
          if (!conversation.lastMessageAt) {
            return closestRefreshAt
          }

          const refreshAt = getNextConversationPreviewRefreshAt(conversation.lastMessageAt, now)
          if (!refreshAt) {
            return closestRefreshAt
          }

          if (closestRefreshAt === null || refreshAt < closestRefreshAt) {
            return refreshAt
          }

          return closestRefreshAt
        },
        null,
      )

      if (nextRefreshAt === null) {
        return
      }

      const delay = Math.min(MAX_RELATIVE_TIME_DELAY_MS, Math.max(1000, nextRefreshAt - now + 50))

      timeoutId = setTimeout(() => {
        setRelativeTimeTick(Date.now())
        scheduleNextTick()
      }, delay)
    }

    setRelativeTimeTick(Date.now())
    scheduleNextTick()

    return () => {
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
    }
  }, [filteredConversations, isFocused])

  const renderConversationItem = useCallback(
    // FlashList can briefly hand over an undefined item while the data shrinks or grows (for
    // example when a search is cleared); rendering it would throw and take the whole tab down.
    ({ item }: { item: Conversation | undefined }) =>
      item ? <ConversationItem conversation={item} relativeTimeTick={relativeTimeTick} /> : null,
    [relativeTimeTick],
  )

  const openNewGroup = useCallback(() => {
    router.push('/conversation/new-group')
  }, [router])

  const openFindPeople = useCallback(() => {
    router.push({ pathname: '/(tabs)/search', params: { tab: 'contacts' } })
  }, [router])

  const openFriendRequests = useCallback(() => {
    router.push('/(tabs)/friends?section=received')
  }, [router])

  const openOwnProfile = useCallback(() => {
    router.push('/(tabs)/profile')
  }, [router])

  const openPersonProfile = useCallback(
    (person: HomePerson) => {
      if (!person.username) {
        openFindPeople()
        return
      }

      router.push(`/users/${encodeURIComponent(person.username)}`)
    },
    [openFindPeople, router],
  )

  const openPersonChat = useCallback(
    (person: HomePerson) => {
      if (person.conversationId) {
        openConversation(person.conversationId)
        return
      }

      startDirectChat(person.id)
    },
    [openConversation, startDirectChat],
  )

  const prefetchPersonChat = useCallback(
    (person: HomePerson) => {
      if (person.conversationId) {
        prefetchConversation(person.conversationId)
      }
    },
    [prefetchConversation],
  )

  const handleBotChat = useCallback(() => {
    void runConversationEntry('bot-conversation', async () => {
      try {
        await startBotChat()
      } catch (error) {
        Alert.alert(
          'Could not open Velora AI',
          error instanceof Error ? error.message : 'Please try again.',
        )
      }
    })
  }, [runConversationEntry, startBotChat])

  const { mutate: sendRequest } = sendFriendRequest
  const handleAddFriend = useCallback(
    (person: HomePerson) => {
      setFriendNotice(null)
      sendRequest(person.id, {
        onSuccess: () => setFriendNotice(`Friend request sent to ${person.name}.`),
      })
    },
    [sendRequest],
  )

  const userName = currentUser?.fullName || currentUser?.firstName || currentUser?.username || 'You'
  const headerProps = {
    action: getHeaderAction(friends?.length),
    greeting: getGreeting(new Date(relativeTimeTick)),
    onAction: getHeaderAction(friends?.length) === 'new-group' ? openNewGroup : openFindPeople,
    onOpenProfile: openOwnProfile,
    userName,
    userPicture: currentUser?.picture,
  }

  // While the app believes it is offline the first fetch is paused: there is no data, no error
  // and `isLoading` is false. Keep the skeleton up instead of claiming the inbox is empty.
  const isWaitingForFirstFetch = conversations === undefined && !isError && fetchStatus === 'paused'

  const isOfflineWithoutInbox = isWaitingForFirstFetch && isNetworkResolved && !isOnline

  if (isLoading || (isWaitingForFirstFetch && !isOfflineWithoutInbox)) {
    return (
      <SafeAreaView className="flex-1 bg-bg-primary" edges={['top']}>
        <HomeHeader {...headerProps} topInset={0} />
        <ConversationListSkeleton />
      </SafeAreaView>
    )
  }

  if (isError || isOfflineWithoutInbox) {
    return (
      <SafeAreaView className="flex-1 bg-bg-primary" edges={['top']}>
        <HomeHeader {...headerProps} topInset={0} />
        <View className="flex-1 items-center justify-center px-6">
          <View className="h-12 w-12 items-center justify-center rounded-[18px] bg-surface-accent">
            <MaterialIcons name="cloud-off" size={22} color={colors.brand.primary} />
          </View>
          <AppText className="mt-4 text-center font-heading text-lg text-text-primary">
            {isOfflineWithoutInbox ? 'You’re offline' : 'We couldn’t load your conversations'}
          </AppText>
          <AppText className="font-sans mt-1.5 text-center text-base2 text-text-secondary">
            Check your connection and try again.
          </AppText>
          <AppPressable
            className="mt-6 h-11 items-center justify-center overflow-hidden rounded-full bg-brand px-6"
            onPress={() => {
              refetch()
            }}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Try loading conversations again"
          >
            <AppText className="text-base2 font-semibold text-white">Try again</AppText>
          </AppPressable>
        </View>
      </SafeAreaView>
    )
  }

  const requestBanner =
    requesters.length > 0 ? (
      <FriendRequestBanner
        requesters={requesters}
        hasMore={Boolean(requestsQuery.hasNextPage)}
        onPress={openFriendRequests}
      />
    ) : null

  return (
    <View className="flex-1 bg-bg-primary">
      {/* The header sits above the list, not over it, so the refresh spinner stays visible. */}
      <HomeHeader {...headerProps} topInset={insets.top} />

      <FlashList
        ref={listRef}
        // FlashList keeps the first visible row in place when data changes, which scrolled the
        // search bar and filters off screen. An inbox should stay where the user left it.
        maintainVisibleContentPosition={{ disabled: true }}
        data={filteredConversations}
        extraData={relativeTimeTick}
        renderItem={renderConversationItem}
        onEndReached={() => {
          if (showServerResults) {
            if (conversationSearch.hasNextPage && !conversationSearch.isFetchingNextPage) {
              void conversationSearch.fetchNextPage()
            }
            return
          }
          if (
            !conversationSearch.isSearching &&
            hasMoreConversations &&
            !isLoadingMoreConversations
          ) {
            void loadMoreConversations()
          }
        }}
        onEndReachedThreshold={0.6}
        ListFooterComponent={
          (
            showServerResults
              ? conversationSearch.isFetchingNextPage
              : conversationSearch.isSearching
                ? conversationSearch.isPending
                : isLoadingMoreConversations ||
                  (isNarrowingInbox && hasMoreConversations && !conversationsLoadFailed)
          ) ? (
            <View className="items-center py-5">
              <ActivityIndicator color={colors.brand.primary} />
            </View>
          ) : null
        }
        keyExtractor={(item, index) => item?.id ?? `conversation-${index}`}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={colors.brand.primary}
            colors={[colors.brand.primary]}
          />
        }
        contentContainerStyle={{
          // Clear the docked frosted tab bar (no automatic insets — it is manual).
          paddingBottom: getDockedTabBarHeight(insets.bottom) + 16,
        }}
        ListHeaderComponent={
          hasNoConversations ? (
            // With friends but no chats yet, pending requests still need a way in.
            emptyVariant === 'has-friends' ? (
              requestBanner
            ) : null
          ) : (
            <View className="pb-1">
              {/* Search and the filters only narrow the list below: this part stays put. */}
              {requestBanner}

              <Animated.View entering={SECTION_ENTERING.delay(40)}>
                <PeopleRail
                  people={people}
                  onlineUserIds={onlineUserIds}
                  pendingUserId={pendingChatUserId}
                  isBotLoading={isBotLoading}
                  onBotChat={handleBotChat}
                  onAddFriend={openFindPeople}
                  onPressPerson={openPersonChat}
                  onPressPersonIn={prefetchPersonChat}
                />
              </Animated.View>

              <Animated.View entering={SECTION_ENTERING.delay(80)} className="px-5 pt-1">
                <AppSearchBar
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  onClear={() => setSearchQuery('')}
                  placeholder="Search conversations"
                  iconPlacement="left"
                  size="compact"
                  containerClassName="h-[52px] px-4 py-0"
                  accessibilityLabel="Search conversations"
                />
              </Animated.View>

              <Animated.View entering={SECTION_ENTERING.delay(120)}>
                <InboxFilterChips
                  value={filter}
                  unreadCount={unreadConversationCount}
                  onChange={changeFilter}
                />
              </Animated.View>
            </View>
          )
        }
        ListEmptyComponent={
          hasNoConversations ? (
            <InboxEmptyState
              variant={emptyVariant}
              friends={friendsOnlineFirst}
              friendCount={friends?.length ?? 0}
              requestCount={requesters.length}
              suggestions={suggestions}
              notice={friendNotice}
              userName={userName}
              userPicture={currentUser?.picture}
              pendingChatUserId={pendingChatUserId}
              pendingAddUserId={
                sendFriendRequest.isPending ? (sendFriendRequest.variables ?? null) : null
              }
              onAddFriend={handleAddFriend}
              onMessageFriend={openPersonChat}
              onOpenProfile={openPersonProfile}
              onFindPeople={openFindPeople}
              onReviewRequests={openFriendRequests}
              onCreateGroup={openNewGroup}
              onBotChat={handleBotChat}
            />
          ) : conversationSearch.isPending ? null : (
            <NoMatchingConversations
              filter={filter}
              query={deferredSearchQuery.trim()}
              onReset={() => {
                setSearchQuery('')
                changeFilter('all')
              }}
            />
          )
        }
      />
    </View>
  )
}
