import { MaterialIcons } from '@expo/vector-icons'
import { useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import React, { useCallback, useMemo, useRef } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { GlassIconButton } from '@/components/reels/create/shared-ui'
import { ReelSeriesPickerSheet } from '@/components/reels/series/ReelSeriesPickerSheet'
import {
  prefetchReelSeriesEpisodes,
  useCreateReelSeries,
  useOwnedReelSeries,
} from '@/hooks/useReels'
import { useAuthStore } from '@/stores/authStore'
import type { ReelSeriesListItem } from '@/types/reel.types'
import type { BottomSheetModal } from '@gorhom/bottom-sheet'

import { ThemedStatusBar } from '../../src/components/base/ThemedStatusBar'
import { typography } from '../../src/constants/theme'
import { useManualRefresh } from '../../src/hooks/useManualRefresh'
import { useThemeColors } from '../../src/hooks/useThemeColors'

const visibilityLabel = (visibility: ReelSeriesListItem['visibility']) =>
  visibility === 'friends' ? 'Friends' : visibility === 'private' ? 'Private' : 'Public'

const getErrorMessage = (error: unknown) =>
  (error as Error & { response?: { data?: { message?: string } } })?.response?.data?.message ||
  (error as Error)?.message ||
  'Velora could not create this series.'

export default function OwnedReelSeriesScreen() {
  const colors = useThemeColors()

  const router = useRouter()
  const queryClient = useQueryClient()
  const viewerId = useAuthStore((state) => state.user?.id ?? 'anonymous')
  const createSheetRef = useRef<BottomSheetModal>(null)
  const createSeries = useCreateReelSeries()
  const { data, isPending, isError, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useOwnedReelSeries({ limit: 20 })
  const series = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])
  const listRef = useRef<FlatList>(null)
  const { isRefreshing, onRefresh } = useManualRefresh(refetch, listRef)

  const openSeries = useCallback(
    (item: ReelSeriesListItem) => {
      if (item.firstReelId) {
        void prefetchReelSeriesEpisodes(queryClient, viewerId, item.id, item.firstReelId)
      }
      router.push({
        pathname: '/series/[id]' as never,
        params: { id: item.id, ...(item.firstReelId ? { reelId: item.firstReelId } : {}) },
      })
    },
    [queryClient, router, viewerId],
  )

  return (
    <SafeAreaView className="flex-1 bg-reel-canvas" edges={['top', 'bottom']}>
      <ThemedStatusBar />
      <View className="flex-1 px-5 pt-2">
        <View className="min-h-[56px] justify-center">
          <View className="absolute left-0 z-10">
            <GlassIconButton icon="arrow-back" tone="light" onPress={() => router.back()} />
          </View>
          <View className="absolute left-16 right-24 items-center">
            <Text
              className="font-sans text-xs2 uppercase tracking-[1.2px]"
              style={{ color: colors.reel.inkSecondary }}
            >
              Profile
            </Text>
            <Text className="mt-1 font-heading text-[22px]" style={{ color: colors.reel.ink }}>
              Your series
            </Text>
          </View>
          <TouchableOpacity
            accessibilityLabel="Create series"
            accessibilityRole="button"
            className="absolute right-0 min-h-11 flex-row items-center justify-center rounded-full bg-reel-accent px-4"
            activeOpacity={0.84}
            onPress={() => createSheetRef.current?.present()}
          >
            <MaterialIcons name="add" size={18} color={colors.text.inverse} />
            <Text
              className="font-sans ml-1"
              style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}
            >
              New
            </Text>
          </TouchableOpacity>
        </View>

        <FlatList
          ref={listRef}
          className="mt-3"
          data={series}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingBottom: 24,
            flexGrow: series.length === 0 ? 1 : undefined,
          }}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              colors={[colors.reel.accent]}
              tintColor={colors.reel.accent}
            />
          }
          renderItem={({ item }) => {
            const cover = item.coverThumbnailUrl
            return (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Open ${item.title}`}
                className="mb-3 flex-row items-center rounded-[28px] bg-reel-card p-3"
                activeOpacity={0.84}
                onPress={() => openSeries(item)}
              >
                <View className="h-24 w-[68px] overflow-hidden rounded-[20px] bg-reel-canvas">
                  {cover ? (
                    <Image
                      source={{ uri: cover }}
                      contentFit="cover"
                      style={{ width: 68, height: 96 }}
                    />
                  ) : (
                    <View className="flex-1 items-center justify-center">
                      <MaterialIcons name="video-library" size={26} color={colors.reel.inkFaint} />
                    </View>
                  )}
                </View>
                <View className="ml-4 min-w-0 flex-1">
                  <Text
                    className="font-heading text-lg"
                    style={{ color: colors.reel.ink }}
                    numberOfLines={1}
                  >
                    {item.title}
                  </Text>
                  <Text
                    className="font-sans mt-1 text-xs2"
                    style={{ color: colors.reel.inkSecondary }}
                  >
                    {item.episodeCount} {item.episodeCount === 1 ? 'episode' : 'episodes'} ·{' '}
                    {visibilityLabel(item.visibility)}
                  </Text>
                  {item.description?.trim() ? (
                    <Text
                      className="font-sans mt-2 text-sm2 leading-5"
                      style={{ color: colors.reel.inkStrong }}
                      numberOfLines={2}
                    >
                      {item.description.trim()}
                    </Text>
                  ) : null}
                </View>
                <MaterialIcons name="chevron-right" size={23} color={colors.reel.inkFaint} />
              </TouchableOpacity>
            )
          }}
          ListEmptyComponent={
            isPending ? (
              <View className="flex-1 items-center justify-center py-16">
                <ActivityIndicator color={colors.reel.accent} />
                <Text
                  className="font-sans mt-3 text-sm2"
                  style={{ color: colors.reel.inkSecondary }}
                >
                  Loading your series…
                </Text>
              </View>
            ) : isError ? (
              <View className="flex-1 items-center justify-center rounded-[28px] bg-reel-card px-6 py-8">
                <MaterialIcons name="refresh" size={30} color={colors.brand.tertiary} />
                <Text className="mt-3 font-heading text-lg" style={{ color: colors.reel.ink }}>
                  Could not load series
                </Text>
                <TouchableOpacity
                  className="mt-5 min-h-11 justify-center rounded-full bg-reel-accent px-5"
                  onPress={() => void refetch()}
                >
                  <Text
                    style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}
                  >
                    Try again
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View className="flex-1 items-center justify-center rounded-[28px] bg-reel-card px-6 py-8">
                <View className="h-14 w-14 items-center justify-center rounded-[20px] bg-brand-soft">
                  <MaterialIcons name="video-library" size={27} color={colors.brand.tertiary} />
                </View>
                <Text className="mt-4 font-heading text-xl" style={{ color: colors.reel.ink }}>
                  Start a series
                </Text>
                <Text
                  className="font-sans mt-2 text-center text-base2 leading-5"
                  style={{ color: colors.reel.inkSecondary }}
                >
                  Group related reels into episodes viewers can watch in order.
                </Text>
                <TouchableOpacity
                  className="mt-6 min-h-12 flex-row items-center justify-center rounded-full bg-reel-accent px-6"
                  onPress={() => createSheetRef.current?.present()}
                >
                  <MaterialIcons name="add" size={18} color={colors.text.inverse} />
                  <Text
                    className="font-sans ml-2"
                    style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}
                  >
                    Create series
                  </Text>
                </TouchableOpacity>
              </View>
            )
          }
          ListFooterComponent={
            hasNextPage ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Load more series"
                className="mb-3 min-h-11 items-center justify-center rounded-full bg-reel-card px-5"
                disabled={isFetchingNextPage}
                onPress={() => void fetchNextPage()}
              >
                {isFetchingNextPage ? (
                  <ActivityIndicator color={colors.reel.accent} size="small" />
                ) : (
                  <Text style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}>
                    Load more
                  </Text>
                )}
              </TouchableOpacity>
            ) : null
          }
        />
      </View>

      <ReelSeriesPickerSheet
        sheetRef={createSheetRef}
        initialMode="create"
        initialVisibility="public"
        allowNone={false}
        onSelect={() => undefined}
        onCreate={async (payload) => {
          try {
            const created = await createSeries.mutateAsync(payload)
            router.push({
              pathname: '/series/[id]/manage' as never,
              params: { id: created.id, openPicker: 'true' },
            })
          } catch (createError) {
            Alert.alert('Series not created', getErrorMessage(createError))
            throw createError
          }
        }}
      />
    </SafeAreaView>
  )
}
