const PICTURE_TOP_GAP = 8
const SHEET_GAP = 12

/**
 * How much of the screen the resting sheet covers: it rises to just under a short
 * (landscape) picture instead of leaving a band of empty space, within these limits.
 */
export function getReelCommentsRestingSnap({
  windowHeight,
  mediaHeight,
  topInset,
  minSnap,
  maxSnap,
}: {
  windowHeight: number
  mediaHeight: number
  topInset: number
  minSnap: number
  maxSnap: number
}) {
  const pictureBottom = topInset + PICTURE_TOP_GAP + mediaHeight
  const snap = (windowHeight - pictureBottom - SHEET_GAP) / Math.max(windowHeight, 1)
  return Math.min(maxSnap, Math.max(minSnap, snap))
}

/**
 * Where the video goes while the comments sheet is up: pinned under the status bar and
 * shrunk only if the picture itself is taller than the space above the sheet. Sizing from
 * the whole reel instead would shrink a landscape video that already fits.
 */
export function getReelCommentsStageLayout({
  stageHeight,
  mediaHeight,
  sheetTop,
  topInset,
}: {
  stageHeight: number
  /** Height of the picture itself, centred in the stage. */
  mediaHeight: number
  sheetTop: number
  topInset: number
}) {
  'worklet'
  const picture = Math.max(1, Math.min(mediaHeight, stageHeight))
  const scale = Math.min(1, Math.max(0.3, (sheetTop - topInset - 16) / picture))
  return { scale, shift: topInset + PICTURE_TOP_GAP - stageHeight / 2 + (scale * picture) / 2 }
}
