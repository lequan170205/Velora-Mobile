const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')

function loadLimitModule() {
  const compiled = ts.transpileModule(read('src/lib/conversation/groupMemberLimit.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  const module = { exports: {} }
  const isAxiosError = (error) => Boolean(error && error.isAxiosError)
  new Function('require', 'module', 'exports', compiled)(
    (name) => {
      if (name !== 'axios') throw new Error(`Unexpected dependency ${name}`)
      return { isAxiosError }
    },
    module,
    module.exports,
  )
  return module.exports
}

const axiosError = (status, data) => ({
  isAxiosError: true,
  message: `Request failed with status code ${status}`,
  response: { status, data },
})

test('group limit matches the server and leaves a seat for the creator', () => {
  const limit = loadLimitModule()
  assert.equal(limit.MAX_GROUP_MEMBERS, 100)
  assert.equal(limit.MAX_GROUP_INVITEES, 99)
  assert.equal(limit.isGroupFull(99), false)
  assert.equal(limit.isGroupFull(100), true)
  assert.equal(limit.isGroupFull(130), true)
})

test('shows the server reason for a refused group change, not the status line', () => {
  const { getGroupErrorMessage } = loadLimitModule()
  const full = 'This group already has the maximum of 100 members'
  assert.equal(getGroupErrorMessage(axiosError(409, { message: full })), full)
  assert.equal(
    getGroupErrorMessage(axiosError(400, { message: ['first problem', 'second'] })),
    'first problem',
  )
  assert.equal(
    getGroupErrorMessage(axiosError(500, { message: 'stack detail' })),
    'Please try again.',
  )
  assert.equal(getGroupErrorMessage(axiosError(409, 'not json')), 'Please try again.')
  assert.equal(getGroupErrorMessage(new Error('Offline')), 'Offline')
  assert.equal(getGroupErrorMessage(null, 'Fallback'), 'Fallback')
})

test('group screens respect the member limit', () => {
  const newGroup = read('app/conversation/new-group.tsx')
  assert.match(newGroup, /selectedIds\.size >= MAX_GROUP_INVITEES/)
  assert.match(newGroup, /next\.size < MAX_GROUP_INVITEES/)
  assert.match(newGroup, /getGroupErrorMessage\(error\)/)

  const info = read('app/conversation/[id]/info.tsx')
  assert.match(info, /canAddMembers && isGroupFull\(memberCount\)/)
  assert.match(info, /showAddMembers && canAddMembers && !isGroupFull\(memberCount\)/)
  assert.match(info, /Alert\.alert\('Unable to add member', getGroupErrorMessage\(error\)\)/)
})
