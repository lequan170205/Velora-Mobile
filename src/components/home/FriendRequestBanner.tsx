import { MaterialIcons } from '@expo/vector-icons'
import React from 'react'
import { View } from 'react-native'

import { colors } from '../../constants/theme'
import { AppText } from '../base/AppText'
import { ChatAvatar } from '../chat/ChatAvatar'
import { SafeTouchableOpacity } from '../common/SafeTouchableOpacity'

import type { HomePerson } from '../../lib/inboxHome'

export function FriendRequestBanner({
  hasMore,
  onPress,
  requesters,
}: {
  /** True when more requests exist than the ones loaded. */
  hasMore: boolean
  onPress: () => void
  requesters: HomePerson[]
}) {
  const [first] = requesters
  if (!first) return null

  const isSingle = requesters.length === 1 && !hasMore
  const title = isSingle ? first.name : `${requesters.length}${hasMore ? '+' : ''} friend requests`
  const detail = isSingle ? 'Wants to connect' : `From ${first.name} and others`

  return (
    <SafeTouchableOpacity
      className="mx-5 mt-3 flex-row items-center rounded-[20px] border border-border-warm bg-bg-primary p-3"
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}. Review friend requests`}
    >
      <View className="flex-row">
        {requesters.slice(0, 3).map((person, index) => (
          <View
            key={person.id}
            className="rounded-[15px] bg-bg-primary p-0.5"
            style={{ marginLeft: index === 0 ? 0 : -14 }}
          >
            <ChatAvatar name={person.name} picture={person.picture} size={38} />
          </View>
        ))}
      </View>
      <View className="ml-3 min-w-0 flex-1">
        <AppText className="text-base2 font-semibold text-text-primary" numberOfLines={1}>
          {title}
        </AppText>
        <AppText className="font-sans text-sm2 text-brand-text" numberOfLines={1}>
          {detail}
        </AppText>
      </View>
      <MaterialIcons name="chevron-right" size={22} color={colors.brand.primary} />
    </SafeTouchableOpacity>
  )
}
