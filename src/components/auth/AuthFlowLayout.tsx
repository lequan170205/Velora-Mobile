import { MaterialIcons } from '@expo/vector-icons'
import { type ReactNode } from 'react'
import {
  Keyboard,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  type ScrollViewProps,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useThemeColors } from '../../hooks/useThemeColors'
import { cn } from '../../lib/cn'
import { ShortFormScreen } from '../base/ShortFormScreen'

import { AuthHeadline } from './AuthHeadline'

type AuthFlowLayoutProps = {
  children: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  onBack: () => void
  progressActive?: number
  progressTotal?: number
  /** Hide the step rail on screens that do not belong to the reset flow. */
  showProgress?: boolean
  footer?: ReactNode
  scrollViewProps?: ScrollViewProps
}

function StepIndicator({ active }: { active: boolean }) {
  return (
    <View className={cn('h-1.5 flex-1 rounded-full', active ? 'bg-brand' : 'bg-surface-focus')} />
  )
}

export function AuthFlowLayout({
  children,
  title,
  subtitle,
  onBack,
  progressActive = 1,
  progressTotal = 2,
  showProgress = true,
  footer,
  scrollViewProps,
}: AuthFlowLayoutProps) {
  const colors = useThemeColors()

  const insets = useSafeAreaInsets()
  const { contentContainerStyle, ...restScrollViewProps } = scrollViewProps ?? {}
  const progressItems = Array.from({ length: Math.max(progressTotal, 1) })

  return (
    <View className="flex-1 bg-surface-cream">
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <ShortFormScreen
          className="flex-1"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          {...restScrollViewProps}
          contentContainerStyle={[
            {
              flexGrow: 1,
              paddingBottom: Math.max(insets.bottom + 28, 44),
              paddingHorizontal: 24,
              paddingTop: insets.top + 10,
            },
            contentContainerStyle,
          ]}
        >
          <View className="flex-1">
            <View className="flex-row items-center justify-between">
              <TouchableOpacity
                onPress={onBack}
                className="h-11 w-11 items-center justify-center rounded-[16px] border border-border-warm-soft bg-surface-card"
                activeOpacity={0.8}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="Go back"
              >
                <MaterialIcons name="arrow-back" size={22} color={colors.text.primary} />
              </TouchableOpacity>

              {showProgress ? (
                <View className="ml-4 flex-1">
                  <View className="flex-row items-center gap-2">
                    {progressItems.map((_, index) => (
                      <StepIndicator key={index} active={index < progressActive} />
                    ))}
                  </View>
                </View>
              ) : (
                <View className="flex-1" />
              )}
            </View>

            <View className="pt-6">
              {typeof title === 'string' ? <AuthHeadline size="section" title={title} /> : title}

              {subtitle ? (
                typeof subtitle === 'string' ? (
                  <View className="mt-2">
                    <Text className="text-base font-sans leading-6 text-text-secondary">
                      {subtitle}
                    </Text>
                  </View>
                ) : (
                  <View className="mt-2">{subtitle}</View>
                )
              ) : null}
            </View>

            <View className="mt-6 flex-1">{children}</View>

            {footer ? <View className="pt-7">{footer}</View> : null}
          </View>
        </ShortFormScreen>
      </TouchableWithoutFeedback>
    </View>
  )
}
