// Single source of truth for Velora's colours in light and dark.
// Plain CommonJS so tailwind.config.js (class names) and src/constants/theme.ts (inline styles)
// read exactly the same values.

// primary is dark enough for white text on it (4.8:1, WCAG 1.4.3) and for brand icons on white
// (4.8:1, 1.4.11); the earlier #FF6B2C gave 2.8:1 and failed both. Light tints and glows elsewhere
// still use rgba(255,107,44,a), which is decorative.
const brand = {
  primary: '#CC4410',
  secondary: '#FF935B',
  tertiary: '#D85A21',
  gradient: ['#CC4410', '#E8541A'],
  // Deep orange for text on surfaces that stay white in both themes.
  ink: '#B24517',
}

// Vivid fills, dots and icons read well on both a white and a near-black canvas.
const vividStatus = {
  online: '#34C759',
  away: '#FF9500',
  offline: '#B1B1B1',
  error: '#FF3B30',
  success: '#34C759',
}

// Calls are a dark, media-first surface in both themes.
const call = {
  background: '#05090C',
  surface: '#171B1E',
  surfaceElevated: '#24282B',
  cameraOffSurface: '#303336',
  dock: 'rgba(32,34,35,0.90)',
  control: 'rgba(255,255,255,0.10)',
  topControl: 'rgba(12,14,17,0.42)',
  controlBorder: 'rgba(255,255,255,0.08)',
  endCall: '#FF163D',
  avatarFallback: '#7E858C',
  avatarBorder: 'rgba(255,255,255,0.16)',
  localAvatar: '#F1F2F4',
  localAvatarIcon: '#8B929B',
  voiceOverlay: 'rgba(18,21,23,0.64)',
  sheetHandle: 'rgba(247,247,248,0.65)',
  textPrimary: '#F7F7F8',
  textSecondary: 'rgba(247,247,248,0.64)',
  textMuted: 'rgba(247,247,248,0.54)',
  scrim: 'rgba(5,9,12,0.72)',
}

// Photos and video: chat media cards, viewer overlays, players and the creator's preview stage.
const media = {
  surface: '#111111',
  overlayBorder: 'rgba(255,255,255,0.18)',
  stage: '#17120F',
}

/** Values that do not change with the theme. Safe to read outside React. */
const fixedColors = {
  brand,
  status: vividStatus,
  text: { inverse: '#FFFFFF' },
  call,
  media,
  reel: { canvasDark: '#050505', accent: '#FF7A45' },
  bubble: { outgoing: '#CC4410', outgoingText: '#FFFFFF' },
}

