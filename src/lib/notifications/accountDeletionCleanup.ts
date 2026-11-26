import { moderationApi } from '../../api/moderation.api'
import { deactivatePushToken, deactivateVoipPushToken } from '../../api/notification.api'
import { authTokenSession } from '../auth/tokenSession'

import {
  clearPendingLogoutPushTokenCleanup,
  preparePushTokenForLogoutCleanup,
} from './pushTokenLifecycle'

/**
 * Account deletion. Logging out first would revoke the session that the
 * deletion request needs, so this device's push tokens are deactivated while
 * the session is still valid, the account is deleted (which ends every
 * session on the server), and only then is the local session cleared.
 */
export const performAccountDeletionCleanup = async () => {
  const generation = authTokenSession.getGeneration()
  const cleanup = await preparePushTokenForLogoutCleanup()

  await Promise.allSettled([
    cleanup.fcmToken
      ? deactivatePushToken({
          token: cleanup.fcmToken,
          ...(cleanup.deviceId ? { deviceId: cleanup.deviceId } : {}),
          ...(cleanup.fcmLifecycleVersion ? { lifecycleVersion: cleanup.fcmLifecycleVersion } : {}),
        })
      : Promise.resolve(),
    cleanup.voipToken
      ? deactivateVoipPushToken({
          token: cleanup.voipToken,
          ...(cleanup.deviceId ? { deviceId: cleanup.deviceId } : {}),
          ...(cleanup.voipLifecycleVersion
            ? { lifecycleVersion: cleanup.voipLifecycleVersion }
            : {}),
        })
      : Promise.resolve(),
  ])

  try {
    await moderationApi.deleteOwnAccount()
  } catch (error) {
    if (__DEV__) console.warn('[Account deletion] request failed', error)
    return { ok: false, cleanup }
  }

  try {
    await authTokenSession.clear(generation)
  } catch (error) {
    if (__DEV__) console.warn('[Account deletion] failed to clear the local session', error)
  }
  if (cleanup.fcmToken || cleanup.voipToken) {
    await clearPendingLogoutPushTokenCleanup()
  }
  return { ok: true, cleanup }
}
