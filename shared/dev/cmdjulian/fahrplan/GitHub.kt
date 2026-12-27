package dev.cmdjulian.fahrplan

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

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

/**
 * Keeps the picks in a private GitHub repository. Sign-in uses GitHub's device flow: the user confirms a short code in the
 * browser, and the app gets access to the repositories its GitHub App is installed on, nothing else.
 */
class GitHub(
    dir: File,
    private val settings: Settings,
    private val device: String,
    private val defaults: () -> String,
) {
    class Problem(message: String) : Exception(message)
    class Shared(val state: JSONObject?, val tag: String?)

    private val config by lazy { runCatching { JSONObject(defaults()) }.getOrDefault(JSONObject()) }

    // sync.json only holds defaults. What is set in the app wins.
    private val clientId get() = settings["clientId"] ?: config.optString("clientId")
    private val slug get() = settings["slug"] ?: config.optString("appSlug")
    val repo get() = settings["repo"] ?: config.optString("repo")
    private val api get() = config.optString("api", "https://api.github.com")
    private val login get() = config.optString("login", "https://github.com")
    private val file get() = "$api/repos/${repo.ifEmpty { throw Problem("Choose a repository first.") }}/contents/picks.json"

    // Neither the login nor the synced copy belongs in a backup that may be restored on another phone.
    private val tokens = File(dir, "github.json")
    private val synced = File(dir, "picks-synced.json")

    val signedIn get() = tokens.exists()

    fun account(): JSONObject = JSONObject().put("ready", clientId.isNotEmpty()).put("signedIn", signedIn)
        .put("repo", repo).put("clientId", clientId).put("slug", slug).put("code", pendingCode()?.first).put("error", settings["error"])

    /** The code to enter on GitHub, and the page to enter it on. */
    fun pendingCode(): Pair<String, String>? = pending()?.let { it.getString("user_code") to it.getString("verification_uri") }

    private fun pending() = settings["pending"]?.let(::JSONObject)?.takeIf { it.getLong("until") > System.currentTimeMillis() }

    fun startSignIn() {
        thread {
            runCatching {
                val answer = form("$login/login/device/code", "client_id" to clientId)
                if (!answer.has("device_code")) throw Problem("GitHub did not give out a code (${answer.optString("error")}).")
                answer.put("until", System.currentTimeMillis() + answer.getLong("expires_in") * 1000)
                settings.set("pending" to answer.toString(), "error" to null)
            }.onFailure { fail(if (it is Problem) it.message!! else "No connection to GitHub.") }
            onAccount()
            pollSignIn()
        }
    }

    /** Waits until the user has confirmed the code. Safe to call at any time. */
    fun pollSignIn() {
        if (pending() == null || !polling.compareAndSet(false, true)) return
        thread {
            try {
                var wait = pending()?.optLong("interval", 5) ?: 5
                while (true) {
                    val open = pending() ?: break
                    Thread.sleep(wait * 1000)
                    val answer = runCatching {
                        form(
                            "$login/login/oauth/access_token",
                            "client_id" to clientId,
                            "device_code" to open.getString("device_code"),
                            "grant_type" to "urn:ietf:params:oauth:grant-type:device_code",
                        )
                    }.getOrNull() ?: continue
                    if (answer.has("access_token")) {
                        synchronized(LOCK) {
                            synced.delete()
                            keep(answer)
                        }
                        settings.set("pending" to null, "error" to null)
                        break
                    }
                    when (val error = answer.optString("error")) {
                        "authorization_pending" -> Unit
                        "slow_down" -> wait = answer.optLong("interval", wait + 5)
                        "access_denied" -> fail("The sign-in was cancelled on GitHub.")
                        "expired_token" -> fail("The code has expired. Please sign in again.")
                        else -> fail("GitHub refused the sign-in ($error).")
                    }
                }
            } finally {
                polling.set(false)
                onAccount()
            }
        }
    }

    fun signOut() {
        synchronized(LOCK) {
            tokens.delete()
            synced.delete()
        }
        settings.set("pending" to null, "error" to null)
        onAccount()
    }

    fun setRepo(name: String) {
        require(REPO.matches(name))
        // What was last agreed on belongs to the old repository.
        if (name != repo) synchronized(LOCK) { synced.delete() }
        settings.set("repo" to name)
    }

    fun setApp(id: String, name: String) {
        if (id != clientId) signOut()
        settings.set("clientId" to id, "slug" to name)
        onAccount()
    }

    /** The repositories the user has given the GitHub App access to, and the page to change that if it is already installed. */
    private fun repos(): JSONObject {
        val found = JSONArray()
        val installations = list("$api/user/installations?per_page=100", "installations")
        for (installation in installations) {
            for (it in list("$api/user/installations/${installation.getLong("id")}/repositories?per_page=100", "repositories")) {
                found.put(
                    JSONObject().put("name", it.getString("full_name")).put("private", it.optBoolean("private"))
                        .put("write", it.optJSONObject("permissions")?.optBoolean("push") ?: false),
                )
            }
        }
        return JSONObject().put("list", found).put("configure", installations.firstOrNull()?.optString("html_url")?.takeIf { it.startsWith("https://github.com/") })
    }

    private fun list(url: String, name: String): List<JSONObject> {
        val (status, body) = api("GET", null, url)
        if (status != 200) throw Problem("GitHub answered with error $status.")
        return body.getJSONArray(name).let { all -> (0 until all.length()).map(all::getJSONObject) }
    }

    private fun fail(message: String) = settings.set("pending" to null, "error" to message)

    /** Carries out one step of the page's sync and answers in the form the page expects. */
    fun answer(op: String, body: String, tag: String): JSONObject = runCatching {
        when (op) {
            "get" -> fetch().let { JSONObject().put("state", it.state).put("tag", it.tag).put("base", base()?.let(::JSONObject)) }
            "put" -> JSONObject().put("saved", put(body, tag.ifEmpty { null }))
            "repos" -> repos()
            "repo" -> JSONObject().also { setRepo(body) }
            "base" -> JSONObject().also { setBase(body) }
            else -> error("Unknown request.")
        }
    }.getOrElse { JSONObject().put("error", if (it is Problem) it.message else "No connection to GitHub.") }

    fun base(): String? = synced.takeIf { it.exists() }?.readText()?.takeIf { runCatching { JSONObject(it) }.isSuccess }

    fun setBase(text: String) = replace(synced, text)

    fun fetch(): Shared {
        lastUsed = System.currentTimeMillis()
        val (status, body) = api("GET", null)
        if (status == 404) return Shared(null, null)
        if (status != 200) throw Problem("GitHub answered with error $status.")
        val state = runCatching { JSONObject(String(Base64.getMimeDecoder().decode(body.getString("content")))).apply { getJSONObject("picks") } }
            .getOrElse { throw Problem("The copy on GitHub is damaged.") }
        return Shared(state, body.getString("sha"))
    }

    /** Returns false if the copy on GitHub is no longer the one with this tag. */
    fun put(state: String, tag: String?): Boolean {
        lastUsed = System.currentTimeMillis()
        val body = JSONObject().put("message", "Update picks from the $device").put("sha", tag)
            .put("content", Base64.getEncoder().encodeToString(JSONObject(state).toString(1).toByteArray()))
        val (status, _) = api("PUT", body.toString())
        return when (status) {
            200, 201 -> true.also { setBase(state) }
            409, 422 -> false
            403, 404 -> throw Problem("The GitHub App has no access to the sync repository.")
            else -> throw Problem("GitHub answered with error $status.")
        }
    }

    /**
     * Sync without the page, for when the app is closed. Only handles changes made on one side. If both sides changed,
     * the page combines them the next time the app is opened. Returns true if the phone's picks changed.
     */
    fun syncInBackground(store: Picks): Boolean {
        if (!signedIn || repo.isEmpty() || visible || System.currentTimeMillis() - lastUsed < 2 * 60_000) return false
        val base = base() ?: return false
        val shared = fetch()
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
            known[talk.optString("guid")]?.let { mine -> listOf("start", "end", "room", "title").forEach { talk.put(it, mine.opt(it)) } }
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

    private fun api(verb: String, body: String?, url: String = file): Pair<Int, JSONObject> {
        val first = call(verb, url, body, token(null))
        return if (first.first == 401) call(verb, url, body, token(rejected = first.third)).let { it.first to it.second } else first.first to first.second
    }

    private fun call(verb: String, url: String, body: String?, token: String): Triple<Int, JSONObject, String> {
        val connection = open(url, verb).apply {
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Accept", "application/vnd.github+json")
        }
        return connection.answer(body).let { Triple(it.first, it.second, token) }
    }

    /** A valid access token. Refresh tokens work only once, so nothing else may refresh at the same time. */
    private fun token(rejected: String?): String = synchronized(LOCK) {
        if (!signedIn) throw Problem("Please sign in with GitHub.")
        val kept = JSONObject(tokens.readText())
        val access = kept.getString("access_token")
        if (access != rejected && kept.optLong("until", Long.MAX_VALUE) > System.currentTimeMillis() + 5 * 60_000) return access
        val answer = if (kept.has("refresh_token")) {
            form("$login/login/oauth/access_token", "client_id" to clientId, "grant_type" to "refresh_token", "refresh_token" to kept.getString("refresh_token"))
        } else {
            JSONObject().put("error", "bad_refresh_token")
        }
        if (answer.has("access_token")) {
            keep(answer)
            return answer.getString("access_token")
        }
        if (answer.optString("error") != "bad_refresh_token") throw Problem("GitHub did not renew the sign-in.")
        tokens.delete()
        fail("Your GitHub sign-in has ended. Please sign in again.")
        onAccount()
        throw Problem("Please sign in with GitHub again.")
    }

    private fun keep(answer: JSONObject) {
        if (answer.has("expires_in")) answer.put("until", System.currentTimeMillis() + answer.getLong("expires_in") * 1000)
        replace(tokens, answer.toString())
    }

    private fun form(url: String, vararg fields: Pair<String, String>): JSONObject {
        val body = fields.joinToString("&") { (name, value) -> "$name=${URLEncoder.encode(value, "UTF-8")}" }
        return open(url, "POST").apply { setRequestProperty("Accept", "application/json") }.answer(body).second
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

    companion object {
        private val LOCK = Any()
        private val polling = AtomicBoolean()
        private val REPO = Regex("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")

        /** Whether the page is on screen. It then does the syncing. */
        @Volatile var visible = false

        @Volatile private var lastUsed = 0L

        @Volatile var onAccount: () -> Unit = {}

        @Volatile var onPicks: () -> Unit = {}
    }
}
