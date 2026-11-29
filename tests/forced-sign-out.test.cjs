const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

const refreshWith = async ({ status, signInDuringClear = false }) => {
  let generation = 3
  const authTokenSession = {
    getGeneration: () => generation,
    waitForWrites: async () => undefined,
    canRestore: async () => true,
    getRefreshToken: async () => 'refresh-token',
    getOrCreateRefreshRequestId: async () => 'request-id',
    clear: async () => {
      generation += signInDuringClear ? 2 : 1
    },
  }
  const apiClient = {
    interceptors: { request: { use() {} }, response: { use() {} } },
    post: async () => {
      throw { isAxiosError: true, response: status ? { status } : undefined }
    },
  }
  const compiled = ts.transpileModule(read('src/api/client.ts'), {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: 9 },
  }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(
    (name) =>
      name === 'axios'
        ? { create: () => apiClient, isAxiosError: (error) => Boolean(error?.isAxiosError) }
        : { authTokenSession },
    loaded,
    loaded.exports,
  )
  let expired = 0
  loaded.exports.onSessionExpired(() => (expired += 1))
  await assert.rejects(loaded.exports.refreshAccessToken())
  return expired
}

test('a rejected refresh token reports the session as expired', async () => {
  assert.equal(await refreshWith({ status: 401 }), 1)
  assert.equal(await refreshWith({ status: 403 }), 1)
})

test('network and server errors keep the session', async () => {
  assert.equal(await refreshWith({ status: undefined }), 0)
  assert.equal(await refreshWith({ status: 503 }), 0)
})

test('a newer sign-in is not signed out by an older refresh', async () => {
  assert.equal(await refreshWith({ status: 401, signInDuringClear: true }), 0)
})

test('the app signs out and drops cached queries when the session expires', () => {
  assert.match(
    read('src/providers/AuthProvider.tsx'),
    /onSessionExpired\(\(\) => \{\s*queryClient\.clear\(\)\s*clearAuth\(\)/,
  )
})
