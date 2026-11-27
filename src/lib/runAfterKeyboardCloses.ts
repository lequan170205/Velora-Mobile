import { Keyboard } from 'react-native'
import { KeyboardController } from 'react-native-keyboard-controller'

// Longer than the closing animation. The callback must run even if the keyboard never reports back.
const CLOSE_TIMEOUT_MS = 500

/**
 * Closes the keyboard, then runs `next`. For full-screen overlays that are not their own window:
 * the keyboard would stay on top of them, and Android would spend the first back press hiding it.
 */
export function runAfterKeyboardCloses(next: () => void): void {
  if (!KeyboardController.isVisible()) {
    // Still drop focus: with a hardware keyboard only a small input toolbar shows, which the
    // controller does not count as a keyboard.
    Keyboard.dismiss()
    next()
    return
  }

  let hasRun = false
  const run = () => {
    if (hasRun) return
    hasRun = true
    clearTimeout(timeoutId)
    next()
  }
  const timeoutId = setTimeout(run, CLOSE_TIMEOUT_MS)
  void KeyboardController.dismiss().then(run, run)
}
