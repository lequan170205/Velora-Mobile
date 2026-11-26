import * as WebBrowser from 'expo-web-browser'

const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://velora-app.me').replace(/\/$/, '')

/** Public pages served by the API gateway; also entered in App Store Connect. */
export const PRIVACY_POLICY_URL = `${API_BASE_URL}/legal/privacy`
export const TERMS_OF_USE_URL = `${API_BASE_URL}/legal/terms`

export const openLegalPage = (url: string) => {
  void WebBrowser.openBrowserAsync(url).catch(() => undefined)
}
