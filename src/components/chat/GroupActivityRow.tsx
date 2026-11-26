import { MaterialIcons } from '@expo/vector-icons'
import React from 'react'
import { Text, View } from 'react-native'

import { useThemeColors } from '../../hooks/useThemeColors'

import type { ThemeColors } from '../../constants/theme'
import type { GroupActivityPresentation, GroupActivityTone } from '../../lib/groupActivity'

const getTones = (
  colors: ThemeColors,
): Record<GroupActivityTone, { background: string; icon: string }> => ({
  accent: { background: colors.brand.soft, icon: colors.brand.primary },
  muted: { background: colors.surface.muted, icon: colors.text.secondary },
  danger: { background: colors.surface.error, icon: colors.status.error },
})

/** A centred chip for something that happened to the group. */
export function GroupActivityRow({
  activity,
  fallbackText,
}: {
  /** null for older local records that lost their structured payload. */
  activity: GroupActivityPresentation | null
  fallbackText: string
}) {
  const colors = useThemeColors()
  const tone = getTones(colors)[activity?.tone ?? 'muted']

  return (
    <View className="items-center px-8 py-1.5">
      <View className="max-w-full flex-row items-center rounded-[20px] border border-border-warm-soft bg-surface-cream py-1.5 pl-1.5 pr-3.5">
        <View
          className="h-7 w-7 items-center justify-center rounded-full"
          style={{ backgroundColor: tone.background }}
        >
          <MaterialIcons name={activity?.icon ?? 'group'} size={15} color={tone.icon} />
        </View>
        <Text className="ml-2 flex-shrink font-sans text-xs2 leading-4 text-text-secondary">
          {activity
            ? activity.parts.map((part, index) =>
                part.strong ? (
                  <Text key={index} className="font-semibold text-text-primary">
                    {part.text}
                  </Text>
                ) : (
                  part.text
                ),
              )
            : fallbackText}
        </Text>
      </View>
    </View>
  )
}
