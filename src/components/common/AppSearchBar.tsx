import { MaterialIcons } from '@expo/vector-icons'
import React, { useImperativeHandle, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'

import { useThemeColors } from '../../hooks/useThemeColors'
import { cn } from '../../lib/cn'
import { AppPressable, AppTextInput } from '../base'

import type { TextInputProps } from 'react-native'

interface AppSearchBarProps extends Omit<TextInputProps, 'onChangeText' | 'value'> {
  value: string
  onChangeText: (value: string) => void
  containerClassName?: string
  inputClassName?: string
  iconColor?: string
  iconPlacement?: 'left' | 'right'
  isLoading?: boolean
  loadingColor?: string
  onClear?: (() => void) | undefined
  size?: 'default' | 'compact'
}

type NativeTextInputRef = React.ElementRef<typeof AppTextInput>

export const AppSearchBar = React.forwardRef<NativeTextInputRef, AppSearchBarProps>(
  (
    {
      autoCapitalize = 'none',
      autoCorrect = false,
      className,
      containerClassName,
      iconColor: iconColorProp,
      iconPlacement = 'right',
      inputClassName,
      isLoading = false,
      loadingColor: loadingColorProp,
      onChangeText,
      onClear,
      onFocus,
      onBlur,
      placeholder = 'Search',
      placeholderTextColor: placeholderTextColorProp,
      returnKeyType = 'search',
      size = 'default',
      value,
      ...props
    },
    ref,
  ) => {
    const colors = useThemeColors()
    const iconColor = iconColorProp ?? colors.brand.secondary
    const loadingColor = loadingColorProp ?? colors.brand.primary
    const placeholderTextColor = placeholderTextColorProp ?? colors.text.tertiary
    const [isFocused, setIsFocused] = useState(false)
    const isCompact = size === 'compact'
    const iconSize = isCompact ? 18 : 20
    const hasValue = value.trim().length > 0

    const icon = <MaterialIcons name="search" size={iconSize} color={iconColor} />
    const inputRef = useRef<NativeTextInputRef>(null)
    useImperativeHandle(ref, () => inputRef.current as NativeTextInputRef)

    return (
      // The whole field focuses the input: only the text line used to respond to taps, which left
      // most of the visible field dead (accessibility check of 27 November 2026). The wrapper is not
      // an accessibility element itself, so screen readers still land on the input.
      <Pressable
        accessible={false}
        onPress={() => inputRef.current?.focus()}
        className={cn(
          // Borderless warm cream input family shared with the auth screens.
          'flex-row items-center rounded-[20px]',
          isFocused ? 'bg-surface-cream-focus' : 'bg-surface-cream',
          isCompact ? 'h-10 px-3.5' : 'px-4 py-3.5',
          containerClassName,
        )}
      >
        {iconPlacement === 'left' ? icon : null}

        <AppTextInput
          ref={inputRef}
          className={cn(
            // No lineHeight on a single-line input (see AuthField).
            'flex-1 font-sans text-[15px] text-text-primary',
            iconPlacement === 'left' ? 'ml-2.5' : '',
            inputClassName,
            className,
          )}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={placeholderTextColor}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          returnKeyType={returnKeyType}
          onFocus={(event) => {
            setIsFocused(true)
            onFocus?.(event)
          }}
          onBlur={(event) => {
            setIsFocused(false)
            onBlur?.(event)
          }}
          {...props}
        />

        {isLoading ? (
          <ActivityIndicator color={loadingColor} size="small" />
        ) : hasValue && onClear ? (
          <AppPressable
            className="ml-1 h-11 w-11 items-center justify-center rounded-full"
            onPress={onClear}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={4}
          >
            <MaterialIcons name="close" size={iconSize} color={iconColor} />
          </AppPressable>
        ) : iconPlacement === 'right' ? (
          <View className="ml-3">{icon}</View>
        ) : null}
      </Pressable>
    )
  },
)

AppSearchBar.displayName = 'AppSearchBar'
