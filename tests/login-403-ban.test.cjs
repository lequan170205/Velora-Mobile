const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')

function loadLoginErrors() {
  const source = fs.readFileSync(path.join(root, 'src/lib/auth/loginErrors.ts'), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', compiled)(module, module.exports)
  return module.exports
}

const { resolvePasswordLoginError, resolveSocialLoginHttpError } = loadLoginErrors()

const httpError = (status, message, extra = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    code: 'ERR_BAD_REQUEST',
    response: {
      status,
      data: message === undefined ? {} : { statusCode: status, message },
    },
    ...extra,
  })

test('banned account 403 on password login shows the ban message instead of verify-email', () => {
  assert.deepEqual(
    resolvePasswordLoginError(httpError(403, 'This account has been banned.'), 'user@example.com'),
    { type: 'error', message: 'This account has been banned.' },
  )

  assert.deepEqual(
    resolvePasswordLoginError(
      httpError(403, 'Account is BANNED due to policy violations.'),
      'user@example.com',
    ),
    { type: 'error', message: 'Account is BANNED due to policy violations.' },
  )

  assert.deepEqual(
    resolvePasswordLoginError(
      httpError(403, ['This account has been banned.']),
      'user@example.com',
    ),
    { type: 'error', message: 'This account has been banned.' },
  )
})

test('unverified or generic 403 on password login keeps routing to verify-email', () => {
  assert.deepEqual(
    resolvePasswordLoginError(httpError(403, 'Please verify your email first.'), 'u@example.com'),
    { type: 'verify-email', email: 'u@example.com' },
  )

  assert.deepEqual(resolvePasswordLoginError(httpError(403, undefined), 'u@example.com'), {
    type: 'verify-email',
    email: 'u@example.com',
  })
})

test('non-403 password login failures preserve message or default to Login failed', () => {
  assert.deepEqual(
    resolvePasswordLoginError(httpError(401, 'Invalid credentials'), 'u@example.com'),
    { type: 'error', message: 'Invalid credentials' },
  )
  assert.deepEqual(resolvePasswordLoginError(new Error('Network Error'), 'u@example.com'), {
    type: 'error',
    message: 'Login failed',
  })
})

test('Google and Apple sign-in HTTP 403 banned responses show the ban message', () => {
  const bannedGoogleErr = httpError(403, 'This account has been banned.')
  assert.deepEqual(
    resolveSocialLoginHttpError(
      bannedGoogleErr,
      'user@example.com',
      'Google Sign-In failed. Please try again.',
    ),
    { type: 'error', message: 'This account has been banned.' },
  )

  assert.deepEqual(
    resolveSocialLoginHttpError(
      httpError(403, 'This account has been banned.'),
      undefined,
      'Sign in with Apple failed. Please try again.',
    ),
    { type: 'error', message: 'This account has been banned.' },
  )
})

test('non-banned social HTTP 403 routes to verify-email when email is known, otherwise shows error', () => {
  assert.deepEqual(
    resolveSocialLoginHttpError(
      httpError(403, 'Account not verified.'),
      'user@example.com',
      'Google Sign-In failed. Please try again.',
    ),
    { type: 'verify-email', email: 'user@example.com' },
  )

  assert.deepEqual(
    resolveSocialLoginHttpError(
      httpError(403, 'Account not verified.'),
      '',
      'Google Sign-In failed. Please try again.',
    ),
    { type: 'error', message: 'Account not verified.' },
  )

  const nativeGoogleCancel = Object.assign(new Error('cancelled'), { code: 'SIGN_IN_CANCELLED' })
  assert.equal(
    resolveSocialLoginHttpError(
      nativeGoogleCancel,
      undefined,
      'Google Sign-In failed. Please try again.',
    ),
    null,
  )
})

test('login screen handles HTTP errors before Google isErrorWithCode and delegates 403 mapping', () => {
  const loginSource = fs.readFileSync(path.join(root, 'app/(auth)/login.tsx'), 'utf8')

  assert.match(loginSource, /resolvePasswordLoginError\(err, email\)/)
  assert.match(loginSource, /resolveSocialLoginHttpError\(/)

  const googleCatch = loginSource.slice(
    loginSource.indexOf('const handleGoogleLogin'),
    loginSource.indexOf('const handleAppleLogin'),
  )
  const httpIdx = googleCatch.indexOf('resolveSocialLoginHttpError')
  const isErrorWithCodeIdx = googleCatch.indexOf('isErrorWithCode(err)')
  assert.ok(httpIdx > 0 && isErrorWithCodeIdx > httpIdx)
})
