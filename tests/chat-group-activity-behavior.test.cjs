const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

const { loadTypeScriptModule } = require('./chat-timeline-test-utils.cjs')

const { describeGroupActivity } = loadTypeScriptModule({
  filename: path.join(__dirname, '..', 'src/lib/groupActivity.ts'),
})

const sentence = (presentation) => presentation.parts.map((part) => part.text).join('')
const activity = (type, extra = {}) => ({
  type,
  actorUserId: 'a',
  actorName: 'Tài',
  targetUserId: 'b',
  targetName: 'Hiếu',
  ...extra,
})

test('group rows name both people and set the names in bold', () => {
  const added = describeGroupActivity(activity('MEMBER_ADDED'))

  assert.equal(sentence(added), 'Tài added Hiếu')
  assert.deepEqual(
    added.parts.filter((part) => part.strong).map((part) => part.text),
    ['Tài', 'Hiếu'],
  )
})

test('the viewer reads as "you" on either side of the action', () => {
  const type = 'MEMBER_PROMOTED'

  assert.equal(
    sentence(describeGroupActivity(activity(type), { viewerId: 'a' })),
    'You made Hiếu an admin',
  )
  assert.equal(
    sentence(describeGroupActivity(activity(type), { viewerId: 'b' })),
    'Tài made you an admin',
  )
})

test('removals stand out and missing names fall back safely', () => {
  assert.equal(describeGroupActivity(activity('MEMBER_REMOVED')).tone, 'danger')
  assert.equal(describeGroupActivity(activity('MEMBER_LEFT')).tone, 'muted')

  const unnamed = activity('MEMBER_ADDED', { actorName: '', targetName: undefined })
  assert.equal(sentence(describeGroupActivity(unnamed)), 'A member added a member')
  assert.equal(
    sentence(describeGroupActivity(unnamed, { actorFallbackName: 'Quân' })),
    'Quân added a member',
  )
  assert.equal(describeGroupActivity(activity('SOMETHING_NEW')), null)
})
