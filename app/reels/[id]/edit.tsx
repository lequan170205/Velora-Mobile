import { MaterialIcons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { useLocalSearchParams, useRouter } from 'expo-router'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { reelsApi } from '@/api/reels.api'
import { GlassIconButton } from '@/components/reels/create/shared-ui'
import { ReelSeriesPickerSheet } from '@/components/reels/series/ReelSeriesPickerSheet'
import { MAX_CAPTION_LENGTH, bannedHashtags } from '@/constants/reel-creator'
import {
  useAddReelToSeries,
  useCreateReelSeries,
  useDeleteReelSeries,
  useReelDetail,
  useRemoveReelFromSeries,
  useUpdateReel,
} from '@/hooks/useReels'
import { extractHashtags, stripHashtagsFromCaption } from '@/lib/reels'
import type {
  CreateReelSeriesPayload,
  ReelSeries,
  ReelSeriesListItem,
  ReelVisibility,
} from '@/types/reel.types'
import type { BottomSheetModal } from '@gorhom/bottom-sheet'

import { ThemedStatusBar } from '../../../src/components/base/ThemedStatusBar'
import { typography } from '../../../src/constants/theme'
import { useThemeColors } from '../../../src/hooks/useThemeColors'

const buildCaptionValue = (description?: string, tags: string[] = []) => {
  const tagLine = tags
    .map((tag) => tag.trim().replace(/^#/, ''))
    .filter(Boolean)
    .map((tag) => `#${tag}`)
    .join(' ')

  return [description?.trim(), tagLine].filter(Boolean).join(' ')
}

export default function EditReelDetailsScreen() {
  const colors = useThemeColors()

  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { id } = useLocalSearchParams<{ id?: string | string[] }>()
  const reelId = Array.isArray(id) ? id[0] : id
  const {
    data: reel,
    isPending,
    isError,
    error,
    refetch,
  } = useReelDetail(reelId, {
    enabled: Boolean(reelId),
  })
  const updateReel = useUpdateReel()
  const createSeries = useCreateReelSeries()
  const deleteSeries = useDeleteReelSeries()
  const addToSeries = useAddReelToSeries()
  const removeFromSeries = useRemoveReelFromSeries()
  const seriesSheetRef = useRef<BottomSheetModal>(null)
  const [title, setTitle] = useState('')
  const [caption, setCaption] = useState('')
  const [visibility, setVisibility] = useState<ReelVisibility>('public')
  const [isUpdatingSeries, setIsUpdatingSeries] = useState(false)

  useEffect(() => {
    if (!reel) {
      return
    }

    setTitle(reel.title?.trim() ?? '')
    setCaption(buildCaptionValue(reel.description, reel.tags))
    setVisibility(reel.visibility)
  }, [reel])

  const extractedTags = useMemo(() => extractHashtags(caption), [caption])
  const hasChanges = Boolean(
    reel &&
    (title.trim() !== (reel.title?.trim() ?? '') ||
      caption.trim() !== buildCaptionValue(reel.description, reel.tags).trim() ||
      visibility !== reel.visibility),
  )
  const isBusy = updateReel.isPending || isUpdatingSeries

  const applySeriesSelection = async (
    targetSeries: Pick<ReelSeriesListItem, 'id' | 'title' | 'visibility'> | null,
  ) => {
    if (!reelId || !reel || isUpdatingSeries) return

    const oldSeriesId = reel.series?.id
    if (targetSeries?.id === oldSeriesId) return

    setIsUpdatingSeries(true)
    let removedOldSeries = false
    let changedVisibility = false
    let _oldEpisodeNumber = reel.series?.episodeNumber
    const oldVisibility = reel.visibility

    try {
      let oldSeries: ReelSeries | null = null
      if (oldSeriesId) {
        oldSeries = await reelsApi.getSeries(oldSeriesId)
        _oldEpisodeNumber =
          oldSeries.reels.find((episode) => episode.id === reelId)?.series?.episodeNumber ??
          _oldEpisodeNumber
      }

      if (!targetSeries) {
        if (oldSeriesId) {
          await removeFromSeries.mutateAsync({ seriesId: oldSeriesId, reelId })
        }
        return
      }

      const latestTarget = await reelsApi.getSeries(targetSeries.id)

      if (oldSeriesId) {
        await removeFromSeries.mutateAsync({ seriesId: oldSeriesId, reelId })
        removedOldSeries = true
      }

      if (oldVisibility !== latestTarget.visibility) {
        await updateReel.mutateAsync({ id: reelId, data: { visibility: latestTarget.visibility } })
        setVisibility(latestTarget.visibility)
        changedVisibility = true
      }

      await addToSeries.mutateAsync({
        seriesId: latestTarget.id,
        data: { reelIds: [reelId] },
      })
    } catch (seriesError) {
      if (changedVisibility) {
        await updateReel
          .mutateAsync({ id: reelId, data: { visibility: oldVisibility } })
          .then(() => setVisibility(oldVisibility))
          .catch(() => undefined)
      }

      if (removedOldSeries && oldSeriesId) {
        // Rollback to old series. Note: episodeNumber: oldEpisodeNumber is now handled via contiguous ordering on backend.
        await addToSeries
          .mutateAsync({
            seriesId: oldSeriesId,
            data: { reelIds: [reelId] },
          })
          .catch(() => undefined)
      }

      const message =
        (seriesError as Error & { response?: { data?: { message?: string } } })?.response?.data
          ?.message ||
        (seriesError as Error)?.message ||
        'Velora could not update this reel series.'
      Alert.alert('Series update failed', message)
      throw seriesError
    } finally {
      setIsUpdatingSeries(false)
    }
  }

  const createAndSelectSeries = async (payload: CreateReelSeriesPayload) => {
    const created = await createSeries.mutateAsync(payload)
    try {
      await applySeriesSelection(created)
    } catch (error) {
      await deleteSeries.mutateAsync(created.id).catch(() => undefined)
      throw error
    }
  }

  const handleSave = async () => {
    if (!reelId || !reel) {
      return
    }

    const finalTitle = title.trim()

    if (!finalTitle && !caption.trim()) {
      Alert.alert('Details required', 'Add a title or caption before saving.')
      return
    }

    if (caption.length > MAX_CAPTION_LENGTH) {
      Alert.alert('Caption too long', `Keep your caption under ${MAX_CAPTION_LENGTH} characters.`)
      return
    }

    const blockedTags = extractedTags.filter((tag) => bannedHashtags.includes(tag))

    if (blockedTags.length > 0) {
      Alert.alert(
        'Banned hashtags',
        `Remove these hashtags before saving: ${blockedTags.join(', ')}`,
      )
      return
    }

    try {
      await updateReel.mutateAsync({
        id: reelId,
        data: {
          title: finalTitle || 'Untitled reel',
          description: stripHashtagsFromCaption(caption),
          tags: extractedTags,
          visibility,
        },
      })
      router.back()
    } catch (saveError) {
      const message =
        (saveError as (Error & { response?: { data?: { message?: string } } }) | null)?.response
          ?.data?.message ||
        (saveError as Error | null)?.message ||
        'Velora could not update this reel.'

      Alert.alert('Save failed', message)
    }
  }

  const errorMessage =
    (error as (Error & { response?: { data?: { message?: string } } }) | null)?.response?.data
      ?.message ||
    (error as Error | null)?.message ||
    'Could not load this reel.'

  if (isPending) {
    return (
      <View className="flex-1 items-center justify-center bg-reel-canvas">
        <ThemedStatusBar />
        <ActivityIndicator color={colors.reel.accent} />
      </View>
    )
  }

  if (isError || !reel) {
    return (
      <View className="flex-1 items-center justify-center bg-reel-canvas px-6">
        <ThemedStatusBar />
        <View className="items-center rounded-[28px] bg-reel-card px-6 py-7">
          <MaterialIcons name="error-outline" size={32} color={colors.brand.tertiary} />
          <Text className="mt-4 font-heading text-xl" style={{ color: colors.reel.ink }}>
            Reel unavailable
          </Text>
          <Text
            className="font-sans mt-2 text-center text-base2"
            style={{ color: colors.reel.inkSecondary }}
          >
            {errorMessage}
          </Text>
          <TouchableOpacity
            className="mt-6 rounded-full bg-reel-accent px-5 py-3"
            activeOpacity={0.84}
            onPress={() => {
              void refetch()
            }}
          >
            <Text style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}>
              Try again
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-reel-canvas"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ThemedStatusBar />
      <View
        className="flex-1 px-5"
        style={{
          paddingTop: insets.top + 12,
          paddingBottom: Math.max(insets.bottom + 12, 12),
        }}
      >
        <View className="min-h-[56px] justify-center">
          <View className="absolute left-0 z-10">
            <GlassIconButton icon="arrow-back" tone="light" onPress={router.back} />
          </View>

          <View className="absolute left-16 right-24 items-center">
            <Text
              className="font-sans text-xs2 uppercase tracking-[1.2px]"
              style={{ color: colors.reel.inkSecondary }}
            >
              Edit
            </Text>
            <Text className="mt-1 font-heading text-[22px]" style={{ color: colors.reel.ink }}>
              Reel details
            </Text>
          </View>

          <TouchableOpacity
            className={`absolute right-0 rounded-full px-5 py-3 ${
              hasChanges && !isBusy ? 'bg-reel-accent' : 'bg-reel-border'
            }`}
            activeOpacity={0.84}
            disabled={!hasChanges || isBusy}
            onPress={() => {
              void handleSave()
            }}
          >
            <Text style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}>
              {isBusy ? 'Saving' : 'Save'}
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="mt-3 flex-1"
          contentContainerStyle={{ paddingBottom: 12 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View className="rounded-[28px] bg-reel-card p-3">
            <View className="flex-row items-center">
              <View className="overflow-hidden rounded-[18px] border border-reel-border bg-reel-canvas">
                {reel.thumbnailUrl ? (
                  <Image
                    source={{ uri: reel.thumbnailUrl }}
                    contentFit="cover"
                    style={{ width: 58, height: 82 }}
                  />
                ) : (
                  <View className="h-[82px] w-[58px] items-center justify-center bg-reel-canvas">
                    <MaterialIcons name="movie" size={20} color={colors.reel.ink} />
                  </View>
                )}
              </View>

              <View className="ml-3 flex-1">
                <Text
                  style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}
                  numberOfLines={1}
                >
                  {reel.status === 'COMPLETED' ? 'Ready reel' : reel.status}
                </Text>
                <Text
                  className="font-sans mt-1 text-xs2 leading-4"
                  style={{ color: colors.reel.inkSecondary }}
                  numberOfLines={2}
                >
                  Update title, caption, hashtags, visibility, and series.
                </Text>
              </View>
            </View>
          </View>

          <View className="mt-3 rounded-[28px] bg-reel-card px-4 py-4">
            <View className="flex-row items-center justify-between">
              <Text className="font-heading text-lg" style={{ color: colors.reel.ink }}>
                Details
              </Text>
              <Text
                style={{
                  fontFamily: typography.fonts.body,
                  color: colors.reel.inkMuted,
                  fontSize: 12,
                }}
              >
                {caption.length}/{MAX_CAPTION_LENGTH}
              </Text>
            </View>

            <View className="mt-3 rounded-[22px] bg-reel-canvas px-4 py-3">
              <Text
                style={{
                  color: colors.reel.inkStrong,
                  fontSize: 12,
                  fontFamily: typography.fonts.bodyBold,
                }}
              >
                Title
              </Text>
              <TextInput
                className="mt-1 text-[14px]"
                style={{ color: colors.reel.ink, padding: 0 }}
                placeholder="Name this reel"
                placeholderTextColor={colors.reel.inkFaint}
                value={title}
                onChangeText={setTitle}
                editable={!isBusy}
                selectionColor={colors.reel.accent}
              />
            </View>

            <View className="mt-3 min-h-[180px] rounded-[22px] bg-reel-canvas px-4 py-3">
              <Text
                style={{
                  color: colors.reel.inkStrong,
                  fontSize: 12,
                  fontFamily: typography.fonts.bodyBold,
                }}
              >
                Caption
              </Text>
              <TextInput
                className="mt-2 min-h-[136px] text-base2"
                style={{ color: colors.reel.ink, padding: 0 }}
                placeholder="Write a caption and add hashtags like #velora"
                placeholderTextColor={colors.reel.inkFaint}
                multiline
                value={caption}
                onChangeText={setCaption}
                editable={!isBusy}
                selectionColor={colors.reel.accent}
                textAlignVertical="top"
              />
            </View>
          </View>

          <View className="mt-3 rounded-[28px] bg-reel-card px-4 py-4">
            <Text className="font-heading text-lg" style={{ color: colors.reel.ink }}>
              Series
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Change reel series"
              className="mt-3 min-h-14 flex-row items-center rounded-[22px] bg-reel-canvas px-4 py-3"
              activeOpacity={0.84}
              disabled={isBusy}
              onPress={() => seriesSheetRef.current?.present()}
            >
              <View className="h-11 w-11 items-center justify-center rounded-[16px] bg-reel-card">
                <MaterialIcons
                  name={reel.series ? 'video-library' : 'playlist-add'}
                  size={21}
                  color={colors.brand.tertiary}
                />
              </View>
              <View className="ml-3 flex-1">
                <Text
                  style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}
                  numberOfLines={1}
                >
                  {reel.series?.title ?? 'No series'}
                </Text>
                <Text
                  className="font-sans mt-0.5 text-xs2"
                  style={{ color: colors.reel.inkSecondary }}
                >
                  {reel.series
                    ? `Episode ${reel.series.episodeNumber} · Tap to move or remove`
                    : 'Add this reel to an episode collection'}
                </Text>
              </View>
              {isUpdatingSeries ? (
                <ActivityIndicator color={colors.reel.accent} size="small" />
              ) : (
                <MaterialIcons name="chevron-right" size={21} color={colors.reel.inkMuted} />
              )}
            </TouchableOpacity>
          </View>

          <View className="mt-3 rounded-[28px] bg-reel-card px-4 py-4">
            <Text className="font-heading text-lg" style={{ color: colors.reel.ink }}>
              Visibility
            </Text>
            {reel.series ? (
              <View className="mt-3 min-h-12 flex-row items-center rounded-[20px] bg-brand-soft px-4 py-3">
                <MaterialIcons name="lock-outline" size={18} color={colors.brand.tertiary} />
                <View className="ml-3 flex-1">
                  <Text
                    className="font-sans capitalize"
                    style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}
                  >
                    {visibility}
                  </Text>
                  <Text
                    className="font-sans mt-0.5 text-xs2"
                    style={{ color: colors.reel.inkSecondary }}
                  >
                    Episodes in a series share the same audience.
                  </Text>
                </View>
              </View>
            ) : (
              <View className="mt-3 flex-row gap-2">
                {(['public', 'friends', 'private'] as const).map((option) => (
                  <TouchableOpacity
                    key={option}
                    className={`min-h-12 flex-1 items-center justify-center rounded-[18px] px-2 ${
                      visibility === option ? 'bg-reel-accent' : 'bg-reel-canvas'
                    }`}
                    activeOpacity={0.84}
                    disabled={isBusy}
                    onPress={() => setVisibility(option)}
                  >
                    <Text
                      className="font-sans text-center capitalize"
                      style={{
                        color: visibility === option ? colors.text.inverse : colors.reel.ink,
                        fontSize: 12,
                        fontFamily: typography.fonts.bodyBold,
                      }}
                    >
                      {option}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      </View>

      <ReelSeriesPickerSheet
        sheetRef={seriesSheetRef}
        {...(reel.series?.id ? { selectedSeriesId: reel.series.id } : {})}
        initialVisibility={visibility}
        onSelect={applySeriesSelection}
        onCreate={createAndSelectSeries}
        title="Move to series"
        subtitle="Choose another series, start a new one, or keep this reel standalone."
      />
    </KeyboardAvoidingView>
  )
}
