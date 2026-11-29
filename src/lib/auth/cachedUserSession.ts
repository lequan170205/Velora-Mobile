import { deleteValueFor, getValueFor, save } from '../../utils/storage'

import type { UserSession } from '../../types/user.types'

const CACHED_USER_KEY = 'velora.auth.cached-user'

/**
 * The last profile the server confirmed, so a start without a connection can still open the app
 * on its saved feed and reels. Only used while a stored refresh token cannot be checked.
 * Storage failures are ignored: the cost is only the offline start.
 */
export const cachedUserSession = {
  load: async (): Promise<UserSession | null> => {
    try {
      const value = await getValueFor(CACHED_USER_KEY)
      return value ? (JSON.parse(value) as UserSession) : null
    } catch {
      return null
    }
  },
  save: (user: UserSession) => {
    void save(CACHED_USER_KEY, JSON.stringify(user)).catch(() => undefined)
  },
  clear: () => {
    void deleteValueFor(CACHED_USER_KEY).catch(() => undefined)
  },
}
