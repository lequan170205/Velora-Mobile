type ResponseErrorLike = {
  response?: {
    status?: number
    data?: {
      message?: string | string[]
    }
  }
}

export type SignInErrorResolution =
  { type: 'verify-email'; email: string } | { type: 'error'; message: string }

export const extractAuthErrorMessage = (error: unknown): string | undefined => {
  const responseMessage = (error as ResponseErrorLike | null)?.response?.data?.message

  if (Array.isArray(responseMessage)) {
    const first = responseMessage.find((item) => typeof item === 'string' && item.trim().length > 0)
    return first?.trim()
  }

  if (typeof responseMessage === 'string' && responseMessage.trim().length > 0) {
    return responseMessage.trim()
  }

  return undefined
}

export const isBannedAccountMessage = (message?: string): boolean =>
  typeof message === 'string' && /banned/i.test(message)

export const resolvePasswordLoginError = (error: unknown, email: string): SignInErrorResolution => {
  const response = (error as ResponseErrorLike | null)?.response
  const responseMessage = extractAuthErrorMessage(error)

  if (response?.status === 403) {
    if (responseMessage && isBannedAccountMessage(responseMessage)) {
      return { type: 'error', message: responseMessage }
    }

    return { type: 'verify-email', email }
  }

  return {
    type: 'error',
    message: responseMessage || 'Login failed',
  }
}

export const resolveSocialLoginHttpError = (
  error: unknown,
  email: string | undefined,
  fallbackMessage: string,
): SignInErrorResolution | null => {
  const response = (error as ResponseErrorLike | null)?.response
  if (!response) {
    return null
  }

  const responseMessage = extractAuthErrorMessage(error)

  if (response.status === 403) {
    if (responseMessage && isBannedAccountMessage(responseMessage)) {
      return { type: 'error', message: responseMessage }
    }

    const trimmedEmail = email?.trim()
    if (trimmedEmail) {
      return { type: 'verify-email', email: trimmedEmail }
    }

    return {
      type: 'error',
      message: responseMessage || fallbackMessage,
    }
  }

  return {
    type: 'error',
    message: responseMessage || fallbackMessage,
  }
}
