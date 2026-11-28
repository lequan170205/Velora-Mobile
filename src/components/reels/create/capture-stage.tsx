import { MaterialIcons } from '@expo/vector-icons'
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { durationOptions } from '../../../constants/reel-creator'
import { lightColors, typography } from '../../../constants/theme'
import { useThemeColors } from '../../../hooks/useThemeColors'
import { formatDurationLabel } from '../../../lib/reels'
import { useCallStore } from '../../../stores/callStore'
import { ReelVideo } from '../ReelVideo'

import { GlassIconButton, SegmentedPill } from './shared-ui'

import type { ReelCreatorController } from '../../../hooks/useReelCreator'

type CameraFacing = 'back' | 'front'
type TorchMode = 'off' | 'on'
type CameraRecordingResult = { codec?: string | undefined; uri: string }
type CameraViewHandle = {
  recordAsync: (options?: { maxDuration?: number }) => Promise<CameraRecordingResult | undefined>
  stopRecording: () => void
}

const formatRecordingClock = (elapsedMs: number) => {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
  return `${Math.floor(totalSeconds / 60)}:${(totalSeconds % 60).toString().padStart(2, '0')}`
}

export function CaptureStage({ controller }: { controller: ReelCreatorController }) {
  const colors = useThemeColors()

  const insets = useSafeAreaInsets()
  const { width: windowWidth } = useWindowDimensions()
  const controlScale = Math.max(0.78, Math.min(1, (windowWidth - 40) / 320))
  const sideControlSize = Math.round(74 * controlScale)
  const recordOuterSize = Math.round(104 * controlScale)
  const recordInnerSize = Math.round(82 * controlScale)
  const recordStopSize = Math.round(50 * controlScale)
  const cameraRef = useRef<CameraViewHandle | null>(null)
  const didAskPermissionRef = useRef(false)
  const [cameraPermission, requestCameraPermission] = useCameraPermissions()
  const [microphonePermission, requestMicrophonePermission] = useMicrophonePermissions()
  const [cameraFacing, setCameraFacing] = useState<CameraFacing>('back')
  const [flashMode, setFlashMode] = useState<TorchMode>('off')
  const [isCameraReady, setIsCameraReady] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0)
  const hasSavedDraft = Boolean(controller.availableDraft?.asset)
  const hasCameraAccess = Boolean(cameraPermission?.granted && microphonePermission?.granted)
  // A call holds the camera and microphone. Opening the reel camera on top of it made the two
  // fight over the device and the preview stuttered, so wait for the call to end instead.
  const isCallInProgress = useCallStore(
    (state) =>
      state.phase === 'outgoing_ringing' ||
      state.phase === 'connecting' ||
      state.phase === 'reconnecting' ||
      state.phase === 'active',
  )
  const canShowCamera = hasCameraAccess && !cameraError && !isCallInProgress

  useEffect(() => {
    if (didAskPermissionRef.current) {
      return
    }

    didAskPermissionRef.current = true
    void (async () => {
      await requestCameraPermission()
      await requestMicrophonePermission()
    })()
  }, [requestCameraPermission, requestMicrophonePermission])

  useEffect(() => {
    if (!isRecording) {
      setRecordingElapsedMs(0)
      return
    }

    const startedAt = Date.now()
    const maxElapsedMs = controller.selectedDuration * 1000
    const timer = setInterval(() => {
      setRecordingElapsedMs(Math.min(maxElapsedMs, Date.now() - startedAt))
    }, 250)

    return () => {
      clearInterval(timer)
    }
  }, [controller.selectedDuration, isRecording])

  const ensureCameraAccess = useCallback(async () => {
    const nextCameraPermission = cameraPermission?.granted
      ? cameraPermission
      : await requestCameraPermission()
    const nextMicrophonePermission = microphonePermission?.granted
      ? microphonePermission
      : await requestMicrophonePermission()

    if (!nextCameraPermission.granted || !nextMicrophonePermission.granted) {
      Alert.alert(
        'Camera access needed',
        'Allow camera and microphone permissions to record a reel.',
      )
      return false
    }

    return true
  }, [cameraPermission, microphonePermission, requestCameraPermission, requestMicrophonePermission])

  const handleRecordPress = useCallback(async () => {
    if (controller.selectedAsset) {
      controller.goToEditStage()
      return
    }

    if (isCallInProgress) {
      Alert.alert(
        'You are in a call',
        'End the call to record a reel, or import a video from your library.',
      )
      return
    }

    const canRecord = await ensureCameraAccess()
    if (!canRecord) {
      return
    }

    if (!cameraRef.current || !isCameraReady) {
      return
    }

    if (isRecording) {
      cameraRef.current.stopRecording()
      return
    }

    try {
      setIsRecording(true)
      const recording = await cameraRef.current.recordAsync({
        maxDuration: controller.selectedDuration,
      })

      if (recording?.uri) {
        await controller.handleCameraRecordingComplete(recording.uri)
      }
    } catch {
      Alert.alert('Recording failed', 'Velora could not record this reel.')
    } finally {
      setIsRecording(false)
    }
  }, [controller, ensureCameraAccess, isCallInProgress, isCameraReady, isRecording])

  const toggleCameraFacing = useCallback(() => {
    setIsCameraReady(false)
    setCameraError(null)
    setCameraFacing((current) => (current === 'back' ? 'front' : 'back'))
  }, [])

  const toggleFlash = useCallback(() => {
    setFlashMode((current) => (current === 'off' ? 'on' : 'off'))
  }, [])

  return (
    <Animated.View className="flex-1 bg-black" entering={FadeIn.duration(180)}>
      <View className="absolute inset-0">
        {controller.selectedAsset ? (
          <ReelVideo
            uri={controller.selectedAsset.uri}
            {...(controller.thumbnailUri ? { posterUri: controller.thumbnailUri } : {})}
            shouldPlay={false}
            loop
            muted={controller.isPreviewMuted}
            contentFit="cover"
            style={{ width: '100%', height: '100%', backgroundColor: colors.reel.canvasDark }}
          />
        ) : canShowCamera ? (
          <CameraView
            ref={cameraRef as React.Ref<React.ElementRef<typeof CameraView>>}
            active
            enableTorch={flashMode === 'on'}
            facing={cameraFacing}
            mode="video"
            mute={false}
            onCameraReady={() => {
              setIsCameraReady(true)
              setCameraError(null)
            }}
            onMountError={(event: { message?: string }) => {
              setIsCameraReady(false)
              setCameraError(event.message ?? 'Camera preview could not start.')
            }}
            responsiveOrientationWhenOrientationLocked
            style={{ width: '100%', height: '100%' }}
            videoQuality="1080p"
          />
        ) : (
          <LinearGradient
            colors={[colors.reel.canvasDark, '#120F10', '#1A1311']}
            start={{ x: 0.1, y: 0 }}
            end={{ x: 1, y: 1 }}
            className="flex-1 items-center justify-center px-8"
          >
            <View className="h-20 w-20 items-center justify-center rounded-full bg-white/10">
              <MaterialIcons name="photo-camera" size={34} color={colors.text.inverse} />
            </View>
            <Text
              className="font-sans mt-5 text-center text-base2 leading-6"
              style={{ color: 'rgba(255,255,255,0.72)' }}
            >
              {isCallInProgress
                ? 'The camera is in use by your call. End the call to record, or import a video from your library.'
                : (cameraError ?? 'Allow camera and microphone access to record inside Velora.')}
            </Text>
            {isCallInProgress ? null : (
              <TouchableOpacity
                className="mt-6 rounded-full bg-reel-accent px-6 py-3.5"
                activeOpacity={0.84}
                onPress={() => {
                  setCameraError(null)
                  void ensureCameraAccess()
                }}
              >
                <Text style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}>
                  {hasCameraAccess ? 'Retry camera' : 'Allow camera'}
                </Text>
              </TouchableOpacity>
            )}
          </LinearGradient>
        )}
      </View>

      {/* Scrim for the controls over video only: over the permission prompt it would dim the button. */}
      {controller.selectedAsset || canShowCamera ? (
        <LinearGradient
          colors={['rgba(0,0,0,0.72)', 'rgba(0,0,0,0.06)', 'rgba(0,0,0,0.92)']}
          locations={[0, 0.46, 1]}
          className="absolute inset-0"
          pointerEvents="none"
        />
      ) : null}

      <View className="absolute inset-x-0 top-0 px-5" style={{ paddingTop: insets.top + 8 }}>
        <View className="flex-row items-center justify-between">
          <GlassIconButton icon="close" onPress={controller.handleClose} />

          <View className="flex-row gap-3">
            {!controller.selectedAsset ? (
              <>
                <GlassIconButton
                  icon={flashMode === 'on' ? 'flash-on' : 'flash-off'}
                  active={flashMode === 'on'}
                  onPress={toggleFlash}
                />
                <GlassIconButton icon="flip-camera-ios" onPress={toggleCameraFacing} />
              </>
            ) : null}

            {controller.selectedAsset || hasSavedDraft ? (
              <TouchableOpacity
                className="items-center justify-center rounded-full bg-white px-4 py-2"
                activeOpacity={0.84}
                onPress={controller.handleDiscardDraft}
                style={{
                  shadowColor: 'rgba(0, 0, 0, 0.18)',
                  shadowOffset: { width: 0, height: 8 },
                  shadowOpacity: 1,
                  shadowRadius: 18,
                  elevation: 3,
                }}
              >
                <Text
                  style={{
                    // The button stays white over the camera, so its label stays dark.
                    color: controller.selectedAsset ? colors.brand.tertiary : lightColors.reel.ink,
                    fontFamily: typography.fonts.bodyBold,
                    lineHeight: 20,
                  }}
                >
                  {controller.selectedAsset ? 'Discard' : 'Clear draft'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </View>

      <View
        className="absolute inset-x-0 bottom-0 px-5"
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        {controller.selectedAsset ? (
          <View
            className="mb-5 rounded-[30px] bg-reel-card px-5 py-5"
            style={{
              shadowColor: 'rgba(0, 0, 0, 0.18)',
              shadowOffset: { width: 0, height: 16 },
              shadowOpacity: 1,
              shadowRadius: 28,
              elevation: 6,
            }}
          >
            <View className="flex-row items-center">
              <View className="overflow-hidden rounded-[18px] border border-reel-border">
                {controller.thumbnailUri ? (
                  <Image
                    source={{ uri: controller.thumbnailUri }}
                    contentFit="cover"
                    style={{ width: 60, height: 84 }}
                  />
                ) : (
                  <View className="h-[84px] w-[60px] items-center justify-center bg-reel-canvas">
                    <MaterialIcons name="movie" size={20} color={colors.reel.ink} />
                  </View>
                )}
              </View>

              <View className="ml-4 flex-1">
                <Text style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}>
                  {controller.orientationMessage}
                </Text>
                <Text
                  className="font-sans mt-1 text-sm2"
                  style={{ color: colors.reel.inkSecondary }}
                >
                  {formatDurationLabel(controller.selectedAsset.duration) || '0:00'} •{' '}
                  {controller.selectedAssetType
                    ? controller.selectedAssetType.replace('video/', '').toUpperCase()
                    : 'Unknown'}
                </Text>
              </View>
            </View>

            <View className="mt-5 flex-row gap-3">
              <TouchableOpacity
                className="flex-1 rounded-[22px] bg-reel-canvas px-4 py-4"
                activeOpacity={0.84}
                onPress={() => {
                  void controller.handlePickFromLibrary()
                }}
              >
                <Text
                  className="font-sans text-center"
                  style={{ color: colors.reel.ink, fontFamily: typography.fonts.bodyBold }}
                >
                  Replace
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                className="flex-1 rounded-[22px] bg-reel-accent px-4 py-4"
                activeOpacity={0.84}
                onPress={controller.goToEditStage}
              >
                <Text
                  className="font-sans text-center"
                  style={{ color: colors.text.inverse, fontFamily: typography.fonts.bodyBold }}
                >
                  Open preview
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {!controller.selectedAsset ? (
          <>
            {isRecording ? (
              <View
                className="items-center"
                accessibilityLiveRegion="polite"
                accessibilityLabel={`Recording, ${formatRecordingClock(recordingElapsedMs)} of ${formatRecordingClock(controller.selectedDuration * 1000)}`}
              >
                <View className="flex-row items-center rounded-full bg-black/55 px-4 py-2">
                  <View className="mr-2 h-2.5 w-2.5 rounded-full bg-reel-accent" />
                  <Text
                    style={{
                      color: colors.text.inverse,
                      fontFamily: typography.fonts.bodyBold,
                      fontSize: 16,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {formatRecordingClock(recordingElapsedMs)}
                  </Text>
                  <Text
                    className="font-sans ml-1"
                    style={{ color: 'rgba(255,255,255,0.72)', fontVariant: ['tabular-nums'] }}
                  >
                    / {formatRecordingClock(controller.selectedDuration * 1000)}
                  </Text>
                </View>
                <Text
                  className="font-sans mt-2 text-xs2"
                  style={{ color: 'rgba(255,255,255,0.72)' }}
                >
                  Recording… tap stop to finish
                </Text>
              </View>
            ) : (
              <View className="items-center">
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View className="flex-row gap-3">
                    {durationOptions.map((option) => (
                      <SegmentedPill
                        key={option}
                        label={`${option}s`}
                        active={controller.selectedDuration === option}
                        onPress={() => {
                          controller.setSelectedDuration(option)
                        }}
                      />
                    ))}
                  </View>
                </ScrollView>
                <Text
                  className="font-sans mt-2 text-xs2"
                  style={{ color: 'rgba(255,255,255,0.72)' }}
                >
                  Records up to {controller.selectedDuration}s
                </Text>
              </View>
            )}

            <View className="mt-6 flex-row items-center justify-between">
              <TouchableOpacity
                className="overflow-hidden"
                activeOpacity={0.84}
                onPress={() => {
                  void controller.handlePickFromLibrary()
                }}
                style={{
                  width: sideControlSize,
                  height: sideControlSize,
                  borderRadius: Math.min(24, sideControlSize * 0.32),
                  backgroundColor: colors.media.overlayBorder,
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.22)',
                }}
              >
                {controller.thumbnailUri ? (
                  <Image
                    source={{ uri: controller.thumbnailUri }}
                    contentFit="cover"
                    style={{ width: '100%', height: '100%' }}
                  />
                ) : (
                  <View className="flex-1 items-center justify-center">
                    <MaterialIcons name="collections" size={24} color={colors.text.inverse} />
                  </View>
                )}
              </TouchableOpacity>

              <TouchableOpacity activeOpacity={0.9} onPress={handleRecordPress}>
                <View
                  className={`items-center justify-center rounded-full ${
                    isRecording ? 'bg-reel-accent/18' : 'bg-white/10'
                  }`}
                  style={{ width: recordOuterSize, height: recordOuterSize }}
                >
                  <View
                    className={`items-center justify-center bg-reel-accent ${
                      isRecording ? 'rounded-[16px]' : 'rounded-full'
                    }`}
                    style={{
                      width: isRecording ? recordStopSize : recordInnerSize,
                      height: isRecording ? recordStopSize : recordInnerSize,
                      borderRadius: isRecording ? 16 * controlScale : recordInnerSize / 2,
                    }}
                  >
                    <MaterialIcons
                      name={isRecording ? 'stop' : 'fiber-manual-record'}
                      size={28}
                      color={colors.text.inverse}
                    />
                  </View>
                </View>
              </TouchableOpacity>

              {hasSavedDraft ? (
                <TouchableOpacity
                  className="items-center justify-center border border-[#5B3327] bg-[#241713]"
                  activeOpacity={0.84}
                  style={{
                    width: sideControlSize,
                    height: sideControlSize,
                    borderRadius: Math.min(24, sideControlSize * 0.32),
                  }}
                  onPress={() => {
                    void controller.handleResumeDraft()
                  }}
                >
                  <MaterialIcons name="restore" size={24} color="#FFBEA8" />
                </TouchableOpacity>
              ) : (
                <View style={{ width: sideControlSize, height: sideControlSize }} />
              )}
            </View>
          </>
        ) : null}
      </View>
    </Animated.View>
  )
}
