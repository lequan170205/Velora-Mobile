import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { BackHandler, type NativeEventSubscription } from 'react-native'

/**
 * Android Back does not reach `BottomSheetModal`, so without this it leaves the screen under an
 * open sheet. Pass the returned handler to the sheet's `onChange`.
 */
export function useCloseSheetOnBack(
  sheetRef: RefObject<{ dismiss: () => void } | null>,
  canClose = true,
) {
  const subscriptionRef = useRef<NativeEventSubscription | null>(null)
  const canCloseRef = useRef(canClose)
  canCloseRef.current = canClose

  const stopListening = useCallback(() => {
    subscriptionRef.current?.remove()
    subscriptionRef.current = null
  }, [])

  useEffect(() => stopListening, [stopListening])

  return useCallback(
    (index: number) => {
      if (index < 0) {
        stopListening()
        return
      }
      subscriptionRef.current ??= BackHandler.addEventListener('hardwareBackPress', () => {
        if (canCloseRef.current) sheetRef.current?.dismiss()
        return true
      })
    },
    [sheetRef, stopListening],
  )
}
