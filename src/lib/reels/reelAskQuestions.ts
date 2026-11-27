// Questions offered at the top of a reel's comments. Tapping one shares the reel with the Velora bot
// and sends the question, so a viewer can ask about the reel without typing.
const LONG_REEL_SECONDS = 180

export function buildReelAskQuestions(durationSeconds: number): string[] {
  const opening =
    durationSeconds >= LONG_REEL_SECONDS
      ? 'Summarize the first 2 minutes.'
      : 'What is said at the start?'

  return ['What is this reel about?', 'What are the main points?', opening]
}

// The bot answers from the reel's index, so offer questions only once the reel and its index are ready.
export function canAskBotAboutReel(reel: {
  status?: string
  indexStatus?: string | undefined
}): boolean {
  if (reel.status !== 'COMPLETED') return false
  return (
    reel.indexStatus === undefined ||
    reel.indexStatus === 'COMPLETED' ||
    reel.indexStatus === 'DEGRADED'
  )
}
