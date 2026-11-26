import { MaterialIcons } from '@expo/vector-icons'
import { useNavigation, usePreventRemove } from '@react-navigation/native'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  findNodeHandle,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TouchableWithoutFeedback,
  View,
  type ScrollView as ScrollViewType,
  type TextInput,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { AuthField } from '../src/components/auth/AuthField'
import { ChatAvatar } from '../src/components/chat/ChatAvatar'
import { useUpdateProfile } from '../src/hooks/useProfile'
import { useThemeColors } from '../src/hooks/useThemeColors'
import { useUsernameAvailability } from '../src/hooks/useUsernameAvailability'
import { cn } from '../src/lib/cn'
import {
  MAX_FULL_NAME_LENGTH,
  MAX_USERNAME_LENGTH,
  getDisplayName,
  getFullNameError,
  getUsernameError,
  normalizeUsername,
} from '../src/lib/profile'
import { useAuthStore } from '../src/stores/authStore'
import { useProfileUiStore } from '../src/stores/profileUiStore'

import type { UserProfileUpdateInput } from '../src/types/user.types'

type FocusableField = 'fullName' | 'username'
type ProfileFieldErrors = {
  form: string
  fullName: string
  username: string
}

type ApiErrorPayload = {
  message?: string | string[]
  errors?: Record<string, string | string[]>
}

const extractErrorMessages = (error: unknown) => {
  const responseData = (error as { response?: { data?: ApiErrorPayload } }).response?.data
  const messages = responseData?.message
  const normalizedMessages = Array.isArray(messages) ? messages : messages ? [messages] : []
  const fieldMessages = responseData?.errors
    ? Object.values(responseData.errors)
        .flatMap((value) => (Array.isArray(value) ? value : [value]))
        .filter(Boolean)
    : []

  return [...normalizedMessages, ...fieldMessages]
}

const resolveProfileFieldErrors = (error: unknown): ProfileFieldErrors => {
  const responseStatus = (error as { response?: { status?: number } }).response?.status

  if (responseStatus === 409) {
    return {
      form: '',
      fullName: '',
      username: 'This username is already taken.',
    }
  }

  const nextErrors: ProfileFieldErrors = {
    form: '',
    fullName: '',
    username: '',
  }

  for (const message of extractErrorMessages(error)) {
    const normalizedMessage = message.toLowerCase()

    if (
      !nextErrors.username &&
      (normalizedMessage.includes('username') || normalizedMessage.includes('user name'))
    ) {
      nextErrors.username = message
      continue
    }

    if (
      !nextErrors.fullName &&
      (normalizedMessage.includes('full name') || normalizedMessage.includes('fullname'))
    ) {
      nextErrors.fullName = message
      continue
    }

    if (!nextErrors.form) {
      nextErrors.form = message
    }
  }

  if (!nextErrors.form && !nextErrors.fullName && !nextErrors.username) {
    nextErrors.form = 'Unable to save profile right now.'
  }

  return nextErrors
}

