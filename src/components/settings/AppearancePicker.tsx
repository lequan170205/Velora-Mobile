import { MaterialIcons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import React from 'react'
import { Text, View } from 'react-native'

import { darkColors, lightColors, type ThemeColors } from '../../constants/theme'
import { useThemeColors } from '../../hooks/useThemeColors'
import { useThemeStore, type ThemePreference } from '../../stores/themeStore'
import { AppPressable } from '../base/AppPressable'

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const PREVIEW_HEIGHT = 108

/** A tiny chat screen drawn with one palette, whatever theme the app is in. */
function MiniScreen({ palette }: { palette: ThemeColors }) {
  const bar = (width: number, color: string, height = 5) => (
    <View style={{ width, height, borderRadius: height / 2, backgroundColor: color }} />
  )

  return (
    <View style={{ flex: 1, padding: 8, backgroundColor: palette.bg.primary }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <View
          style={{ width: 14, height: 14, borderRadius: 5, backgroundColor: palette.brand.primary }}
        />
        {bar(30, palette.text.primary)}
      </View>
      <View
        style={{
          marginTop: 10,
          width: '66%',
          height: 18,
          borderRadius: 9,
          borderBottomLeftRadius: 3,
          backgroundColor: palette.bubble.incoming,
        }}
      />
      <View
        style={{
          marginTop: 5,
          alignSelf: 'flex-end',
          width: '58%',
          height: 18,
          borderRadius: 9,
          borderBottomRightRadius: 3,
          backgroundColor: palette.bubble.outgoing,
        }}
      />
      <View
        style={{
          marginTop: 'auto',
          height: 16,
          borderRadius: 8,
          backgroundColor: palette.surface.input,
        }}
      />
    </View>
  )
}

function Preview({ value }: { value: ThemePreference }) {
  if (value !== 'system') {
    return <MiniScreen palette={value === 'dark' ? darkColors : lightColors} />
  }

  // Light on the left, dark on the right: the same screen, split down the middle.
  return (
    <View style={{ flex: 1 }}>
      <MiniScreen palette={lightColors} />
      <View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          right: 0,
          width: '50%',
          overflow: 'hidden',
        }}
      >
        <View style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: '200%' }}>
          <MiniScreen palette={darkColors} />
        </View>
      </View>
    </View>
  )
}

/** Settings control choosing between following the device, light and dark. */
export function AppearancePicker() {
  const colors = useThemeColors()
  const preference = useThemeStore((state) => state.preference)
  const setPreference = useThemeStore((state) => state.setPreference)

  return (
    <View className="rounded-[24px] bg-surface-muted p-3">
      <View className="flex-row gap-3" accessibilityRole="radiogroup">
        {OPTIONS.map((option) => {
          const selected = preference === option.value

          return (
            <AppPressable
              key={option.value}
              className="flex-1 items-center"
              onPress={() => {
                if (selected) return
                void Haptics.selectionAsync()
                setPreference(option.value)
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected, checked: selected }}
              accessibilityLabel={`${option.label} appearance`}
            >
              <View
                className="w-full rounded-[18px] p-[3px]"
                style={{
                  borderWidth: 2,
                  borderColor: selected ? colors.brand.primary : 'transparent',
                }}
              >
                <View
                  className="overflow-hidden rounded-[13px]"
                  style={{
                    height: PREVIEW_HEIGHT,
                    borderWidth: 1,
                    borderColor: colors.border.strong,
                  }}
                  pointerEvents="none"
                  importantForAccessibility="no-hide-descendants"
                >
                  <Preview value={option.value} />
                </View>
              </View>
              <View className="mt-1.5 flex-row items-center">
                {selected ? (
                  <MaterialIcons
                    name="check-circle"
                    size={15}
                    color={colors.brand.primary}
                    style={{ marginRight: 4 }}
                  />
                ) : null}
                <Text
                  className={
                    selected
                      ? 'font-semibold text-base2 text-text-primary'
                      : 'font-medium text-base2 text-text-secondary'
                  }
                >
                  {option.label}
                </Text>
              </View>
            </AppPressable>
          )
        })}
      </View>
      <Text className="mt-2 px-1 font-sans text-sm2 text-text-secondary">
        {preference === 'system'
          ? 'Velora follows your device appearance.'
          : `Velora always uses the ${preference} appearance.`}
      </Text>
    </View>
  )
}
