import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet'
import { useQuery } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Image, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { conversationApi } from '../../api/conversation.api'
import { useCloseSheetOnBack } from '../../hooks/useCloseSheetOnBack'
import { useThemeColors } from '../../hooks/useThemeColors'
import { useAuthStore } from '../../stores/authStore'

import type { MessageReactionDetail } from '../../types/conversation.types'

interface ReactionDetailsSheetProps {
  sheetRef: React.RefObject<BottomSheetModal | null>
  messageId: string
  reactionSignature: string
  /** Removes the viewer's reaction; resolves false when the request failed. */
  onRemoveOwnReaction: () => Promise<boolean>
  onDismiss: () => void
}

const ALL_FILTER = '__all__'
const INITIAL_SNAP_POINT = '46%'
const EXPANDED_SNAP_POINT = '72%'

const getActorLabel = (reaction: MessageReactionDetail, currentUserId?: string) => {
  if (reaction.userId === currentUserId) return 'You'

  const fullName = reaction.user?.fullName?.trim()
  if (fullName) return fullName

  const username = reaction.user?.username?.trim().replace(/^@+/, '')
  if (username) return `@${username}`

  return 'User'
}

const getActorInitial = (label: string) => {
  const normalized = label.replace(/^@/, '').trim()
  return normalized.charAt(0).toUpperCase() || '?'
}

