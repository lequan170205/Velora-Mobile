const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

const loadTypeScriptModule = (file) => {
  const source = fs.readFileSync(file, 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: file,
  }).outputText
  const loadedModule = { exports: {} }
  const evaluate = new Function('require', 'module', 'exports', compiled)
  evaluate(require, loadedModule, loadedModule.exports)
  return loadedModule.exports
}

const { shouldMirrorLocalPreview } = loadTypeScriptModule(
  path.join(root, 'src/lib/call/callVideoState.ts'),
)

test('the self-view is mirrored for the front camera and not for the rear camera', () => {
  assert.equal(shouldMirrorLocalPreview('user'), true)
  assert.equal(shouldMirrorLocalPreview('environment'), false)
})

test('the call screen mirrors only the local preview, and only by camera facing', () => {
  const screen = read('app/call/[id].tsx')
  assert.match(screen, /mirror=\{shouldMirrorLocalPreview\(cameraFacing\)\}/)
  assert.match(screen, /key="remote-video"[\s\S]*?mirror=\{false\}/)
  assert.equal((screen.match(/mirror\n/g) ?? []).length, 0, 'no unconditional mirror prop')
})
