import { useMutation, useQueryClient } from '@tanstack/react-query'

import { conversationApi } from '../api/conversation.api'
import { queryKeys } from '../constants/queryKeys'
import { hasAiDataConsent } from '../lib/ai/aiDataConsent'
import { createClientMessageId } from '../lib/clientMessageId'
import { useAuthStore } from '../stores/authStore'
import { useChatStore } from '../stores/chatStore'

import { requestAiDataConsent } from './useAiDataConsentGate'
import { useResolveBotConversation } from './useBotChat'
import { useConversationNavigation } from './useConversationNavigation'
import { ensureConversationInCache } from './useConversations'
import { useShareReel } from './useReels'

import type { Reel } from '../types/reel.types'

type AskBotAboutReelVariables = { reel: Reel; question: string }

/**
 * Shares a reel with the bot and sends a question about it, then opens the bot chat.
 * The reel goes first so the bot's answer is grounded in it; sharing alone does not start a bot turn.
 */
export function useAskBotAboutReel() {
  const queryClient = useQueryClient()
  const resolveBotConversation = useResolveBotConversation()
  const shareReel = useShareReel()
  const { markAsBotConversation } = useChatStore()
  const { openConversation } = useConversationNavigation()

  return useMutation({
    mutationFn: async ({ reel, question }: AskBotAboutReelVariables) => {
      // The chat screen asks too, but by then this question would already be with the provider.
      const userId = useAuthStore.getState().user?.id
      if (!userId) throw new Error('Sign in to ask Velora AI.')
      if (!(await hasAiDataConsent(userId)) && !(await requestAiDataConsent(userId))) return null

      const { conversationId, shouldRefreshConversations } = await resolveBotConversation()
      const share = await shareReel.mutateAsync({ id: reel.id, data: { conversationId }, reel })
      await conversationApi.sendMessage(conversationId, {
        clientMessageId: createClientMessageId(),
        content: question,
        type: 'text',
        // Without a reply target the bot searches every reel ever shared in this chat.
        ...(share.messageId ? { replyToId: share.messageId } : {}),
      })
      return { conversationId, shouldRefreshConversations }
    },
    onSuccess: async (result) => {
      if (!result) return
      const { conversationId, shouldRefreshConversations } = result
      markAsBotConversation(conversationId)
      if (shouldRefreshConversations) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.all })
      }
      // The question went over REST; refetch so it shows even if the socket event was missed.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.conversations.messages(conversationId),
      })
      await ensureConversationInCache(queryClient, conversationId)
      openConversation(conversationId)
    },
  })
}
