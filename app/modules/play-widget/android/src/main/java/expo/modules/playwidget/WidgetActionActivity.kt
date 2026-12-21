package expo.modules.playwidget

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper

/**
 * A widget tap lands here (invisible). If the app is running, the action goes straight to
 * the audiobook player; if not, the app opens and resumes the last book.
 * It stays a moment so Android lets the player start in the background.
 */
class WidgetActionActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val action = intent?.action ?: PlayWidget.ACTION_TOGGLE
    val module = PlayWidgetModule.live
    // Play/pause goes straight to the player, without waiting on the rest of the app: pause
    // always, play when the stream link is still fresh (after a long pause the app fetches a
    // new one, below).
    // A player with nothing playable (an error, the end of the book) would swallow the tap: the
    // app handles those (it reloads the chapter with a fresh link).
    if (action == PlayWidget.ACTION_TOGGLE && module != null && PlayWidgetModule.bookLoaded &&
      PlayWidgetModule.playerReady &&
      (PlayWidgetModule.bookPlaying || System.currentTimeMillis() - PlayWidgetModule.pausedAt < FRESH_MS)
    ) {
      try {
        startService(Intent().setClassName(packageName, "expo.modules.audio.service.AudioControlsService").setAction("expo.modules.audio.action.TOGGLE"))
        Handler(Looper.getMainLooper()).postDelayed({ finish() }, 500)
        return
      } catch (_: Exception) {
        // Fall through to the app.
      }
    }
    if (module != null && module.observing) {
      // The app is running: it plays/pauses without opening. If it doesn't answer (Android put
      // it to sleep), open it instead and resume the book.
      val sent = System.currentTimeMillis()
      module.emit(action)
      Handler(Looper.getMainLooper()).postDelayed({
        if (module.lastAck < sent) openApp()
        finish()
      }, 800)
      return
    }
    openApp()
    finish()
  }

  /** Opens the app on the last book, playing (or just the app when there's none yet). */
  private fun openApp() {
    val key = getSharedPreferences(PlayWidget.PREFS, MODE_PRIVATE).getString("key", null)
    val open = if (key != null) {
      Intent(Intent.ACTION_VIEW, Uri.parse("bit128://open?kind=book&play=1&key=" + Uri.encode(key))).setPackage(packageName)
    } else {
      packageManager.getLaunchIntentForPackage(packageName)
    }
    open?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
      if (open != null) startActivity(open)
    } catch (_: Exception) {
      packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
  }

  companion object {
    /** Matches the app's STALE_LINK_MS (lib/player.tsx). */
    private const val FRESH_MS = 25 * 60_000L
  }

  override fun finish() {
    super.finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }
}
