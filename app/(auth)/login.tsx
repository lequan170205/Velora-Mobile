import { Ionicons, MaterialIcons } from '@expo/vector-icons'
import {
  GoogleSignin,
  isErrorWithCode,
  statusCodes,
} from '@react-native-google-signin/google-signin'
import * as AppleAuthentication from 'expo-apple-authentication'
import * as Crypto from 'expo-crypto'
import { Link, useLocalSearchParams, useRouter } from 'expo-router'
import React, { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native'
import { useKeyboardState } from 'react-native-keyboard-controller'
import Animated, { Easing, FadeIn, FadeInDown, ReduceMotion } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { authApi } from '../../src/api/auth.api'
import { AuthBrandHeader } from '../../src/components/auth/AuthBrandHeader'
import { AuthField } from '../../src/components/auth/AuthField'
import { AuthHeadline } from '../../src/components/auth/AuthHeadline'
import { AuthPrimaryButton } from '../../src/components/auth/AuthPrimaryButton'
import { AppPressable } from '../../src/components/base/AppPressable'
import { ShortFormScreen } from '../../src/components/base/ShortFormScreen'
import { GoogleIcon } from '../../src/components/ui/GoogleIcon'
import { useThemeColors } from '../../src/hooks/useThemeColors'
import {
  resolvePasswordLoginError,
  resolveSocialLoginHttpError,
} from '../../src/lib/auth/loginErrors'
import { resumePushTokenRegistration } from '../../src/lib/notifications/pushTokenOperationState'
import { useAuthStore } from '../../src/stores/authStore'

import type { TextInput } from 'react-native'

// Auth surfaces sit at MOTION 2-3: one quiet entrance cascade, reduced-motion aware.
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1)
const HEADLINE_ENTERING = FadeInDown.duration(260)
  .delay(80)
  .easing(EASE_OUT)
  .reduceMotion(ReduceMotion.System)
const FORM_ENTERING = FadeInDown.duration(240)
  .delay(160)
  .easing(EASE_OUT)
  .reduceMotion(ReduceMotion.System)
const ERROR_ENTERING = FadeIn.duration(170).easing(EASE_OUT).reduceMotion(ReduceMotion.System)

