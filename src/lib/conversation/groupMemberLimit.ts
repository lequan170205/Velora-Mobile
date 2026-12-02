import { isAxiosError } from 'axios'

/**
 * Mirrors MAX_GROUP_MEMBERS in conversation-service. The server enforces it;
 * the app only uses it to stop people asking for something that will fail.
 */
export const MAX_GROUP_MEMBERS = 100

/** The creator takes one seat, so a new group can invite one fewer friend. */
export const MAX_GROUP_INVITEES = MAX_GROUP_MEMBERS - 1

export const isGroupFull = (memberCount: number): boolean => memberCount >= MAX_GROUP_MEMBERS

export const groupFullMessage = `A group can have at most ${MAX_GROUP_MEMBERS} members.`

/** Shows the server's own reason for a refused group change (4xx) instead of the HTTP status line. */
export const getGroupErrorMessage = (error: unknown, fallback = 'Please try again.'): string => {
  if (isAxiosError(error)) {
    const status = error.response?.status ?? 0
    const data: unknown = error.response?.data
    const message =
      data && typeof data === 'object' && 'message' in data
        ? (data as { message?: unknown }).message
        : undefined
    if (status >= 400 && status < 500) {
      if (typeof message === 'string' && message.trim()) return message
      if (Array.isArray(message) && typeof message[0] === 'string' && message[0].trim()) {
        return message[0]
      }
    }
    return fallback
  }
  return error instanceof Error && error.message ? error.message : fallback
}
