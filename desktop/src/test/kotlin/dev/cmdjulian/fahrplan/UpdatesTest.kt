package dev.cmdjulian.fahrplan

import com.sun.net.httpserver.HttpServer
import org.json.JSONObject
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.junit.jupiter.params.provider.ValueSource
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.security.MessageDigest

class UpdatesTest {
    @TempDir
    lateinit var home: File
    private val app = ByteArray(200_000) { (it * 7).toByte() }
    private var latest = release().toString()
    private var status = 200
    private var served = app
    private var announced = app.size.toLong()
    private val asked = mutableListOf<String>()
    private val http = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0).apply {
        createContext("/") { exchange ->
            asked += exchange.requestURI.path
            val info = exchange.requestURI.path.endsWith("/latest.json")
            val body = if (info) latest.toByteArray() else served
            exchange.sendResponseHeaders(status, if (info) body.size.toLong() else announced)
            runCatching {
                exchange.responseBody.write(body)
                exchange.close()
            }
        }
        start()
    }
    private val target by lazy { File(home, "update.dmg") }
    private val part by lazy { File(home, "update.dmg.part") }

    @AfterEach
    fun stop() = http.stop(0)

    private fun updates(current: String = "1.2.3", kind: String = "dmg") = Updates(current, kind, "http://127.0.0.1:${http.address.port}")

    private fun release(version: String = "1.3.0", name: String = "app-mac.dmg", size: Long = app.size.toLong(), sha256: String = sha(app)): JSONObject {
        val file = JSONObject().put("name", name).put("size", size).put("sha256", sha256)
        return JSONObject().put("version", version).put("notes", "What is new").put("dmg", file)
    }

    private fun sha(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun assertRefused(updates: Updates = updates()) {
        assertFalse(updates.check())
        assertNull(updates.found)
        assertEquals("Could not look for updates.", updates.json().getString("error"))
        assertEquals("idle", updates.json().getString("state"))
    }

    private fun assertDownloadFails() {
        target.writeText("an earlier download")
        val updates = updates()
        assertTrue(updates.check())
        assertFalse(updates.download(target) {})
        assertEquals("an earlier download", target.readText())
        assertFalse(part.exists())
        assertEquals("idle", updates.json().getString("state"))
        assertEquals("The download failed. Please try again.", updates.json().getString("error"))
    }

    @ParameterizedTest
    @CsvSource(
        "1.2.4, 1.2.3, true",
        "1.3.0, 1.2.9, true",
        "2.0.0, 1.99.99, true",
        "1.10.0, 1.9.0, true",
        "1.2.10, 1.2.9, true",
        "1.2.3, 1.2.3, false",
        "1.2.3, 1.2.4, false",
        "1.9.0, 1.10.0, false",
        "1.99.99, 2.0.0, false",
        "1.2, 1.2.0, false",
        "1.2.1, 1.2, true",
        "1.0.0, '', true",
    )
    fun `versions are compared by number`(a: String, b: String, newer: Boolean) = assertEquals(newer, Updates.newer(a, b))

    @Test
    fun `a newer version is found and downloaded`() {
        val updates = updates()
        assertTrue(updates.check())
        assertEquals("1.3.0", updates.json().getString("latest"))
        assertEquals("What is new", updates.json().getString("notes"))
        val percents = mutableListOf<Int>()
        assertTrue(updates.download(target) { percents += updates.json().getInt("percent") })
        assertArrayEquals(app, target.readBytes())
        assertFalse(part.exists())
        assertEquals("ready", updates.json().getString("state"))
        assertEquals(percents.sorted(), percents)
        assertEquals(100, percents.last())
        assertEquals(listOf("/latest/download/latest.json", "/download/v1.3.0/app-mac.dmg"), asked)
    }

    @ParameterizedTest
    @ValueSource(strings = ["1.2.3", "1.2.2", "0.9.9"])
    fun `the same or an older version is not offered`(version: String) {
        latest = release(version).toString()
        val updates = updates()
        assertFalse(updates.check())
        assertFalse(updates.json().has("error"))
        assertFalse(updates.download(target) {})
        assertFalse(target.exists())
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "", "<html>Please accept the terms of this network</html>", "[]", "{}", """{"version": "1.3.0", "dmg": "app.dmg"}""",
            """{"version": "1.3.0", "dmg": {"name": "app.dmg"}}""", """{"version": "1.3.0", "dmg": {"name": "app.dmg", "size": "big", "sha256": "00"}}""",
        ],
    )
    fun `a malformed latest json is refused`(text: String) {
        latest = text
        assertRefused()
    }

    @ParameterizedTest
    @ValueSource(strings = ["9", "9.0", "9.0.0-beta", "v9.0.0", "9.0.0/../../evil", "9.0.0.1", "9999.0.0", " 9.0.0"])
    fun `a version that is no version is refused`(version: String) {
        latest = release(version).toString()
        assertRefused()
    }

    @ParameterizedTest
    @ValueSource(strings = ["https://example.org/app.dmg", "//example.org/app.dmg", "../../../other/app.dmg", "app.dmg?x=1", "app.dmg#x", "a b.dmg", "a%2fb.dmg", "@example.org", ""])
    fun `a file name cannot lead anywhere else`(name: String) {
        latest = release(name = name).toString()
        assertRefused()
    }

    @Test
    fun `an address in latest json is ignored`() {
        latest = release().put("url", "https://example.org/").apply { getJSONObject("dmg").put("url", "https://example.org/app.dmg") }.toString()
        val updates = updates()
        assertTrue(updates.check())
        assertEquals("http://127.0.0.1:${http.address.port}/download/v1.3.0/app-mac.dmg", updates.found!!.url)
    }

    @Test
    fun `the apps look on GitHub`() = assertEquals("https://github.com/cmdjulian/fahrplan-picker/releases", Updates.SOURCE)

    @Test
    fun `every app takes only its own kind of file`() {
        latest = release().put("apk", JSONObject().put("name", "app.apk").put("size", 5).put("sha256", "00")).toString()
        val phone = updates(kind = "apk")
        assertTrue(phone.check())
        assertTrue(phone.found!!.url.endsWith("/app.apk"))
        val mac = updates()
        assertTrue(mac.check())
        assertTrue(mac.found!!.url.endsWith("/app-mac.dmg"))
    }

    @Test
    fun `a release whose file for this app is still to come is no update and no error`() {
        latest = JSONObject().put("version", "1.3.0").put("apk", JSONObject().put("name", "app.apk").put("size", 5).put("sha256", "00")).toString()
        val mac = updates()
        assertFalse(mac.check())
        assertTrue(mac.json().isNull("error"))
        latest = release().toString()
        assertTrue(mac.check())
    }

    @Test
    fun `a missing latest json is an error and a found version stays`() {
        val updates = updates()
        assertTrue(updates.check())
        status = 404
        assertTrue(updates.check())
        assertNotNull(updates.found)
        assertEquals("Could not look for updates.", updates.json().getString("error"))
        assertRefused()
    }

    @Test
    fun `without a connection there is only an error`() {
        http.stop(0)
        assertRefused()
    }

    @Test
    fun `a file with another checksum is thrown away`() {
        served = app.copyOf().also { it[1000] = (it[1000] + 1).toByte() }
        assertDownloadFails()
    }

    @Test
    fun `a checksum in capitals is fine`() {
        latest = release(sha256 = sha(app).uppercase()).toString()
        val updates = updates()
        assertTrue(updates.check())
        assertTrue(updates.download(target) {})
    }

    @Test
    fun `a file larger than announced is thrown away`() {
        latest = release(size = app.size - 1L).toString()
        assertDownloadFails()
    }

    @Test
    fun `an empty announcement does not divide by zero`() {
        latest = release(size = 0).toString()
        assertDownloadFails()
    }

    @Test
    fun `a file smaller than announced is thrown away`() {
        served = app.copyOf(app.size / 2)
        announced = served.size.toLong()
        assertDownloadFails()
    }

    @Test
    fun `an interrupted download is thrown away`() {
        served = app.copyOf(app.size / 2)
        assertDownloadFails()
    }

    @Test
    fun `an error instead of the file is no update`() {
        val updates = updates()
        assertTrue(updates.check())
        status = 500
        assertFalse(updates.download(target) {})
        assertFalse(target.exists())
        assertFalse(part.exists())
    }

    @Test
    fun `a failed installation can be told and repeated`() {
        val updates = updates()
        updates.check()
        updates.download(target) {}
        updates.failed("The update could not be unpacked.")
        assertEquals("idle", updates.json().getString("state"))
        assertEquals("The update could not be unpacked.", updates.json().getString("error"))
        assertTrue(updates.download(target) {})
    }
}
