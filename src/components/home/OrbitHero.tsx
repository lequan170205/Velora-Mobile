import { MaterialIcons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import React, { useEffect } from 'react'
import { StyleSheet, View, useWindowDimensions } from 'react-native'
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'

import { colors as fixedColors } from '../../constants/theme'
import { useIsDarkTheme, useThemeColors } from '../../hooks/useThemeColors'
import { ChatAvatar } from '../chat/ChatAvatar'
import { SafeTouchableOpacity } from '../common/SafeTouchableOpacity'

import type { HomePerson } from '../../lib/inboxHome'
import type { SharedValue } from 'react-native-reanimated'

const MAX_ORBIT_SIZE = 300
const CENTER_SIZE = 74

type Orbit = 'inner' | 'outer'

// Where each satellite starts, in degrees (0 = right, clockwise). Filled in this order.
const SLOTS: { orbit: Orbit; angle: number; size: number }[] = [
  { orbit: 'outer', angle: -38, size: 52 },
  { orbit: 'inner', angle: 158, size: 42 },
  { orbit: 'outer', angle: 108, size: 46 },
  { orbit: 'inner', angle: 18, size: 36 },
  { orbit: 'outer', angle: 212, size: 40 },
]

/** One revolution every `duration` ms; stays at zero when the user asks for less motion. */
function useRevolution(duration: number, direction: 1 | -1) {
  const reduceMotion = useReducedMotion()
  const degrees = useSharedValue(0)

  useEffect(() => {
    if (reduceMotion) return

    degrees.value = 0
    degrees.value = withRepeat(
      withTiming(360 * direction, { duration, easing: Easing.linear }),
      -1,
      false,
    )

    return () => cancelAnimation(degrees)
  }, [degrees, direction, duration, reduceMotion])

  return degrees
}

function Satellite({
  angle,
  center,
  onPress,
  person,
  radius,
  revolution,
  size,
}: {
  angle: number
  center: number
  onPress: () => void
  person: HomePerson | undefined
  radius: number
  revolution: SharedValue<number>
  size: number
}) {
  const radians = (angle * Math.PI) / 180
  // Turn against the orbit so faces stay upright.
  const upright = useAnimatedStyle(() => ({ transform: [{ rotate: `${-revolution.value}deg` }] }))

  return (
    <Animated.View
      style={[
        styles.satellite,
        {
          left: center + radius * Math.cos(radians) - size / 2,
          top: center + radius * Math.sin(radians) - size / 2,
          width: size,
          height: size,
        },
        upright,
      ]}
    >
      <SafeTouchableOpacity
        onPress={onPress}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={person ? person.name : 'Find people'}
      >
        {person ? (
          <View className="rounded-[20px] bg-bg-primary p-[2px]" style={styles.lifted}>
            <ChatAvatar name={person.name} picture={person.picture} size={size - 4} />
          </View>
        ) : (
          <View
            className="items-center justify-center bg-bg-primary"
            style={{
              width: size,
              height: size,
              borderRadius: size / 2,
              borderWidth: 1.5,
              borderStyle: 'dashed',
              borderColor: fixedColors.brand.secondary,
            }}
          >
            <MaterialIcons name="add" size={size * 0.45} color={fixedColors.brand.secondary} />
          </View>
        )}
      </SafeTouchableOpacity>
    </Animated.View>
  )
}

/** The user in the middle, their people circling around: empty seats invite adding someone. */
export function OrbitHero({
  onPressEmpty,
  onPressPerson,
  people,
  userName,
  userPicture,
}: {
  onPressEmpty: () => void
  onPressPerson: (person: HomePerson) => void
  people: HomePerson[]
  userName: string
  userPicture?: string | null | undefined
}) {
  const isDark = useIsDarkTheme()
  const colors = useThemeColors()

  const { width } = useWindowDimensions()
  const size = Math.min(width - 56, MAX_ORBIT_SIZE)
  const center = size / 2
  const radii: Record<Orbit, number> = { inner: size * 0.29, outer: size * 0.46 }

  const innerRevolution = useRevolution(70_000, -1)
  const outerRevolution = useRevolution(110_000, 1)
  const revolutions: Record<Orbit, SharedValue<number>> = {
    inner: innerRevolution,
    outer: outerRevolution,
  }

  const innerLayer = useAnimatedStyle(() => ({
    transform: [{ rotate: `${innerRevolution.value}deg` }],
  }))
  const outerLayer = useAnimatedStyle(() => ({
    transform: [{ rotate: `${outerRevolution.value}deg` }],
  }))
  const layers: Record<Orbit, typeof innerLayer> = { inner: innerLayer, outer: outerLayer }

  const ring = (radius: number, backgroundColor: string) => (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: center - radius,
        top: center - radius,
        width: radius * 2,
        height: radius * 2,
        borderRadius: radius,
        borderWidth: 1,
        borderColor: colors.border.warm,
        backgroundColor,
      }}
    />
  )

  return (
    <View style={{ width: size, height: size }}>
      {ring(radii.outer, isDark ? 'rgba(255,107,44,0.05)' : 'rgba(255,244,236,0.45)')}
      {ring(radii.inner, isDark ? 'rgba(255,107,44,0.09)' : 'rgba(255,240,228,0.75)')}

      {(['outer', 'inner'] as const).map((orbit) => (
        <Animated.View
          key={orbit}
          pointerEvents="box-none"
          style={[StyleSheet.absoluteFill, layers[orbit]]}
        >
          {SLOTS.map((slot, index) =>
            slot.orbit === orbit ? (
              <Satellite
                key={`${orbit}-${slot.angle}`}
                angle={slot.angle}
                center={center}
                radius={radii[orbit]}
                revolution={revolutions[orbit]}
                size={slot.size}
                person={people[index]}
                onPress={() => {
                  const person = people[index]
                  if (person) onPressPerson(person)
                  else onPressEmpty()
                }}
              />
            ) : null,
          )}
        </Animated.View>
      ))}

      <View
        pointerEvents="none"
        style={[
          styles.centerWrap,
          { left: center - CENTER_SIZE / 2, top: center - CENTER_SIZE / 2 },
        ]}
      >
        <LinearGradient
          colors={[colors.brand.secondary, colors.brand.primary]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.centerRing}
        >
          <View className="rounded-[27px] bg-bg-primary p-[3px]">
            <ChatAvatar name={userName} picture={userPicture} size={CENTER_SIZE - 12} />
          </View>
        </LinearGradient>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  centerRing: {
    alignItems: 'center',
    borderRadius: 30,
    height: CENTER_SIZE,
    justifyContent: 'center',
    width: CENTER_SIZE,
  },
  centerWrap: {
    elevation: 8,
    position: 'absolute',
    shadowColor: fixedColors.brand.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 18,
  },
  lifted: {
    elevation: 4,
    shadowColor: fixedColors.brand.tertiary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
  },
  satellite: { position: 'absolute' },
})
