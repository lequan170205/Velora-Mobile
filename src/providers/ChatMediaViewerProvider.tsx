import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { measure } from 'react-native-reanimated'
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets'

import {
  ChatMediaViewer,
  type ChatMediaGalleryItem,
  type ChatMediaViewerOpenPayload,
  type ChatMediaViewerPresentationPayload,
  type MediaSourceFrame,
} from '../components/chat/ChatMediaViewer'
import { runAfterKeyboardCloses } from '../lib/runAfterKeyboardCloses'
import { useRecalledMessageStore } from '../stores/recalledMessageStore'

interface OpenChatMediaViewerOptions {
  autoplayVideo: boolean
  /** Names the screen that opened the viewer, so only it may replace the items later. */
  ownerKey?: string
  /** Called when the viewer gets close to the oldest item it has, so more can be loaded. */
  onReachOldest?: () => void
  conversationTitle?: string
  items: ChatMediaGalleryItem[]
  messageId: string
  onSave?: (item: ChatMediaGalleryItem) => Promise<void> | void
  sourceRef?: ChatMediaViewerOpenPayload['sourceRef']
}

interface ChatMediaViewerContextValue {
  closeViewer: () => void
  /** Swaps the items of an open viewer (older media arrived); a no-op for another owner. */
  replaceViewerItems: (ownerKey: string, items: ChatMediaGalleryItem[]) => void
  openViewer: (options: OpenChatMediaViewerOptions) => void
}

interface ViewerSession {
  conversationTitle?: string
  onReachOldest?: () => void
  ownerKey?: string
  items: ChatMediaGalleryItem[]
  onSave?: (item: ChatMediaGalleryItem) => Promise<void> | void
  payload: ChatMediaViewerPresentationPayload
}

const ChatMediaViewerContext = createContext<ChatMediaViewerContextValue | null>(null)

export function ChatMediaViewerProvider({ children }: { children: React.ReactNode }) {
  const openRequestIdRef = useRef(0)
  const [savingMessageId, setSavingMessageId] = useState<string | null>(null)
  const [session, setSession] = useState<ViewerSession | null>(null)
  const recalledMessageIds = useRecalledMessageStore((state) => state.recalledMessageIds)

  // A message recalled while its media is open must disappear from the viewer at once.
  const liveSession = useMemo<ViewerSession | null>(() => {
    if (!session) return null

    const isRecalled = (item: ChatMediaGalleryItem) =>
      recalledMessageIds.has(item.message.id) ||
      item.message.isRecalled === true ||
      item.message.is_recalled === true
    const items = session.items.filter((item) => !isRecalled(item))
    if (!items.length) return null
    if (items.length === session.items.length) return session

    let { payload } = session
    if (!items.some((item) => item.id === payload.messageId)) {
      // The item that was opened is gone: carry on from its nearest surviving neighbour.
      const openedIndex = session.items.findIndex((item) => item.id === payload.messageId)
      const neighbour =
        session.items.slice(Math.max(openedIndex, 0)).find((item) => !isRecalled(item)) ??
        items[items.length - 1]
      payload = { autoplayVideo: false, messageId: neighbour?.id ?? payload.messageId }
    }

    return { ...session, items, payload }
  }, [recalledMessageIds, session])

  useEffect(() => {
    if (session && !liveSession) {
      setSession(null)
    }
  }, [liveSession, session])

  const closeViewer = useCallback(() => {
    openRequestIdRef.current += 1
    setSavingMessageId(null)
    setSession(null)
  }, [])

  const openViewer = useCallback((options: OpenChatMediaViewerOptions) => {
    if (!options.items.length) {
      return
    }

    const sourceItemIndex = options.items.findIndex((item) => item.id === options.messageId)
    if (sourceItemIndex < 0) {
      return
    }

    openRequestIdRef.current += 1
    const openRequestId = openRequestIdRef.current
    const presentViewer = (sourceFrame: MediaSourceFrame | null) => {
      if (openRequestIdRef.current !== openRequestId) {
        return
      }

      const payload: ChatMediaViewerPresentationPayload = {
        autoplayVideo: options.autoplayVideo,
        messageId: options.messageId,
        ...(sourceFrame ? { sourceFrame } : {}),
      }

      setSavingMessageId(null)
      setSession({
        items: options.items,
        payload,
        ...(options.ownerKey ? { ownerKey: options.ownerKey } : {}),
        ...(options.onReachOldest ? { onReachOldest: options.onReachOldest } : {}),
        ...(options.conversationTitle ? { conversationTitle: options.conversationTitle } : {}),
        ...(options.onSave ? { onSave: options.onSave } : {}),
      })
    }

    // The thumbnail is measured only once the keyboard has gone: the chat moves as it closes.
    runAfterKeyboardCloses(() => {
      if (!options.sourceRef) {
        presentViewer(null)
        return
      }

      scheduleOnUI((sourceRef) => {
        'worklet'
        const measured = measure(sourceRef)
        scheduleOnRN(
          presentViewer,
          measured
            ? {
                height: measured.height,
                width: measured.width,
                x: measured.pageX,
                y: measured.pageY,
              }
            : null,
        )
      }, options.sourceRef)
    })
  }, [])

  const replaceViewerItems = useCallback((ownerKey: string, items: ChatMediaGalleryItem[]) => {
    setSession((current) =>
      current && current.ownerKey === ownerKey && items.length ? { ...current, items } : current,
    )
  }, [])

  const handleSave = useCallback(
    async (item: ChatMediaGalleryItem) => {
      const onSave = session?.onSave
      if (!onSave) {
        return
      }

      setSavingMessageId(item.id)
      try {
        await onSave(item)
      } finally {
        setSavingMessageId((current) => (current === item.id ? null : current))
      }
    },
    [session?.onSave],
  )

  const value = useMemo<ChatMediaViewerContextValue>(
    () => ({
      closeViewer,
      openViewer,
      replaceViewerItems,
    }),
    [closeViewer, openViewer, replaceViewerItems],
  )

  return (
    <ChatMediaViewerContext.Provider value={value}>
      {children}
      <ChatMediaViewer
        initialPayload={liveSession?.payload ?? null}
        items={liveSession?.items ?? []}
        onRequestClose={closeViewer}
        savingMessageId={savingMessageId}
        {...(liveSession?.onReachOldest ? { onReachOldest: liveSession.onReachOldest } : {})}
        {...(session?.conversationTitle ? { conversationTitle: session.conversationTitle } : {})}
        {...(session?.onSave ? { onSave: handleSave } : {})}
      />
    </ChatMediaViewerContext.Provider>
  )
}

export const useChatMediaViewer = () => {
  const context = useContext(ChatMediaViewerContext)
  if (!context) {
    throw new Error('useChatMediaViewer must be used within a ChatMediaViewerProvider')
  }

  return context
}
