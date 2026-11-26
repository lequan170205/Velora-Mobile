// Wording and look of a group system row, kept free of React so it can be tested.

import type { GroupSystemActivity } from '../types/conversation.types'

export type GroupActivityIcon =
  | 'celebration'
  | 'person-add-alt-1'
  | 'logout'
  | 'person-remove'
  | 'verified-user'
  | 'remove-moderator'
  | 'workspace-premium'
  | 'edit'
  | 'photo-camera'

/** accent: something gained or changed · muted: someone stepped back · danger: removed. */
export type GroupActivityTone = 'accent' | 'muted' | 'danger'

export interface GroupActivityPart {
  text: string
  /** Names and new values are set in bold. */
  strong?: boolean
}

export interface GroupActivityPresentation {
  icon: GroupActivityIcon
  tone: GroupActivityTone
  parts: GroupActivityPart[]
}

/** Returns null for activity types this app version does not know. */
export function describeGroupActivity(
  activity: GroupSystemActivity,
  {
    viewerId,
    actorFallbackName,
  }: { viewerId?: string | null; actorFallbackName?: string | null } = {},
): GroupActivityPresentation | null {
  const isViewer = (userId?: string) => Boolean(viewerId) && userId === viewerId

  const actor: GroupActivityPart = {
    text: isViewer(activity.actorUserId)
      ? 'You'
      : activity.actorName?.trim() || actorFallbackName?.trim() || 'A member',
    strong: true,
  }
  const target: GroupActivityPart = {
    text: isViewer(activity.targetUserId) ? 'you' : activity.targetName?.trim() || 'a member',
    strong: true,
  }
  const row = (
    icon: GroupActivityIcon,
    tone: GroupActivityTone,
    ...rest: (string | GroupActivityPart)[]
  ): GroupActivityPresentation => ({
    icon,
    tone,
    parts: [actor, ...rest.map((part) => (typeof part === 'string' ? { text: part } : part))],
  })

  switch (activity.type) {
    case 'GROUP_CREATED':
      return row('celebration', 'accent', ' created the group')
    case 'MEMBER_ADDED':
      return row('person-add-alt-1', 'accent', ' added ', target)
    case 'MEMBER_LEFT':
      return row('logout', 'muted', ' left the group')
    case 'MEMBER_REMOVED':
      return row('person-remove', 'danger', ' removed ', target)
    case 'MEMBER_PROMOTED':
      return row('verified-user', 'accent', ' made ', target, ' an admin')
    case 'MEMBER_DEMOTED':
      return row('remove-moderator', 'muted', ' removed ', target, ' as admin')
    case 'OWNERSHIP_TRANSFERRED':
      return row('workspace-premium', 'accent', ' transferred ownership to ', target)
    case 'GROUP_RENAMED': {
      const name = activity.nextValue?.trim()
      return name
        ? row('edit', 'accent', ' renamed the group to ', { text: name, strong: true })
        : row('edit', 'accent', ' renamed the group')
    }
    case 'GROUP_PICTURE_CHANGED':
      return row(
        'photo-camera',
        'accent',
        activity.nextValue ? ' changed the group photo' : ' removed the group photo',
      )
    default:
      return null
  }
}
