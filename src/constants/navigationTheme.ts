import { DarkTheme, DefaultTheme } from '@react-navigation/native'

import type { Theme } from '@react-navigation/native'

import { darkColors, lightColors, type ThemeColors } from './theme'

// What the navigator paints behind and between screens; without it a dark app flashes white
// during transitions.
const buildNavigationTheme = (base: Theme, colors: ThemeColors): Theme => ({
  ...base,
  colors: {
    ...base.colors,
    primary: colors.brand.primary,
    background: colors.bg.secondary,
    card: colors.bg.primary,
    text: colors.text.primary,
    border: colors.border.default,
    notification: colors.status.error,
  },
})

export const lightNavigationTheme = buildNavigationTheme(DefaultTheme, lightColors)
export const darkNavigationTheme = buildNavigationTheme(DarkTheme, darkColors)
