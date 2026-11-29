import { useQueryClient, type InfiniteData } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { useCallback, useEffect, useMemo } from 'react'

import { queryKeys } from '../../constants/queryKeys'
import { findReferencedReelMessage } from '../../lib/ai/botReelReference'
import { createTypingEmitter } from '../../lib/typingPresence'
import { useChatStore } from '../../stores/chatStore'
import { useChatMediaUploads } from '../useChatMediaUploads'
import { useRecallMessage } from '../useMessageActions'
import { useSendMessage } from '../useMessages'

import type { MessageInputHandle } from '../../components/chat/MessageInput'
import type { Message } from '../../types/conversation.types'
import type { ImagePickerAsset } from 'expo-image-picker'
import type { RefObject } from 'react'
import type { Socket } from 'socket.io-client'

export type ConversationComposerTimelineActions = {
  cancelOwnSendBottomFollow: () => void
  prepareOwnSendBottomFollow: () => void
  registerPendingOwnMediaBatchScrollTransaction: (batch: {
    batchId: string
    clientMessageIds: string[]
  }) => void
  resetTimestampRevealForReply: () => void
}

type UseConversationComposerRuntimeInput = {
  conversationId: string
  messageInputRef: RefObject<MessageInputHandle | null>
  socket: Socket | null
  timelineActionsRef: RefObject<ConversationComposerTimelineActions | null>
}

const requireTimelineActions = (
  timelineActionsRef: RefObject<ConversationComposerTimelineActions | null>,
) => {
  const timeline = timelineActionsRef.current

  if (!timeline) {
    throw new Error('Conversation timeline actions must be published before composer events')
  }

  return timeline
}

export const useConversationComposerRuntime = ({
  conversationId,
  messageInputRef,
  socket,
  timelineActionsRef,
}: UseConversationComposerRuntimeInput) => {
  // The reply target lives in a global store, so only honour it while it
  // belongs to this conversation; otherwise a reply picked in another chat
  // would leak into this composer.
  const replyToMessage = useChatStore((state) =>
    state.replyToMessage?.conversationId === conversationId ? state.replyToMessage : null,
  )
  const setReplyToMessage = useChatStore((state) => state.setReplyToMessage)
  const queryClient = useQueryClient()
  const { mutate: sendMessage } = useSendMessage(conversationId)
  const { enqueueMediaAssets } = useChatMediaUploads(conversationId)
  const { mutate: recallMessage } = useRecallMessage(conversationId)
  const typingEmitter = useMemo(
    () =>
      createTypingEmitter({
        emitStart: () => socket?.emit('typing_start', conversationId),
        emitStop: () => socket?.emit('typing_stop', conversationId),
      }),
    [conversationId, socket],
  )

  useEffect(() => {
    return () => {
      // Drop any pending reply when leaving this conversation.
      if (useChatStore.getState().replyToMessage?.conversationId === conversationId) {
        useChatStore.getState().setReplyToMessage(null)
      }
    }
  }, [conversationId])

  useEffect(() => {
    return () => {
      typingEmitter.dispose()
      if (socket?.connected) socket.emit('typing_stop', conversationId)
    }
  }, [conversationId, socket, typingEmitter])

  const handleSendMedia = useCallback(
    async (assets: ImagePickerAsset[], options?: { caption?: string }) => {
      const timeline = requireTimelineActions(timelineActionsRef)
      const {
        cancelOwnSendBottomFollow,
        prepareOwnSendBottomFollow,
        registerPendingOwnMediaBatchScrollTransaction,
      } = timeline

      prepareOwnSendBottomFollow()

      const queuedMediaBatch = await enqueueMediaAssets(assets, {
        ...(options?.caption ? { caption: options.caption } : {}),
        onWillCommitBatch: registerPendingOwnMediaBatchScrollTransaction,
      })

      if (!queuedMediaBatch) {
        cancelOwnSendBottomFollow()
      }
    },
    [enqueueMediaAssets, timelineActionsRef],
  )

  const handleTyping = useCallback(
    (text: string) => {
      if (!socket?.connected) return
      typingEmitter.onInput(text)
    },
    [socket, typingEmitter],
  )

  const handleReply = useCallback(
    (message: Message) => {
      setReplyToMessage(message)
      const resetTimestampRevealForReply = timelineActionsRef.current?.resetTimestampRevealForReply
      resetTimestampRevealForReply?.()

      requestAnimationFrame(() => {
        messageInputRef.current?.focus()
      })
    },
    [messageInputRef, setReplyToMessage, timelineActionsRef],
  )

  const handleCancelReply = useCallback(() => {
    setReplyToMessage(null)
  }, [setReplyToMessage])

  const handleSendText = useCallback(
    (text: string, replyTo?: Message | null) => {
      const timeline = requireTimelineActions(timelineActionsRef)
      const { prepareOwnSendBottomFollow } = timeline

      prepareOwnSendBottomFollow()

      const target =
        replyTo ??
        (useChatStore.getState().botConversationIds.has(conversationId)
          ? findReferencedReelMessage(
              text,
              queryClient
                .getQueryData<InfiniteData<Message[]>>(
                  queryKeys.conversations.messages(conversationId),
                )
                ?.pages.flat() ?? [],
            )
          : undefined)

      sendMessage({
        content: text,
        ...(target?.id ? { replyToId: target.id } : {}),
        ...(target ? { replyToMessage: target } : {}),
      })

      typingEmitter.stop()
    },
    [conversationId, queryClient, sendMessage, timelineActionsRef, typingEmitter],
  )

  const handleSendSuggestedQuery = useCallback(
    (query: string) => {
      handleSendText(query)
    },
    [handleSendText],
  )

  const handleRecall = useCallback(
    (messageId: string) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
      recallMessage(messageId)
    },
    [recallMessage],
  )

  return {
    handleCancelReply,
    handleRecall,
    handleReply,
    handleSendMedia,
    handleSendSuggestedQuery,
    handleSendText,
    handleTyping,
    replyToMessage,
  }
}
