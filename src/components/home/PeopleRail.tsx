import { MaterialIcons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import React from 'react'
import { ActivityIndicator, ScrollView, View } from 'react-native'

import { useThemeColors } from '../../hooks/useThemeColors'
import { AppText } from '../base/AppText'
import { ChatAvatar } from '../chat/ChatAvatar'
import { SafeTouchableOpacity } from '../common/SafeTouchableOpacity'

import type { HomePerson } from '../../lib/inboxHome'

// Metro resolves static image requires to numeric asset references at bundle time.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const veloraMark = require('../../../assets/images/velora-mark.png') as number

const ITEM_WIDTH = 72
const RING_SIZE = 66
const AVATAR_SIZE = 56

function RailItem({
  accessibilityLabel,
  children,
  label,
  onPress,
  onPressIn,
}: {
  accessibilityLabel: string
  children: React.ReactNode
  label: string
  onPress: () => void
  onPressIn?: (() => void) | undefined
}) {
  return (
    <SafeTouchableOpacity
      style={{ width: ITEM_WIDTH }}
      className="items-center"
      hitSlop={0}
      onPress={onPress}
      onPressIn={onPressIn}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <View style={{ width: RING_SIZE, height: RING_SIZE }}>{children}</View>
      <AppText
        className="mt-1.5 text-center text-xs2 font-medium text-text-primary"
        numberOfLines={2}
        ellipsizeMode="tail"
        style={{ width: ITEM_WIDTH }}
      >
        {label}
      </AppText>
    </SafeTouchableOpacity>
  )
}

/** Avatar inside a ring that turns brand-orange while the person is online. */
function RingedAvatar({ person, isOnline }: { person: HomePerson; isOnline: boolean }) {
  const colors = useThemeColors()

  return (
    <LinearGradient
      colors={
        isOnline
          ? [colors.brand.primary, colors.brand.secondary, colors.brand.soft]
          : [colors.border.warmSoft, colors.border.warmSoft]
      }
      start={{ x: 0, y: 1 }}
      end={{ x: 1, y: 0 }}
      style={{
        width: RING_SIZE,
        height: RING_SIZE,
        borderRadius: 24,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        className="items-center justify-center bg-bg-primary"
        style={{ width: RING_SIZE - 5, height: RING_SIZE - 5, borderRadius: 22 }}
      >
        <ChatAvatar
          name={person.name}
          picture={person.picture}
          size={AVATAR_SIZE - 1}
          isOnline={isOnline}
        />
      </View>
    </LinearGradient>
  )
}

export function PeopleRail({
  isBotLoading,
  onAddFriend,
  onBotChat,
  onlineUserIds,
  onPressPerson,
  onPressPersonIn,
  pendingUserId,
  people,
}: {
  isBotLoading: boolean
  onAddFriend: () => void
  onBotChat: () => void
  onlineUserIds: ReadonlySet<string>
  onPressPerson: (person: HomePerson) => void
  onPressPersonIn: (person: HomePerson) => void
  pendingUserId: string | null
  people: HomePerson[]
}) {
  const colors = useThemeColors()

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 18, paddingVertical: 12, gap: 12 }}
    >
      <RailItem accessibilityLabel="Open Velora AI" label="Velora AI" onPress={onBotChat}>
        <LinearGradient
          colors={[colors.brand.secondary, colors.brand.primary, colors.brand.tertiary]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            width: RING_SIZE,
            height: RING_SIZE,
            borderRadius: 24,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {isBotLoading ? (
            <ActivityIndicator color={colors.text.inverse} />
          ) : (
            <Image
              source={veloraMark}
              contentFit="contain"
              tintColor={colors.text.inverse}
              style={{ width: 34, height: 27 }}
            />
          )}
        </LinearGradient>
      </RailItem>

      {people.map((person) => {
        const isOnline = onlineUserIds.has(person.id)

        return (
          <RailItem
            key={person.id}
            accessibilityLabel={`Open conversation with ${person.name}${isOnline ? ', online' : ''}`}
            label={person.name}
            onPress={() => onPressPerson(person)}
            onPressIn={() => onPressPersonIn(person)}
          >
            <RingedAvatar person={person} isOnline={isOnline} />
            {pendingUserId === person.id ? (
              <View
                className="absolute inset-0 items-center justify-center rounded-[24px]"
                style={{ backgroundColor: colors.bg.glass }}
              >
                <ActivityIndicator color={colors.brand.primary} />
              </View>
            ) : null}
          </RailItem>
        )
      })}

      <RailItem accessibilityLabel="Find people" label="Add" onPress={onAddFriend}>
        <View
          className="items-center justify-center rounded-[24px] bg-surface-accent"
          style={{
            width: RING_SIZE,
            height: RING_SIZE,
            borderWidth: 1.5,
            borderStyle: 'dashed',
            borderColor: colors.brand.secondary,
          }}
        >
          <MaterialIcons name="add" size={26} color={colors.brand.primary} />
        </View>
      </RailItem>
    </ScrollView>
  )
}
