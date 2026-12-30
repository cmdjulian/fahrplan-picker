package dev.cmdjulian.fahrplan

import android.content.Context
import android.graphics.Color
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant

/** A talk or break in the plan. */
data class Entry(
    val talk: Boolean,
    val start: Long,
    val end: Long,
    val title: String,
    val room: String,
    val guid: String,
    val attended: String,
    val conflict: Boolean,
    /** When to leave to get a seat. */
    val leave: Long,
    val color: Int,
)

/** The picks on this phone, in the same format as the laptop's picks.json. */
class Store(private val context: Context) : Picks {
    private val file = File(context.filesDir, "picks.json")
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    /** Minutes before a talk to remind at, or 0 for the time to leave that the page recommends. */
    var lead: Int
        get() = prefs.getInt("lead", 0)
        set(value) = prefs.edit().putInt("lead", value).apply()

    fun remindAt(entry: Entry): Long = if (lead == 0) entry.leave else entry.start - lead * 60_000L

    /** Schedule version the app last loaded, and the one the user was last notified about. */
    var seenVersion: String
        get() = prefs.getString("seenVersion", "").orEmpty()
        set(value) = prefs.edit().putString("seenVersion", value).apply()
    var toldUpdate: String
        get() = prefs.getString("toldUpdate", "").orEmpty()
        set(value) = prefs.edit().putString("toldUpdate", value).apply()
    var toldVersion: String
        get() = prefs.getString("toldVersion", "").orEmpty()
        set(value) = prefs.edit().putString("toldVersion", value).apply()

    /** End of the time span whose notifications were already shown. */
    var shownUntil: Long
        get() = prefs.getLong("shownUntil", 0)
        set(value) = prefs.edit().putLong("shownUntil", value).apply()

    /** Whether to notify before each talk or break. Independent of the live display and the widget. */
    var remind: Boolean
        get() = prefs.getBoolean("remind", true)
        set(value) = prefs.edit().putBoolean("remind", value).apply()

    /** Whether the open app stays in front when the phone is locked. */
    var overLock: Boolean
        get() = prefs.getBoolean("overLock", false)
        set(value) = prefs.edit().putBoolean("overLock", value).apply()

    /** Whether the next talk is shown live on the lock screen. */
    var live: Boolean
        get() = prefs.getBoolean("live", true)
        set(value) = prefs.edit().putBoolean("live", value).apply()
    var previewUntil: Long
        get() = prefs.getLong("previewUntil", 0)
        set(value) = prefs.edit().putLong("previewUntil", value).apply()

    /** Everything planned, in time order, without the talks marked as missed. */
    fun entries(): List<Entry> {
        val plan = read()?.let { JSONObject(it).optJSONArray("plan") } ?: return emptyList()
        return (0 until plan.length()).map(plan::getJSONObject).map {
            Entry(
                talk = it.optString("kind") == "talk",
                start = Instant.parse(it.getString("start")).toEpochMilli(),
                end = Instant.parse(it.getString("end")).toEpochMilli(),
                title = it.optString("title"),
                room = it.optString("room"),
                guid = it.optString("guid"),
                attended = it.optString("attended"),
                conflict = it.optBoolean("conflict"),
                leave = runCatching { Instant.parse(it.optString("leave")).toEpochMilli() }.getOrElse { _ -> Instant.parse(it.getString("start")).toEpochMilli() - 10 * 60_000L },
                color = runCatching { Color.parseColor(it.optString("color")) }.getOrDefault(0xFFFFBC40.toInt()),
            )
        }.filter { it.attended != "no" }.sortedBy { it.start }
    }

    override fun read(): String? = synchronized(LOCK) {
        val stored = file.takeIf { it.exists() }?.readText()?.takeIf { stamp(it) != null }
        val bundled = runCatching { context.assets.open("picks.json").bufferedReader().readText() }.getOrNull()
        // Once signed in, only the phone's own copy and the one in Google Drive count.
        if (stored != null && login(context).signedIn) return@synchronized stored
        // A newer selection that came with an app update wins over an older one on the phone.
        if ((stamp(bundled) ?: 0) > (stamp(stored) ?: 0)) bundled else stored
    }

    fun write(text: String): Boolean = synchronized(LOCK) {
        if (stamp(text) == null) return false
        if (file.exists()) {
            val history = File(context.filesDir, "history").apply { mkdirs() }
            file.copyTo(File(history, "picks-${System.currentTimeMillis()}.json"), overwrite = true)
            history.listFiles()?.sortedByDescending { it.name }?.drop(100)?.forEach { it.delete() }
        }
        val next = File(context.filesDir, "picks.json.new")
        next.writeText(text)
        next.renameTo(file)
    }

    override fun writeIfStill(expected: String, text: String): Boolean = synchronized(LOCK) { read() == expected && write(text) }

    /** [answer] is yes, no, or full if there was no room. */
    fun mark(guid: String, answer: String) = synchronized(LOCK) {
        val state = JSONObject(read() ?: return@synchronized)
        val done = state.optJSONObject("done") ?: JSONObject().also { state.put("done", it) }
        done.put(guid, answer)
        // Who was there does not need the recording.
        if (answer == "yes") state.optJSONObject("accepted")?.remove("list:$guid") else state.getJSONObject("picks").put(guid, "later")
        state.optJSONArray("plan")?.let { plan ->
            for (i in 0 until plan.length()) {
                plan.getJSONObject(i).takeIf { it.optString("guid") == guid }?.put("attended", if (answer == "yes") "yes" else "no")
            }
        }
        state.put("at", System.currentTimeMillis())
        write(state.toString())
    }

    /** Syncs with the laptop's picker through `adb reverse`; the newer selection wins. Returns true if the phone changed. */
    fun syncWithLaptop(): Boolean {
        if (login(context).signedIn) return false
        val remote = runCatching {
            connect("GET").run {
                try {
                    if (responseCode == 200) inputStream.bufferedReader().readText() else null
                } finally {
                    disconnect()
                }
            }
        }.getOrElse { return false }
        val local = read()
        val here = stamp(local) ?: 0
        val there = stamp(remote) ?: 0
        if (there > here) return write(remote!!)
        if (here > there) {
            runCatching {
                connect("PUT").run {
                    doOutput = true
                    setRequestProperty("Origin", LAPTOP)
                    outputStream.use { it.write(local!!.toByteArray()) }
                    responseCode
                    disconnect()
                }
            }
        }
        return false
    }

    private fun connect(verb: String) = (URL("$LAPTOP/picks.json").openConnection() as HttpURLConnection).apply {
        requestMethod = verb
        connectTimeout = 800
        readTimeout = 3000
    }

    private fun stamp(text: String?): Long? = text?.let {
        runCatching { JSONObject(it).apply { getJSONObject("picks") }.optLong("at") }.getOrNull()
    }

    private companion object {
        val LOCK = Any()
        const val LAPTOP = "http://127.0.0.1:8040"
    }
}
