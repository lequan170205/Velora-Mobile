import { Alert, Platform } from 'react-native'

import { moderationApi } from '../../api/moderation.api'

import type { ReportContentInput, ReportReason } from '../../api/moderation.api'

const REASONS: { reason: ReportReason; label: string }[] = [
  { reason: 'spam', label: 'Spam or scam' },
  { reason: 'harassment', label: 'Harassment or bullying' },
  { reason: 'hate', label: 'Hate speech' },
  { reason: 'sexual', label: 'Sexual content' },
  { reason: 'violence', label: 'Violence or threats' },
  { reason: 'other', label: 'Something else' },
]

// Android alerts show at most three buttons.
const ANDROID_REASONS: { reason: ReportReason; label: string }[] = [
  { reason: 'spam', label: 'Spam' },
  { reason: 'harassment', label: 'Abuse' },
  { reason: 'other', label: 'Inappropriate' },
]

const chooseReason = (title: string): Promise<ReportReason | null> =>
  new Promise((resolve) => {
    // iOS stacks any number of alert buttons; Android shows at most three.
    const choices = Platform.OS === 'ios' ? REASONS : ANDROID_REASONS
    Alert.alert(
      title,
      'Reports are reviewed within 24 hours. The person is not told who reported.',
      [
        ...choices.map((item) => ({ text: item.label, onPress: () => resolve(item.reason) })),
        ...(Platform.OS === 'ios'
          ? [{ text: 'Cancel', style: 'cancel' as const, onPress: () => resolve(null) }]
          : []),
      ],
      { cancelable: true, onDismiss: () => resolve(null) },
    )
  })

/**
 * Report flow shared by messages, profiles and reels (App Review guideline
 * 1.2): pick a reason, send it to the moderators, confirm. Resolves true when
 * a report was sent.
 */
export async function promptReport(
  title: string,
  target: Omit<ReportContentInput, 'reason'>,
): Promise<boolean> {
  const reason = await chooseReason(title)
  if (!reason) return false
  try {
    await moderationApi.report({ ...target, reason })
    Alert.alert('Report sent', 'Thank you. We review reports within 24 hours.')
    return true
  } catch {
    Alert.alert("Couldn't send report", 'Check your connection and try again.')
    return false
  }
}
