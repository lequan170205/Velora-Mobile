const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

test('avatar uploads ask the server for an avatars/ key', () => {
  const mediaApi = read('src/api/media.api.ts')
  assert.match(mediaApi, /getAvatarUploadUrl[\s\S]*?'\/media\/upload-url', \{ \.\.\.data, purpose: 'avatar' \}/)

  const hook = read('src/hooks/useProfile.ts')
  assert.match(hook, /mediaApi\.getAvatarUploadUrl\(/)
  assert.match(hook, /if \(!uploadResponse\.ok\)/)
})

test('a failed avatar change tells the user instead of failing silently', () => {
  const profile = read('app/(tabs)/profile.tsx')
  assert.match(profile, /updateAvatar\(result\.assets\[0\]\.uri, \{\s*onError:/)
})

test('a saved avatar shows at once instead of the stale cached /auth/me picture', () => {
  const hook = read('src/hooks/useProfile.ts')
  assert.match(hook, /onSuccess: async \(result\) => \{[\s\S]*?setUser\(\{ \.\.\.current, picture: result\.picture \}\)/)
})
