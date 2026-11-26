import { MaterialIcons } from '@expo/vector-icons'
import React from 'react'
import { Text, View } from 'react-native'

import { shadows } from '../../constants/theme'
import { useThemeColors } from '../../hooks/useThemeColors'
import {
  describeCallLogForViewer,
  getCallLogViewerParticipant,
} from '../../lib/call/callHistoryPresentation'
import { SafeTouchableOpacity } from '../common/SafeTouchableOpacity'

import { renderMessageReceiptContent } from './MessageBubbleImpl'

import type { ThemeColors } from '../../constants/theme'
import type { ChatParticipant, Message } from '../../types/conversation.types'

const MAX_VISIBLE_RECEIPTS = 3
const NO_RECEIPTS: ChatParticipant[] = []
const getTones = (colors: ThemeColors) => ({
  missed: {
    background: colors.surface.error,
    border: colors.border.error,
    icon: colors.status.error,
  },
  connected: {
    background: colors.brand.soft,
    border: colors.border.warm,
    icon: colors.brand.primary,
  },
  quiet: {
    background: colors.surface.muted,
    border: colors.border.default,
    icon: colors.text.secondary,
  },
})

type CallLogRowProps = {
  message: Message
  currentUserId: string | null
  /** A call is a message: it carries the same Sent / Seen marker when it is the newest one. */
  primaryStatusLabel?: string | null
  readReceiptParticipants?: ChatParticipant[]
  timeLabel?: string
  /** Offered for 1-1 calls only; group calls start from the header. */
  onCallBack?: (callType: 'VOICE' | 'VIDEO') => void
}

/** A finished call as a card, centred like group system rows. Only the call button reacts. */
export function CallLogRow({
  message,
  currentUserId,
  primaryStatusLabel = null,
  readReceiptParticipants = NO_RECEIPTS,
  timeLabel,
  onCallBack,
}: CallLogRowProps) {
  const colors = useThemeColors()
  const callLog = message.metadata?.callLog
  const visibleReceiptParticipants = readReceiptParticipants.slice(0, MAX_VISIBLE_RECEIPTS)
  const receipts = renderMessageReceiptContent({
    primaryStatusLabel,
    readReceiptParticipants,
    visibleReceiptParticipants,
    hiddenReceiptCount: readReceiptParticipants.length - visibleReceiptParticipants.length,
  })

  if (!callLog) {
    return (
      <View className="items-center px-8 py-2.5">
        <View className="max-w-[88%] rounded-full bg-surface-input px-3.5 py-2">
          <Text className="font-sans text-center text-xs2 leading-4 text-text-secondary">
            {message.content}
          </Text>
        </View>
        {receipts ? <View className="-mx-4 mt-1 self-stretch">{receipts}</View> : null}
      </View>
    )
  }

  const presentation = describeCallLogForViewer(callLog, currentUserId)
  const isVideo = callLog.callType === 'VIDEO'
  // Missed is the only alarm; a call that connected is warm; one that did not is quiet.
  const connected = presentation.icon === 'call-made' || presentation.icon === 'call-received'
  const tones = getTones(colors)
  const tone = presentation.isMissed ? tones.missed : connected ? tones.connected : tones.quiet
  const subtitle = [presentation.detail, timeLabel].filter(Boolean).join(' · ')
  const canCallBack = Boolean(onCallBack) && !callLog.isGroupCall
  const isCallee = getCallLogViewerParticipant(callLog, currentUserId)?.role === 'CALLEE'
  const actionLabel = `${isVideo ? 'Video ' : ''}${isCallee ? 'call back' : 'call again'}`
  const callBack = () => onCallBack?.(callLog.callType)
  // Only a call the viewer missed gets the large button: a run of other calls stays compact.
  const hasMainAction = canCallBack && presentation.isMissed
  const hasSideAction = canCallBack && !presentation.isMissed

  return (
    <View className="items-center px-8 py-1.5">
      <View
        className="w-[280px] max-w-full rounded-[22px] border bg-bg-primary p-2.5"
        style={[shadows.sm, { borderColor: tone.border }]}
      >
        <View className="flex-row items-center">
          <View
            className="min-w-0 flex-1 flex-row items-center"
            accessible
            accessibilityLabel={[presentation.title, subtitle].filter(Boolean).join(', ')}
          >
            <View
              className="h-10 w-10 items-center justify-center rounded-[15px]"
              style={{ backgroundColor: tone.background }}
            >
              <MaterialIcons
                name={
                  presentation.isMissed
                    ? isVideo
                      ? 'missed-video-call'
                      : 'phone-missed'
                    : presentation.icon
                }
                size={21}
                color={tone.icon}
              />
            </View>
            <View className="ml-3 min-w-0 flex-1">
              <Text
                className={`font-sans text-base2 font-semibold ${
                  presentation.isMissed ? 'text-status-error-text' : 'text-text-primary'
                }`}
                numberOfLines={2}
              >
                {presentation.title}
              </Text>
              {subtitle ? (
                <Text
                  className="font-sans text-xs2 leading-4 text-text-secondary"
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>
          </View>
          {hasSideAction ? (
            <SafeTouchableOpacity
              className="ml-2 h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-surface-accent"
              onPress={callBack}
              activeOpacity={0.75}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={actionLabel}
            >
              <MaterialIcons
                name={isVideo ? 'videocam' : 'call'}
                size={19}
                color={colors.brand.primary}
              />
            </SafeTouchableOpacity>
          ) : null}
        </View>
        {hasMainAction ? (
          <SafeTouchableOpacity
            className="mt-2.5 h-9 flex-row items-center justify-center overflow-hidden rounded-full bg-brand"
            onPress={callBack}
            activeOpacity={0.8}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
          >
            <MaterialIcons
              name={isVideo ? 'videocam' : 'call'}
              size={16}
              color={colors.text.inverse}
            />
            <Text className="ml-1.5 font-sans text-sm2 font-semibold text-white">Call back</Text>
          </SafeTouchableOpacity>
        ) : null}
      </View>
      {receipts ? <View className="-mx-4 mt-1 self-stretch">{receipts}</View> : null}
    </View>
  )
}
