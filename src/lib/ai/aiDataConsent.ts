import AsyncStorage from '@react-native-async-storage/async-storage'

/**
 * Consent to send messages to the third-party model behind Velora AI
 * (App Review guideline 5.1.2(i): name the AI provider and ask before
 * sharing personal data with it). Stored per user on this device.
 */
const storageKey = (userId: string) => `velora.aiDataConsent.v1:${userId}`

export const AI_PROVIDER_NAME = 'Groq'

export async function hasAiDataConsent(userId: string): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(storageKey(userId))) !== null
  } catch {
    return false
  }
}

export async function grantAiDataConsent(userId: string): Promise<void> {
  await AsyncStorage.setItem(storageKey(userId), new Date().toISOString())
}

export async function revokeAiDataConsent(userId: string): Promise<void> {
  await AsyncStorage.removeItem(storageKey(userId))
}
