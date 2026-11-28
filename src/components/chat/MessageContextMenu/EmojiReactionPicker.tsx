import { MaterialIcons } from '@expo/vector-icons'
import BottomSheet, {
  BottomSheetBackdrop,
  BottomSheetFlatList,
  BottomSheetTextInput,
  type BottomSheetBackdropProps,
  type BottomSheetFlatListMethods,
} from '@gorhom/bottom-sheet'
import * as Haptics from 'expo-haptics'
import React, { useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewToken,
} from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { radius, typography } from '../../../constants/theme'
import { useThemeColors } from '../../../hooks/useThemeColors'
import { useRecentReactionsStore } from '../../../stores/recentReactionsStore'

import { VALID_EMOJIS, type MessageContextMenuTokens } from './constants'
import { EMOJI_CATEGORIES, searchEmojis, type EmojiCategoryId } from './emojiCatalog'

type SectionId = EmojiCategoryId | 'recent'

type PickerRow =
  | { type: 'header'; key: string; sectionId: SectionId; label: string }
  | { type: 'emojis'; key: string; sectionId: SectionId; emojis: string[] }

export interface EmojiReactionPickerHandle {
  close: () => void
}

interface EmojiReactionPickerProps {
  activeEmoji: string | undefined
  tokens: MessageContextMenuTokens
  isDark: boolean
  /** Applies (or, for the active emoji, removes) the reaction. */
  onSelect: (emoji: string) => void
  /** Fires once the sheet has fully closed. */
  onClosed: () => void
}

const SNAP_POINTS = ['62%', '92%']
const SIDE_PADDING = 16
const MIN_CELL_SIZE = 44
const HEADER_HEIGHT = 34
const SEARCH_HEADER_HEIGHT = 30

const SECTION_TABS: {
  id: SectionId
  icon: React.ComponentProps<typeof MaterialIcons>['name']
  label: string
}[] = [
  { id: 'recent', icon: 'schedule', label: 'Recent' },
  ...EMOJI_CATEGORIES.map(({ id, icon, label }) => ({ id, icon, label })),
]

function chunk<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    rows.push(items.slice(index, index + size))
  }
  return rows
}

export const EmojiReactionPicker = React.forwardRef<
  EmojiReactionPickerHandle,
  EmojiReactionPickerProps
