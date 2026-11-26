import { MaterialIcons } from '@expo/vector-icons'
import React from 'react'
import { ActivityIndicator, View } from 'react-native'
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated'

import { colors as fixedColors } from '../../constants/theme'
import { useThemeColors } from '../../hooks/useThemeColors'
import { cn } from '../../lib/cn'
import { AppPressable } from '../base/AppPressable'
import { AppText } from '../base/AppText'
import { ChatAvatar } from '../chat/ChatAvatar'

import { OrbitHero } from './OrbitHero'

import type { HomePerson, InboxEmptyVariant } from '../../lib/inboxHome'

type IconName = React.ComponentProps<typeof MaterialIcons>['name']

const entering = (delay: number) =>
  FadeInDown.delay(delay).springify().damping(18).stiffness(160).reduceMotion(ReduceMotion.System)

interface Action {
  icon: IconName
  label: string
  onPress: () => void
}

function ActionButton({ action, tone }: { action: Action; tone: 'primary' | 'secondary' }) {
  const colors = useThemeColors()

  const isPrimary = tone === 'primary'

  return (
    <AppPressable
      className={cn(
        'h-[52px] flex-row items-center justify-center overflow-hidden rounded-full px-6',
        isPrimary ? 'bg-brand' : 'border border-border-warm bg-surface-accent',
      )}
      onPress={action.onPress}
      accessibilityRole="button"
      accessibilityLabel={action.label}
    >
      <MaterialIcons
        name={action.icon}
        size={20}
        color={isPrimary ? colors.text.inverse : colors.brand.text}
      />
      <AppText
        className={cn(
          'ml-2 flex-shrink text-md font-semibold',
          isPrimary ? 'text-white' : 'text-brand-text',
        )}
        numberOfLines={1}
      >
        {action.label}
      </AppText>
    </AppPressable>
  )
}

