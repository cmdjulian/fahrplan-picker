package dev.cmdjulian.fahrplan

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.app.NotificationManager
import android.appwidget.AppWidgetManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

/** Shows the picker that is bundled with the app, so it also works without internet. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var store: Store
    private lateinit var drive: Drive
    private lateinit var login: PhoneLogin
    private lateinit var updates: Updates
    private lateinit var tv: Tv
    private val tellAccount: () -> Unit = { event("phone-account") }
    private val tellPicks: () -> Unit = { changed() }
    private var export: String? = null
    private var chosenFile: ValueCallback<Array<Uri>>? = null
    private var film: View? = null
    private var leaveFilm: WebChromeClient.CustomViewCallback? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        drive = drive(this)
        login = login(this)
        dropGitHub()
        updates = updates(this)
        tv = Tv(applicationContext) { web.evaluateJavascript("dispatchEvent(new CustomEvent('phone-tv',{detail:$it}))", null) }
        tv.start()
        setShowWhenLocked(store.overLock)
        Installer.onResult = ::updateFailed
        Drive.onAccount = tellAccount
        Drive.onPicks = tellPicks
        Reminders.channels(this)
        Reminders.schedule(this)
        ScheduleCheck.plan(this)
        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.ground))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            addJavascriptInterface(Phone(), "Phone")
            webViewClient = Client()
            webChromeClient = Chooser()
        }
        val frame = android.widget.FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.ground))
            addView(web)
            if (Build.VERSION.SDK_INT >= 30) {
                setOnApplyWindowInsetsListener { view, insets ->
                    val edge = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                    view.setPadding(edge.left, edge.top, edge.right, edge.bottom)
                    WindowInsets.CONSUMED
                }
            }
        }
        setContentView(frame)
        web.loadUrl(HOME + (sharedTalk(intent.data?.path)?.takeIf { savedInstanceState == null } ?: intent.getStringExtra("view"))?.let { "#$it" }.orEmpty())
        if (Build.VERSION.SDK_INT >= 33 && savedInstanceState == null) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val view = sharedTalk(intent.data?.path) ?: intent.getStringExtra("view").takeIf { it == "now" } ?: return
        web.evaluateJavascript("location.hash='$view'", null)
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        Drive.visible = true
        changed()
        thread {
            if (store.syncWithLaptop()) {
                Reminders.schedule(this)
                changed()
            }
        }
    }

    override fun onPause() {
        Drive.visible = false
        web.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        tv.close()
        // A new screen may already have taken over before the old one is gone.
        if (Drive.onAccount === tellAccount) {
            Drive.onAccount = {}
            Drive.onPicks = {}
        }
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        changed()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        leaveFilm?.let { return it.onCustomViewHidden() }
        // The page closes an open window or goes back to its first view.
        web.evaluateJavascript("!!self.pickerBack && pickerBack()") { closed ->
            if (closed != "true") moveTaskToBack(true)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == PhoneLogin.REQUEST) return drive.signInDone(login.finish(data))
        if (requestCode == EXPORT) return finishExport(data?.data)
        chosenFile?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
        chosenFile = null
    }

    private fun changed() = event("phone-sync")

    private fun locked() = getSystemService(KeyguardManager::class.java).isDeviceLocked

    /** The app can stay open over the lock screen. Whatever leaves the app or changes the account then asks to unlock the phone first. */
    private fun unlocked(action: () -> Unit) = runOnUiThread {
        if (!locked()) return@runOnUiThread action()
        val answer = object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = action()
        }
        getSystemService(KeyguardManager::class.java).requestDismissKeyguard(this, answer)
    }

    private fun finishExport(target: Uri?) {
        val text = export
        export = null
        if (target == null) return
        val saved = text != null && runCatching { contentResolver.openOutputStream(target, "wt")!!.use { it.write(text.toByteArray()) } }.isSuccess
        web.evaluateJavascript("dispatchEvent(new CustomEvent('phone-saved',{detail:$saved}))", null)
    }

    /** Earlier versions synced with GitHub. Only that sign-in is removed, the picks stay. */
    private fun dropGitHub() {
        File(noBackupFilesDir, "github.json").delete()
        deleteSharedPreferences("github")
    }

    private fun updateFailed(message: String?) {
        updates.failed(message)
        event("phone-update")
    }

    private fun event(name: String) = runOnUiThread { web.evaluateJavascript("dispatchEvent(new Event('$name'))", null) }

    /** What the page can ask the phone to do. Only the bundled page is ever loaded into this WebView. */
    private inner class Phone {
        @JavascriptInterface
        fun load(): String = store.read().orEmpty()

        @JavascriptInterface
        fun save(state: String): Boolean {
            if (!store.write(state)) return false
            Reminders.schedule(this@MainActivity)
            thread { if (store.syncWithLaptop()) changed() }
            return true
        }

        @JavascriptInterface
        fun share(title: String, text: String) = unlocked {
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TITLE, title).putExtra(Intent.EXTRA_TEXT, text), null))
        }

        @JavascriptInterface
        fun sharePicture(data: String) {
            val uri = Pictures.keep(this@MainActivity, Pictures.PICTURE, Base64.decode(data, Base64.DEFAULT))
            val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = ClipData.newRawUri(null, uri)
            unlocked { startActivity(Intent.createChooser(send, null)) }
        }

        /** Hands talks to a calendar app, Android asks which one. Without such an app they are saved as a file. */
        @JavascriptInterface
        fun openCalendar(name: String, text: String) = unlocked {
            val uri = Pictures.keep(this@MainActivity, Pictures.CALENDAR, text.toByteArray())
            try {
                startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "text/calendar").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            } catch (_: ActivityNotFoundException) {
                saveFile(name, text)
            }
        }

        /** Lets the user choose where the file goes. */
        @JavascriptInterface
        fun saveFile(name: String, text: String) = unlocked {
            export = text
            val type = if (name.endsWith(".ics")) "text/calendar" else "application/json"
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name), EXPORT)
        }

        /** Everything about televisions is answered with "phone-tv" events. */
        @JavascriptInterface
        fun tvLook(on: Boolean) = runOnUiThread { tv.look(on) }

        @JavascriptInterface
        fun tvConnect(id: String) = runOnUiThread { tv.connect(id) }

        @JavascriptInterface
        fun tvLoad(recording: String) = runOnUiThread { tv.load(JSONObject(recording)) }

        @JavascriptInterface
        fun tvDo(what: String, seconds: Double) = runOnUiThread { tv.act(what, seconds) }

        @JavascriptInterface
        fun account(): String = drive.account(ready = true).toString()

        @JavascriptInterface
        fun signIn() = unlocked { login.start(this@MainActivity, drive::signInDone) }

        @JavascriptInterface
        fun signOut() = unlocked {
            login.signOut()
            drive.signInDone(null)
        }

        /** Answers with a "phone-cloud" event that carries the same id. */
        @JavascriptInterface
        fun cloud(id: Int, op: String, body: String, tag: String) {
            thread {
                val answer = drive.answer(op, body, tag).put("id", id)
                runOnUiThread { web.evaluateJavascript("dispatchEvent(new CustomEvent('phone-cloud',{detail:$answer}))", null) }
            }
        }

        @JavascriptInterface
        fun lead(): Int = store.lead

        @JavascriptInterface
        fun setLead(minutes: Int) {
            store.lead = minutes.coerceIn(0, 120)
            Reminders.schedule(this@MainActivity)
        }

        @JavascriptInterface
        fun allowed(): Boolean = getSystemService(NotificationManager::class.java).areNotificationsEnabled()

        @JavascriptInterface
        fun ask() = unlocked { startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)) }

        @JavascriptInterface
        fun remind(): Boolean = store.remind

        @JavascriptInterface
        fun setRemind(on: Boolean) {
            store.remind = on
            if (!on) Reminders.clear(this@MainActivity)
            Reminders.schedule(this@MainActivity)
        }

        @JavascriptInterface
        fun overLock(): Boolean = store.overLock

        /** Answers with a "phone-over" event. */
        @JavascriptInterface
        fun setOverLock(on: Boolean) = unlocked {
            store.overLock = on
            setShowWhenLocked(on)
            event("phone-over")
        }

        @JavascriptInterface
        fun live(): Boolean = store.live

        @JavascriptInterface
        fun setLive(on: Boolean) {
            store.live = on
            Reminders.schedule(this@MainActivity)
        }

        /** Shows the lock screen display for two minutes, whatever the time is. */
        @JavascriptInterface
        fun preview(): Boolean {
            if (!allowed() || store.entries().none { it.end > System.currentTimeMillis() }) return false
            store.previewUntil = System.currentTimeMillis() + 2 * 60_000
            Reminders.schedule(this@MainActivity)
            return true
        }

        @JavascriptInterface
        fun widget(): Boolean {
            val manager = getSystemService(AppWidgetManager::class.java)
            return manager.isRequestPinAppWidgetSupported && manager.requestPinAppWidget(ComponentName(this@MainActivity, NextWidget::class.java), null, null)
        }

        @JavascriptInterface
        fun update(): String = updates.json().toString()

        @JavascriptInterface
        fun checkUpdate() {
            thread {
                updates.check()
                event("phone-update")
            }
        }

        @JavascriptInterface
        fun installUpdate() = unlocked {
            if (!Installer.allowed(this@MainActivity)) return@unlocked
            thread {
                val apk = File(cacheDir, "update.apk")
                if (updates.download(apk) { event("phone-update") }) {
                    runCatching { Installer.install(this@MainActivity, apk) }.onFailure { updateFailed("Android could not install the update.") }
                }
            }
        }

        @JavascriptInterface
        fun workshops() {
            thread { event(if (ScheduleCheck.downloadWorkshops(this@MainActivity)) "phone-workshops" else "phone-workshops-offline") }
        }

        @JavascriptInterface
        fun latest() {
            thread {
                val ok = ScheduleCheck.download(this@MainActivity)
                if (ok) {
                    store.seenVersion = ScheduleCheck.version(this@MainActivity).orEmpty()
                    getSystemService(NotificationManager::class.java).cancel("schedule", 3)
                }
                event(if (ok) "phone-schedule" else "phone-offline")
            }
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (request.url.host != HOST) return null
            val path = request.url.path.orEmpty().trimStart('/').ifEmpty { "index.html" }
            val body = runCatching { if (path == ScheduleCheck.FILE || path == ScheduleCheck.WORKSHOPS) File(cacheDir, path).inputStream() else assets.open(path) }.getOrNull()
                ?: return WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), null)
            val type = when (path.substringAfterLast('.')) {
                "html" -> "text/html"
                "css" -> "text/css"
                "js" -> "text/javascript"
                "json" -> "application/json"
                "woff2" -> "font/woff2"
                else -> "application/octet-stream"
            }
            return WebResourceResponse(type, "utf-8", body)
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.host == HOST) return false
            if (request.url.scheme == "https") unlocked { openOutside(request.url) }
            return true
        }
    }

    private fun openOutside(url: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url))
        } catch (_: ActivityNotFoundException) {
            // No browser installed: there is nothing to open the link with.
        }
    }

    private inner class Chooser : WebChromeClient() {
        /** A recording in full screen lies above the page. */
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (film != null) return callback.onCustomViewHidden()
            film = view
            leaveFilm = callback
            (window.decorView as ViewGroup).addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            view.setBackgroundColor(Color.BLACK)
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (Build.VERSION.SDK_INT >= 30) {
                window.insetsController?.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                window.insetsController?.hide(WindowInsets.Type.systemBars())
            }
        }

        override fun onHideCustomView() {
            (window.decorView as ViewGroup).removeView(film ?: return)
            film = null
            leaveFilm = null
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (Build.VERSION.SDK_INT >= 30) window.insetsController?.show(WindowInsets.Type.systemBars())
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            if (locked()) {
                unlocked { }
                return false
            }
            chosenFile?.onReceiveValue(null)
            chosenFile = callback
            @Suppress("DEPRECATION")
            startActivityForResult(Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 2)
            return true
        }
    }

    private companion object {
        const val EXPORT = 4
        const val HOST = "appassets.androidplatform.net"
        const val HOME = "https://$HOST/index.html"
    }
}