const lightColors = {
  // Backgrounds — minimal neutral canvas
  bg: {
    primary: '#FFFFFF',
    secondary: '#F7F7F7',
    elevated: '#FFFFFF',
    glass: 'rgba(255,255,255,0.88)',
    glassBorder: 'rgba(17,17,17,0.05)',
    // Frost tint layer over BlurView (intensity 28) for floating headers/composer
    frost: 'rgba(255,255,255,0.92)',
  },
  brand: {
    ...brand,
    soft: '#FFF0E4',
    // Brand-coloured TEXT (links, eyebrows, timestamps), >=4.5:1 on the theme's light surfaces.
    // Fills and large display type keep using brand.primary.
    text: '#B24517',
  },
  text: {
    primary: '#161616',
    // Secondary and tertiary text meet 4.5:1 on white and on the cream inputs (5.7:1 and 4.7:1).
    secondary: '#666666',
    tertiary: '#737373',
    subtle: '#BEBEBE',
    // Text on a filled brand, status or media colour.
    inverse: '#FFFFFF',
    // Text on surface.inverse.
    onInverse: '#FFFFFF',
    warm: '#6F6861',
    placeholder: '#52525B',
  },
  status: {
    ...vividStatus,
    // For status TEXT (>=4.5:1); the vivid values stay for fills, dots and icons.
    errorText: '#D3291F',
    successDeep: '#1F7A44',
    danger: '#E5483B',
    dangerText: '#B2453C',
  },
  call,
  // Reels & series studio — the warm creator world: cream canvas, warm-black ink.
  reel: {
    canvas: '#F7F2EC',
    canvasDark: '#050505',
    card: '#FFFFFF',
    cardTranslucent: 'rgba(255,255,255,0.92)',
    ink: '#17120F',
    // Text and icons on a reel.ink fill.
    onInk: '#FFFFFF',
    inkStrong: 'rgba(46,36,30,0.66)',
    inkSecondary: 'rgba(46,36,30,0.58)',
    inkMuted: 'rgba(46,36,30,0.48)',
    inkFaint: 'rgba(46,36,30,0.38)',
    muted: '#8A8379',
    accent: '#FF7A45',
    border: '#E9DED5',
    hairline: '#EDE7E1',
    handle: '#D9D3CC',
    skeleton: '#EDE9E3',
  },
  media,
  surface: {
    card: '#FFFFFF',
    input: '#F5F5F5',
    modal: '#FFFFFF',
    accent: '#FFF4EC',
    error: '#FFF1F0',
    success: '#EAF8F0',
    muted: '#F5F5F5',
    // Warm cream input family shared by auth and chat composers
    cream: '#FFFBF8',
    creamFocus: '#FFF7F2',
    // The strongest contrast against the canvas (e.g. the Sign in with Apple button).
    inverse: '#000000',
    toast: '#161616',
    disabled: '#E8DED6',
    placeholder: '#EFEFEF',
  },
  bubble: {
    outgoing: '#CC4410',
    incoming: '#F4F4F4',
    outgoingText: '#FFFFFF',
    incomingText: '#161616',
  },
  border: {
    default: '#ECECEC',
    light: '#F4F4F4',
    strong: '#D9D9D9',
    warm: '#F2DED0',
    warmSoft: '#F5EEE9',
    error: '#FFD9D5',
  },
}

/** Same shape as lightColors. A warm near-black, so the orange keeps its character. */
const darkColors = {
  bg: {
    primary: '#121110',
    // A quiet fill that stands off the canvas (skeletons, date pills), as in light.
    secondary: '#1D1B19',
    elevated: '#1C1A18',
    glass: 'rgba(28,26,24,0.88)',
    glassBorder: 'rgba(255,255,255,0.08)',
    frost: 'rgba(18,17,16,0.88)',
  },
  brand: {
    ...brand,
    soft: '#3A2214',
    text: '#FF9A66',
  },
  text: {
    primary: '#F4F1EE',
    secondary: '#ABA39C',
    // 5.0:1 on the dark canvas (was 4.35:1).
    tertiary: '#8A827A',
    subtle: '#5C5650',
    inverse: '#FFFFFF',
    onInverse: '#000000',
    warm: '#B3A99F',
    placeholder: '#BDB6B0',
  },
  status: {
    ...vividStatus,
    errorText: '#FF7A70',
    successDeep: '#52D97F',
    danger: '#FF6B61',
    dangerText: '#FF9A92',
  },
  call,
  reel: {
    canvas: '#14110F',
    canvasDark: '#050505',
    card: '#211C18',
    cardTranslucent: 'rgba(33,28,24,0.92)',
    ink: '#F5EFE9',
    onInk: '#17120F',
    inkStrong: 'rgba(245,239,233,0.76)',
    inkSecondary: 'rgba(245,239,233,0.64)',
    inkMuted: 'rgba(245,239,233,0.52)',
    inkFaint: 'rgba(245,239,233,0.40)',
    muted: '#9C9289',
    accent: '#FF7A45',
    border: '#3A322B',
    hairline: '#302924',
    handle: '#4D443C',
    skeleton: '#2C2621',
  },
  media,
  // Raised is lighter: canvas < cream < muted < card < creamFocus, so no control looks sunken.
  surface: {
    card: '#2D2926',
    input: '#252220',
    modal: '#1C1A18',
    accent: '#2C1E14',
    error: '#35191A',
    success: '#13301F',
    muted: '#252220',
    cream: '#1B1816',
    creamFocus: '#382B22',
    inverse: '#FFFFFF',
    toast: '#3A3531',
    disabled: '#2F2A26',
    placeholder: '#252220',
  },
  bubble: {
    outgoing: '#CC4410',
    incoming: '#282522',
    outgoingText: '#FFFFFF',
    incomingText: '#F4F1EE',
  },
  border: {
    default: '#2F2B28',
    light: '#262321',
    strong: '#48423D',
    warm: '#4B3125',
    warmSoft: '#332A25',
    error: '#5C2C29',
  },
}

