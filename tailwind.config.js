const plugin = require('tailwindcss/plugin')

const { classTokens, darkColors, lightColors } = require('./src/constants/palette')

const light = classTokens(lightColors)
const dark = classTokens(darkColors)
const themedNames = Object.keys(light).filter((name) => light[name] !== dark[name])
const HEX = /^#[0-9a-f]{6}$/i

// A themed colour is stored as "r g b" so opacity modifiers (bg-x/60) keep working.
// Translucent ones already carry their alpha and are stored whole.
const toVariables = (tokens) =>
  Object.fromEntries(
    themedNames.map((name) => {
      const value = tokens[name]
      const channels = HEX.test(value)
        ? [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)).join(' ')
        : value
      return [`--color-${name}`, channels]
    }),
  )

const colors = Object.fromEntries(
  Object.entries(light).map(([name, value]) => {
    if (!themedNames.includes(name)) return [name, value]
    return [
      name,
      HEX.test(value) ? `rgb(var(--color-${name}) / <alpha-value>)` : `var(--color-${name})`,
    ]
  }),
)

/** @type {import('tailwindcss').Config} */
module.exports = {
  // "class" lets the app force light or dark from Settings as well as follow the system.
  darkMode: 'class',
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  // `font-medium`/`font-semibold`/`font-bold` must select only the Inter file
  // named in theme.fontFamily below. With the core fontWeight utility they also
  // set fontWeight, and Android then renders Roboto because no bold variant of
  // that single-weight family is registered.
  corePlugins: { fontWeight: false },
  theme: {
    extend: {
      colors,
      fontSize: {
        xs2: ['11px', { lineHeight: '16px' }],
        sm2: ['13px', { lineHeight: '18px' }],
        base2: ['14px', { lineHeight: '20px' }],
        base: ['15px', { lineHeight: '22px' }],
        md: ['16px', { lineHeight: '22px' }],
        lg: ['18px', { lineHeight: '26px' }],
        xl: ['22px', { lineHeight: '30px' }],
        xxl: ['28px', { lineHeight: '36px' }],
        display: ['32px', { lineHeight: '40px' }],
        hero: ['34px', { lineHeight: '42px' }],
      },
      fontFamily: {
        sans: ['Inter_400Regular'],
        medium: ['Inter_500Medium'],
        semibold: ['Inter_600SemiBold'],
        bold: ['Inter_700Bold'],
        display: ['SpaceGrotesk_700Bold'],
        heading: ['SpaceGrotesk_600SemiBold'],
      },
      borderRadius: {
        sm: '8px',
        md: '12px',
        lg: '16px',
        xl: '20px',
        badge: '14px',
        'avatar-sm': '18px',
        avatar: '28px',
        'avatar-lg': '80px',
        'bubble-sm': '4px',
        full: '9999px',
      },
      spacing: {
        4.5: '18px',
        13: '52px',
        14: '56px',
        18: '72px',
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({
        ':root': toVariables(light),
        // A media query rather than `.dark:root`, which Tailwind drops unless a source file
        // happens to contain the word "dark". NativeWind reads both the same way.
        '@media (prefers-color-scheme: dark)': { ':root': toVariables(dark) },
      })
    }),
  ],
}
