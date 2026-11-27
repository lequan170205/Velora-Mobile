import { MaterialIcons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import React from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated'

import { useThemeColors } from '../../hooks/useThemeColors'
import { AppText } from '../base/AppText'
import { ChatAvatar } from '../chat/ChatAvatar'
import { SafeTouchableOpacity } from '../common/SafeTouchableOpacity'

const ENTERING = FadeInDown.springify().damping(18).stiffness(170).reduceMotion(ReduceMotion.System)

export function HomeHeader({
  action,
  greeting,
  onAction,
  onOpenProfile,
  topInset,
  userName,
  userPicture,
}: {
  action: 'new-group' | 'find-people'
  greeting: string
  onAction: () => void
  onOpenProfile: () => void
  topInset: number
  userName: string
  userPicture?: string | null | undefined
}) {
  const colors = useThemeColors()

  const isNewGroup = action === 'new-group'

  return (
    <Animated.View
      entering={ENTERING}
      className="flex-row items-center px-5 pb-3"
      style={{
        paddingTop: topInset + 8,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: colors.bg.glassBorder,
      }}
    >
      {/* Warm glow in the corner: the brand tint, fading out before the title ends. */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(255,107,44,0.14)', 'rgba(255,107,44,0)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.75, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <SafeTouchableOpacity
        onPress={onOpenProfile}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel="Open your profile"
      >
        <ChatAvatar name={userName} picture={userPicture} size={46} />
      </SafeTouchableOpacity>

      <View className="ml-3 min-w-0 flex-1">
        <AppText
          className="text-sm2 font-medium text-brand-text"
          numberOfLines={1}
          maxFontSizeMultiplier={1.15}
        >
          {greeting}
        </AppText>
        <AppText
          className="font-display text-[28px] leading-[34px] tracking-[-0.7px] text-text-primary"
          numberOfLines={1}
          maxFontSizeMultiplier={1.15}
        >
          {userName}
        </AppText>
      </View>

      <SafeTouchableOpacity
        className="h-12 w-12 items-center justify-center rounded-[18px] bg-brand"
        onPress={onAction}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={isNewGroup ? 'Create group chat' : 'Find people'}
      >
        <MaterialIcons
          name={isNewGroup ? 'group-add' : 'person-add-alt-1'}
          size={22}
          color={colors.text.inverse}
        />
      </SafeTouchableOpacity>
    </Animated.View>
  )
}
