import { createContext, useContext } from 'react'
import { Platform, StyleSheet } from 'react-native'

import { darkColors, lightColors } from '../constants/theme'

import type { ThemeColors } from '../constants/theme'
import type { ImageStyle, TextStyle, ViewStyle } from 'react-native'

type NamedStyles<T> = { [Key in keyof T]: ViewStyle | TextStyle | ImageStyle }

/** Provided once by AppThemeProvider at the root of the app. */
export const DarkThemeContext = createContext(false)

/** True when the app is showing dark, whether chosen in Settings or following the system. */
export function useIsDarkTheme() {
  return useContext(DarkThemeContext)
}

// Android draws no blur under the frosted headers and tab bar, so text scrolling underneath
// reads straight through a translucent tint. Use a solid one there.
const forPlatform = (colors: ThemeColors): ThemeColors =>
  Platform.OS === 'android' ? { ...colors, bg: { ...colors.bg, frost: colors.bg.primary } } : colors

const LIGHT = forPlatform(lightColors)
const DARK = forPlatform(darkColors)

/** The palette on screen. The same object is returned until the theme changes. */
export function useThemeColors(): ThemeColors {
  return useIsDarkTheme() ? DARK : LIGHT
}

/** StyleSheet whose colours follow the theme; each palette's sheet is built once. */
export function createThemedStyles<T extends NamedStyles<T>>(
  factory: (colors: ThemeColors) => T & NamedStyles<T>,
) {
  const cache = new Map<ThemeColors, T>()

  return function useThemedStyles(): T {
    const colors = useThemeColors()
    let styles = cache.get(colors)

    if (!styles) {
      styles = StyleSheet.create(factory(colors)) as T
      cache.set(colors, styles)
    }

    return styles
  }
}
