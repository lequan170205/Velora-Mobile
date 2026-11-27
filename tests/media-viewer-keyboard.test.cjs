const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const { createDeferred, loadTypeScriptModule } = require('./chat-timeline-test-utils.cjs')

const root = path.join(__dirname, '..')

const load = ({ visible }) => {
  const calls = []
  const closed = createDeferred()
  const { runAfterKeyboardCloses } = loadTypeScriptModule({
    filename: path.join(root, 'src/lib/runAfterKeyboardCloses.ts'),
    mocks: {
      'react-native': { Keyboard: { dismiss: () => calls.push('blur') } },
      'react-native-keyboard-controller': {
        KeyboardController: {
          isVisible: () => visible,
          dismiss: () => {
            calls.push('close')
            return closed.promise
          },
        },
      },
    },
  })

  return { calls, closed, run: () => runAfterKeyboardCloses(() => calls.push('open')) }
}

test('without a keyboard the focused input is dropped and the overlay opens at once', () => {
  const { calls, run } = load({ visible: false })

  run()

  assert.deepEqual(calls, ['blur', 'open'])
})

test('with a keyboard up the overlay waits until it has closed', async () => {
  const { calls, closed, run } = load({ visible: true })

  run()
  assert.deepEqual(calls, ['close'])

  closed.resolve()
  await closed.promise
  await Promise.resolve()

  assert.deepEqual(calls, ['close', 'open'])
})

test('the overlay still opens, once, if the keyboard never reports that it closed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { calls, closed, run } = load({ visible: true })

  run()
  t.mock.timers.tick(500)
  assert.deepEqual(calls, ['close', 'open'])

  closed.resolve()
  await closed.promise
  await Promise.resolve()

  assert.deepEqual(calls, ['close', 'open'])
})

test('the media viewer closes the keyboard before it measures and presents', () => {
  const provider = fs.readFileSync(
    path.join(root, 'src/providers/ChatMediaViewerProvider.tsx'),
    'utf8',
  )

  assert.match(provider, /runAfterKeyboardCloses\(\(\) => \{[\s\S]*?measure\(sourceRef\)/)
})
