package dev.cmdjulian.fahrplan

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.Base64
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

/** Serves the page on this computer only, keeps the picks in a file and does what the page cannot do itself. */
class Server(private val home: File, feeds: Map<String, String> = FEEDS) {
    private val picks = File(home, "picks.json")
    private val settings = FileSettings(File(home, "settings.json"))
    private val login: DesktopLogin
    private val drive: Drive
    private val updates: Updates
    val event = EVENT
    private val link = AtomicReference<String?>()
    private val feeds = feeds.mapValues { Feed(it.value) }
    private val http: HttpServer
    private val host: String
    val address get() = "http://$host/"

    init {
        home.mkdirs()
        privately(home, "rwx------")
        val google = (System.getProperty("fahrplan.google")?.let { File(it).readText() } ?: resource("google.json")?.decodeToString())?.let(::JSONObject) ?: JSONObject()
        login = DesktopLogin(home, google, ::browse)
        drive = Drive(home, settings, login, google.optString("api", "https://www.googleapis.com"))
        updates = Updates(Server::class.java.getResource("/version")!!.readText().trim(), Computer.download, System.getProperty("fahrplan.updates") ?: Updates.SOURCE)
        http = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT), 0)
        host = "127.0.0.1:${http.address.port}"
        http.apply {
            executor = Executors.newFixedThreadPool(8) { Thread(it).apply { isDaemon = true } }
            createContext("/") { exchange -> exchange.use { runCatching { handle(it) }.onFailure { e -> runCatching { exchange.send(500, e.javaClass.simpleName) } } } }
            start()
        }
    }

    internal fun stop() = http.stop(0)

    /** Shows a shared talk. The page asks for it once a second and says when it has opened it. */
    fun open(path: String?) = link.set(sharedTalk(path)?.removePrefix("talk="))

    private fun handle(exchange: HttpExchange) {
        val headers = exchange.requestHeaders
        val path = exchange.requestURI.path.trimStart('/').ifEmpty { "index.html" }
        // Other sites open in a browser must neither read nor change anything here.
        if (headers.getFirst("Host") != host) return exchange.send(403)
        if (exchange.requestMethod != "GET" && headers.getFirst("Origin") != "http://$host") return exchange.send(403)
        when (exchange.requestMethod to path) {
            "GET" to "picks.json" -> synchronized(this) { if (picks.exists()) exchange.json(picks.readText()) else exchange.send(404) }
            "PUT" to "picks.json" -> exchange.send(save(exchange.body(), headers.getFirst("X-Was")))
            "GET" to "app" -> exchange.json(JSONObject().put("desktop", true).put("account", drive.account(login.ready)).put("update", updates.json()).put("link", link.get()).toString())
            "POST" to "app" -> JSONObject(exchange.body()).let { exchange.json(run(it.getString("op"), it.optJSONArray("a") ?: JSONArray()).toString()) }
            else -> {
                if (exchange.requestMethod != "GET") return exchange.send(405)
                val feed = feeds[path]
                val body = if (feed != null) feed.read() else resource(path).takeIf { path != "google.json" }
                if (body == null) exchange.send(if (feed != null) 502 else 404) else exchange.send(200, body, TYPES[path.substringAfterLast('.')] ?: "application/octet-stream")
            }
        }
    }

    /** Returns the status to answer with. The page says which version it has seen in [was]. If another window was faster, it has to combine both first. */
    private fun save(text: String, was: String?): Int = synchronized(this) {
        if (runCatching { JSONObject(text).getJSONObject("picks") }.isFailure) return 400
        val stored = runCatching { JSONObject(picks.readText()).optLong("at") }.getOrDefault(0)
        if (was != null && was != stored.toString()) return 409
        // Every earlier version is kept, so picks can always be restored.
        if (picks.exists()) picks.copyTo(File(home, "history/picks-${System.currentTimeMillis()}.json"), overwrite = true)
        File(home, "history").listFiles()?.sortedByDescending { it.name }?.drop(500)?.forEach { it.delete() }
        replace(picks, text)
        204
    }

    private fun run(op: String, a: JSONArray): JSONObject {
        when (op) {
            "cloud" -> return drive.answer(a.getString(0), a.optString(1), a.optString(2))
            "signIn" -> login.start(drive::signInDone)
            "signOut" -> {
                login.signOut()
                drive.signInDone(null)
            }
            "open" -> browse(a.getString(0))
            "show" -> open(a.getString(0))
            "opened" -> link.updateAndGet { it.takeIf { id -> id != a.getString(0) } }
            "saveFile" -> saveFile(a.getString(0), a.getString(1).toByteArray())
            "openCalendar" -> openCalendar(a.getString(0), a.getString(1))
            "savePicture" -> saveFile(a.getString(0), Base64.getDecoder().decode(a.getString(1)))
            "checkUpdate" -> thread { updates.check() }
            "installUpdate" -> thread { Updater(updates, home).run() }
            else -> error("Unknown request.")
        }
        return JSONObject()
    }

    /** Puts a file into the Downloads folder, without replacing another one, and shows it in the Finder. */
    private fun saveFile(name: String, data: ByteArray) {
        require(Regex("[a-z0-9-]+\\.(json|png|ics)").matches(name))
        val folder = File(System.getProperty("user.home"), "Downloads")
        val file = generateSequence(1) { it + 1 }.map { File(folder, if (it == 1) name else name.replace(".", " $it.")) }.first { it.createNewFile() }
        file.writeBytes(data)
        Computer.reveal(file)
    }

    /** The calendar of a Mac asks where the talks should go. On Linux there may be none, so there the file is saved. */
    private fun openCalendar(name: String, text: String) {
        require(Regex("[a-z0-9-]+\\.ics").matches(name))
        if (Computer.linux) return saveFile(name, text.toByteArray())
        val file = File(home, name)
        file.writeText(text)
        Computer.open(file.path)
    }

    private fun browse(url: String) {
        val uri = URI(url)
        require(uri.scheme == "https")
        Computer.open(uri.toASCIIString())
    }

    /** A schedule from the internet, kept for two minutes. */
    private class Feed(private val url: String) {
        private var at = 0L
        private var body: ByteArray? = null

        @Synchronized
        fun read(): ByteArray? {
            if (System.currentTimeMillis() - at < 120_000) return body
            val connection = (URI(url).toURL().openConnection() as HttpURLConnection).apply {
                connectTimeout = 10_000
                readTimeout = 30_000
            }
            body = runCatching {
                check(connection.responseCode == 200)
                connection.inputStream.use { it.readBytes() }.also { JSONObject(it.decodeToString()).getJSONObject("schedule") }
            }.getOrNull()
            at = if (body == null) 0 else System.currentTimeMillis()
            connection.disconnect()
            return body
        }
    }

    companion object {
        /** Fixed, because the web view keeps its data per address. Only tests set another one, or 0 for any free port. */
        val PORT: Int = Integer.getInteger("fahrplan.port", 8047)
        private val TYPES = mapOf("html" to "text/html; charset=utf-8", "css" to "text/css", "js" to "text/javascript", "json" to "application/json", "woff2" to "font/woff2")
        private val NAMES = Regex("[a-z0-9-]+\\.[a-z0-9]+|fonts/[a-z0-9]+\\.[a-z0-9]+")

        // After NAMES, which resource() needs.
        private val EVENT = Event(resource("event.json")!!.decodeToString())
        private val FEEDS = mapOf("latest.json" to EVENT.schedule, "workshops-latest.json" to EVENT.workshops)

        private fun resource(path: String): ByteArray? = if (NAMES.matches(path)) Server::class.java.getResource("/web/$path")?.readBytes() else null

        // The app also gets pictures to save, everything else is small.
        private fun HttpExchange.body() = requestBody.readNBytes(if (requestURI.path == "/app") 8_000_000 else 2_000_000).decodeToString()

        private fun HttpExchange.json(text: String) = send(200, text.toByteArray(), TYPES.getValue("json"))

        private fun HttpExchange.send(status: Int, text: String = "") = send(status, text.toByteArray(), "text/plain")

        private fun HttpExchange.send(status: Int, body: ByteArray, type: String) {
            responseHeaders.set("Content-Type", type)
            responseHeaders.set("Cache-Control", "no-store")
            sendResponseHeaders(status, if (body.isEmpty()) -1 else body.size.toLong())
            if (body.isNotEmpty()) responseBody.write(body)
        }
    }
}

/** Gives a link such as talkpicker://talk/40c3-1234abcd to the app that is already running. Returns false if this is no link or nobody took it. */
internal fun handOver(link: String, port: Int): Boolean = runCatching {
    val uri = URI(link)
    if (uri.scheme != "talkpicker" || sharedTalk(uri.path) == null) return false
    val address = "http://127.0.0.1:$port"
    val body = JSONObject().put("op", "show").put("a", JSONArray().put(uri.path)).toString()
    // Not HttpURLConnection, because that leaves out the Origin the server asks for.
    val request = HttpRequest.newBuilder(URI("$address/app")).timeout(Duration.ofSeconds(3)).header("Origin", address).POST(HttpRequest.BodyPublishers.ofString(body)).build()
    HttpClient.newHttpClient().use { it.send(request, HttpResponse.BodyHandlers.discarding()).statusCode() == 200 }
}.getOrDefault(false)
