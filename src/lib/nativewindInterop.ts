import { BottomSheetScrollView, BottomSheetView } from '@gorhom/bottom-sheet'
import { BlurView } from 'expo-blur'
import { LinearGradient } from 'expo-linear-gradient'
import { cssInterop } from 'nativewind'

// NativeWind only maps `className` for React Native's own components. Without this, classes on
// these are silently dropped and the screen lays out with no size, spacing or corners.
cssInterop(LinearGradient, { className: 'style' })
cssInterop(BlurView, { className: 'style' })
cssInterop(BottomSheetView, { className: 'style' })
cssInterop(BottomSheetScrollView, {
  className: 'style',
  contentContainerClassName: 'contentContainerStyle',
})
