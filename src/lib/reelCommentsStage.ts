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
  return { scale, shift: topInset + 8 - stageHeight / 2 + (scale * picture) / 2 }
}
