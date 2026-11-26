import React from 'react'
import { Platform, Pressable } from 'react-native'

import { useIsDarkTheme } from '../../hooks/useThemeColors'
import { cn } from '../../lib/cn'

import type {
  Insets,
  PressableProps,
  PressableStateCallbackType,
  StyleProp,
  ViewStyle,
} from 'react-native'

const DEFAULT_HIT_SLOP: Insets = {
  top: 8,
  right: 8,
  bottom: 8,
  left: 8,
}

const DEFAULT_PRESS_RETENTION_OFFSET: Insets = {
  top: 8,
  right: 8,
  bottom: 8,
  left: 8,
}

type AppRippleConfig = Exclude<PressableProps['android_ripple'], null | undefined>

const LIGHT_ANDROID_RIPPLE: AppRippleConfig = {
  color: 'rgba(22,22,22,0.08)',
  borderless: false,
}

const DARK_ANDROID_RIPPLE: AppRippleConfig = {
  color: 'rgba(255,255,255,0.12)',
  borderless: false,
}

interface AppPressableProps extends PressableProps {
  className?: string
  activeOpacity?: number
}

type NativePressableRef = React.ElementRef<typeof Pressable>

export const AppPressable = React.forwardRef<NativePressableRef, AppPressableProps>(
  (
    {
      className,
      style,
      activeOpacity = 0.82,
      hitSlop = DEFAULT_HIT_SLOP,
      pressRetentionOffset = DEFAULT_PRESS_RETENTION_OFFSET,
      android_ripple,
      disabled,
      onHoverIn,
      onHoverOut,
      onPressIn,
      onPressOut,
      ...props
    },
    ref,
  ) => {
    const isDark = useIsDarkTheme()
    const [isHovered, setIsHovered] = React.useState(false)
    const [isPressed, setIsPressed] = React.useState(false)
    const resolvedRipple =
      Platform.OS === 'android' && !disabled
        ? android_ripple === undefined
          ? isDark
            ? DARK_ANDROID_RIPPLE
            : LIGHT_ANDROID_RIPPLE
          : android_ripple
        : undefined

    const shouldUseOpacityFeedback = Platform.OS === 'ios' || resolvedRipple === null
    // React Native's runtime state includes `hovered`, but the 0.81 type
    // definition still only exposes `pressed`. Keep hover feedback while
    // remaining compatible with both type surfaces.
    const pressableState = {
      pressed: isPressed,
      hovered: isHovered,
    } as PressableStateCallbackType
    const resolvedStyle = typeof style === 'function' ? style(pressableState) : style
    const composedStyle: StyleProp<ViewStyle> = [
      shouldUseOpacityFeedback && isPressed && !disabled ? { opacity: activeOpacity } : undefined,
      resolvedStyle,
    ]

    return (
      <Pressable
        ref={ref}
        className={cn(className)}
        disabled={disabled}
        hitSlop={hitSlop}
        pressRetentionOffset={pressRetentionOffset}
        android_ripple={resolvedRipple}
        style={composedStyle}
        onHoverIn={(event) => {
          setIsHovered(true)
          onHoverIn?.(event)
        }}
        onHoverOut={(event) => {
          setIsHovered(false)
          onHoverOut?.(event)
        }}
        onPressIn={(event) => {
          setIsPressed(true)
          onPressIn?.(event)
        }}
        onPressOut={(event) => {
          setIsPressed(false)
          onPressOut?.(event)
        }}
        {...props}
      />
    )
  },
)

AppPressable.displayName = 'AppPressable'
