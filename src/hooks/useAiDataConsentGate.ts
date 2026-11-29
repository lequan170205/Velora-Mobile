import { useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'

import { openLegalPage, PRIVACY_POLICY_URL } from '../constants/legal'
import { AI_PROVIDER_NAME, grantAiDataConsent, hasAiDataConsent } from '../lib/ai/aiDataConsent'

type ConsentState = 'not-needed' | 'checking' | 'granted' | 'declined'

/** Shows the consent dialog and resolves with the user's choice. */
export function requestAiDataConsent(userId: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ask = () => {
      Alert.alert(
        'Velora AI uses a third-party service',
        `Messages and photos you send to Velora AI are shared with ${AI_PROVIDER_NAME}, an AI provider, to generate replies. Your other chats are not shared. Do you agree?`,
        [
          { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
          {
            text: 'Privacy policy',
            onPress: () => {
              openLegalPage(PRIVACY_POLICY_URL)
              setTimeout(ask, 600)
            },
          },
          {
            text: 'Agree',
            onPress: () => {
              void grantAiDataConsent(userId).finally(() => resolve(true))
            },
          },
        ],
        { cancelable: false },
      )
    }
    ask()
  })
}

/**
 * Before the first message to Velora AI, say that messages go to a
 * third-party AI provider and ask. Declining leaves the chat; nothing is
 * sent until the user agrees.
 */
export function useAiDataConsentGate({
  enabled,
  userId,
  onDeclined,
}: {
  enabled: boolean
  userId: string | null | undefined
  onDeclined: () => void
}) {
  const [state, setState] = useState<ConsentState>(enabled ? 'checking' : 'not-needed')
  const onDeclinedRef = useRef(onDeclined)
  onDeclinedRef.current = onDeclined

  useEffect(() => {
    if (!enabled || !userId) {
      setState('not-needed')
      return
    }

    let active = true
    setState('checking')

    void hasAiDataConsent(userId).then((granted) => {
      if (!active) return
      if (granted) {
        setState('granted')
        return
      }
      void requestAiDataConsent(userId).then((agreed) => {
        if (!active) return
        setState(agreed ? 'granted' : 'declined')
        if (!agreed) onDeclinedRef.current()
      })
    })

    return () => {
      active = false
    }
  }, [enabled, userId])

  return { canSend: state === 'not-needed' || state === 'granted', state }
}
