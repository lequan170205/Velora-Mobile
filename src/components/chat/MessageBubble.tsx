import React, { useCallback, useMemo, useRef, useState } from 'react'

import type { BottomSheetModal } from '@gorhom/bottom-sheet'

import { useRemoveReaction } from '../../hooks/useMessageActions'
import { describeGroupActivity } from '../../lib/groupActivity'
import { getMessageBubbleRecyclingKey } from '../../lib/messageBubbleRecycling'
import { getPersonName } from '../../lib/personName'

import { CallLogRow } from './CallLogRow'
import { GroupActivityRow } from './GroupActivityRow'
import {
  MessageBubble as MemoizedMessageBubble,
  type MessageBubbleContextMenuPayload,
} from './MessageBubbleImpl'
import { ReactionDetailsSheet } from './ReactionDetailsSheet'

export { VALID_EMOJIS } from './MessageBubbleImpl'
export type { MessageBubbleContextMenuPayload }

type MessageBubbleProps = React.ComponentProps<typeof MemoizedMessageBubble> & {
  /** Viewer id, used to word call rows from their side. */
  currentUserId?: string | null
  onCallBack?: (callType: 'VOICE' | 'VIDEO') => void
}

const MAX_VISIBLE_REACTION_EMOJIS = 3

const getGroupActivityPresentation = (
  props: Pick<MessageBubbleProps, 'message' | 'senderInfo'>,
  viewerId: string | null,
) => {
  const activity = props.message.metadata?.groupActivity
  if (!activity) return null

  return describeGroupActivity(activity, {
    viewerId,
    actorFallbackName: getPersonName(props.senderInfo),
  })
}

const getReactionDisplayMessage = (message: MessageBubbleProps['message']) => {
  const reactionEntries = Object.entries(message.reactions ?? {}).filter(([, reaction]) =>
    Boolean(reaction?.emoji),
  )

  if (reactionEntries.length === 0) return message

  const counts = new Map<string, { count: number; latestAt: number }>()

  for (const [, reaction] of reactionEntries) {
    const timestamp = Date.parse(reaction.createdAt)
    const current = counts.get(reaction.emoji)

    counts.set(reaction.emoji, {
      count: (current?.count ?? 0) + 1,
      latestAt: Math.max(current?.latestAt ?? 0, Number.isFinite(timestamp) ? timestamp : 0),
    })
  }

  const groupedEmoji = Array.from(counts.entries())
    .map(([emoji, summary]) => ({ emoji, ...summary }))
    .sort(
      (left, right) =>
        right.count - left.count ||
        right.latestAt - left.latestAt ||
        left.emoji.localeCompare(right.emoji),
    )
    .slice(0, MAX_VISIBLE_REACTION_EMOJIS)
    .map(({ emoji }) => emoji)
    .join(' ')

  const groupedReactions = Object.fromEntries(
    reactionEntries.map(([userId, reaction]) => [
      userId,
      {
        ...reaction,
        emoji: groupedEmoji,
      },
    ]),
  )

  return {
    ...message,
    reactions: groupedReactions,
  }
}

/**
 * Mounted only while the reaction details are open, so the removal mutation is
 * not subscribed once per visible bubble. It mutates the original message by
 * id; the grouped display copy is never written back.
 */
function OwnReactionAwareDetailsSheet({
  conversationId,
  ...props
}: Omit<React.ComponentProps<typeof ReactionDetailsSheet>, 'onRemoveOwnReaction'> & {
  conversationId: string
}) {
  const { mutateAsync: removeReaction } = useRemoveReaction()
  const { messageId } = props
  const handleRemoveOwnReaction = useCallback(
    () =>
      removeReaction({ messageId, conversationId }).then(
        () => true,
        () => false,
      ),
    [conversationId, messageId, removeReaction],
  )

  return <ReactionDetailsSheet {...props} onRemoveOwnReaction={handleRemoveOwnReaction} />
}

export function MessageBubble({ currentUserId, onCallBack, ...props }: MessageBubbleProps) {
  const { message, onOpenContextMenu, onReactionPress } = props
  const reactionDetailsSheetRef = useRef<BottomSheetModal>(null)
  const [isReactionDetailsOpen, setIsReactionDetailsOpen] = useState(false)
  const reactionSignature = useMemo(
    () =>
      Object.entries(message.reactions ?? {})
        .sort(([leftUserId], [rightUserId]) => leftUserId.localeCompare(rightUserId))
        .map(([userId, reaction]) => `${userId}:${reaction.emoji}:${reaction.createdAt}`)
        .join('|'),
    [message.reactions],
  )
  const reactionDisplayMessage = useMemo(() => getReactionDisplayMessage(message), [message])

  const handleReactionPress = useCallback(
    (emoji: string) => {
      onReactionPress?.(emoji)
      setIsReactionDetailsOpen(true)
    },
    [onReactionPress],
  )

  const handleOpenContextMenu = useCallback(
    (payload: MessageBubbleContextMenuPayload) => {
      props.onOpenContextMenu?.({
        ...payload,
        message: props.message,
      })
    },
    [props],
  )

  const handleReactionDetailsDismiss = useCallback(() => {
    setIsReactionDetailsOpen(false)
  }, [])

  if (message.metadata?.kind === 'call_log') {
    return (
      <CallLogRow
        message={message}
        currentUserId={currentUserId ?? null}
        primaryStatusLabel={props.primaryStatusLabel}
        readReceiptParticipants={props.readReceiptParticipants}
        {...(props.timeLabel ? { timeLabel: props.timeLabel } : {})}
        {...(onCallBack ? { onCallBack } : {})}
      />
    )
  }

  if (message.metadata?.kind === 'group_system_activity') {
    return (
      <GroupActivityRow
        activity={getGroupActivityPresentation(props, currentUserId ?? null)}
        fallbackText={message.content}
      />
    )
  }

  return (
    <>
      <MemoizedMessageBubble
        key={getMessageBubbleRecyclingKey(message.metadata?.citations)}
        {...props}
        message={reactionDisplayMessage}
        onReactionPress={handleReactionPress}
        {...(onOpenContextMenu ? { onOpenContextMenu: handleOpenContextMenu } : {})}
      />
      {isReactionDetailsOpen ? (
        <OwnReactionAwareDetailsSheet
          sheetRef={reactionDetailsSheetRef}
          messageId={message.id}
          conversationId={props.conversationId || message.conversationId}
          reactionSignature={reactionSignature}
          onDismiss={handleReactionDetailsDismiss}
        />
      ) : null}
    </>
  )
}
