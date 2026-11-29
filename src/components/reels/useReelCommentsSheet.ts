import { useCallback, useEffect, useRef, useState } from 'react'
import { useWindowDimensions } from 'react-native'
import {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { getReelCommentsRestingSnap, getReelCommentsStageLayout } from '../../lib/reelCommentsStage'

import {
  COMMENTS_SHEET_MAX_RESTING_SNAP,
  COMMENTS_SHEET_RESTING_SNAP,
  COMMENTS_SHEET_TYPING_SNAP,
  type ReelCommentsSheetHandle,
} from './ReelCommentsSheet'

/**
 * Everything a reel needs to host the comments sheet, kept out of the (already huge) feed item:
 *
 * - `open()` is an imperative command, so a tap always presents the sheet no matter what the
 *   React state says. `isOpen` is only a mirror, reported by the sheet itself through
 *   `onOpenChange`, and is used to suppress competing gestures and chrome while it is up.
 * - `stageStyle` fits the video into the space above the sheet (report its on-screen height
 *   with `setMediaHeight`); `overlayStyle` fades the
 *   reel's own chrome (caption, actions, progress rail). Both follow the sheet's live position.
 *
 * Wire-up: spread `sheetProps` onto <ReelCommentsSheet>, call `open()` from triggers, apply the
 * two styles to the video stage / overlay chrome, and gate other reel gestures on `isOpen`.
 */
export function useReelCommentsSheet({
  height,
  isActive,
  resetKey,
  onOpenChange,
}: {
  height: number
  isActive: boolean
  resetKey: string | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
}) {
  const sheetRef = useRef<ReelCommentsSheetHandle>(null)
  const isOpenRef = useRef(false)
  const [isOpen, setIsOpen] = useState(false)
  const { height: windowHeight } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const position = useSharedValue(windowHeight)
  const active = useSharedValue(0)
  const mediaHeight = useSharedValue(height)
  // The same height as state, because the sheet's snap points are React props.
  const [pictureHeight, setPictureHeight] = useState(height)
  const setMediaHeight = useCallback(
    (value: number) => {
      mediaHeight.value = value
      setPictureHeight(value)
    },
    [mediaHeight],
  )

  const handleOpenChange = useCallback((open: boolean) => {
    isOpenRef.current = open
    setIsOpen(open)
  }, [])
  const open = useCallback(() => sheetRef.current?.present(), [])
  const close = useCallback(() => {
    // Dismissing a sheet that was never presented leaves gorhom's modal in a stale state.
    if (isOpenRef.current) sheetRef.current?.dismiss()
  }, [])

  // A reel that stops being the active one, or a different signed-in user, never keeps it up.
  useEffect(() => {
    if (!isActive) close()
  }, [close, isActive])
  useEffect(() => {
    handleOpenChange(false)
  }, [handleOpenChange, resetKey])

  useEffect(() => {
    active.value = isOpen ? 1 : 0
    if (!isOpen) return
    onOpenChange?.(true)
    return () => onOpenChange?.(false)
  }, [active, isOpen, onOpenChange])

  const restingSnap = getReelCommentsRestingSnap({
    windowHeight,
    mediaHeight: pictureHeight,
    topInset: insets.top,
    minSnap: COMMENTS_SHEET_RESTING_SNAP,
    maxSnap: COMMENTS_SHEET_MAX_RESTING_SNAP,
  })
  const restingTop = windowHeight * (1 - restingSnap)
  const typingTop = windowHeight * (1 - COMMENTS_SHEET_TYPING_SNAP)
  const stageStyle = useAnimatedStyle(() => {
    const progress =
      active.value *
      interpolate(position.value, [windowHeight, restingTop], [0, 1], Extrapolation.CLAMP)
    const { scale, shift } = getReelCommentsStageLayout({
      stageHeight: height,
      mediaHeight: mediaHeight.value,
      sheetTop: restingTop,
      topInset: insets.top,
    })
    // Fade the reel out when the sheet rises past its resting point (keyboard open).
    const opacity = interpolate(
      position.value,
      [typingTop, restingTop],
      [0, 1],
      Extrapolation.CLAMP,
    )

    return {
      borderRadius: (16 / scale) * progress,
      opacity: active.value ? opacity : 1,
      transform: [{ translateY: shift * progress }, { scale: 1 + (scale - 1) * progress }],
    }
  })
  const overlayStyle = useAnimatedStyle(() => {
    const progress =
      active.value *
      interpolate(position.value, [windowHeight, restingTop], [0, 1], Extrapolation.CLAMP)

    return { opacity: 1 - Math.min(1, progress * 1.8) }
  })

  return {
    isOpen,
    open,
    setMediaHeight,
    stageStyle,
    overlayStyle,
    sheetProps: {
      ref: sheetRef,
      animatedPosition: position,
      restingSnap,
      onOpenChange: handleOpenChange,
    },
  }
}
