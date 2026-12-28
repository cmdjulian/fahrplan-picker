package dev.cmdjulian.fahrplan

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Small values that survive a restart. Setting null removes one. */
interface Settings {
    operator fun get(name: String): String?

    fun set(vararg values: Pair<String, String?>)
}

/** The picks stored on this device. */
interface Picks {
    fun read(): String?

    /** Writes only if the picks are still the ones the caller has read. */
    fun writeIfStill(expected: String, text: String): Boolean
}

/** Gets access to the user's Google Drive. Each platform signs in its own way. */
interface GoogleLogin {
    val signedIn: Boolean

    /** A valid access token, and never the rejected one. Throws a [Drive.Problem] if the user has to sign in again. */
    fun token(rejected: String?): String
}

/**
 * Keeps the picks in the hidden folder that Google Drive offers every app, in the user's own account. The app sees nothing
 * else in the user's Drive. The page combines the changes of several devices.
 */
class Drive(dir: File, private val settings: Settings, private val login: GoogleLogin, private val api: String = "https://www.googleapis.com") {
    class Problem(message: String) : Exception(message)

    /**
     * The stored picks, the version they have, and whether the last synced copy on this device belongs to them. They are
     * stale if they were overwritten by accident, so they have to be combined and stored again.
     */
    class Shared(val state: JSONObject?, val tag: String?, val known: Boolean = true, val stale: Boolean = false)

    private val synced = File(dir, "picks-synced.json")

    /** The file the last fetched picks came from. */
    @Volatile private var found: String? = null

    /** After signing in or out, nothing is known about the stored picks. */
    fun forget() {
        synchronized(LOCK) { synced.delete() }
    }

    /** Carries out one step of the page's sync and answers in the form the page expects. */
    fun answer(op: String, body: String, tag: String): JSONObject = runCatching {
        when (op) {
            "get" -> fetch().let { JSONObject().put("state", it.state).put("tag", it.tag).put("base", if (it.known) base()?.let(::JSONObject) else null).put("stale", it.stale) }
            "put" -> JSONObject().put("saved", put(body, tag.ifEmpty { null }))
            "base" -> JSONObject().also {
                setBase(body)
                // From now on the synced copy belongs to this file, also if this device never uploads anything.
                found?.let { file -> settings.set("driveFile" to file, "driveLost" to null) }
            }
            else -> error("Unknown request.")
        }
    }.getOrElse { JSONObject().put("error", if (it is Problem) it.message else "No connection.") }

    fun base(): String? = synced.takeIf { it.exists() }?.readText()?.takeIf { runCatching { JSONObject(it) }.isSuccess }

    fun setBase(text: String) = replace(synced, text)

    /**
     * Sync without the page, for when the app is closed. Only handles changes made on one side. If both sides changed,
     * the page combines them the next time the app is opened. Returns true if the phone's picks changed.
     */
    fun syncInBackground(store: Picks): Boolean {
        if (!signedIn || visible || System.currentTimeMillis() - lastUsed < 2 * 60_000) return false
        val base = base() ?: return false
        val shared = fetch()
        if (!shared.known || shared.stale) return false
        val local = store.read() ?: return false
        val remote = shared.state ?: return false
        val localChanged = core(JSONObject(local)) != core(JSONObject(base))
        val remoteChanged = core(remote) != core(JSONObject(base))
        if (visible || localChanged == remoteChanged) return false
        if (localChanged) {
            put(local, shared.tag)
            return false
        }
        val text = remote.toString()
        val next = withLocalTimes(JSONObject(text), JSONObject(local)).put("at", System.currentTimeMillis())
        if (!store.writeIfStill(local, next.toString())) return false
        setBase(text)
        onPicks()
        return true
    }

