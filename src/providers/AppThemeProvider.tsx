import { useColorScheme } from 'nativewind'
import React from 'react'

import { DarkThemeContext } from '../hooks/useThemeColors'

/**
 * The single subscription to the colour scheme. Components read it through context: NativeWind's
 * `useColorScheme` never unsubscribes, so calling it in every list row would pile up listeners.
 */
export function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const isDark = useColorScheme().colorScheme === 'dark'

  return <DarkThemeContext.Provider value={isDark}>{children}</DarkThemeContext.Provider>
}