export function ReactionDetailsSheet({
  sheetRef,
  messageId,
  reactionSignature,
  onRemoveOwnReaction,
  onDismiss,
}: ReactionDetailsSheetProps) {
  const colors = useThemeColors()

  const insets = useSafeAreaInsets()
  const currentUserId = useAuthStore((state) => state.user?.id)
  const [selectedFilter, setSelectedFilter] = useState(ALL_FILTER)
  // Hides the viewer's row the moment they remove it, before the refetch lands.
  const [hasRemovedOwnReaction, setHasRemovedOwnReaction] = useState(false)
  const snapPoints = useMemo(() => [INITIAL_SNAP_POINT, EXPANDED_SNAP_POINT], [])
  const closeSheetOnBack = useCloseSheetOnBack(sheetRef)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['message-reaction-details', messageId],
    queryFn: () => conversationApi.getReactionDetails(messageId),
    staleTime: 10_000,
  })

  useEffect(() => {
    setSelectedFilter(ALL_FILTER)
    setHasRemovedOwnReaction(false)
    const frame = requestAnimationFrame(() => sheetRef.current?.present())
    return () => cancelAnimationFrame(frame)
  }, [messageId, sheetRef])

  useEffect(() => {
    void refetch()
  }, [reactionSignature, refetch])

  const reactions = useMemo(
    () =>
      (data?.reactions ?? []).filter(
        (reaction) => !(hasRemovedOwnReaction && reaction.userId === currentUserId),
      ),
    [currentUserId, data?.reactions, hasRemovedOwnReaction],
  )

  const reactionCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const reaction of reactions) {
      counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1)
    }
    return Array.from(counts.entries()).sort(
      (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
    )
  }, [reactions])

  useEffect(() => {
    if (selectedFilter === ALL_FILTER) return
    if (reactionCounts.some(([emoji]) => emoji === selectedFilter)) return
    if (!isLoading) setSelectedFilter(ALL_FILTER)
  }, [isLoading, reactionCounts, selectedFilter])

  const visibleReactions = useMemo(() => {
    const filtered =
      selectedFilter === ALL_FILTER
        ? [...reactions]
        : reactions.filter((reaction) => reaction.emoji === selectedFilter)

    return filtered.sort((left, right) => {
      const leftIsCurrentUser = left.userId === currentUserId
      const rightIsCurrentUser = right.userId === currentUserId
      if (leftIsCurrentUser !== rightIsCurrentUser) return leftIsCurrentUser ? -1 : 1
      return Date.parse(left.createdAt) - Date.parse(right.createdAt)
    })
  }, [currentUserId, reactions, selectedFilter])

  // The server total still counts the viewer until the refetch after removal lands.
  const ownReactionStillCounted =
    hasRemovedOwnReaction &&
    (data?.reactions ?? []).some((reaction) => reaction.userId === currentUserId)
  const total = Math.max(0, (data?.total ?? 0) - (ownReactionStillCounted ? 1 : 0))

  const handleRemoveOwnReaction = () => {
    if (hasRemovedOwnReaction) return
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    setHasRemovedOwnReaction(true)
    void onRemoveOwnReaction().then((removed) => {
      if (!removed) setHasRemovedOwnReaction(false)
    })
    // Nothing left to show once the viewer's was the only reaction.
    if (reactions.length <= 1) sheetRef.current?.dismiss()
  }

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        pressBehavior="close"
      />
    ),
    [],
  )

  const bottomPadding = Math.max(insets.bottom, 16)

  return (
    <BottomSheetModal
      ref={sheetRef}
      onChange={closeSheetOnBack}
      index={0}
      snapPoints={snapPoints}
      enableDynamicSizing={false}
      enablePanDownToClose
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: colors.surface.modal }}
      handleIndicatorStyle={{ backgroundColor: colors.border.strong, width: 40 }}
      onDismiss={onDismiss}
    >
      <View style={{ flex: 1, paddingHorizontal: 16 }}>
        <Text className="mb-3 text-center text-[17px] font-semibold text-text-primary">
          Reactions
        </Text>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={{ gap: 8, paddingBottom: 12, alignItems: 'center' }}
        >
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setSelectedFilter(ALL_FILTER)}
            className={`rounded-full px-3 py-2 ${
              selectedFilter === ALL_FILTER ? 'bg-brand-soft' : 'bg-surface-input'
            }`}
          >
            <Text
              className={`text-sm ${
                selectedFilter === ALL_FILTER ? 'font-semibold text-brand' : 'text-text-secondary'
              }`}
            >
              All {total}
            </Text>
          </TouchableOpacity>

          {reactionCounts.map(([emoji, count]) => (
            <TouchableOpacity
              key={emoji}
              activeOpacity={0.8}
              onPress={() => setSelectedFilter(emoji)}
              className={`rounded-full px-3 py-2 ${
                selectedFilter === emoji ? 'bg-brand-soft' : 'bg-surface-input'
              }`}
            >
              <Text
                className={`text-sm ${
                  selectedFilter === emoji ? 'font-semibold text-brand' : 'text-text-secondary'
                }`}
              >
                {emoji} {count}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {isLoading ? (
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              paddingBottom: bottomPadding,
            }}
          >
            <ActivityIndicator color={colors.brand.primary} />
          </View>
        ) : isError ? (
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              paddingBottom: bottomPadding,
            }}
          >
            <Text className="font-sans mb-3 text-sm text-text-muted">
              Couldn&apos;t load reactions.
            </Text>
            <TouchableOpacity
              onPress={() => void refetch()}
              className="rounded-full bg-surface-input px-4 py-2"
            >
              <Text className="font-medium text-text-primary">Try again</Text>
            </TouchableOpacity>
          </View>
        ) : visibleReactions.length === 0 ? (
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              paddingBottom: bottomPadding,
            }}
          >
            <Text className="font-sans text-sm text-text-muted">No reactions yet.</Text>
          </View>
        ) : (
          <BottomSheetScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: bottomPadding }}
            showsVerticalScrollIndicator={false}
          >
            {visibleReactions.map((reaction) => {
              const label = getActorLabel(reaction, currentUserId)
              const picture = reaction.user?.picture?.trim()
              const isOwn = reaction.userId === currentUserId

              const row = (
                <View className="flex-row items-center py-2.5">
                  {picture ? (
                    <Image
                      source={{ uri: picture }}
                      className="h-11 w-11 rounded-full bg-surface-input"
                    />
                  ) : (
                    <View className="h-11 w-11 items-center justify-center rounded-full bg-surface-input">
                      <Text className="text-base font-semibold text-text-primary">
                        {getActorInitial(label)}
                      </Text>
                    </View>
                  )}

                  <View className="ml-3 min-w-0 flex-1">
                    <Text className="text-[15px] font-medium text-text-primary" numberOfLines={1}>
                      {label}
                    </Text>
                    {isOwn ? (
                      <Text className="font-sans mt-0.5 text-xs text-text-secondary">
                        Tap to remove
                      </Text>
                    ) : null}
                  </View>
                  <Text className="ml-3 text-xl">{reaction.emoji}</Text>
                </View>
              )

              if (!isOwn) return <View key={reaction.userId}>{row}</View>

              return (
                <TouchableOpacity
                  key={reaction.userId}
                  activeOpacity={0.6}
                  onPress={handleRemoveOwnReaction}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove your ${reaction.emoji} reaction`}
                >
                  {row}
                </TouchableOpacity>
              )
            })}
          </BottomSheetScrollView>
        )}
      </View>
    </BottomSheetModal>
  )
}
