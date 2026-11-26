import React from 'react'
import { Text } from 'react-native'
import { TextInput as PaperTextInput } from 'react-native-paper'

import { useThemeColors } from '../../hooks/useThemeColors'

import type { TextInputProps as PaperTextInputProps } from 'react-native-paper'

interface InputProps extends Omit<PaperTextInputProps, 'mode' | 'error'> {
  label: string
  error?: string
}

export function Input({ label, error, style, ...rest }: InputProps) {
  const colors = useThemeColors()

  return (
    <>
      <PaperTextInput
        mode="flat"
        label={label}
        error={!!error}
        underlineColor="transparent"
        activeUnderlineColor="transparent"
        // NativeWind limitation: kept as inline — Paper TextInput background not styleable via className
        style={[{ backgroundColor: colors.surface.input }, style]}
        {...rest}
      />
      {!!error && <Text className="text-status-error text-xs2 mt-1 ml-1 font-sans">{error}</Text>}
    </>
  )
}