>(function EmojiReactionPicker({ activeEmoji, tokens, isDark, onSelect, onClosed }, ref) {
  const sheetRef = useRef<BottomSheet>(null)
  const listRef = useRef<BottomSheetFlatListMethods>(null)
  const colors = useThemeColors()
  const insets = useSafeAreaInsets()
  const { width: screenW } = useWindowDimensions()
  // The sheet can be narrower than the window; size the grid from the list itself.
  const [listWidth, setListWidth] = useState(screenW)
  const recent = useRecentReactionsStore((state) => state.recent)
  const recordReaction = useRecentReactionsStore((state) => state.recordReaction)

  const [query, setQuery] = useState('')
  const [activeSection, setActiveSection] = useState<SectionId>('recent')
  // Ignore viewability updates while a tab tap is scrolling the list.
  const isJumpingRef = useRef(false)
  const hasSelectedRef = useRef(false)
  const sheetIndexRef = useRef(0)
  // The sheet locks (and resets) list scrolling below its top snap point, so a
  // tab tap from the half-height sheet expands first and scrolls once it lands.
  const pendingScrollRef = useRef<number | null>(null)

  useImperativeHandle(ref, () => ({ close: () => sheetRef.current?.close() }), [])

  const gridWidth = listWidth - SIDE_PADDING * 2
  const columns = Math.max(6, Math.floor(gridWidth / MIN_CELL_SIZE))
  const cellSize = gridWidth / columns
  const trimmedQuery = query.trim()
  const isSearching = trimmedQuery.length > 0

  const searchResults = useMemo(
    () => (isSearching ? searchEmojis(trimmedQuery).map((entry) => entry.emoji) : []),
    [isSearching, trimmedQuery],
  )

  const { rows, sectionRowIndex, rowOffsets } = useMemo(() => {
    const built: PickerRow[] = []
    const indexBySection = new Map<SectionId, number>()

    const pushSection = (sectionId: SectionId, label: string, emojis: readonly string[]) => {
      if (emojis.length === 0) return
      indexBySection.set(sectionId, built.length)
      built.push({ type: 'header', key: `h-${sectionId}`, sectionId, label })
      chunk(emojis, columns).forEach((rowEmojis, rowIndex) => {
        built.push({
          type: 'emojis',
          key: `${sectionId}-${rowIndex}`,
          sectionId,
          emojis: rowEmojis,
        })
      })
    }

    if (isSearching) {
      pushSection(
        'recent',
        searchResults.length === 1 ? '1 result' : `${searchResults.length} results`,
        searchResults,
      )
    } else {
      pushSection(
        'recent',
        recent.length > 0 ? 'Recently used' : 'Popular',
        recent.length > 0 ? recent : VALID_EMOJIS,
      )
      for (const category of EMOJI_CATEGORIES) {
        pushSection(
          category.id,
          category.label,
          category.emojis.map((entry) => entry.emoji),
        )
      }
    }

    const offsets: number[] = []
    let offset = 0
    for (const row of built) {
      offsets.push(offset)
      offset +=
        row.type === 'header' ? (isSearching ? SEARCH_HEADER_HEIGHT : HEADER_HEIGHT) : cellSize
    }

    return { rows: built, sectionRowIndex: indexBySection, rowOffsets: offsets }
  }, [cellSize, columns, isSearching, recent, searchResults])

  const getItemLayout = useCallback(
    (_: ArrayLike<PickerRow> | null | undefined, index: number) => {
      const row = rows[index]
      const length =
        row?.type === 'header' ? (isSearching ? SEARCH_HEADER_HEIGHT : HEADER_HEIGHT) : cellSize
      return { length, offset: rowOffsets[index] ?? 0, index }
    },
    [cellSize, isSearching, rowOffsets, rows],
  )

  const handleTabPress = (sectionId: SectionId) => {
    const index = sectionRowIndex.get(sectionId)
    if (index === undefined) return
    Haptics.selectionAsync()
    setActiveSection(sectionId)
    const offset = rowOffsets[index] ?? 0
    isJumpingRef.current = true
    if (sheetIndexRef.current === SNAP_POINTS.length - 1) {
      scrollToSection(offset)
    } else {
      pendingScrollRef.current = offset
      sheetRef.current?.snapToIndex(SNAP_POINTS.length - 1)
    }
  }

  const scrollToSection = (offset: number) => {
    listRef.current?.scrollToOffset({ offset, animated: true })
    setTimeout(() => {
      isJumpingRef.current = false
    }, 450)
  }

  const handleSheetChange = (index: number) => {
    sheetIndexRef.current = index
    const pending = pendingScrollRef.current
    if (pending !== null && index === SNAP_POINTS.length - 1) {
      pendingScrollRef.current = null
      scrollToSection(pending)
    }
  }

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 10 }).current
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken<PickerRow>[] }) => {
      if (isJumpingRef.current) return
      const first = viewableItems.find((token) => token.isViewable)?.item
      if (first) setActiveSection(first.sectionId)
    },
  ).current

  const handleSelect = (emoji: string) => {
    if (hasSelectedRef.current) return
    hasSelectedRef.current = true
    // Removing the current reaction is not a "use" worth surfacing in Recent.
    if (emoji !== activeEmoji) recordReaction(emoji)
    onSelect(emoji)
    sheetRef.current?.close()
  }

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={isDark ? 0.55 : 0.32}
        pressBehavior="close"
      />
    ),
    [isDark],
  )

  const renderRow = ({ item }: { item: PickerRow }) => {
    if (item.type === 'header') {
      return (
        <View
          style={[
            styles.sectionHeader,
            { height: isSearching ? SEARCH_HEADER_HEIGHT : HEADER_HEIGHT },
          ]}
        >
          <Text style={[styles.sectionHeaderText, { color: tokens.textSecondary }]}>
            {item.label}
          </Text>
        </View>
      )
    }

    return (
      <View style={styles.emojiRow}>
        {item.emojis.map((emoji) => {
          const isActive = emoji === activeEmoji
          return (
            <Pressable
              key={emoji}
              onPress={() => handleSelect(emoji)}
              accessibilityRole="button"
              accessibilityLabel={isActive ? `Remove ${emoji} reaction` : `React with ${emoji}`}
              accessibilityState={{ selected: isActive }}
              // Static style: NativeWind's Pressable wrapper ignores function styles.
              style={[styles.emojiCell, { height: cellSize }]}
            >
              {({ pressed }) => (
                <View
                  style={[
                    styles.emojiCellInner,
                    {
                      width: Math.min(cellSize, MIN_CELL_SIZE + 4) - 4,
                      height: cellSize - 4,
                      backgroundColor: isActive
                        ? tokens.accentSoft
                        : pressed
                          ? tokens.surfacePressed
                          : 'transparent',
                      borderColor: isActive ? tokens.accent : 'transparent',
                      transform: [{ scale: pressed ? 0.86 : 1 }],
                    },
                  ]}
                >
                  <Text style={[styles.emojiGlyph, { fontSize: Math.min(30, cellSize * 0.62) }]}>
                    {emoji}
                  </Text>
                </View>
              )}
            </Pressable>
          )
        })}
        {/* Keep a short last row on the same column grid as the full rows. */}
        {Array.from({ length: columns - item.emojis.length }, (_, index) => (
          <View key={`pad-${index}`} style={styles.emojiCell} />
        ))}
      </View>
    )
  }

  const listEmpty = isSearching ? (
    <View style={styles.emptyState}>
      <View style={[styles.emptyIcon, { backgroundColor: tokens.metaChip }]}>
        <MaterialIcons name="search-off" size={26} color={tokens.textSecondary} />
      </View>
      <Text style={[styles.emptyTitle, { color: tokens.textPrimary }]}>No emoji found</Text>
      <Text style={[styles.emptyHint, { color: tokens.textSecondary }]}>
        Try a feeling like “happy”, “love” or “fire”.
      </Text>
    </View>
  ) : null

  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={SNAP_POINTS}
        enableDynamicSizing={false}
        enablePanDownToClose
        backdropComponent={renderBackdrop}
        backgroundStyle={{ backgroundColor: colors.surface.modal }}
        handleIndicatorStyle={{ backgroundColor: colors.border.strong, width: 40 }}
        keyboardBehavior="extend"
        keyboardBlurBehavior="restore"
        android_keyboardInputMode="adjustResize"
        onChange={handleSheetChange}
        onClose={onClosed}
      >
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, { color: tokens.textPrimary }]}>Add a reaction</Text>
            {activeEmoji ? (
              <Pressable
                onPress={() => handleSelect(activeEmoji)}
                accessibilityRole="button"
                accessibilityLabel={`Remove your ${activeEmoji} reaction`}
                hitSlop={6}
              >
                {({ pressed }) => (
                  <View
                    style={[
                      styles.removeChip,
                      { backgroundColor: pressed ? tokens.surfacePressed : tokens.metaChip },
                    ]}
                  >
                    <Text style={styles.removeChipEmoji}>{activeEmoji}</Text>
                    <Text style={[styles.removeChipLabel, { color: tokens.textPrimary }]}>
                      Remove
                    </Text>
                  </View>
                )}
              </Pressable>
            ) : null}
          </View>

          <View
            style={[
              styles.searchField,
              { backgroundColor: colors.surface.cream, borderColor: tokens.border },
            ]}
          >
            <MaterialIcons name="search" size={19} color={tokens.textSecondary} />
            <BottomSheetTextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search emoji"
              placeholderTextColor={colors.text.tertiary}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Search emoji"
              style={[styles.searchInput, { color: tokens.textPrimary }]}
            />
            {query.length > 0 ? (
              <Pressable
                onPress={() => setQuery('')}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                hitSlop={10}
                style={[styles.clearButton, { backgroundColor: tokens.textSecondary }]}
              >
                <MaterialIcons name="close" size={12} color={colors.surface.modal} />
              </Pressable>
            ) : null}
          </View>

          {!isSearching ? (
            <View style={styles.tabRow}>
              {SECTION_TABS.map((tab) => {
                const isActive = tab.id === activeSection
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => handleTabPress(tab.id)}
                    accessibilityRole="tab"
                    accessibilityLabel={tab.label}
                    accessibilityState={{ selected: isActive }}
                    hitSlop={4}
                    style={[
                      styles.tab,
                      { backgroundColor: isActive ? tokens.accentSoft : 'transparent' },
                    ]}
                  >
                    <MaterialIcons
                      name={tab.icon}
                      size={20}
                      color={isActive ? tokens.accent : tokens.textSecondary}
                    />
                  </Pressable>
                )
              })}
            </View>
          ) : null}
        </View>

        <View style={[styles.divider, { backgroundColor: tokens.divider }]} />

        <BottomSheetFlatList
          ref={listRef}
          data={rows}
          keyExtractor={(row: PickerRow) => row.key}
          renderItem={renderRow}
          getItemLayout={getItemLayout}
          onLayout={(event) => {
            const { width } = event.nativeEvent.layout
            if (width > 0 && Math.abs(width - listWidth) > 0.5) setListWidth(width)
          }}
          initialNumToRender={14}
          maxToRenderPerBatch={12}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          viewabilityConfig={viewabilityConfig}
          onViewableItemsChanged={onViewableItemsChanged}
          ListEmptyComponent={listEmpty}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom, 12) + 16 },
          ]}
        />
      </BottomSheet>
    </GestureHandlerRootView>
  )
})

