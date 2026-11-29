const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const sources = (dir) =>
  fs
    .readdirSync(path.join(root, dir), { recursive: true })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => path.join(dir, file))

test('every bottom sheet modal closes on Android Back instead of leaving the screen', () => {
  const sheets = [...sources('app'), ...sources('src')].filter((file) =>
    /<BottomSheetModal\s*\n/.test(fs.readFileSync(path.join(root, file), 'utf8')),
  )
  assert.ok(sheets.length >= 12)
  for (const file of sheets) {
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /useCloseSheetOnBack\(/, file)
  }
})