export default function AccountScreen() {
  const colors = useThemeColors()

  const router = useRouter()
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()
  const scrollViewRef = useRef<ScrollViewType>(null)
  const fullNameInputRef = useRef<TextInput>(null)
  const focusedFieldRef = useRef<FocusableField | null>(null)
  const focusedInputRef = useRef<TextInput | null>(null)
  const usernameInputRef = useRef<TextInput>(null)
  const { user } = useAuthStore()
  const setPendingFeedbackMessage = useProfileUiStore((state) => state.setPendingFeedbackMessage)
  const { mutateAsync: updateProfile, isPending: isSaving } = useUpdateProfile()

  const initialFullName = useMemo(() => {
    return (
      user?.fullName?.trim() || [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim()
    )
  }, [user?.firstName, user?.fullName, user?.lastName])
  const initialUsername = useMemo(() => normalizeUsername(user?.username ?? ''), [user?.username])
  const displayName = useMemo(
    () =>
      getDisplayName({
        email: user?.email,
        firstName: user?.firstName,
        fullName: user?.fullName,
        lastName: user?.lastName,
      }),
    [user?.email, user?.firstName, user?.fullName, user?.lastName],
  )

  const [fullName, setFullName] = useState(initialFullName)
  const [username, setUsername] = useState(initialUsername)
  const [debouncedUsername, setDebouncedUsername] = useState(initialUsername)
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({
    form: '',
    fullName: '',
    username: '',
  })
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false)
  const [keyboardHeight, setKeyboardHeight] = useState(0)

  const trimmedFullName = fullName.trim()
  const normalizedUsername = normalizeUsername(username)
  const hasUsernameChanged = normalizedUsername !== initialUsername
  const clientFullNameError = getFullNameError(fullName)
  const clientUsernameError = getUsernameError(normalizedUsername)
  const resolvedFullNameError = fieldErrors.fullName || clientFullNameError
  const resolvedUsernameError = fieldErrors.username || clientUsernameError
  const shouldCheckUsername =
    hasUsernameChanged && normalizedUsername.length > 0 && !clientUsernameError
  const usernameAvailability = useUsernameAvailability(debouncedUsername, shouldCheckUsername)
  const isCheckingUsername =
    shouldCheckUsername &&
    (debouncedUsername !== normalizedUsername || usernameAvailability.isFetching)
  const isUsernameTaken = shouldCheckUsername && usernameAvailability.data?.available === false
  const isUsernameAvailable = shouldCheckUsername && usernameAvailability.data?.available === true

  const previewName = trimmedFullName || displayName
  const previewHandle = normalizedUsername || 'username'
  const isDirty = trimmedFullName !== initialFullName || normalizedUsername !== initialUsername
  const saveDisabled =
    !isDirty ||
    Boolean(resolvedFullNameError) ||
    Boolean(resolvedUsernameError) ||
    isCheckingUsername ||
    isUsernameTaken ||
    isSaving

  const scrollFieldIntoView = useCallback((field: FocusableField, input: TextInput | null) => {
    const nodeHandle = input ? findNodeHandle(input) : null
    if (!nodeHandle) return

    const additionalOffset = field === 'username' ? 130 : 96
    scrollViewRef.current?.scrollResponderScrollNativeHandleToKeyboard(
      nodeHandle,
      additionalOffset,
      true,
    )
  }, [])

  const handleFieldFocus = useCallback(
    (field: FocusableField, input: TextInput | null) => {
      focusedFieldRef.current = field
      focusedInputRef.current = input

      const scrollToField = () => {
        scrollFieldIntoView(field, input)
      }

      requestAnimationFrame(scrollToField)
      setTimeout(scrollToField, 48)
      setTimeout(scrollToField, 180)
    },
    [scrollFieldIntoView],
  )

  const handleFieldBlur = useCallback(() => {
    focusedFieldRef.current = null
    focusedInputRef.current = null
  }, [])

  useEffect(() => {
    if (!user) {
      return
    }

    setFullName((currentFullName) => currentFullName || initialFullName)
    setUsername((currentUsername) => currentUsername || initialUsername)
    setDebouncedUsername((currentDebouncedUsername) => currentDebouncedUsername || initialUsername)
  }, [initialFullName, initialUsername, user])

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedUsername(normalizedUsername)
    }, 280)

    return () => clearTimeout(timer)
  }, [normalizedUsername])

  useEffect(() => {
    setFieldErrors((currentErrors) => ({
      ...currentErrors,
      form: '',
      fullName: '',
    }))
  }, [fullName])

  useEffect(() => {
    setFieldErrors((currentErrors) => ({
      ...currentErrors,
      form: '',
      username: '',
    }))
  }, [username])

  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', (event) => {
      setIsKeyboardVisible(true)
      setKeyboardHeight(event.endCoordinates.height)

      if (focusedFieldRef.current && focusedInputRef.current) {
        scrollFieldIntoView(focusedFieldRef.current, focusedInputRef.current)
      }
    })
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      setIsKeyboardVisible(false)
      setKeyboardHeight(0)
    })

    return () => {
      showSubscription.remove()
      hideSubscription.remove()
    }
  }, [scrollFieldIntoView])

  usePreventRemove(isDirty && !isSaving, ({ data }) => {
    Alert.alert('Discard changes?', 'You have unsaved profile edits. Leave without saving?', [
      {
        text: 'Stay',
        style: 'cancel',
      },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          navigation.dispatch(data.action)
        },
      },
    ])
  })

  const closeAccountScreen = useCallback(() => {
    if (router.canGoBack()) {
      router.back()
      return
    }

    router.replace('/(tabs)/profile')
  }, [router])

  if (!user) {
    return (
      <View className="flex-1 items-center justify-center bg-bg-primary">
        <ActivityIndicator color={colors.brand.primary} size="large" />
      </View>
    )
  }

  const usernameError = resolvedUsernameError || (isUsernameTaken ? 'Username already taken' : '')
  const usernameStatus = isCheckingUsername
    ? 'Checking availability...'
    : isUsernameAvailable
      ? 'Username available'
      : hasUsernameChanged && usernameAvailability.error
        ? 'Unable to verify right now.'
        : 'This is your public handle across Velora.'

  const handleSubmit = async () => {
    Keyboard.dismiss()
    setFieldErrors((currentErrors) => ({
      ...currentErrors,
      form: '',
    }))

    if (saveDisabled) {
      return
    }

    const payload: UserProfileUpdateInput = {}

    if (trimmedFullName !== initialFullName) {
      payload.fullName = trimmedFullName
    }

    if (normalizedUsername !== initialUsername) {
      payload.username = normalizedUsername
    }

    try {
      await updateProfile(payload)
      setPendingFeedbackMessage('Profile updated')
      closeAccountScreen()
    } catch (error) {
      setFieldErrors(resolveProfileFieldErrors(error))
    }
  }

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-bg-primary"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <View className="flex-1">
          <ScrollView
            ref={scrollViewRef}
            className="flex-1"
            contentContainerStyle={{
              paddingBottom:
                148 + Math.max(insets.bottom, 20) + (isKeyboardVisible ? keyboardHeight : 0),
              paddingHorizontal: 24,
              paddingTop: insets.top + 14,
            }}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View className="flex-row items-center">
              <Pressable
                className="h-11 w-11 items-center justify-center rounded-full border border-border-warm bg-surface-card"
                disabled={isSaving}
                onPress={() => {
                  closeAccountScreen()
                }}
              >
                <MaterialIcons name="arrow-back" size={22} color={colors.text.primary} />
              </Pressable>

              <View className="ml-4 flex-1">
                <Text className="font-sans text-xs2 uppercase tracking-[1.2px] text-text-muted">
                  Account
                </Text>
                <Text className="mt-1 font-heading text-xl text-text-primary">Edit profile</Text>
              </View>
            </View>

            <View className="mt-6 items-center">
              <ChatAvatar name={previewName} picture={user.picture} size={96} />
              <Text
                className="mt-3 text-center font-heading text-[24px] leading-[30px] text-text-primary"
                numberOfLines={2}
              >
                {previewName}
              </Text>
              <Text className="mt-0.5 font-sans text-base2 text-text-secondary">
                @{previewHandle}
              </Text>
            </View>

            <View className="mt-7 gap-5">
              <AuthField
                ref={fullNameInputRef}
                label="Full name"
                icon="person-outline"
                placeholder="Your full name"
                value={fullName}
                onChangeText={setFullName}
                onFocus={() => handleFieldFocus('fullName', fullNameInputRef.current)}
                onBlur={handleFieldBlur}
                autoCapitalize="words"
                autoCorrect={false}
                editable={!isSaving}
                maxLength={MAX_FULL_NAME_LENGTH}
                returnKeyType="next"
                onSubmitEditing={() => usernameInputRef.current?.focus()}
                error={resolvedFullNameError}
                hint="Shown on your profile."
              />

              <AuthField
                ref={usernameInputRef}
                label="Username"
                icon="alternate-email"
                placeholder="username"
                value={username}
                onChangeText={(value) => setUsername(normalizeUsername(value))}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isSaving}
                maxLength={MAX_USERNAME_LENGTH}
                onFocus={() => handleFieldFocus('username', usernameInputRef.current)}
                onBlur={handleFieldBlur}
                returnKeyType="done"
                onSubmitEditing={() => {
                  void handleSubmit()
                }}
                error={usernameError}
                hint={usernameStatus}
              />
            </View>
          </ScrollView>

          <View
            className="border-t border-border-light bg-bg-primary px-6 pt-4"
            style={{ paddingBottom: Math.max(insets.bottom, 20) + 8 }}
          >
            {fieldErrors.form ? (
              <View className="mb-4 rounded-[18px] bg-surface-error px-4 py-3">
                <Text className="text-center text-base2 font-medium text-status-error">
                  {fieldErrors.form}
                </Text>
              </View>
            ) : null}

            <Pressable
              className={cn(
                'h-[52px] items-center justify-center rounded-full',
                saveDisabled ? 'bg-surface-disabled' : 'bg-brand',
              )}
              disabled={saveDisabled}
              onPress={() => {
                void handleSubmit()
              }}
            >
              {isSaving ? (
                <View className="flex-row items-center">
                  <ActivityIndicator color={colors.text.inverse} size="small" />
                  <Text className="ml-2 text-base font-bold text-white">Saving...</Text>
                </View>
              ) : (
                <View className="flex-row items-center">
                  <Text
                    className={cn(
                      'text-base font-bold',
                      saveDisabled ? 'text-text-muted' : 'text-white',
                    )}
                  >
                    Save changes
                  </Text>
                  {!saveDisabled ? (
                    <MaterialIcons
                      name="check"
                      size={18}
                      color={colors.text.inverse}
                      style={{ marginLeft: 8 }}
                    />
                  ) : null}
                </View>
              )}
            </Pressable>
          </View>
        </View>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
  )
}