    /** The phone may know a newer schedule than the computer that wrote the plan. */
    private fun withLocalTimes(next: JSONObject, local: JSONObject): JSONObject {
        fun talks(state: JSONObject) = (state.optJSONArray("plan") ?: JSONArray()).let { plan -> (0 until plan.length()).map(plan::getJSONObject) }
        val known = talks(local).filter { it.optString("guid").isNotEmpty() }.associateBy { it.optString("guid") }
        talks(next).forEach { talk ->
            known[talk.optString("guid")]?.let { mine -> listOf("start", "end", "room", "title", "leave").forEach { talk.put(it, mine.opt(it)) } }
        }
        return next
    }

    /** What the user chose, without the plan that is worked out from it, in a comparable form. */
    private fun core(state: JSONObject) = listOf("picks", "skipped", "breaks", "done", "accepted").map { plain(state.opt(it)) ?: emptyMap<String, Any?>() }

    private fun plain(value: Any?): Any? = when (value) {
        is JSONObject -> value.keys().asSequence().associateWith { plain(value.get(it)) }
        is JSONArray -> (0 until value.length()).map { plain(value.get(it)) }
        is Number -> value.toDouble()
        else -> value
    }

    private fun open(url: String, verb: String) = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = verb
        connectTimeout = 10_000
        readTimeout = 20_000
        useCaches = false
    }

    private fun HttpURLConnection.answer(body: String?): Pair<Int, JSONObject> = try {
        if (body != null) {
            doOutput = true
            outputStream.use { it.write(body.toByteArray()) }
        }
        val text = (if (responseCode < 400) inputStream else errorStream)?.bufferedReader()?.readText().orEmpty()
        responseCode to runCatching { JSONObject(text) }.getOrDefault(JSONObject())
    } finally {
        disconnect()
    }

    private fun replace(target: File, text: String) {
        val next = File(target.path + ".new")
        next.delete()
        next.createNewFile()
        // Only for this user, because the login is stored this way.
        next.setReadable(false, false)
        next.setReadable(true, true)
        next.writeText(text)
        check(next.renameTo(target))
    }

    val signedIn get() = login.signedIn

    /** The oldest file counts, in case two devices created one at the same time. */
    private fun find(): Pair<String, String>? {
        val (status, body) = call("GET", "$api/drive/v3/files?spaces=appDataFolder&orderBy=createdTime&fields=files(id,name,headRevisionId)")
        if (status != 200) throw problem(status)
        val files = body.getJSONArray("files")
        return (0 until files.length()).map(files::getJSONObject).firstOrNull { it.getString("name") == NAME }
            ?.let { it.getString("id") to it.getString("headRevisionId") }
    }

    fun fetch(): Shared {
        lastUsed = System.currentTimeMillis()
        val (file, revision) = find() ?: return Shared(null, null)
        found = file
        if (settings["driveFile"] == file) settings["driveCheck"]?.let { check(file, it.substringBefore(' '), it.substringAfter(' ', "")) }
        // A change of another device that this one has overwritten by accident is combined first, see put.
        val wanted = settings["driveLost"]?.takeIf { settings["driveFile"] == file } ?: revision
        val (status, state) = call("GET", "$api/drive/v3/files/$file/revisions/$wanted?alt=media")
        if (status == 404 && wanted != revision) {
            settings.set("driveLost" to null)
            return fetch()
        }
        if (status != 200) throw problem(status)
        if (!state.has("picks")) throw Problem("The copy in Google Drive is damaged.")
        return Shared(state, "$file:${if (wanted == revision) revision else LOST}", known = settings["driveFile"] == file, stale = wanted != revision)
    }

    /** Returns false if the stored picks are no longer the ones with this tag. */
    fun put(state: String, tag: String?): Boolean {
        lastUsed = System.currentTimeMillis()
        val (file, revision) = tag?.split(':') ?: return create(state)
        if (revision == LOST) {
            // The overwritten change is part of the picks here now. The newest version still has to be looked at.
            settings.set("driveLost" to null)
            return false
        }
        if (find() != file to revision) return false
        // Noted before the upload, so it is not forgotten if the connection breaks.
        settings.set("driveFile" to file, "driveLost" to null, "driveCheck" to revision)
        val (status, body) = call("PATCH", "$api/upload/drive/v3/files/$file?uploadType=media&fields=headRevisionId", state)
        if (status == 404) return false
        if (status != 200) throw problem(status)
        // Drive cannot refuse to overwrite a newer version, but it lists all of them. If another device was faster,
        // its version is right before this one. It is then read again and combined.
        val mine = body.getString("headRevisionId")
        settings.set("driveCheck" to "$revision $mine")
        if (check(file, revision, mine)) return false
        setBase(state)
        return true
    }

    /** Finds out whether the last upload has overwritten a version nobody here has seen, and remembers it. */
    private fun check(file: String, before: String, mine: String): Boolean {
        val (status, body) = call("GET", "$api/drive/v3/files/$file/revisions?pageSize=1000&fields=revisions(id)")
        if (status != 200) throw problem(status)
        val ids = body.getJSONArray("revisions").let { all -> (0 until all.length()).map { all.getJSONObject(it).getString("id") } }
        val last = if (mine in ids) {
            ids.getOrNull(ids.indexOf(mine) - 1)
        } else {
            // It is not known whether the upload arrived. If there are several new versions, the first may be the overwritten one.
            ids.drop(ids.indexOf(before) + 1).takeIf { before in ids && it.size > 1 }?.first()
        }
        val lost = last?.takeIf { it != before }
        settings.set("driveLost" to lost, "driveCheck" to null)
        return lost != null
    }

    private fun create(state: String): Boolean {
        if (find() != null) return false
        val about = JSONObject().put("name", NAME).put("parents", JSONArray().put("appDataFolder"))
        val part = "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
        val body = "--$EDGE$part$about\r\n--$EDGE$part$state\r\n--$EDGE--"
        val (status, made) = call("POST", "$api/upload/drive/v3/files?uploadType=multipart&fields=id", body, "multipart/related; boundary=$EDGE")
        if (status != 200) throw problem(status)
        val id = made.getString("id")
        if (find()?.first != id) {
            call("DELETE", "$api/drive/v3/files/$id")
            return false
        }
        settings.set("driveFile" to id, "driveLost" to null, "driveCheck" to null)
        setBase(state)
        return true
    }

    private fun problem(status: Int) = Problem(if (status == 403) "Google Drive refused access. Please sign in again." else "Google Drive answered with error $status.")

    private fun call(verb: String, url: String, body: String? = null, type: String = "application/json; charset=UTF-8"): Pair<Int, JSONObject> {
        val token = login.token(null)
        val first = send(verb, url, body, type, token)
        return if (first.first == 401) send(verb, url, body, type, login.token(rejected = token)) else first
    }

    private fun send(verb: String, url: String, body: String?, type: String, token: String) = open(url, if (verb == "PATCH") "POST" else verb).apply {
        if (verb == "PATCH") setRequestProperty("X-HTTP-Method-Override", "PATCH")
        if (body != null) setRequestProperty("Content-Type", type)
        setRequestProperty("Authorization", "Bearer $token")
    }.answer(body)

    /** What the page shows about the sign-in. */
    fun account(ready: Boolean): JSONObject = JSONObject().put("ready", ready).put("signedIn", signedIn).put("error", settings["error"])

    /** To be called with the result of signing in, null if it worked. */
    fun signInDone(error: String?) {
        if (error == null) forget()
        settings.set("error" to error)
        onAccount()
    }

    companion object {
        const val SCOPE = "https://www.googleapis.com/auth/drive.appdata"
        private const val NAME = "picks.json"
        private const val EDGE = "picks-boundary-5f3c"
        private val LOCK = Any()

        /** In place of a revision: these picks are an overwritten version, not the newest one. */
        private const val LOST = "lost"

        /** Whether the page is on screen. It then does the syncing. */
        @Volatile var visible = false

        @Volatile internal var lastUsed = 0L

        @Volatile var onAccount: () -> Unit = {}

        @Volatile var onPicks: () -> Unit = {}
    }
}
