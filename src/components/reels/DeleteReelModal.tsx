import { MaterialIcons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import React from 'react'
import { ActivityIndicator, Modal, Text, TouchableOpacity, View } from 'react-native'

import { useThemeColors } from '../../hooks/useThemeColors'

import type { Reel } from '../../types/reel.types'

interface DeleteReelModalProps {
  visible: boolean
  reel: Reel | null
  isDeleting: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function DeleteReelModal({
  visible,
  reel,
  isDeleting,
  onConfirm,
  onCancel,
}: DeleteReelModalProps) {
  const colors = useThemeColors()

  if (!reel) {
    return null
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View className="flex-1 items-center justify-center bg-black/68 px-6">
        <View className="w-full max-w-[340px] rounded-[28px] bg-reel-card px-6 py-6">
          <View className="items-center">
            <View className="h-14 w-14 items-center justify-center rounded-full bg-surface-error">
              <MaterialIcons name="delete-outline" size={28} color={colors.status.danger} />
            </View>
            <Text
              className="mt-4 text-center font-heading text-xl"
              style={{ color: colors.reel.ink }}
            >
              Delete this reel?
            </Text>
            <Text
              className="font-sans mt-2 text-center text-sm2"
              style={{ color: colors.reel.inkSecondary }}
            >
              This action cannot be undone. The reel will be permanently removed.
            </Text>
          </View>

          {reel.thumbnailUrl ? (
            <View className="mt-4 overflow-hidden rounded-[18px]">
              <Image
                source={{ uri: reel.thumbnailUrl }}
                contentFit="cover"
                style={{ width: '100%', height: 120 }}
              />
            </View>
          ) : null}

          <View className="mt-6 flex-row gap-3">
            <TouchableOpacity
              className="flex-1 rounded-[22px] bg-reel-canvas px-4 py-4"
              activeOpacity={0.84}
              onPress={onCancel}
              disabled={isDeleting}
            >
              <Text className="text-center font-bold" style={{ color: colors.reel.ink }}>
                Cancel
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              className="flex-1 rounded-[22px] px-4 py-4"
              style={{ backgroundColor: isDeleting ? '#EF4444' : '#DC2626' }}
              activeOpacity={0.84}
              onPress={onConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <ActivityIndicator color={colors.text.inverse} size="small" />
              ) : (
                <Text className="text-center font-bold text-white">Delete</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  )
}