export default function LoginScreen() {
  const colors = useThemeColors()

  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ email?: string }>()
  const emailInputRef = useRef<TextInput>(null)
  const passwordInputRef = useRef<TextInput>(null)
  const [email, setEmail] = useState(params.email ?? '')
  const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [isGoogleLoading, setIsGoogleLoading] = useState(false)
  const [isAppleLoading, setIsAppleLoading] = useState(false)
  // Sign in with Apple is offered on iOS beside Google (App Review guideline 4.8).
  const [isAppleAvailable, setIsAppleAvailable] = useState(false)
  const [error, setError] = useState('')
  const [isEmailFocused, setIsEmailFocused] = useState(false)
  const [isPasswordFocused, setIsPasswordFocused] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible)
  const isKeyboardInteractionActive = isEmailFocused || isPasswordFocused || isKeyboardVisible
  const { setUser } = useAuthStore()
  const router = useRouter()
  useEffect(() => {
    GoogleSignin.configure({
      webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '',
      iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '',
    })
  }, [])

  useEffect(() => {
    if (Platform.OS !== 'ios') return
    let mounted = true
    AppleAuthentication.isAvailableAsync()
      .then((available) => {
        if (mounted) setIsAppleAvailable(available)
      })
      .catch(() => undefined)
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (params.email) {
      setEmail(params.email)
    }
  }, [params.email])

  const applySignInError = (resolution: ReturnType<typeof resolvePasswordLoginError>) => {
    if (resolution.type === 'verify-email') {
      router.push(`/verify-email?email=${encodeURIComponent(resolution.email)}`)
      return
    }

    setError(resolution.message)
  }

  const handleLogin = async () => {
    try {
      setIsLoading(true)
      setError('')
      await authApi.login({ email, password })
      await resumePushTokenRegistration()
      const meResponse = await authApi.me()
      setUser(meResponse)
      router.replace('/')
    } catch (err: unknown) {
      applySignInError(resolvePasswordLoginError(err, email))
    } finally {
      setIsLoading(false)
    }
  }

  const handleGoogleLogin = async () => {
    let googleEmail = email
    try {
      setIsGoogleLoading(true)
      setError('')
      await GoogleSignin.hasPlayServices()
      const userInfo = await GoogleSignin.signIn()
      googleEmail = userInfo.data?.user?.email || email

      if (userInfo.data?.idToken) {
        await authApi.verifyGoogleToken({ idToken: userInfo.data.idToken })
        await resumePushTokenRegistration()
        const meResponse = await authApi.me()
        setUser(meResponse)
        router.replace('/')
      } else {
        throw new Error('No ID token present in Google response.')
      }
    } catch (err: unknown) {
      const httpResolution = resolveSocialLoginHttpError(
        err,
        googleEmail,
        'Google Sign-In failed. Please try again.',
      )
      if (httpResolution) {
        applySignInError(httpResolution)
      } else if (isErrorWithCode(err)) {
        switch (err.code) {
          case statusCodes.SIGN_IN_CANCELLED:
            break
          case statusCodes.IN_PROGRESS:
            break
          case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
            setError('Google Play services is not available. Please try again.')
            break
          default:
            setError(err.message || 'Google Sign-In failed. Please try again.')
        }
      } else {
        setError('Google Sign-In failed. Please try again.')
      }
    } finally {
      setIsGoogleLoading(false)
    }
  }

  const handleAppleLogin = async () => {
    let appleEmail = email
    try {
      setIsAppleLoading(true)
      setError('')
      // Apple embeds the SHA-256 of this nonce in the identity token; the server
      // recomputes it from the raw value, so a captured token cannot be replayed.
      const rawNonce = Crypto.randomUUID() + Crypto.randomUUID()
      const hashedNonce = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        rawNonce,
      )
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
        nonce: hashedNonce,
      })
      appleEmail = credential.email || email
      if (!credential.identityToken) {
        throw new Error('No identity token present in Apple response.')
      }
      // Apple shares the name only on the first authorization.
      const fullName = [credential.fullName?.givenName, credential.fullName?.familyName]
        .filter(Boolean)
        .join(' ')
        .trim()
      await authApi.verifyAppleToken({
        identityToken: credential.identityToken,
        nonce: rawNonce,
        ...(fullName ? { fullName } : {}),
      })
      await resumePushTokenRegistration()
      const meResponse = await authApi.me()
      setUser(meResponse)
      router.replace('/')
    } catch (err: unknown) {
      const code = (err as { code?: string } | null)?.code
      if (code === 'ERR_REQUEST_CANCELED') return
      const httpResolution = resolveSocialLoginHttpError(
        err,
        appleEmail,
        'Sign in with Apple failed. Please try again.',
      )
      if (httpResolution) {
        applySignInError(httpResolution)
      } else {
        setError('Sign in with Apple failed. Please try again.')
      }
    } finally {
      setIsAppleLoading(false)
    }
  }

  const isSocialBusy = isGoogleLoading || isAppleLoading

  return (
    <View className="flex-1 bg-surface-cream">
      <ShortFormScreen
        // Focus enables the native channel before the keyboard starts moving;
        // keyboard visibility keeps it enabled until the closing animation ends.
        scrollEnabled={isKeyboardInteractionActive ? true : undefined}
        mode="insets"
        contentContainerStyle={{
          flexGrow: 1,
          paddingBottom: Math.max(insets.bottom + 24, 40),
          paddingHorizontal: 24,
          paddingTop: insets.top + 8,
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
          {/* The whole sign-in block is centered vertically, so tall screens
              split the slack space evenly above and below it. */}
          <View className="flex-1 justify-center">
            <AuthBrandHeader compact />

            <Animated.View entering={HEADLINE_ENTERING} className="mt-2">
              <AuthHeadline size="hero" title="Back to the group?" />
              <Text className="mt-2.5 text-base font-sans leading-6 text-text-secondary">
                Sign in and catch up.
              </Text>
            </Animated.View>

            <Animated.View entering={FORM_ENTERING} className="mt-5">
              <View className="mb-3">
                <AuthField
                  ref={emailInputRef}
                  label="Email address"
                  icon="mail-outline"
                  accessibilityLabel="Email address"
                  placeholder="Enter your email"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  autoCorrect={false}
                  onFocus={() => {
                    setIsEmailFocused(true)
                  }}
                  onBlur={() => {
                    setIsEmailFocused(false)
                  }}
                  returnKeyType="next"
                  blurOnSubmit={false}
                  onSubmitEditing={() => passwordInputRef.current?.focus()}
                />
              </View>

              <AuthField
                ref={passwordInputRef}
                label="Password"
                icon="lock-outline"
                accessibilityLabel="Password"
                placeholder="Enter your password"
                value={password}
                onChangeText={setPassword}
                autoCorrect={false}
                secureTextEntry={!showPassword}
                onToggleSecure={() => setShowPassword(!showPassword)}
                onFocus={() => {
                  setIsPasswordFocused(true)
                }}
                onBlur={() => {
                  setIsPasswordFocused(false)
                }}
                returnKeyType="done"
                onSubmitEditing={handleLogin}
              />

              <View className="mt-3 h-11 flex-row items-center">
                <View className="min-w-0 flex-1 flex-row items-center pr-3">
                  {error ? (
                    <Animated.View
                      entering={ERROR_ENTERING}
                      className="flex-1 flex-row items-center"
                    >
                      <MaterialIcons name="error-outline" size={18} color={colors.status.error} />
                      <Text
                        className="ml-2 flex-1 text-base2 font-medium leading-5 text-status-error-text"
                        numberOfLines={2}
                        accessibilityRole="alert"
                        accessibilityLiveRegion="polite"
                      >
                        {error}
                      </Text>
                    </Animated.View>
                  ) : null}
                </View>
                <Link href="/(auth)/forgot-password" asChild>
                  <TouchableOpacity
                    className="h-11 items-center justify-center"
                    activeOpacity={0.7}
                  >
                    <Text className="text-base2 font-semibold text-brand-text">
                      Forgot password?
                    </Text>
                  </TouchableOpacity>
                </Link>
              </View>

              {/* Action stack follows the form at a fixed gap, keeping the form
                  and Sign In together as one block. */}
              <View className="mt-6">
                <AuthPrimaryButton
                  label="Sign in"
                  onPress={handleLogin}
                  disabled={isSocialBusy}
                  isLoading={isLoading}
                />
              </View>

              <View className="mt-4 mb-4 flex-row items-center">
                <View className="h-px flex-1 bg-border-default" />
                <Text className="px-4 text-xs2 font-semibold uppercase tracking-[1px] text-text-secondary">
                  OR
                </Text>
                <View className="h-px flex-1 bg-border-default" />
              </View>

              <AppPressable
                className="flex-row items-center justify-center rounded-full border border-border-warm-soft bg-surface-card px-4 min-h-14 py-3"
                onPress={handleGoogleLogin}
                disabled={isLoading || isSocialBusy}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Continue with Google"
                accessibilityState={{
                  disabled: isLoading || isSocialBusy,
                  busy: isGoogleLoading,
                }}
              >
                {isGoogleLoading ? (
                  <>
                    <ActivityIndicator size="small" color={colors.brand.primary} />
                    <Text
                      className="ml-3 text-center text-md font-semibold text-text-secondary"
                      style={{ flexShrink: 1 }}
                    >
                      Continue with Google
                    </Text>
                  </>
                ) : (
                  <>
                    <GoogleIcon size={23} />
                    <Text
                      className="ml-3 text-center text-md font-semibold text-text-primary"
                      style={{ flexShrink: 1 }}
                    >
                      Continue with Google
                    </Text>
                  </>
                )}
              </AppPressable>

              {isAppleAvailable ? (
                // Same shape, height, font and weight as the Google button above, so the two
                // sign-in options read as one set. Apple's guidelines allow a custom button
                // with the Apple logo, black fill and white "Continue with Apple" text.
                <AppPressable
                  className="mt-3 flex-row items-center justify-center rounded-full bg-surface-inverse px-4 min-h-14 py-3"
                  onPress={handleAppleLogin}
                  disabled={isLoading || isSocialBusy}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="Continue with Apple"
                  accessibilityState={{
                    disabled: isLoading || isSocialBusy,
                    busy: isAppleLoading,
                  }}
                >
                  {isAppleLoading ? (
                    <ActivityIndicator size="small" color={colors.text.onInverse} />
                  ) : (
                    <Ionicons name="logo-apple" size={23} color={colors.text.onInverse} />
                  )}
                  <Text
                    className="ml-3 text-center text-md font-semibold text-text-on-inverse"
                    style={{ flexShrink: 1 }}
                  >
                    Continue with Apple
                  </Text>
                </AppPressable>
              ) : null}

              <View className="flex-row flex-wrap items-center justify-center pt-3">
                <Text
                  className="text-center text-base2 font-sans text-text-secondary"
                  style={{ flexShrink: 1 }}
                >
                  Don&apos;t have an account?
                </Text>
                <Link href="/(auth)/register" asChild>
                  <TouchableOpacity className="ml-1 py-2" activeOpacity={0.7}>
                    <Text className="text-base2 font-semibold text-brand-text">Sign up</Text>
                  </TouchableOpacity>
                </Link>
              </View>
            </Animated.View>
          </View>
        </TouchableWithoutFeedback>
      </ShortFormScreen>
    </View>
  )
}
