package expo.modules.playwidget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** JS side of the widgets: the player saves what's playing here; widget taps come back as events. */
class PlayWidgetModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  @Volatile var observing = false

  /** When the app last confirmed a widget tap (it can be alive but asleep after a while). */
  @Volatile var lastAck = 0L

  fun emit(action: String) = sendEvent("widgetAction", mapOf("action" to action))

  override fun definition() = ModuleDefinition {
    Name("PlayWidget")
    Events("widgetAction")

    OnCreate { live = this@PlayWidgetModule }
    OnDestroy { if (live === this@PlayWidgetModule) live = null }
    OnStartObserving { observing = true }
    OnStopObserving { observing = false }

    /** The app got the widget tap and is handling it. */
    Function("ack") { lastAck = System.currentTimeMillis() }

    /** Whether the player has a chapter loaded that a direct play/pause can act on (not idle, failed or ended). */
    Function("setReady") { ready: Boolean -> playerReady = ready }

    /** What's playing (or was last): the widgets redraw; a new cover is fetched in the background. */
    Function("update") { key: String, title: String, subtitle: String?, cover: String?, playing: Boolean, accent: Int ->
      val ctx = context.applicationContext
      val prefs = ctx.getSharedPreferences(PlayWidget.PREFS, Context.MODE_PRIVATE)
      // (No cover: nothing to fetch, so a missing file is expected.)
      val coverChanged = prefs.getString("cover", null) != cover ||
        (!cover.isNullOrBlank() && !PlayWidget.coverFile(ctx).exists())
      // A book is loaded in the player (this run of the app): the widget can play/pause it directly.
      if (bookPlaying && !playing) pausedAt = System.currentTimeMillis()
      bookPlaying = playing
      bookLoaded = true
      prefs.edit()
        .putString("key", key)
        .putString("title", title)
        .putString("subtitle", subtitle)
        .putString("cover", cover)
        .putBoolean("playing", playing)
        .putInt("accent", accent)
        .apply()
      // One cover fetch at a time, never the same one twice at once, and not again and again
      // for one that failed (the player calls this twice a second).
      if (!coverChanged || cover == fetchingCover || (cover != null && cover == failedCover)) {
        PlayWidget.refreshAll(ctx)
      } else {
        fetchingCover = cover
        coverExecutor.execute {
          val ok = saveCover(ctx, cover)
          failedCover = if (ok) null else cover
          if (fetchingCover == cover) fetchingCover = null
          PlayWidget.refreshAll(ctx)
        }
      }
      Unit
    }
  }

  /** Downloads (or reads) the cover and keeps a small square-ish copy for the widgets. */
  /** False when the cover couldn't be read (the old one, or the app icon, stays). */
  private fun saveCover(ctx: Context, cover: String?): Boolean {
    val file = PlayWidget.coverFile(ctx)
    try {
      if (cover.isNullOrBlank()) {
        file.delete()
        return true
      }
      val bytes = when {
        cover.startsWith("http") -> {
          val conn = URL(cover).openConnection() as HttpURLConnection
          conn.connectTimeout = 10_000
          conn.readTimeout = 15_000
          try {
            conn.inputStream.use { it.readBytes() }
          } finally {
            conn.disconnect()
          }
        }
        cover.startsWith("content://") ->
          ctx.contentResolver.openInputStream(Uri.parse(cover))?.use { it.readBytes() } ?: return false
        // file:// URLs are %-encoded (spaces as %20): the decoded path is the real file.
        cover.startsWith("file://") -> java.io.File(Uri.parse(cover).path ?: return false).readBytes()
        else -> java.io.File(cover).readBytes()
      }
      val full = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return false
      // Widgets get a bitmap size budget: keep it around 320 px.
      val scale = 320f / maxOf(full.width, full.height)
      val small = if (scale < 1f) Bitmap.createScaledBitmap(full, (full.width * scale).toInt(), (full.height * scale).toInt(), true) else full
      // Written aside, then swapped in: a widget redraw never reads half a file.
      val tmp = java.io.File(file.parentFile, file.name + ".tmp")
      FileOutputStream(tmp).use { small.compress(Bitmap.CompressFormat.PNG, 100, it) }
      if (!tmp.renameTo(file)) {
        tmp.copyTo(file, overwrite = true)
        tmp.delete()
      }
      return true
    } catch (_: Throwable) {
      // Keep the old cover (or the app icon).
      return false
    }
  }

  companion object {
    /** Cover downloads, one after another (they write the same file). */
    private val coverExecutor = Executors.newSingleThreadExecutor()
    @Volatile private var fetchingCover: String? = null
    @Volatile private var failedCover: String? = null

    @Volatile var live: PlayWidgetModule? = null

    /** What the player told us this run of the app (nothing after a restart: then the app handles taps). */
    @Volatile var bookLoaded = false
    @Volatile var bookPlaying = false
    @Volatile var pausedAt = 0L
    /** The player can take a direct play/pause (set by the app; true for builds that never say). */
    @Volatile var playerReady = true
  }
}
