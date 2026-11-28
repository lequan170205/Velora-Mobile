import { useNavigation } from 'expo-router'
import React, { useEffect, useState } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs'
import type { ParamListBase } from '@react-navigation/native'

import { getDockedTabBarHeight } from '../../src/components/navigation/CustomTabBar'
import { ReelsViewer } from '../../src/components/reels/ReelsViewer'

export default function ReelsScreen() {
  const insets = useSafeAreaInsets()
  const navigation = useNavigation<BottomTabNavigationProp<ParamListBase>>()
  const tabBarHeight = getDockedTabBarHeight(insets.bottom)
  const [refreshRequestId, setRefreshRequestId] = useState(0)

  // Tapping the Reels tab while already on it reloads the feed from the top.
  useEffect(
    () =>
      navigation.addListener('tabPress', () => {
        if (navigation.isFocused()) {
          setRefreshRequestId((current) => current + 1)
        }
      }),
    [navigation],
  )

  return (
    <ReelsViewer
      mode="public"
      bottomContentInset={tabBarHeight}
      tabBarHeight={tabBarHeight}
      refreshRequestId={refreshRequestId}
    />
  )
}
