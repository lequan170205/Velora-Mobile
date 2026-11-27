import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { Alert } from 'react-native'

import { conversationApi } from '../api/conversation.api'

import { useConversationNavigation } from './useConversationNavigation'
import { ensureConversationInCache, getConversationsQueryOptions } from './useConversations'

/** Creates (or reuses, server-side) the direct conversation with a user and opens it. */
export function useStartDirectChat() {
  const queryClient = useQueryClient()
  const { openConversation, runConversationEntry } = useConversationNavigation()
  const [pendingUserId, setPendingUserId] = useState<string | null>(null)

  const startDirectChat = useCallback(
    (userId: string) => {
      void runConversationEntry(`message:${userId}`, async () => {
        setPendingUserId(userId)

        try {
          const conversation = await conversationApi.create({
            participantIds: [userId],
            type: 'DIRECT',
          })
          const conversationsQueryOptions = getConversationsQueryOptions()

          try {
            await queryClient.fetchQuery({ ...conversationsQueryOptions, staleTime: 0 })
          } catch (error) {
            console.warn('[Inbox] Failed to refresh conversations cache', error)
            void queryClient.invalidateQueries({ queryKey: conversationsQueryOptions.queryKey })
          }

          await ensureConversationInCache(queryClient, conversation.id)
          openConversation(conversation.id)
        } catch (error) {
          console.warn('[Inbox] Failed to open a direct conversation', error)
          Alert.alert('Could not open the conversation', 'Check your connection and try again.')
        } finally {
          setPendingUserId(null)
        }
      })
    },
    [openConversation, queryClient, runConversationEntry],
  )

  return { startDirectChat, pendingUserId }
}
