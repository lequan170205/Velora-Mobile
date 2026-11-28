import { BottomSheetModalProvider } from '@gorhom/bottom-sheet'
import { StatusBar } from 'expo-status-bar'
import React from 'react'
import { View } from 'react-native'

import { CaptureStage } from '@/components/reels/create/capture-stage'
import { EditorStage } from '@/components/reels/create/editor-stage'
import { PublishStage } from '@/components/reels/create/publish-stage'
import { ImportOverlay } from '@/components/reels/create/shared-ui'
import { useReelCreator } from '@/hooks/useReelCreator'
import { useIsDarkTheme } from '@/hooks/useThemeColors'

export default function CreateReelScreen() {
  const controller = useReelCreator()
  const isDark = useIsDarkTheme()
  const activeStage =
    controller.stage === 'edit' && controller.selectedAsset ? (
      <EditorStage controller={controller} />
    ) : controller.stage === 'publish' && controller.selectedAsset ? (
      <PublishStage controller={controller} />
    ) : (
      <CaptureStage controller={controller} />
    )

  // This screen is a fullScreenModal: on iOS that is a separate native window above the root, so
  // sheets portaled to the app-level provider (the series picker) opened behind it, invisible.
  // A provider inside the modal renders them in this window.
  return (
    <BottomSheetModalProvider>
      <View className="flex-1 bg-reel-canvas">
        <StatusBar style={controller.stage === 'capture' || isDark ? 'light' : 'dark'} />
        <View className="flex-1">
          {activeStage}
          <ImportOverlay importState={controller.importState} />
        </View>
      </View>
    </BottomSheetModalProvider>
  )
}
