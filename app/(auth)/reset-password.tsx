import { MaterialIcons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BackHandler, Text, View } from 'react-native'

import { authApi } from '../../src/api/auth.api'
import { AuthField } from '../../src/components/auth/AuthField'
import { AuthFlowLayout } from '../../src/components/auth/AuthFlowLayout'
import { AuthPrimaryButton } from '../../src/components/auth/AuthPrimaryButton'
import { OtpCodeInput } from '../../src/components/auth/OtpCodeInput'
import { colors } from '../../src/constants/theme'

import type { TextInput } from 'react-native'

const CODE_LENGTH = 6

type Step = 'code' | 'password' | 'done'

type RequestError = Error & {
  response?: { status?: number; data?: { message?: string | string[] } }
}

const getRequestMessage = (err: unknown) => {
  const message = (err as RequestError).response?.data?.message
  return Array.isArray(message) ? message[0] : message
}

export default function ResetPasswordScreen() {
  const router = useRouter()
  const otpInputRef = useRef<TextInput>(null)
  const newPasswordInputRef = useRef<TextInput>(null)
  const params = useLocalSearchParams<{ email?: string; sent?: string }>()
  const email = useMemo(() => {
    if (Array.isArray(params.email)) return params.email[0] ?? ''
    return params.email ?? ''
  }, [params.email])
  const sent = Array.isArray(params.sent) ? params.sent[0] : params.sent

  const [step, setStep] = useState<Step>('code')
  const [token, setToken] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')

  const notice = sent === '1' ? `Reset code sent to ${email}.` : ''

  const goBack = () => {
    if (step === 'password') {
      setError('')
      setStep('code')
      return
    }
    router.back()
  }

  // Android back on the password step returns to the code step, like the header arrow.
  useEffect(() => {
    if (step !== 'password') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setError('')
      setStep('code')
      return true
    })
    return () => subscription.remove()
  }, [step])

  useEffect(() => {
    if (step === 'password') newPasswordInputRef.current?.focus()
  }, [step])

  const handleVerify = async (code = token) => {
    if (isLoading) return

    if (code.trim().length < CODE_LENGTH) {
      setError('Enter the 6-digit reset code.')
      return
    }

    try {
      setIsLoading(true)
      setError('')
      await authApi.verifyResetCode({ email, token: code.trim() })
      setStep('password')
    } catch (err: unknown) {
      setError(getRequestMessage(err) || 'Could not verify the reset code.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleCodeChange = (nextCode: string) => {
    setToken(nextCode)
    if (error) setError('')
    if (nextCode.length === CODE_LENGTH) void handleVerify(nextCode)
  }

  const handleReset = async () => {
    if (isLoading) return

    if (!newPassword) {
      setError('Create a new password.')
      return
    }

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }

    try {
      setIsLoading(true)
      setError('')
      await authApi.resetPassword({ email, token: token.trim(), newPassword })
      setStep('done')
    } catch (err: unknown) {
      const message = getRequestMessage(err)
      // The code expired or was used between steps: send the user back to enter a new one.
      if ((err as RequestError).response?.status === 400) {
        setToken('')
        setStep('code')
        setError(message || 'This reset code is no longer valid. Request a new one.')
        return
      }
      setError(message || 'Failed to reset password.')
    } finally {
      setIsLoading(false)
    }
  }

  const title =
    step === 'done'
      ? 'Password updated'
      : step === 'password'
        ? 'Create a new password'
        : 'Enter your reset code'

  const subtitle =
    step === 'done' ? (
      'Your account is ready. Use your new password the next time you sign in.'
    ) : step === 'password' ? (
      <Text className="text-base2 font-sans leading-6 text-text-secondary">
        Choose a new password for <Text className="font-semibold text-text-primary">{email}</Text>.
      </Text>
    ) : (
      <Text className="text-base2 font-sans leading-6 text-text-secondary">
        Enter the 6-digit code sent to{' '}
        <Text className="font-semibold text-text-primary">{email}</Text>.
      </Text>
    )

  return (
    <AuthFlowLayout
      title={title}
      subtitle={subtitle}
      onBack={goBack}
      progressActive={step === 'code' ? 2 : 3}
      progressTotal={3}
      footer={
        step === 'done' ? (
          <AuthPrimaryButton
            label="Back to sign in"
            onPress={() => router.replace(`/(auth)/login?email=${encodeURIComponent(email)}`)}
          />
        ) : (
          <View>
            {error ? (
              <View className="mb-4 rounded-[16px] bg-surface-error px-4 py-3">
                <Text className="text-center text-base2 font-medium text-status-error-text">
                  {error}
                </Text>
              </View>
            ) : null}

            {step === 'code' ? (
              <AuthPrimaryButton
                label="Verify code"
                onPress={() => handleVerify()}
                disabled={isLoading}
                isLoading={isLoading}
                trailingIcon="arrow-forward"
              />
            ) : (
              <AuthPrimaryButton
                label="Update password"
                onPress={handleReset}
                disabled={isLoading}
                isLoading={isLoading}
                trailingIcon="check"
              />
            )}
          </View>
        )
      }
    >
      {step === 'code' ? (
        <>
          {notice ? (
            <View className="mb-4 rounded-[16px] bg-surface-accent px-4 py-3">
              <Text className="text-center text-base2 font-medium text-brand-text">{notice}</Text>
            </View>
          ) : null}

          <OtpCodeInput
            value={token}
            onChangeText={handleCodeChange}
            label="Reset code"
            inputRef={otpInputRef}
            hasError={Boolean(error)}
            onSubmitEditing={() => handleVerify()}
          />
        </>
      ) : step === 'password' ? (
        <AuthField
          ref={newPasswordInputRef}
          label="New password"
          icon="lock-outline"
          placeholder="At least 8 characters"
          value={newPassword}
          onChangeText={setNewPassword}
          autoCorrect={false}
          secureTextEntry={!showPassword}
          onToggleSecure={() => setShowPassword((currentValue) => !currentValue)}
          returnKeyType="done"
          onSubmitEditing={handleReset}
        />
      ) : (
        <View className="rounded-[20px] border border-border-warm bg-surface-card px-5 py-6">
          <View className="h-12 w-12 items-center justify-center rounded-[16px] bg-brand-soft">
            <MaterialIcons name="check-circle-outline" size={24} color={colors.brand.tertiary} />
          </View>
          <Text className="mt-4 font-heading text-xl leading-[26px] text-text-primary">
            You&apos;re all set
          </Text>
          <Text className="font-sans mt-2 text-base2 leading-6 text-text-secondary">
            Your password has been updated successfully for{' '}
            <Text className="font-semibold text-text-primary">{email}</Text>.
          </Text>
        </View>
      )}
    </AuthFlowLayout>
  )
}
