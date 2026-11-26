const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const { loadTypeScriptModule } = require('./chat-timeline-test-utils.cjs')

const root = path.join(__dirname, '..')
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')
const palette = require('../src/constants/palette.js')
const { darkColors, lightColors, classTokens } = palette

const listSources = (dir) =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name)
    if (entry.isDirectory()) return listSources(relative)
    return /\.tsx?$/.test(entry.name) ? [relative] : []
  })
const sources = [...listSources('app'), ...listSources('src')]

const shapeOf = (value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, shapeOf(value[key])]),
      )
    : typeof value

// ---- contrast ------------------------------------------------------------------------------

const parseColor = (value) => {
  if (value.startsWith('#')) {
    return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)).concat(1)
  }
  const parts = value.match(/[\d.]+/g).map(Number)
  return [parts[0], parts[1], parts[2], parts[3] ?? 1]
}
const over = (top, bottom) => {
  const [r, g, b, a] = parseColor(top)
  const base = parseColor(bottom)
  return [r, g, b].map((channel, index) => channel * a + base[index] * (1 - a))
}
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((channel) => {
    const unit = channel / 255
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (foreground, background) => {
  const [low, high] = [
    luminance(over(foreground, background)),
    luminance(parseColor(background).slice(0, 3)),
  ].sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

// [text, surface, minimum in light, minimum in dark]. The light minimums describe the design as it
// already shipped; dark is held to WCAG AA for anything meant to be read.
const READABLE_PAIRS = [
  ['text.primary', 'bg.primary', 7, 7],
  ['text.primary', 'surface.card', 7, 7],
  ['text.primary', 'surface.input', 7, 7],
  ['text.primary', 'surface.cream', 7, 7],
  ['text.secondary', 'bg.primary', 4.4, 4.5],
  ['text.secondary', 'surface.card', 4.4, 4.5],
  ['text.secondary', 'surface.muted', 4, 4.5],
  ['text.tertiary', 'bg.primary', 2.4, 3],
  ['text.warm', 'surface.muted', 4.5, 4.5],
  ['text.placeholder', 'surface.placeholder', 4.5, 4.5],
  ['bubble.incomingText', 'bubble.incoming', 7, 7],
  ['brand.text', 'bg.primary', 4.5, 4.5],
  ['brand.text', 'surface.accent', 4.5, 4.5],
  ['status.errorText', 'bg.primary', 4.5, 4.5],
  ['status.dangerText', 'surface.error', 4.5, 4.5],
  ['status.successDeep', 'surface.success', 4.5, 4.5],
  ['reel.ink', 'reel.canvas', 7, 7],
  ['reel.ink', 'reel.card', 7, 7],
  ['reel.onInk', 'reel.ink', 7, 7],
  ['reel.inkSecondary', 'reel.card', 3.5, 4.5],
  ['text.inverse', 'surface.toast', 7, 7],
  ['text.onInverse', 'surface.inverse', 7, 7],
  ['brand.ink', 'text.inverse', 4.5, 4.5],
]
const pick = (colors, pathName) => pathName.split('.').reduce((node, key) => node[key], colors)

test('light and dark palettes have exactly the same tokens', () => {
  assert.deepEqual(shapeOf(darkColors), shapeOf(lightColors))
  assert.deepEqual(Object.keys(classTokens(darkColors)), Object.keys(classTokens(lightColors)))
})

test('text stays readable on its surface in both themes', () => {
  const failures = []
  for (const [text, surface, light, dark] of READABLE_PAIRS) {
    for (const [name, colors, minimum] of [
      ['light', lightColors, light],
      ['dark', darkColors, dark],
    ]) {
      const ratio = contrast(pick(colors, text), pick(colors, surface))
      if (ratio < minimum) {
        failures.push(`${name}: ${text} on ${surface} = ${ratio.toFixed(2)} (< ${minimum})`)
      }
    }
  }
  assert.deepEqual(failures, [])
})

test('dark surfaces are dark and layered above the canvas', () => {
  const level = (value) => luminance(parseColor(value).slice(0, 3))

  assert.ok(level(darkColors.bg.primary) < 0.02)
  assert.ok(level(darkColors.surface.card) > level(darkColors.bg.primary))
  assert.ok(level(darkColors.surface.modal) > level(darkColors.bg.primary))
  assert.ok(level(darkColors.reel.card) > level(darkColors.reel.canvas))

  // Controls sit above what holds them; a darker field or a darker focus looks sunken.
  const { bg, surface } = darkColors
  const ladder = [bg.primary, surface.cream, surface.muted, surface.card, surface.creamFocus]
  ladder.slice(1).forEach((value, index) => {
    assert.ok(level(value) > level(ladder[index]), `${value} should be above ${ladder[index]}`)
  })
})

test('every themed class name gets a variable for both themes', () => {
  const config = require('../tailwind.config.js')
  let base = null
  config.plugins[0].handler({ addBase: (styles) => (base = styles) })

  const light = base[':root']
  const dark = base['@media (prefers-color-scheme: dark)'][':root']
  assert.deepEqual(Object.keys(dark), Object.keys(light))
  assert.equal(config.darkMode, 'class')

  const lightTokens = classTokens(lightColors)
  const darkTokens = classTokens(darkColors)
  for (const [name, value] of Object.entries(config.theme.extend.colors)) {
    if (lightTokens[name] === darkTokens[name]) {
      assert.equal(value, lightTokens[name], name)
    } else {
      assert.ok(value.includes(`var(--color-${name})`), name)
      assert.ok(light[`--color-${name}`], name)
      assert.notEqual(dark[`--color-${name}`], light[`--color-${name}`], name)
    }
  }
  assert.equal(light['--color-bg-primary'], '255 255 255')
  assert.equal(dark['--color-bg-primary'], '18 17 16')
})

test('only colours shared by both themes are importable as constants', () => {
  const { fixedColors } = palette
  const walk = (node, trail) => {
    for (const [key, value] of Object.entries(node)) {
      const next = [...trail, key]
      if (value && typeof value === 'object' && !Array.isArray(value)) walk(value, next)
      else {
        assert.deepEqual(pick(lightColors, next.join('.')), value, next.join('.'))
        assert.deepEqual(pick(darkColors, next.join('.')), value, next.join('.'))
      }
    }
  }
  walk(fixedColors, [])
  assert.match(read('src/constants/theme.ts'), /export const colors = fixedColors/)
})

test('screens do not pin light-only chrome', () => {
  // White that is meant to stay white: over video or on the orange fill.
  const whiteAllowed = new Set([
    'src/components/home/InboxFilterChips.tsx',
    'src/components/reels/ReelFeedItem.tsx',
    'src/components/reels/ReelPlaybackOptionsSheet.tsx',
    'src/components/reels/create/capture-stage.tsx',
    'src/components/reels/create/shared-ui.tsx',
  ])
  const offenders = []
  for (const file of sources) {
    const source = read(file)
    if (/\bbg-white(?![\w/-])/.test(source) && !whiteAllowed.has(file))
      offenders.push(`${file}: bg-white`)
    if (/keyboardAppearance="light"/.test(source)) offenders.push(`${file}: light keyboard`)
    if (/<StatusBar style="dark"/.test(source)) offenders.push(`${file}: dark status bar text`)
    if (/tint="light"/.test(source)) offenders.push(`${file}: light blur`)
  }
  assert.deepEqual(offenders, [])
})

test('every bottom sheet sets its own background', () => {
  const offenders = sources.filter((file) => {
    const source = read(file)
    const sheets = source.match(/<(?:BottomSheetModal|BottomSheet)\n/g)?.length ?? 0
    const backgrounds = source.match(/backgroundStyle=/g)?.length ?? 0
    return sheets > backgrounds
  })
  assert.deepEqual(offenders, [])
})

test('native projects let the system and the app choose the appearance', () => {
  const { expo } = JSON.parse(read('app.json'))
  assert.equal(expo.userInterfaceStyle, 'automatic')
  const splash = expo.plugins.find(
    (entry) => Array.isArray(entry) && entry[0] === 'expo-splash-screen',
  )
  assert.equal(splash[1].dark.backgroundColor, darkColors.bg.primary)
  assert.match(
    read('ios/veloraDev/Info.plist'),
    /<key>UIUserInterfaceStyle<\/key>\s*<string>Automatic<\/string>/,
  )
  const splashColors = JSON.parse(
    read('ios/veloraDev/Images.xcassets/SplashScreenBackground.colorset/Contents.json'),
  ).colors
  assert.ok(splashColors.some((entry) => entry.appearances?.[0]?.value === 'dark'))
})

// ---- the saved choice ------------------------------------------------------------------------

const loadThemeStore = ({ stored = null, failReads = false } = {}) => {
  const calls = { applied: [], saved: [] }
  const exports = loadTypeScriptModule({
    filename: path.join(root, 'src/stores/themeStore.ts'),
    mocks: {
      'expo-secure-store': {
        getItem: () => {
          if (failReads) throw new Error('keychain locked')
          return stored
        },
        setItem: (key, value) => calls.saved.push([key, value]),
      },
      nativewind: { colorScheme: { set: (value) => calls.applied.push(value) } },
      zustand: require('zustand'),
    },
  })
  return { ...exports, calls }
}

test('a saved light or dark choice is applied before the app renders', () => {
  const store = loadThemeStore({ stored: 'dark' })
  store.initializeThemePreference()

  assert.deepEqual(store.calls.applied, ['dark'])
  assert.equal(store.useThemeStore.getState().preference, 'dark')
  assert.match(read('app/_layout.tsx'), /^initializeThemePreference\(\)$/m)
})

test('without a usable saved choice the app follows the system', () => {
  for (const options of [{}, { stored: 'sepia' }, { failReads: true }]) {
    const warn = console.warn
    console.warn = () => {}
    try {
      const store = loadThemeStore(options)
      store.initializeThemePreference()
      assert.deepEqual(store.calls.applied, [])
      assert.equal(store.useThemeStore.getState().preference, 'system')
    } finally {
      console.warn = warn
    }
  }
})

test('choosing an appearance applies and remembers it', () => {
  const store = loadThemeStore()
  store.useThemeStore.getState().setPreference('light')
  store.useThemeStore.getState().setPreference('system')

  assert.deepEqual(store.calls.applied, ['light', 'system'])
  assert.deepEqual(
    store.calls.saved.map(([, value]) => value),
    ['light', 'system'],
  )
  assert.match(store.calls.saved[0][0], /^[\w.-]+$/)
  assert.match(read('app/settings.tsx'), /<AppearancePicker \/>/)
})

test('colour class names refer to colours that exist', () => {
  // An unknown class sets no colour, so the text falls back to black and vanishes in dark.
  const known = new Set(Object.keys(classTokens(lightColors)))
  const pattern =
    /(?<![\w-])(?:text|bg|border)-((?:bg|text|surface|border|reel|brand|status|media|bubble|call)(?:-[a-z]+)+)(?![\w[])/g
  const offenders = sources.flatMap((file) =>
    [...read(file).matchAll(pattern)]
      .filter((match) => !known.has(match[1]))
      .map((match) => `${file}: ${match[0]}`),
  )
  assert.deepEqual(offenders, [])
})

test('the colour scheme is subscribed once, at the root', () => {
  const subscribers = sources.filter((file) => /\buseColorScheme\(\)/.test(read(file)))
  assert.deepEqual(subscribers, [path.join('src', 'providers', 'AppThemeProvider.tsx')])
  assert.match(
    read('app/_layout.tsx'),
    /<AppThemeProvider>\s*<RootAppShell[\s\S]*?\/>\s*<\/AppThemeProvider>/,
  )
})
