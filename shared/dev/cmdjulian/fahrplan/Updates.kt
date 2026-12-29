package dev.cmdjulian.fahrplan

import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Looks for a newer version of the app. Every release carries a latest.json that names its files and their checksums. It is
 * a plain download, so many people behind one address (the congress network) do not run into the limits of GitHub's API.
 */
class Updates(private val current: String, private val kind: String, private val source: String = SOURCE) {
    class Release(val version: String, val notes: String, val url: String, val size: Long, val sha256: String)

    @Volatile var found: Release? = null
        private set

    @Volatile private var state = "idle"

    @Volatile private var error: String? = null

    @Volatile private var percent = 0

    fun json(): JSONObject = JSONObject().put("version", current).put("latest", found?.version).put("notes", found?.notes)
        .put("state", state).put("percent", percent).put("error", error)

    /** Returns true if there is a newer version. */
    fun check(): Boolean {
        if (state == "loading") return found != null
        state = "checking"
        error = null
        found = runCatching { parse(JSONObject(read("$source/latest/download/latest.json"))) }
            .onFailure { error = "Could not look for updates." }.getOrDefault(found)
        state = "idle"
        return found != null
    }

    private fun parse(json: JSONObject): Release? {
        val version = json.getString("version")
        require(VERSION.matches(version))
        if (!newer(version, current)) return null
        // The Mac app can follow some hours after the others. Until then there is nothing new for a Mac.
        if (!json.has(kind)) return null
        val file = json.getJSONObject(kind)
        val name = file.getString("name")
        require(NAME.matches(name))
        return Release(version, json.optString("notes").take(2000), "$source/download/v$version/$name", file.getLong("size"), file.getString("sha256"))
    }

    /** Downloads the new version. The file only appears at the target if its checksum is right. */
    fun download(target: File, progress: () -> Unit): Boolean {
        val release = found ?: return false
        synchronized(this) {
            if (state == "loading") return false
            state = "loading"
        }
        error = null
        percent = 0
        progress()
        val part = File(target.path + ".part")
        val done = runCatching {
            val digest = MessageDigest.getInstance("SHA-256")
            open(release.url).run {
                try {
                    check(responseCode == 200)
                    inputStream.use { input ->
                        part.outputStream().use { output ->
                            val buffer = ByteArray(64 * 1024)
                            var total = 0L
                            while (true) {
                                val n = input.read(buffer)
                                if (n < 0) break
                                total += n
                                check(total <= release.size)
                                digest.update(buffer, 0, n)
                                output.write(buffer, 0, n)
                                val now = (total * 100 / release.size).toInt()
                                if (now != percent) {
                                    percent = now
                                    progress()
                                }
                            }
                        }
                    }
                } finally {
                    disconnect()
                }
            }
            check(digest.digest().joinToString("") { "%02x".format(it) } == release.sha256.lowercase())
            check(part.renameTo(target))
        }.isSuccess
        if (!done) {
            part.delete()
            error = "The download failed. Please try again."
        }
        state = if (done) "ready" else "idle"
        progress()
        return done
    }

    fun failed(message: String?) {
        state = "idle"
        error = message
    }

    private fun read(url: String) = open(url).run {
        try {
            check(responseCode == 200)
            inputStream.bufferedReader().readText()
        } finally {
            disconnect()
        }
    }

    private fun open(url: String) = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 10_000
        readTimeout = 30_000
        useCaches = false
    }

    companion object {
        const val SOURCE = "https://github.com/cmdjulian/fahrplan-picker/releases"
        private val VERSION = Regex("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")
        private val NAME = Regex("[A-Za-z0-9._-]{1,80}")

        fun newer(a: String, b: String): Boolean {
            fun parts(v: String) = v.split('.').map { it.toIntOrNull() ?: 0 }.let { it + List(3) { 0 } }.take(3)
            return parts(a).zip(parts(b)).firstOrNull { (x, y) -> x != y }?.let { (x, y) -> x > y } ?: false
        }
    }
}
