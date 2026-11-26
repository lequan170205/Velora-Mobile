import * as SecureStore from 'expo-secure-store'
import { colorScheme } from 'nativewind'
import { create } from 'zustand'

/** What the user picked in Settings. "system" follows the device. */
export type ThemePreference = 'system' | 'light' | 'dark'

// A device preference, not account data: it stays through sign-out.
const STORAGE_KEY = 'velora.themePreference'

const isThemePreference = (value: unknown): value is ThemePreference =>
  value === 'system' || value === 'light' || value === 'dark'

const readStoredPreference = (): ThemePreference => {
  try {
    // Synchronous on purpose: the choice has to be applied before the first frame.
    const stored = SecureStore.getItem(STORAGE_KEY)
    return isThemePreference(stored) ? stored : 'system'
  } catch (error) {
    // The keychain can be unreadable on a locked device (for example a background call wake-up).
    console.warn('[Theme] Failed to read the saved appearance', error)
    return 'system'
  }
}

interface ThemeState {
  preference: ThemePreference
  setPreference: (preference: ThemePreference) => void
}

export const useThemeStore = create<ThemeState>((set) => ({
  preference: 'system',
  setPreference: (preference) => {
    // Overrides the native appearance too, so alerts, keyboards and blur follow the choice.
    colorScheme.set(preference)
    set({ preference })

    try {
      SecureStore.setItem(STORAGE_KEY, preference)
    } catch (error) {
      console.warn('[Theme] Failed to save the appearance', error)
    }
  },
}))

/** Applies the saved choice. Call once, before the app renders. */
export function initializeThemePreference() {
  const preference = readStoredPreference()
  useThemeStore.setState({ preference })

  if (preference !== 'system') {
    colorScheme.set(preference)
  }
}
