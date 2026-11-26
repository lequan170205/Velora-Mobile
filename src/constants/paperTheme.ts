import { MD3DarkTheme, MD3LightTheme } from 'react-native-paper'

import { darkColors, lightColors, type ThemeColors } from './theme'

import type { MD3Theme } from 'react-native-paper'

type Elevation = MD3Theme['colors']['elevation']

const buildPaperTheme = (base: MD3Theme, colors: ThemeColors, elevation: Elevation): MD3Theme => ({
  ...base,
  colors: {
    ...base.colors,
    primary: colors.brand.primary,
    secondary: colors.brand.secondary,
    background: colors.bg.primary,
    surface: colors.surface.card,
    surfaceVariant: colors.surface.muted,
    error: colors.status.error,
    onPrimary: colors.text.inverse,
    onSecondary: colors.text.inverse,
    onBackground: colors.text.primary,
    onSurface: colors.text.primary,
    onSurfaceVariant: colors.text.secondary,
    outline: colors.border.default,
    elevation,
  },
})

export const lightPaperTheme = buildPaperTheme(MD3LightTheme, lightColors, {
  level0: 'transparent',
  level1: '#FFFFFF',
  level2: '#FAFAFA',
  level3: '#F7F7F7',
  level4: '#F4F4F4',
  level5: '#ECECEC',
})

// In dark, a higher surface is a lighter one.
export const darkPaperTheme = buildPaperTheme(MD3DarkTheme, darkColors, {
  level0: 'transparent',
  level1: '#1C1A18',
  level2: '#211F1C',
  level3: '#262321',
  level4: '#2B2825',
  level5: '#302D29',
})
