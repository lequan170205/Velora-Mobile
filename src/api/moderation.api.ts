import { apiClient } from './client'

export type ReportTargetType = 'user' | 'message' | 'reel' | 'comment'
export type ReportReason =
  | 'spam'
  | 'harassment'
  | 'hate'
  | 'sexual'
  | 'violence'
  | 'self_harm'
  | 'illegal'
  | 'impersonation'
  | 'other'

export interface ReportContentInput {
  targetType: ReportTargetType
  targetId: string
  targetUserId?: string
  conversationId?: string
  reason: ReportReason
  details?: string
}

export const moderationApi = {
  report: async (input: ReportContentInput) => {
    await apiClient.post('/reports', input)
  },
  deleteOwnAccount: async () => {
    await apiClient.delete('/users/me')
  },
}