/** Tailwind colour names (used as bg-*, text-*, border-*) for one palette. */
const classTokens = (c) => ({
  'bg-primary': c.bg.primary,
  'bg-secondary': c.bg.secondary,
  'bg-elevated': c.bg.elevated,
  'bg-glass': c.bg.glass,
  'bg-glass-border': c.bg.glassBorder,
  'bg-frost': c.bg.frost,

  'reel-canvas': c.reel.canvas,
  'reel-canvas-dark': c.reel.canvasDark,
  'reel-card': c.reel.card,
  'reel-card-translucent': c.reel.cardTranslucent,
  'reel-ink': c.reel.ink,
  'reel-on-ink': c.reel.onInk,
  'reel-ink-strong': c.reel.inkStrong,
  'reel-ink-secondary': c.reel.inkSecondary,
  'reel-muted': c.reel.muted,
  'reel-accent': c.reel.accent,
  'reel-border': c.reel.border,
  'reel-hairline': c.reel.hairline,
  'reel-handle': c.reel.handle,
  'reel-skeleton': c.reel.skeleton,

  'media-surface': c.media.surface,
  'media-overlay-border': c.media.overlayBorder,
  'media-stage': c.media.stage,

  'surface-card': c.surface.card,
  'surface-input': c.surface.input,
  'surface-modal': c.surface.modal,
  'surface-focus': c.surface.input,
  'surface-accent': c.surface.accent,
  'surface-error': c.surface.error,
  'surface-success': c.surface.success,
  'surface-muted': c.surface.muted,
  'surface-cream': c.surface.cream,
  'surface-cream-focus': c.surface.creamFocus,
  'surface-inverse': c.surface.inverse,
  'surface-disabled': c.surface.disabled,
  'surface-placeholder': c.surface.placeholder,

  brand: c.brand.primary,
  'brand-light': c.brand.secondary,
  'brand-dark': c.brand.tertiary,
  'brand-soft': c.brand.soft,
  'brand-text': c.brand.text,
  'brand-ink': c.brand.ink,

  'text-primary': c.text.primary,
  'text-secondary': c.text.secondary,
  'text-muted': c.text.tertiary,
  'text-subtle': c.text.subtle,
  'text-on-inverse': c.text.onInverse,
  'text-warm': c.text.warm,

  'status-online': c.status.online,
  'status-error': c.status.error,
  'status-success': c.status.success,
  'status-error-text': c.status.errorText,
  'status-success-deep': c.status.successDeep,
  'status-danger': c.status.danger,
  'status-danger-text': c.status.dangerText,

  'call-green': '#34C759',

  'border-default': c.border.default,
  'border-light': c.border.light,
  'border-strong': c.border.strong,
  'border-warm': c.border.warm,
  'border-warm-soft': c.border.warmSoft,
  'border-error': c.border.error,

  overlay: 'rgba(0,0,0,0.4)',

  'bubble-out': c.bubble.outgoing,
  'bubble-in': c.bubble.incoming,
})

module.exports = { classTokens, darkColors, fixedColors, lightColors }