function PersonRow({
  actionLabel,
  detail,
  isPending,
  onAction,
  onPress,
  person,
}: {
  actionLabel: string
  detail: string
  isPending: boolean
  onAction: () => void
  onPress: () => void
  person: HomePerson
}) {
  return (
    <View className="flex-row items-center px-5 py-2">
      <AppPressable
        className="min-w-0 flex-1 flex-row items-center"
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${person.name}. ${detail}`}
      >
        <ChatAvatar name={person.name} picture={person.picture} size={48} />
        <View className="ml-3 min-w-0 flex-1">
          <AppText className="text-md font-semibold text-text-primary" numberOfLines={1}>
            {person.name}
          </AppText>
          <AppText className="font-sans text-sm2 text-text-secondary" numberOfLines={1}>
            {detail}
          </AppText>
        </View>
      </AppPressable>
      <AppPressable
        className="ml-3 h-10 min-w-[84px] items-center justify-center rounded-full bg-surface-accent px-4"
        onPress={onAction}
        disabled={isPending}
        accessibilityRole="button"
        accessibilityLabel={`${actionLabel} ${person.name}`}
        accessibilityState={{ busy: isPending }}
      >
        {isPending ? (
          <ActivityIndicator color={fixedColors.brand.primary} size="small" />
        ) : (
          <AppText className="text-base2 font-semibold text-brand-text">{actionLabel}</AppText>
        )}
      </AppPressable>
    </View>
  )
}

export function InboxEmptyState({
  friendCount,
  friends,
  notice,
  onAddFriend,
  onCreateGroup,
  onFindPeople,
  onMessageFriend,
  onOpenProfile,
  onReviewRequests,
  onBotChat,
  pendingAddUserId,
  pendingChatUserId,
  requestCount,
  suggestions,
  userName,
  userPicture,
  variant,
}: {
  friendCount: number
  friends: HomePerson[]
  /** One line of feedback after an action, e.g. a sent friend request. */
  notice: string | null
  onAddFriend: (person: HomePerson) => void
  onCreateGroup: () => void
  onFindPeople: () => void
  onMessageFriend: (person: HomePerson) => void
  onOpenProfile: (person: HomePerson) => void
  onReviewRequests: () => void
  onBotChat: () => void
  pendingAddUserId: string | null
  pendingChatUserId: string | null
  requestCount: number
  suggestions: HomePerson[]
  userName: string
  userPicture?: string | null | undefined
  variant: InboxEmptyVariant
}) {
  const hasFriends = variant === 'has-friends'
  const find: Action = { icon: 'person-search', label: 'Find people', onPress: onFindPeople }
  const bot: Action = { icon: 'auto-awesome', label: 'Chat with Velora AI', onPress: onBotChat }
  const [firstFriend] = friends

  let title = 'Start a conversation'
  let body = 'Find people to chat and call with.'
  let primary: Action | null = find
  let secondary: Action | null = bot

  if (variant === 'loading') {
    title = 'Setting up your inbox'
    body = 'Looking for your people…'
    primary = null
    secondary = null
  } else if (variant === 'no-friends') {
    title = 'Your orbit starts here'
    body = 'Add your first friend, then chat, call and share moments.'
  } else if (variant === 'has-requests') {
    title = 'Someone wants in'
    body =
      requestCount === 1
        ? 'A friend request is waiting for you.'
        : `${requestCount} friend requests are waiting for you.`
    primary = {
      icon: 'how-to-reg',
      label: requestCount === 1 ? 'Review request' : 'Review requests',
      onPress: onReviewRequests,
    }
    secondary = find
  } else if (hasFriends && firstFriend) {
    title = 'Say the first hello'
    body = 'Your people are here. Tap anyone to start talking.'
    primary = {
      icon: 'waving-hand',
      label: `Say hi to ${firstFriend.name}`,
      onPress: () => onMessageFriend(firstFriend),
    }
    // A group needs at least two other people to be one.
    secondary =
      friendCount >= 2
        ? { icon: 'group-add', label: 'Create a group', onPress: onCreateGroup }
        : bot
  }

  const listPeople = hasFriends ? friends.slice(0, 6) : suggestions.slice(0, 6)

  return (
    <View className="pb-4 pt-5">
      <Animated.View entering={entering(0)} className="items-center">
        <OrbitHero
          people={hasFriends ? friends : suggestions}
          userName={userName}
          userPicture={userPicture}
          onPressPerson={hasFriends ? onMessageFriend : onOpenProfile}
          onPressEmpty={onFindPeople}
        />
      </Animated.View>

      <Animated.View entering={entering(90)} className="items-center px-8 pt-6">
        <AppText className="text-center font-display text-[26px] leading-[32px] tracking-[-0.6px] text-text-primary">
          {title}
        </AppText>
        <AppText className="mt-2 text-center font-sans text-base leading-[22px] text-text-secondary">
          {body}
        </AppText>
      </Animated.View>

      <Animated.View entering={entering(150)} className="gap-2.5 px-6 pt-5">
        {primary ? <ActionButton action={primary} tone="primary" /> : null}
        {secondary ? <ActionButton action={secondary} tone="secondary" /> : null}
        {variant === 'loading' ? <ActivityIndicator color={fixedColors.brand.primary} /> : null}
        {secondary && secondary !== bot ? (
          <AppPressable
            className="h-11 items-center justify-center"
            onPress={onBotChat}
            accessibilityRole="button"
            accessibilityLabel={bot.label}
          >
            <AppText className="text-base2 font-semibold text-text-secondary">
              or chat with Velora AI
            </AppText>
          </AppPressable>
        ) : null}
      </Animated.View>

      {notice ? (
        <AppText
          className="px-6 pt-3 text-center text-sm2 font-medium text-status-success-deep"
          accessibilityLiveRegion="polite"
        >
          {notice}
        </AppText>
      ) : null}

      {variant !== 'loading' && listPeople.length > 0 ? (
        <Animated.View entering={entering(210)} className="pt-6">
          <AppText className="px-5 pb-1 font-heading text-lg text-text-primary">
            {hasFriends ? 'Your friends' : 'People you may know'}
          </AppText>
          {listPeople.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              detail={person.username ? `@${person.username}` : 'On Velora'}
              actionLabel={hasFriends ? 'Message' : 'Add'}
              isPending={
                hasFriends ? pendingChatUserId === person.id : pendingAddUserId === person.id
              }
              onAction={() => (hasFriends ? onMessageFriend(person) : onAddFriend(person))}
              onPress={() => onOpenProfile(person)}
            />
          ))}
        </Animated.View>
      ) : null}
    </View>
  )
}
