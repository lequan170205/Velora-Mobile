import { MaterialIcons } from '@expo/vector-icons'
import React, { useRef } from 'react'
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { BottomSheetModal } from '@gorhom/bottom-sheet'

import { MAX_CAPTION_LENGTH } from '../../../constants/reel-creator'
import { typography } from '../../../constants/theme'
import { useThemeColors } from '../../../hooks/useThemeColors'
import { getCreatorPreviewContentFit } from '../../../lib/reel-creator'
import { formatTrimDurationLabel, getTrimDurationMs } from '../../../lib/reel-trim-geometry'
import { ShortFormScreen } from '../../base/ShortFormScreen'
import { ReelSeriesPickerSheet } from '../series/ReelSeriesPickerSheet'

import { CropThumbnail } from './crop-preview'
import { GlassIconButton } from './shared-ui'

import type { ReelCreatorController } from '../../../hooks/useReelCreator'
import type { ReelVisibility } from '../../../types/reel.types'

const visibilityOptions: {
  icon: keyof typeof MaterialIcons.glyphMap
  label: string
  value: ReelVisibility
}[] = [
  { icon: 'public', label: 'Public', value: 'public' },
  { icon: 'group', label: 'Friends', value: 'friends' },
  { icon: 'lock-outline', label: 'Private', value: 'private' },
]

