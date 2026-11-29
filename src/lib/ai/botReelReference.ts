import type { Message } from '../../types/conversation.types'

// One specific reel: "this reel", "that video", "video này", "这个视频". Plurals do not match.
const SINGLE_REEL_REFERENCE =
  /\b(?:this|that)\s+(?:reel|video|clip)\b|(?:reel|video|clip)\s+(?:này|đó)(?!\p{L})|(?:这个|這個|这段|這段)(?:视频|視頻|影片|短片)/iu

/**
 * Velora AI searches every reel ever shared in the chat unless the question replies to one, so an
 * older reel can answer "what is this reel about?". Returns the newest shared reel for a question
 * that points at one reel, to send as its reply target.
 */
export function findReferencedReelMessage(
  text: string,
  messages: readonly Message[],
): Message | undefined {
  if (!SINGLE_REEL_REFERENCE.test(text.normalize('NFC'))) return undefined

  let newest: Message | undefined
  for (const message of messages) {
    if (message.type !== 'reel' || message.isRecalled || !message.media?.reelId) continue
    if (!newest || Date.parse(message.createdAt) > Date.parse(newest.createdAt)) newest = message
  }
  return newest
}
