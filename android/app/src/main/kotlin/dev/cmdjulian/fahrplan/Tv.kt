package dev.cmdjulian.fahrplan

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.CastDevice
import com.google.android.gms.cast.CastMediaControlIntent
import com.google.android.gms.cast.MediaInfo
import com.google.android.gms.cast.MediaLoadRequestData
import com.google.android.gms.cast.MediaMetadata
import com.google.android.gms.cast.MediaSeekOptions
import com.google.android.gms.cast.MediaStatus
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionManagerListener
import com.google.android.gms.cast.framework.SessionProvider
import com.google.android.gms.cast.framework.media.CastMediaOptions
import com.google.android.gms.cast.framework.media.NotificationOptions
import com.google.android.gms.cast.framework.media.RemoteMediaClient
import com.google.android.gms.common.images.WebImage
import org.json.JSONArray
import org.json.JSONObject

/** Google's library finds this class through the manifest. Its notification steers the television while the phone is locked. */
class TvOptions : OptionsProvider {
    override fun getCastOptions(context: Context): CastOptions {
        val notification = NotificationOptions.Builder().setTargetActivityClassName(MainActivity::class.java.name).build()
        return CastOptions.Builder()
            .setReceiverApplicationId(CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
            .setStopReceiverApplicationWhenEndingSession(true)
            .setCastMediaOptions(CastMediaOptions.Builder().setNotificationOptions(notification).build())
            .build()
    }

    override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}

/** What the television does with a recording, in the words of the page. */
internal fun tvMedia(state: Int, idleReason: Int, at: Long, length: Long, about: JSONObject?): JSONObject? {
    val over = when (idleReason.takeIf { state == MediaStatus.PLAYER_STATE_IDLE }) {
        null -> ""
        MediaStatus.IDLE_REASON_FINISHED -> "finished"
        MediaStatus.IDLE_REASON_ERROR -> "error"
        MediaStatus.IDLE_REASON_CANCELED, MediaStatus.IDLE_REASON_INTERRUPTED -> "stopped"
        else -> return null
    }
    if (about == null || state == MediaStatus.PLAYER_STATE_UNKNOWN) return null
    return JSONObject()
        .put("g", about.optString("g"))
        .put("n", about.optInt("n"))
        .put("at", at / SECOND)
        .put("len", length.coerceAtLeast(0) / SECOND)
        .put("run", over.isEmpty() && state != MediaStatus.PLAYER_STATE_PAUSED)
        .put("wait", state == MediaStatus.PLAYER_STATE_BUFFERING || state == MediaStatus.PLAYER_STATE_LOADING)
        .put("over", over)
}

private const val SECOND = 1000.0
private const val TRIES = 3
private const val CONNECTED = "connected"

/** Plays recordings on a Chromecast. The page shows the devices and the buttons and hears of every change through [tell]. Only for the main thread. */
internal class Tv(private val context: Context, private val tell: (JSONObject) -> Unit) {
    private var cast: CastContext? = null
    private var asked = false
    private var looking = false
    private var failed = false
    private var client: RemoteMediaClient? = null
    private var wanted: String? = null
    private var tries = 0
    private val later = Handler(Looper.getMainLooper())
    private val select = Runnable { select() }
    private val memory = context.getSharedPreferences("tv", Context.MODE_PRIVATE)
    private val router by lazy { MediaRouter.getInstance(context) }

    private val devices = object : MediaRouter.Callback() {
        override fun onRouteAdded(router: MediaRouter, route: MediaRouter.RouteInfo) = report()

        override fun onRouteRemoved(router: MediaRouter, route: MediaRouter.RouteInfo) = report()

        override fun onRouteChanged(router: MediaRouter, route: MediaRouter.RouteInfo) = report()
    }

    private val media = object : RemoteMediaClient.Callback() {
        override fun onStatusUpdated() = report()
    }

    private val progress = RemoteMediaClient.ProgressListener { _, _ -> report() }

    private val sessions = object : SessionManagerListener<CastSession> {
        override fun onSessionStarted(session: CastSession, id: String) = connected(session)

        override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) = connected(session)

        override fun onSessionStartFailed(session: CastSession, error: Int) = gone(true)

        override fun onSessionResumeFailed(session: CastSession, error: Int) = gone(true)

        override fun onSessionEnded(session: CastSession, error: Int) = gone(false)

        override fun onSessionStarting(session: CastSession) = Unit

        override fun onSessionEnding(session: CastSession) = Unit

        override fun onSessionResuming(session: CastSession, id: String) = Unit

        // The library connects again by itself, or ends the session.
        override fun onSessionSuspended(session: CastSession, reason: Int) = Unit
    }

    /**
     * After a restart of the app the library only finds its way back to the television if it is there before the screen is.
     * Everybody else does without the library until a recording is opened.
     */
    fun start() {
        if (memory.getBoolean(CONNECTED, false)) prepare()
    }

