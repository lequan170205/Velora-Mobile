import { StatusBar } from 'expo-status-bar'
import React from 'react'

import { useIsDarkTheme } from '../../hooks/useThemeColors'

/** Status bar for ordinary screens: dark text on light, light text on dark. */
export function ThemedStatusBar() {
  return <StatusBar style={useIsDarkTheme() ? 'light' : 'dark'} />
}