export function PublishStage({ controller }: { controller: ReelCreatorController }) {
  const colors = useThemeColors()

  const insets = useSafeAreaInsets()
  const seriesSheetRef = useRef<BottomSheetModal>(null)
  const previewContentFit = getCreatorPreviewContentFit(controller.selectedAsset)
  const isCropActive = controller.editState.framing === 'crop' && controller.editState.crop
  const sourceWidth =
    controller.selectedAsset?.width && controller.selectedAsset.width > 0
      ? controller.selectedAsset.width
      : 1080
  const sourceHeight =
    controller.selectedAsset?.height && controller.selectedAsset.height > 0
      ? controller.selectedAsset.height
      : 1920
  const sourceDurationMs =
    controller.videoDurationSeconds > 0
      ? controller.videoDurationSeconds * 1000
      : (controller.selectedAsset?.duration ?? 0)
  const editSummary = [
    controller.editState.trim
      ? `${formatTrimDurationLabel(getTrimDurationMs(controller.editState.trim, sourceDurationMs))} • Trimmed`
      : null,
    isCropActive ? '9:16 crop applied' : null,
  ]
    .filter((value): value is string => Boolean(value))
    .join(' • ')
  const draftButtonLabel =
    controller.draftSaveStatus === 'saving'
      ? 'Saving...'
      : controller.draftSaveStatus === 'saved'
        ? 'Saved'
        : 'Draft'

  if (!controller.selectedAsset) {
    return null
  }

  return (
    <View className="flex-1 bg-reel-canvas">
      {/* The form keeps its full-height layout and scrolls the focused field above the keyboard;
          shrinking it with KeyboardAvoidingView pushed Title/Caption under the keyboard. */}
      <ShortFormScreen
        className="flex-1"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <Animated.View
          className="flex-1 bg-reel-canvas px-5"
          entering={FadeIn.duration(180)}
          style={{
            paddingTop: insets.top + 12,
            paddingBottom: Math.max(insets.bottom + 12, 12),
          }}
        >
          <View className="min-h-[56px] justify-center">
            <View className="absolute left-0 z-10">
              <GlassIconButton icon="arrow-back" tone="light" onPress={controller.goToEditStage} />
            </View>

            <View className="absolute left-16 right-24 items-center">
              <Text
                className="font-sans text-xs2 uppercase tracking-[1.2px]"
                style={{ color: colors.reel.inkSecondary }}
              >
                Publish
              </Text>
              <Text
                className="mt-1 font-heading text-[22px]"
                style={{ color: colors.reel.ink }}
                numberOfLines={1}
              >
                Finish reel
              </Text>
            </View>

            <TouchableOpacity
              className={`absolute right-0 rounded-full px-4 py-2.5 ${
                controller.draftSaveStatus === 'saved' ? 'bg-surface-success' : 'bg-reel-card'
              }`}
              activeOpacity={0.84}
              disabled={controller.draftSaveStatus === 'saving'}
              onPress={() => {
                void controller.handleSaveDraftManually()
              }}
              style={{
                shadowColor: 'rgba(86, 58, 35, 0.12)',
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: 1,
                shadowRadius: 18,
                elevation: 3,
              }}
            >
              <Text
                style={{
                  color:
                    controller.draftSaveStatus === 'saved'
                      ? colors.status.successDeep
                      : colors.reel.ink,
                  fontFamily: typography.fonts.bodyBold,
                }}
              >
                {draftButtonLabel}
              </Text>
            </TouchableOpacity>
          </View>

          <View className="mt-3 rounded-[28px] bg-reel-card p-3">
            <View className="flex-row items-center">
              <View className="overflow-hidden rounded-[18px] border border-reel-border bg-media-stage">
                {controller.previewThumbnailUri ? (
                  <CropThumbnail
                    uri={controller.previewThumbnailUri}
                    crop={controller.editState.crop}
                    framing={controller.editState.framing}
                    sourceWidth={sourceWidth}
                    sourceHeight={sourceHeight}
                    contentFit={previewContentFit}
                    width={58}
                    height={82}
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
                  Clip ready
                </Text>
                <Text
                  className="font-sans mt-1 text-xs2 leading-4"
                  style={{ color: colors.reel.inkSecondary }}
                  numberOfLines={2}
                >
                  {editSummary || controller.orientationMessage}
                </Text>
                {isCropActive ? (
                  <View className="mt-2 self-start rounded-full bg-brand-soft px-2.5 py-1.5">
                    <Text
                      style={{
                        color: colors.brand.tertiary,
                        fontSize: 11,
                        fontFamily: typography.fonts.bodyBold,
                      }}
                    >
                      Crop ✓
                    </Text>
                  </View>
                ) : null}
                <View className="mt-2 flex-row gap-2">
                  <TouchableOpacity
                    className="rounded-full bg-reel-canvas px-3 py-2"
                    activeOpacity={0.84}
                    onPress={controller.goToCaptureStage}
                  >
                    <Text
                      style={{
                        color: colors.reel.ink,
                        fontSize: 12,
                        fontFamily: typography.fonts.bodyBold,
                      }}
                    >
                      Replace
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    className="rounded-full bg-brand-soft px-3 py-2"
                    activeOpacity={0.84}
                    onPress={controller.handleDiscardDraft}
                  >
                    <Text
                      style={{
                        color: colors.brand.tertiary,
                        fontSize: 12,
                        fontFamily: typography.fonts.bodyBold,
                      }}
                    >
                      Discard
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>

          <View className="mt-3 min-h-0 flex-1 rounded-[28px] bg-reel-card px-4 py-4">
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
                {controller.caption.length}/{MAX_CAPTION_LENGTH}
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
                value={controller.title}
                onChangeText={controller.setTitle}
                editable={!controller.isPending}
                selectionColor={colors.reel.accent}
              />
            </View>

            <View
              className="mt-3 flex-1 rounded-[22px] bg-reel-canvas px-4 py-3"
              style={{ minHeight: 132 }}
            >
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
                className="mt-2 min-h-0 flex-1 text-base2"
                style={{ color: colors.reel.ink, padding: 0 }}
                placeholder="Write a caption and add hashtags like #velora"
                placeholderTextColor={colors.reel.inkFaint}
                multiline
                scrollEnabled
                value={controller.caption}
                onChangeText={controller.setCaption}
                editable={!controller.isPending}
                selectionColor={colors.reel.accent}
                textAlignVertical="top"
              />
            </View>

            {controller.filteredComposerSuggestions.length > 0 ? (
              <View className="mt-3">
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View className="flex-row gap-2">
                    {controller.filteredComposerSuggestions.map((suggestion) => (
                      <TouchableOpacity
                        key={suggestion}
                        className="rounded-full bg-brand-soft px-3 py-2"
                        activeOpacity={0.84}
                        onPress={() => {
                          controller.handleInsertComposerSuggestion(suggestion)
                        }}
                      >
                        <Text
                          style={{
                            color: colors.brand.tertiary,
                            fontSize: 12,
                            fontFamily: typography.fonts.bodyBold,
                          }}
                        >
                          {suggestion}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              </View>
            ) : null}

            <View className="mt-3">
              <Text
                style={{
                  color: colors.reel.inkStrong,
                  fontSize: 12,
                  fontFamily: typography.fonts.bodyBold,
                }}
              >
                Series
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Choose reel series"
                className="mt-2 min-h-14 flex-row items-center rounded-[22px] bg-reel-canvas px-4 py-3"
                activeOpacity={0.84}
                disabled={controller.isPending}
                onPress={() => seriesSheetRef.current?.present()}
              >
                <View className="h-11 w-11 items-center justify-center rounded-[16px] bg-reel-card">
                  <MaterialIcons
                    name={controller.seriesSelection ? 'video-library' : 'playlist-add'}
                    size={21}
                    color={colors.brand.tertiary}
                  />
                </View>
                <View className="ml-3 flex-1">
                  <Text
                    style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}
                    numberOfLines={1}
                  >
                    {controller.seriesSelection?.title ?? 'No series'}
                  </Text>
                  <Text
                    className="font-sans mt-0.5 text-xs2"
                    style={{ color: colors.reel.inkSecondary }}
                  >
                    {controller.seriesSelection
                      ? 'This reel will publish as the next episode.'
                      : 'Keep this reel standalone or add it to a series.'}
                  </Text>
                </View>
                <MaterialIcons name="chevron-right" size={21} color={colors.reel.inkMuted} />
              </TouchableOpacity>
            </View>

            <View className="mt-3">
              <Text
                style={{
                  color: colors.reel.inkStrong,
                  fontSize: 12,
                  fontFamily: typography.fonts.bodyBold,
                }}
              >
                Visibility
              </Text>
              {controller.seriesSelection ? (
                <View className="mt-2 min-h-12 flex-row items-center rounded-[20px] bg-brand-soft px-4 py-3">
                  <MaterialIcons name="lock-outline" size={18} color={colors.brand.tertiary} />
                  <View className="ml-3 flex-1">
                    <Text style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}>
                      {controller.visibility === 'friends'
                        ? 'Friends'
                        : controller.visibility === 'private'
                          ? 'Private'
                          : 'Public'}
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
                <View className="mt-2 flex-row gap-2">
                  {visibilityOptions.map((option) => {
                    const isActive = controller.visibility === option.value

                    return (
                      <TouchableOpacity
                        key={option.value}
                        className={`flex-1 flex-row items-center justify-center rounded-[18px] px-2 py-3 ${
                          isActive ? 'bg-reel-ink' : 'bg-reel-canvas'
                        }`}
                        activeOpacity={0.84}
                        disabled={controller.isPending}
                        onPress={() => controller.setVisibility(option.value)}
                      >
                        <MaterialIcons
                          name={option.icon}
                          size={17}
                          color={isActive ? colors.reel.onInk : colors.reel.ink}
                        />
                        <Text
                          className="font-sans ml-2"
                          style={{
                            color: isActive ? colors.reel.onInk : colors.reel.ink,
                            fontSize: 12,
                            fontFamily: typography.fonts.bodyBold,
                          }}
                          numberOfLines={1}
                        >
                          {option.label}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              )}
            </View>
          </View>

          <TouchableOpacity
            className={`mt-3 rounded-[22px] px-5 py-4 ${
              controller.isPending ? 'bg-[#D9805A]' : 'bg-reel-accent'
            }`}
            activeOpacity={0.84}
            disabled={controller.isPending}
            onPress={() => {
              void controller.handlePublish()
            }}
          >
            <Text
              className="font-sans text-center"
              style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}
            >
              {controller.isPending ? controller.publishProgressLabel : 'Publish reel'}
            </Text>
          </TouchableOpacity>
        </Animated.View>
      </ShortFormScreen>

      <ReelSeriesPickerSheet
        sheetRef={seriesSheetRef}
        {...(controller.seriesSelection?.kind === 'existing'
          ? { selectedSeriesId: controller.seriesSelection.id }
          : {})}
        initialVisibility={controller.visibility}
        onSelect={(series) => {
          controller.setSeriesSelection(
            series
              ? {
                  kind: 'existing',
                  id: series.id,
                  title: series.title,
                  visibility: series.visibility,
                }
              : null,
          )
        }}
        onCreate={(payload) => {
          controller.setSeriesSelection({
            kind: 'new',
            title: payload.title,
            ...(payload.description ? { description: payload.description } : {}),
            visibility: payload.visibility ?? controller.visibility,
          })
        }}
      />
    </View>
  )
}
