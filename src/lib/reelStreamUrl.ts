const REMOTE_URL = /^https?:\/\//i

/**
 * A reel opened from chat carries the stream URL saved in the message, which can be wrong or
 * retired by a re-process. Returns the server's current URL when it differs, otherwise null.
 */
export const getReplacementStreamUrl = (
  savedUrl: string | null | undefined,
  serverUrl: string | null | undefined,
): string | null =>
  savedUrl &&
  serverUrl &&
  savedUrl !== serverUrl &&
  REMOTE_URL.test(savedUrl) &&
  REMOTE_URL.test(serverUrl)
    ? serverUrl
    : null
