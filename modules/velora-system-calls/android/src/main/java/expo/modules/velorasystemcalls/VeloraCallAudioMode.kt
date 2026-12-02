package expo.modules.velorasystemcalls

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build

/**
 * Puts the phone in "in a call" audio mode while a Velora call is active.
 *
 * Velora calls do not go through Telecom, so nothing else switches the mode, and WebRTC
 * does not either. In MODE_NORMAL many phones skip their hardware echo canceller (WebRTC
 * then also turns its own off because the hardware one is reported available), so on
 * speakerphone each side heard their own voice come back.
 */
internal object VeloraCallAudioMode {
  private var activeCallId: String? = null
  private var previousMode: Int = AudioManager.MODE_NORMAL
  private var speakerRequested = false

  @Synchronized
  fun enter(context: Context, callId: String) {
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (activeCallId == null) {
      previousMode = audioManager.mode
    }
    activeCallId = callId
    if (audioManager.mode != AudioManager.MODE_IN_COMMUNICATION) {
      audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
      // Some phones reset routing on a mode change; keep the user's speaker choice.
      applySpeaker(audioManager, speakerRequested)
    }
  }

  @Synchronized
  fun leave(context: Context, callId: String) {
    // Ending or declining a different call (a second incoming ring) must not
    // drop the mode of the call that is still running.
    if (activeCallId != callId) return
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    activeCallId = null
    speakerRequested = false
    applySpeaker(audioManager, false)
    if (audioManager.mode == AudioManager.MODE_IN_COMMUNICATION) {
      audioManager.mode =
        if (previousMode == AudioManager.MODE_IN_COMMUNICATION) AudioManager.MODE_NORMAL else previousMode
    }
  }

  @Synchronized
  fun setSpeaker(context: Context, enabled: Boolean): Boolean {
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    speakerRequested = enabled
    return applySpeaker(audioManager, enabled)
  }

  private fun applySpeaker(audioManager: AudioManager, enabled: Boolean): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      return if (enabled) {
        val speaker = audioManager.availableCommunicationDevices.firstOrNull {
          it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        }
        speaker != null && audioManager.setCommunicationDevice(speaker)
      } else {
        audioManager.clearCommunicationDevice()
        true
      }
    }

    @Suppress("DEPRECATION")
    audioManager.isSpeakerphoneOn = enabled
    return true
  }
}
