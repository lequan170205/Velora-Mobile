import { MaterialIcons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import React, { useEffect, useRef, useState, type ReactNode } from 'react'
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'

import { typography } from '../../constants/theme'
import { useThemeColors } from '../../hooks/useThemeColors'
import { isRemoteMediaUri } from '../../lib/chatMedia'

type ChatMediaKind = 'image' | 'video'

interface ChatMediaFrameProps {
  kind: ChatMediaKind
  uri?: string | null
  style: StyleProp<ViewStyle>
  contentFit?: React.ComponentProps<typeof Image>['contentFit']
  accessibilityLabel?: string
  disableTransition?: boolean
  showPlaceholder?: boolean
  placeholderLabel?: string
  children?: ReactNode
}

const PLACEHOLDER_ICON_COLOR: Record<ChatMediaKind, string> = {
  image: '#A1A1AA',
  video: '#D4D4D8',
}

const PLACEHOLDER_ICON_NAME: Record<ChatMediaKind, 'image' | 'videocam'> = {
  image: 'image',
  video: 'videocam',
}

export function ChatMediaFrame({
  kind,
  uri,
  style,
  contentFit = 'cover',
  accessibilityLabel,
  disableTransition = false,
  showPlaceholder = false,
  placeholderLabel,
  children,
}: ChatMediaFrameProps) {
  const [hasLoadError, setHasLoadError] = useState(false)
  const resolvedUri = typeof uri === 'string' && uri.length > 0 ? uri : null

  // Track whether the URI changed since the last render so we can detect FlashList
  // cell recycling. Reading and writing a ref during render is safe — it's a
  // synchronous mutation that happens before the commit phase.
  const prevUriRef = useRef<string | null>(resolvedUri)
  const uriChangedThisRender = prevUriRef.current !== resolvedUri
  prevUriRef.current = resolvedUri

  useEffect(() => {
    setHasLoadError(false)
  }, [showPlaceholder, uri])

  const colors = useThemeColors()
  // A video frame stays dark in both themes; an image placeholder follows the theme.
  const isVideo = kind === 'video'
  const frameBackground = isVideo ? colors.media.surface : colors.surface.placeholder
  const placeholderTextColor = isVideo ? '#F4F4F5' : colors.text.placeholder

  const shouldShowPlaceholder = showPlaceholder || !resolvedUri || hasLoadError
  const cachePolicy = isRemoteMediaUri(resolvedUri) ? 'memory-disk' : 'memory'

  return (
    <View style={[styles.frame, { backgroundColor: frameBackground }, style]}>
      {shouldShowPlaceholder ? (
        <View style={styles.placeholder}>
          <MaterialIcons
            color={PLACEHOLDER_ICON_COLOR[kind]}
            name={PLACEHOLDER_ICON_NAME[kind]}
            size={28}
          />
          {placeholderLabel ? (
            <Text style={[styles.placeholderLabel, { color: placeholderTextColor }]}>
              {placeholderLabel}
            </Text>
          ) : null}
        </View>
      ) : (
        <Image
          cachePolicy={cachePolicy}
          contentFit={contentFit}
          onError={() => setHasLoadError(true)}
          recyclingKey={resolvedUri}
          source={{ uri: resolvedUri }}
          style={StyleSheet.absoluteFillObject}
          transition={disableTransition || uriChangedThisRender ? 0 : 150}
          {...(accessibilityLabel ? { accessibilityLabel } : {})}
        />
      )}
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    position: 'relative',
  },
  placeholder: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  placeholderLabel: {
    fontFamily: typography.fonts.bodySemibold,
    fontSize: 12,
    marginTop: 8,
    textAlign: 'center',
  },
})
