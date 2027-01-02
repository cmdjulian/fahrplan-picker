package dev.cmdjulian.fahrplan

import com.sun.net.httpserver.HttpServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

class ServerTest {
    @TempDir
    lateinit var root: File
    private val home by lazy { File(root, "home") }
    private val picks by lazy { File(home, "picks.json") }
    private val history by lazy { File(home, "history") }
    private val google = FakeDrive()
    private var feed = "{}"
    private var feedCalls = 0
    private val feeds = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0).apply {
        createContext("/") { exchange ->
            feedCalls++
            exchange.sendResponseHeaders(200, feed.length.toLong())
            exchange.use { it.responseBody.write(feed.toByteArray()) }
        }
        start()
    }
    private lateinit var server: Server
    private val port get() = URI(server.address).port

    private class Answer(val status: Int, val head: String, val body: String)

    @BeforeEach
    fun start() {
        check(Server.PORT == 0) { "The tests must not use the port of the installed app." }
        val config = File(root, "google-client.json")
        config.writeText(JSONObject().put("clientId", "client").put("clientSecret", SECRET).put("api", google.address).put("tokenUrl", "${google.address}/token").toString())
        System.setProperty("fahrplan.google", config.path)
        server = open()
    }

    @AfterEach
    fun stop() {
        server.stop()
        google.close()
        feeds.stop(0)
        System.clearProperty("fahrplan.google")
    }

    private fun open() = Server(home, mapOf("latest.json" to "http://127.0.0.1:${feeds.address.port}/"))

    /** Over a plain socket, because Java's clients do not let us choose the host and clean up the path. */
    @Suppress("LongParameterList")
    private fun ask(verb: String, path: String, body: String = "", host: String? = "127.0.0.1:$port", origin: String? = "http://127.0.0.1:$port", was: Long? = null): Answer =
        Socket("127.0.0.1", port).use { socket ->
            socket.soTimeout = 10_000
            val head = listOfNotNull(
                "$verb $path HTTP/1.1",
                host?.let { "Host: $it" },
                origin?.let { "Origin: $it" },
                was?.let { "X-Was: $it" },
                "Content-Length: ${body.toByteArray().size}",
                "Connection: close",
            )
            socket.getOutputStream().write((head.joinToString("\r\n") + "\r\n\r\n" + body).toByteArray())
            val answer = socket.getInputStream().readBytes().decodeToString()
            Answer(answer.split(' ')[1].toInt(), answer.substringBefore("\r\n\r\n"), answer.substringAfter("\r\n\r\n", ""))
        }

    private fun put(state: JSONObject, was: Long? = null) = ask("PUT", "/picks.json", state.toString(), was = was).status

    private fun app(op: String, vararg a: String) = ask("POST", "/app", JSONObject().put("op", op).put("a", JSONArray(a)).toString())

    private fun signIn() = File(home, "google.json").writeText("""{"access_token": "${google.token}", "refresh_token": "$SECRET", "until": ${System.currentTimeMillis() + 3_600_000}}""")

    // Storing the picks

    @Test
    fun `picks are stored word for word and survive a restart`() {
        assertEquals(404, ask("GET", "/picks.json").status)
        val text = plan(3).withUnknown().toString(1) + "\n"
        assertEquals(204, ask("PUT", "/picks.json", text).status)
        assertEquals(text, ask("GET", "/picks.json").body)
        server.stop()
        server = open()
        assertEquals(text, ask("GET", "/picks.json").body)
        assertEquals("rw-------", PosixFilePermissions.toString(Files.getPosixFilePermissions(picks.toPath())))
        assertEquals("rwx------", PosixFilePermissions.toString(Files.getPosixFilePermissions(home.toPath())))
    }

    @ParameterizedTest
    @ValueSource(strings = ["", "null", "[]", "{}", "{\"picks\": 7}", "{\"picks\": {\"talk", "<html></html>"])
    fun `something else than picks is refused`(text: String) {
        put(plan(3))
        assertEquals(400, ask("PUT", "/picks.json", text).status)
        assertTrue(plan(3).similar(JSONObject(picks.readText())))
    }

    @Test
    fun `picks that are too large are refused and not cut off`() {
        put(plan(3))
        assertEquals(400, put(plan(2).put("padding", "x".repeat(2_000_000))))
        assertTrue(plan(3).similar(JSONObject(picks.readText())))
    }

    @Test
    fun `every earlier version is kept`() {
        val steps = listOf(3, 2, 5, 1)
        steps.forEach {
            assertEquals(204, put(plan(it)))
            // The copies are named by the millisecond.
            Thread.sleep(5)
        }
        val kept = history.listFiles()!!.sortedBy { it.name }.map { JSONObject(it.readText()).picked() }
        assertEquals(steps.dropLast(1).map { plan(it).picked() }, kept)
    }

    @Test
    fun `the oldest of more than 500 versions go`() {
        history.mkdirs()
        repeat(510) { File(history, "picks-${1_700_000_000_000 + it}.json").writeText("{}") }
        put(plan(3))
        put(plan(2))
        val names = history.list()!!.sorted()
        assertEquals(500, names.size)
        assertEquals("picks-${1_700_000_000_000 + 11}.json", names.first())
        assertEquals(plan(3).picked(), JSONObject(File(history, names.last()).readText()).picked())
    }

    @Test
    fun `a shared talk stays until the page has opened it`() {
        fun link() = JSONObject(ask("GET", "/app").body).optString("link")
        assertEquals("", link())
        server.open("/40c3-1234abcd")
        repeat(2) { assertEquals("40c3-1234abcd", link()) }
        ask("POST", "/app", """{"op":"opened","a":["40c3-other"]}""")
        assertEquals("40c3-1234abcd", link())
        ask("POST", "/app", """{"op":"opened","a":["40c3-1234abcd"]}""")
        assertEquals("", link())
        server.open("/../x?y")
        assertEquals("", link())
    }

    @Test
    fun `a second start gives its link to the running app`() {
        assertTrue(handOver("talkpicker://talk/40c3-1234abcd", port))
        assertEquals("40c3-1234abcd", JSONObject(ask("GET", "/app").body).getString("link"))
        assertFalse(handOver("https://example.org/40c3-1234abcd", port))
        assertFalse(handOver("talkpicker://talk/nonsense", port))
        assertFalse(handOver("not a link", port))
    }

    @Test
    fun `a picture is saved under a plain name only`() {
        for (name in listOf("../my-40c3.png", "my-40c3.sh", "")) assertEquals(500, app("savePicture", name, "AAAA").status)
        assertEquals(500, app("savePicture", "my-40c3.png", "this is no picture").status)
        for (name in listOf("../talks.ics", "talks.app", "")) assertEquals(500, app("openCalendar", name, "BEGIN:VCALENDAR").status)
    }

    @Test
    fun `picks based on an outdated version are refused`() {
        assertEquals(204, put(plan(3, at = 1000), was = 0))
        assertEquals(204, put(plan(2, at = 2000), was = 1000))
        assertEquals(409, put(plan(1, at = 3000), was = 1000))
        assertEquals(409, put(plan(1, at = 3000), was = 0))
        assertEquals(2000, JSONObject(picks.readText()).getLong("at"))
    }

    @Test
    fun `damaged picks do not stop the app and are kept`() {
        server.stop()
        picks.writeText("{\"picks\": {\"talk-0001\": \"go")
        server = open()
        assertEquals(200, ask("GET", "/").status)
        assertEquals("{\"picks\": {\"talk-0001\": \"go", ask("GET", "/picks.json").body)
        assertEquals(204, put(plan(3)))
        assertEquals("{\"picks\": {\"talk-0001\": \"go", history.listFiles()!!.single().readText())
        assertTrue(plan(3).similar(JSONObject(ask("GET", "/picks.json").body)))
    }

    @Test
    fun `many writes and reads at once never show half a file`() {
        put(plan(1))
        val wrong = CopyOnWriteArrayList<String>()
        val threads = (1..8).map { n ->
            thread {
                repeat(20) {
                    if (put(plan(n)) != 204) wrong += "a write failed"
                    val text = ask("GET", "/picks.json").body
                    if ((1..8).none { step -> plan(step).similar(runCatching { JSONObject(text) }.getOrNull()) }) wrong += text
                }
            }
        }
        threads.forEach(Thread::join)
        assertEquals(emptyList<String>(), wrong)
    }

    // Strangers

    @ParameterizedTest
    @ValueSource(strings = ["example.org", "localhost", "127.0.0.1", "127.0.0.1:1", "127.0.0.1.example.org"])
    fun `requests to another host are refused`(host: String) {
        put(plan(3))
        for (path in listOf("/", "/picks.json", "/app")) assertRefused(ask("GET", path, host = host))
        assertRefused(ask("PUT", "/picks.json", plan(2).toString(), host = host))
        assertTrue(plan(3).similar(JSONObject(picks.readText())))
    }

    @Test
    fun `localhost with the right port is refused as well`() = assertRefused(ask("GET", "/picks.json", host = "localhost:$port"))

    @Test
    fun `requests of other sites cannot change anything`() {
        put(plan(3))
        for (origin in listOf(null, "null", "https://example.org", "http://localhost:$port", "https://127.0.0.1:$port", "http://127.0.0.1:$port.example.org", "http://127.0.0.1")) {
            assertRefused(ask("PUT", "/picks.json", plan(2).toString(), origin = origin))
            assertRefused(ask("POST", "/app", """{"op": "signOut"}""", origin = origin))
            assertRefused(ask("DELETE", "/picks.json", origin = origin))
        }
        assertTrue(plan(3).similar(JSONObject(picks.readText())))
    }

    private fun assertRefused(answer: Answer) {
        assertEquals(403, answer.status)
        assertEquals("", answer.body)
    }

    @Test
    fun `no other site is allowed to read an answer`() {
        put(plan(3))
        assertFalse("access-control" in ask("GET", "/picks.json", origin = "https://example.org").head.lowercase())
    }

    @Test
    fun `only this computer is served`() = assertTrue(server.address.startsWith("http://127.0.0.1:"))

    @Test
    fun `other verbs are refused`() {
        put(plan(3))
        for (verb in listOf("DELETE", "POST", "PATCH")) assertEquals(405, ask(verb, "/picks.json").status)
        assertEquals(405, ask("PUT", "/index.html", "x").status)
        assertTrue(picks.exists())
    }

    // Files

    @Test
    fun `the page and its data are served`() {
        val page = ask("GET", "/")
        assertEquals(200, page.status)
        assertTrue("text/html" in page.head)
        assertTrue("<html" in page.body)
        for (path in listOf("/index.html", "/player.js", "/schedule.json", "/notes.json", "/workshops.json", "/fonts/fonts.css", "/fonts/font1.woff2")) {
            assertEquals(200, ask("GET", path).status, path)
        }
        assertEquals(404, ask("GET", "/nothing.json").status)
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "/google.json", "//google.json", "///google.json", "/./google.json", "/fonts/../google.json", "/google%2ejson", "/%67oogle.json", "/google.json?x", "/google.json%00",
            "/GOOGLE.JSON", "/web/google.json",
            "/settings.json", "/../settings.json", "/%2e%2e/settings.json", "/..%2fsettings.json", "/../../home/google.json", "/history/", "/version", "/../version", "/fonts/../../version",
            "/dev/cmdjulian/fahrplan/Server.class", "/etc/passwd", "/..\\settings.json", "/fonts/..%5c..%5cgoogle.json",
        ],
    )
    fun `secrets and other files are never served`(path: String) {
        signIn()
        File(home, "settings.json").writeText("""{"x": "$SECRET"}""")
        val answer = ask("GET", path)
        assertFalse(SECRET in answer.body)
        assertFalse("clientId" in answer.body)
        // An address with two slashes at the front has no path, so it is the page itself.
        assertTrue(answer.status in listOf(400, 404) || "<html" in answer.body) { "${answer.status} ${answer.body.take(200)}" }
    }

    @Test
    fun `the state of the app holds no secret`() {
        signIn()
        val answer = ask("GET", "/app")
        assertTrue(JSONObject(answer.body).getJSONObject("account").getBoolean("signedIn"))
        assertFalse(SECRET in answer.body)
        assertFalse(google.token in answer.body)
    }

    // What the page asks for

    @Test
    fun `the page syncs through the server`() {
        signIn()
        assertTrue(JSONObject(app("cloud", "put", plan(3).toString(), "").body).getBoolean("saved"))
        assertTrue(plan(3).similar(google.head()))
        val answer = JSONObject(app("cloud", "get").body)
        assertTrue(plan(3).similar(answer.getJSONObject("state")))
        assertTrue(plan(3).similar(answer.getJSONObject("base")))
    }

    @Test
    fun `signing out keeps the picks`() {
        put(plan(3))
        signIn()
        app("cloud", "put", plan(3).toString(), "")
        assertEquals(200, app("signOut").status)
        assertFalse(File(home, "google.json").exists())
        assertFalse(File(home, "picks-synced.json").exists())
        assertTrue(plan(3).similar(JSONObject(picks.readText())))
        assertEquals("Please sign in with Google.", JSONObject(app("cloud", "get").body).getString("error"))
    }

    @ParameterizedTest
    @ValueSource(strings = ["file:///etc/passwd", "http://example.org", "javascript:alert(1)", "/bin/sh", "-a Calculator", ""])
    fun `only web addresses are opened`(url: String) = assertEquals(500, app("open", url).status)

    @ParameterizedTest
    @ValueSource(strings = ["../plan.json", "/tmp/plan.json", "plan.sh", "plan", ".json", "a/b.json", "Plan.json", ""])
    fun `a file is saved under a plain name only`(name: String) = assertEquals(500, app("saveFile", name, "{}").status)

    @ParameterizedTest
    @ValueSource(strings = ["", "[]", "{}", "{\"op\": \"format\"}", "{\"op\": \"cloud\"}"])
    fun `a request that makes no sense is an error`(text: String) = assertEquals(500, ask("POST", "/app", text).status)

    // Schedules from the internet

    @Test
    fun `a schedule is fetched and kept for a while`() {
        feed = """{"schedule": {"version": "made up"}}"""
        repeat(2) { assertEquals(feed, ask("GET", "/latest.json").body) }
        assertEquals(1, feedCalls)
    }

    @Test
    fun `an answer that is no schedule is not passed on`() {
        feed = "<html>Please accept the terms of this network</html>"
        assertEquals(502, ask("GET", "/latest.json").status)
        feed = """{"schedule": {}}"""
        assertEquals(200, ask("GET", "/latest.json").status)
    }

    @Test
    fun `two servers do not share their picks`() {
        val other = Server(File(root, "other"), emptyMap())
        try {
            put(plan(3))
            assertFalse(File(root, "other/picks.json").exists())
        } finally {
            other.stop()
        }
        assertArrayEquals(arrayOf("google-client.json", "home", "other"), root.list()!!.sorted().toTypedArray())
    }

    private companion object {
        const val SECRET = "made-up-secret"
    }
}