const styles = StyleSheet.create({
  clearButton: {
    alignItems: 'center',
    borderRadius: 9,
    height: 18,
    justifyContent: 'center',
    width: 18,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  emojiCell: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  emojiCellInner: {
    alignItems: 'center',
    borderRadius: radius.lg,
    borderWidth: 1.5,
    justifyContent: 'center',
  },
  emojiGlyph: {
    textAlign: 'center',
  },
  emojiRow: {
    flexDirection: 'row',
  },
  emptyHint: {
    fontFamily: typography.fonts.body,
    fontSize: typography.sizes.sm,
    marginTop: 4,
    textAlign: 'center',
  },
  emptyIcon: {
    alignItems: 'center',
    borderRadius: 28,
    height: 56,
    justifyContent: 'center',
    marginBottom: 12,
    width: 56,
  },
  emptyState: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 40,
  },
  emptyTitle: {
    fontFamily: typography.fonts.heading,
    fontSize: typography.sizes.md,
  },
  header: {
    gap: 12,
    paddingBottom: 10,
    paddingHorizontal: SIDE_PADDING,
  },
  listContent: {
    paddingHorizontal: SIDE_PADDING,
  },
  removeChip: {
    alignItems: 'center',
    borderRadius: radius.full,
    flexDirection: 'row',
    gap: 4,
    paddingLeft: 8,
    paddingRight: 12,
    paddingVertical: 5,
  },
  removeChipEmoji: {
    fontSize: 16,
  },
  removeChipLabel: {
    fontFamily: typography.fonts.bodyMedium,
    fontSize: typography.sizes.sm,
  },
  searchField: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    height: 42,
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    fontFamily: typography.fonts.body,
    fontSize: 15,
    height: '100%',
    paddingVertical: 0,
  },
  sectionHeader: {
    justifyContent: 'flex-end',
    paddingBottom: 6,
    paddingHorizontal: 4,
  },
  sectionHeaderText: {
    fontFamily: typography.fonts.bodySemibold,
    fontSize: typography.sizes.xs,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  tab: {
    alignItems: 'center',
    borderRadius: radius.full,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  tabRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: typography.fonts.heading,
    fontSize: typography.sizes.lg,
  },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 30,
  },
})
