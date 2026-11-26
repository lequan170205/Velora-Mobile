const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

test('settings keeps local auth until remote logout succeeds', () => {
  const source = read('app/settings.tsx')

  assert.match(source, /let shouldClearAuth = false/)
  assert.match(source, /authTokenSession\.runLogoutCleanup\(logoutGeneration/)
  assert.match(source, /const logoutResult =[\s\S]{0,120}await performLogoutPushTokenCleanup\(\)/)
  assert.match(
    source,
    /if \(!logoutResult\.ok\) \{\s*setFeedbackMessage\([\s\S]{0,160}"Couldn't sign out\. Try again\.",?\s*\)\s*return/,
  )
  // Deleting the account signs out the same way, and only after the server succeeded.
  assert.match(
    source,
    /\(action === 'sign-out' \|\| action === 'delete-account'\) &&\s*shouldClearAuth &&\s*authTokenSession\.finishLogout\(logoutGeneration, clearAuth\)/,
  )
  // Deletion must not log out first: that would revoke the session it needs.
  assert.match(
    source,
    /action === 'delete-account'\s*\?\s*await performAccountDeletionCleanup\(\)\s*:\s*await performLogoutPushTokenCleanup\(\)/,
  )
  assert.doesNotMatch(source, /if \(action === 'sign-out'\) \{\s*clearAuth\(\)/)
})

test('profile completion keeps local auth until remote logout succeeds', () => {
  const source = read('app/complete-profile.tsx')

  assert.match(source, /let shouldClearAuth = false/)
  assert.match(source, /authTokenSession\.runLogoutCleanup\(logoutGeneration/)
  assert.match(source, /const logoutResult = await performLogoutPushTokenCleanup\(\)/)
  assert.match(
    source,
    /if \(!logoutResult\.ok\) \{\s*setError\('Unable to sign out\. Check your connection and try again\.'\)\s*return/,
  )
  assert.match(
    source,
    /if \(shouldClearAuth\) authTokenSession\.finishLogout\(logoutGeneration, clearAuth\)/,
  )
})