    private fun prepare() {
        if (asked) return
        asked = true
        runCatching { CastContext.getSharedInstance(context, context.mainExecutor) }.getOrNull()
            ?.addOnSuccessListener(::ready)
            ?.addOnFailureListener { asked = false }
    }

    /** Looking for devices costs battery, so it only happens while the page has a player open. Without Google's services nothing is found. */
    fun look(on: Boolean) {
        looking = on
        if (cast == null && on) {
            prepare()
        } else if (cast != null) {
            search()
        }
    }

    private fun ready(found: CastContext) {
        cast = found
        found.sessionManager.addSessionManagerListener(sessions, CastSession::class.java)
        found.sessionManager.currentCastSession?.takeIf { it.isConnected }?.let(::connected)
        search()
    }

    private fun search() {
        router.removeCallback(devices)
        val selector = cast?.mergedSelector ?: return
        if (looking) router.addCallback(selector, devices, MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY)
        report()
    }

    fun close() {
        later.removeCallbacks(select)
        router.removeCallback(devices)
        cast?.sessionManager?.removeSessionManagerListener(sessions, CastSession::class.java)
        follow(null)
    }

    /** Devices with a screen. The list also holds loudspeakers. */
    private fun screens(): List<MediaRouter.RouteInfo> {
        val selector = cast?.mergedSelector ?: return emptyList()
        return router.routes.filter { route ->
            !route.isDefault && route.isEnabled && route.matchesSelector(selector) &&
                CastDevice.getFromBundle(route.extras)?.hasCapability(CastDevice.CAPABILITY_VIDEO_OUT) == true
        }
    }

    fun connect(id: String) {
        wanted = id
        tries = 0
        failed = false
        select()
    }

    private fun select() {
        tries++
        val route = screens().find { it.id == wanted } ?: return gone(true)
        if (route.isSelected) router.unselect(MediaRouter.UNSELECT_REASON_DISCONNECTED)
        router.selectRoute(route)
    }

    private fun connected(session: CastSession) {
        wanted = null
        failed = false
        memory.edit().putBoolean(CONNECTED, true).apply()
        follow(session.remoteMediaClient)
        report()
    }

    /** A device can drop out of the list for a moment while it is being connected, and Google's library gives up then. */
    private fun gone(broken: Boolean) {
        follow(null)
        memory.edit().putBoolean(CONNECTED, false).apply()
        later.removeCallbacks(select)
        if (wanted != null && tries < TRIES) {
            later.postDelayed(select, SECOND.toLong())
            return
        }
        failed = broken || wanted != null
        wanted = null
        report()
    }

    private fun follow(next: RemoteMediaClient?) {
        client?.unregisterCallback(media)
        client?.removeProgressListener(progress)
        client = next
        next?.registerCallback(media)
        next?.addProgressListener(progress, SECOND.toLong())
    }

    fun load(recording: JSONObject) {
        val about = MediaMetadata(MediaMetadata.MEDIA_TYPE_GENERIC)
        about.putString(MediaMetadata.KEY_TITLE, recording.getString("title"))
        about.putString(MediaMetadata.KEY_SUBTITLE, recording.optString("by"))
        recording.optString("poster").takeIf { it.startsWith("https://") }?.let { about.addImage(WebImage(Uri.parse(it))) }
        val info = MediaInfo.Builder(recording.getString("url"))
            .setStreamType(MediaInfo.STREAM_TYPE_BUFFERED)
            .setContentType("video/mp4")
            .setMetadata(about)
            .setCustomData(JSONObject().put("g", recording.getString("g")).put("n", recording.getInt("n")))
            .build()
        client?.load(MediaLoadRequestData.Builder().setMediaInfo(info).setAutoplay(true).setCurrentTime((recording.getDouble("at") * SECOND).toLong()).build())
    }

    fun act(what: String, seconds: Double) {
        when (what) {
            "play" -> client?.play()
            "pause" -> client?.pause()
            "seek" -> client?.seek(MediaSeekOptions.Builder().setPosition((seconds * SECOND).toLong()).build())
            "end" -> {
                wanted = null
                later.removeCallbacks(select)
                cast?.sessionManager?.endCurrentSession(true)
            }
        }
    }

    private fun report() {
        val screens = screens().map { JSONObject().put("id", it.id).put("name", it.name) }
        val session = cast?.sessionManager?.currentCastSession?.takeIf { it.isConnected && client != null }
        val now = client?.takeIf { session != null }?.let { tvMedia(it.playerState, it.idleReason, it.approximateStreamPosition, it.streamDuration, it.mediaInfo?.customData) }
        tell(JSONObject().put("devices", JSONArray(screens)).put("session", session?.let { it.castDevice?.friendlyName ?: "TV" }.orEmpty()).put("failed", failed).put("media", now ?: JSONObject.NULL))
    }
}
