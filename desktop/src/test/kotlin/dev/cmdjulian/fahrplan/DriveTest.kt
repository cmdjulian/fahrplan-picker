package dev.cmdjulian.fahrplan

import org.json.JSONObject
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.api.io.TempDir
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions

class DriveTest {
    @TempDir
    lateinit var home: File
    private val google = FakeDrive()
    private lateinit var mac: Device
    private lateinit var phone: Device

    /** One of the user's devices, with its own folder and settings. */
    inner class Device(name: String) {
        val folder = File(home, name).apply { mkdirs() }
        val settings = MemorySettings()
        val rejected = mutableListOf<String>()
        var token = google.token
        var signedIn = true
        val drive = Drive(
            folder,
            settings,
            object : GoogleLogin {
                override val signedIn get() = this@Device.signedIn

                override fun token(rejected: String?): String {
                    if (rejected != null) {
                        this@Device.rejected += rejected
                        this@Device.token = google.token
                    }
                    return this@Device.token
                }
            },
            google.address,
        )

        fun put(state: JSONObject, tag: String? = drive.fetch().tag) = drive.put(state.toString(), tag)

        fun ask(op: String, body: String = "", tag: String = "") = drive.answer(op, body, tag)
    }

    @BeforeEach
    fun start() {
        mac = Device("mac")
        phone = Device("phone")
        quiet()
    }

    @AfterEach
    fun stop() {
        google.close()
        Drive.visible = false
        Drive.onPicks = {}
        Drive.onAccount = {}
    }

    /** As if the last sync was long ago, otherwise the one in the background waits. */
    private fun quiet() {
        Drive.visible = false
        Drive.lastUsed = 0
    }

    private fun assertSame(expected: JSONObject, actual: JSONObject?) = assertTrue(expected.similar(actual)) { "expected $expected\nbut was $actual" }

    // Exchange

    @Test
    fun `an empty Drive has no picks`() {
        val answer = mac.ask("get")
        assertFalse(answer.has("state"))
        assertFalse(answer.has("tag"))
        assertFalse(answer.has("error"))
        assertTrue(google.files.isEmpty())
    }

    @Test
    fun `the first upload creates one file and becomes the base`() {
        val state = plan(3).put("note", "Umlaute äöü, \"quotes\" and 🚀")
        assertTrue(mac.ask("put", state.toString()).getBoolean("saved"))
        assertSame(state, google.head())
        assertEquals("picks.json", google.files.values.single().name)
        assertSame(state, JSONObject(mac.drive.base()!!))
    }

    @Test
    fun `a second device gets the picks and can store its own`() {
        mac.put(plan(3))
        val first = phone.ask("get")
        assertSame(plan(3), first.getJSONObject("state"))
        assertFalse(first.has("base"), "this device has never synced with the file")
        assertTrue(phone.ask("put", plan(2).toString(), first.getString("tag")).getBoolean("saved"))

        val second = mac.ask("get")
        assertSame(plan(2), second.getJSONObject("state"))
        assertSame(plan(3), second.getJSONObject("base"))
        assertFalse(second.getBoolean("stale"))
        assertEquals(1, google.files.size)
    }

    @Test
    fun `other files in the folder are left alone`() {
        val other = google.add("something else", "notes.json")
        assertNull(mac.drive.fetch().state)
        mac.put(plan(3))
        assertEquals("something else", google.files.getValue(other).revisions.single().second)
        assertSame(plan(3), mac.drive.fetch().state!!)
    }

    @Test
    fun `unknown fields and unknown talks survive the exchange`() {
        val state = plan(3).withUnknown()
        mac.put(state)
        val answer = phone.ask("get")
        assertSame(state, answer.getJSONObject("state"))
        phone.ask("put", answer.getJSONObject("state").toString(), answer.getString("tag"))
        assertSame(state, google.head())
    }

    // Several devices at once

    @Test
    fun `a device that has not seen the newest picks cannot store its own`() {
        mac.put(plan(3))
        val old = phone.drive.fetch().tag
        mac.put(plan(5))
        assertFalse(phone.put(plan(2), old))
        assertSame(plan(5), google.head())
        assertNull(phone.drive.base())
    }

    @Test
    fun `picks that were overwritten in the same moment are found again`() {
        mac.put(plan(3))
        phone.drive.fetch()
        google.race = { google.revise(google.files.keys.single(), plan(5).toString()) }
        assertFalse(mac.put(plan(2)))
        assertSame(plan(2), google.head())
        assertSame(plan(3), JSONObject(mac.drive.base()!!))

        // The page gets the overwritten picks, combines them and stores the result.
        val lost = mac.ask("get")
        assertTrue(lost.getBoolean("stale"))
        assertSame(plan(5), lost.getJSONObject("state"))
        assertSame(plan(3), lost.getJSONObject("base"))
        // Before that it has to look at the newest version once more, which may have changed since.
        assertFalse(mac.ask("put", plan(1).toString(), lost.getString("tag")).getBoolean("saved"))
        val newest = mac.ask("get")
        assertFalse(newest.getBoolean("stale"))
        assertSame(plan(2), newest.getJSONObject("state"))
        assertTrue(mac.ask("put", plan(1).toString(), newest.getString("tag")).getBoolean("saved"))
        val after = mac.drive.fetch()
        assertFalse(after.stale)
        assertSame(plan(1), after.state)
    }

    @Test
    fun `overwritten picks are remembered until they are combined`() {
        mac.put(plan(3))
        google.race = { google.revise(google.files.keys.single(), plan(5).toString()) }
        mac.put(plan(2))
        google.instead = { 503 to "{}" }
        assertThrows<Drive.Problem> { mac.drive.fetch() }
        google.instead = { null }
        assertSame(plan(5), mac.drive.fetch().state)
        assertSame(plan(5), mac.drive.fetch().state)
    }

    @Test
    fun `overwritten picks that Drive no longer has do not block the sync`() {
        mac.put(plan(3))
        mac.settings.set("driveLost" to "revision999")
        val now = mac.drive.fetch()
        assertSame(plan(3), now.state)
        assertFalse(now.stale)
        assertNull(mac.settings["driveLost"])
    }

    @Test
    fun `picks overwritten in the same moment are not forgotten if Drive cannot list the revisions`() = assertNotForgotten(503 to "{}")

    @Test
    fun `picks overwritten in the same moment are not forgotten if the connection is lost afterwards`() = assertNotForgotten(200 to "")

    private fun assertNotForgotten(revisions: Pair<Int, String>) {
        mac.put(plan(3))
        val tag = mac.drive.fetch().tag!!
        google.race = { google.revise(google.files.keys.single(), plan(5).toString()) }
        google.instead = { if (it.path.endsWith("/revisions")) revisions else null }
        val answer = mac.ask("put", plan(2).toString(), tag)
        google.instead = { null }
        val next = mac.drive.fetch()
        assertTrue(next.stale && plan(5).similar(next.state), "put answered $answer, and the next sync does not see the picks of the other device")
    }

    @Test
    fun `two first uploads at the same time leave one file`() {
        google.race = { google.add(plan(5).toString()) }
        assertFalse(mac.put(plan(2)))
        assertEquals(1, google.files.size)
        assertSame(plan(5), google.head())
        assertNull(mac.drive.base())
        assertFalse(mac.drive.fetch().known)
    }

    @Test
    fun `a first upload does not replace a file that has appeared since`() {
        google.add(plan(5).toString())
        assertFalse(mac.put(plan(2), tag = null))
        assertSame(plan(5), google.head())
    }

    @Test
    fun `if the file was deleted, the picks are uploaded again`() {
        mac.put(plan(3))
        val tag = mac.drive.fetch().tag
        google.files.clear()
        assertFalse(mac.put(plan(2), tag))
        val empty = mac.ask("get")
        assertFalse(empty.has("state"))
        assertTrue(mac.ask("put", plan(2).toString()).getBoolean("saved"))
        assertSame(plan(2), google.head())
    }

    @Test
    fun `the base does not count for another file`() {
        mac.put(plan(3))
        google.files.clear()
        google.add(plan(5).toString())
        val answer = mac.ask("get")
        assertSame(plan(5), answer.getJSONObject("state"))
        assertFalse(answer.has("base"))
    }

    // Errors

    @Test
    fun `an expired token is renewed once`() {
        mac.put(plan(3))
        google.token = "token-2"
        assertSame(plan(3), mac.drive.fetch().state)
        assertEquals(listOf("token-1"), mac.rejected)
    }

    @Test
    fun `an expired token does not lose an upload`() {
        mac.put(plan(3))
        val tag = mac.drive.fetch().tag
        google.token = "token-2"
        assertTrue(mac.put(plan(2), tag))
        assertSame(plan(2), google.head())
    }

    @Test
    fun `a renewed token that is refused as well ends in an error`() {
        google.instead = { 401 to "{}" }
        assertEquals("Google Drive answered with error 401.", mac.ask("get").getString("error"))
        assertEquals(1, mac.rejected.size)
    }

    @Test
    fun `without access the user is told to sign in`() {
        google.instead = { 403 to """{"error": {"code": 403}}""" }
        assertEquals("Google Drive refused access. Please sign in again.", mac.ask("get").getString("error"))
    }

    @ParameterizedTest
    @ValueSource(ints = [400, 404, 429, 500, 502, 503])
    fun `errors of Drive change nothing on the device`(status: Int) {
        mac.put(plan(3))
        val tag = mac.drive.fetch().tag!!
        google.instead = { status to "{}" }
        assertEquals("Google Drive answered with error $status.", mac.ask("get").getString("error"))
        assertEquals("Google Drive answered with error $status.", mac.ask("put", plan(2).toString(), tag).getString("error"))
        google.instead = { if (it.verb == "PATCH") status to "{}" else null }
        val upload = mac.ask("put", plan(2).toString(), tag)
        assertTrue(if (status == 404) !upload.getBoolean("saved") else upload.has("error"))
        google.instead = { null }
        assertSame(plan(3), google.head())
        assertSame(plan(3), JSONObject(mac.drive.base()!!))
    }

    @Test
    fun `an upload is refused as well if creating the file fails`() {
        google.instead = { if (it.verb == "POST") 500 to "{}" else null }
        assertTrue(mac.ask("put", plan(2).toString()).has("error"))
        assertNull(mac.drive.base())
    }

    @ParameterizedTest
    @ValueSource(strings = ["", "<html>Please accept the terms of this network</html>", "[]", "{}", "{\"files\": 7}", "{\"files\": [{\"id\": \"x\"}]}"])
    fun `a useless answer is no empty Drive`(text: String) {
        mac.put(plan(3))
        google.instead = { 200 to text }
        val answer = mac.ask("get")
        assertTrue(answer.has("error"), "$answer")
        assertFalse(answer.has("state"))
        assertTrue(mac.ask("put", plan(2).toString()).has("error"))
        google.instead = { null }
        assertEquals(1, google.files.size)
        assertSame(plan(3), google.head())
    }

    @Test
    fun `damaged picks in Drive are not handed to the page`() {
        google.add("{\"picks\": ")
        val answer = mac.ask("get")
        assertEquals("The copy in Google Drive is damaged.", answer.getString("error"))
        assertFalse(answer.has("state"))
    }

    @Test
    fun `without a connection nothing is lost`() {
        mac.put(plan(3))
        google.close()
        assertEquals("No connection.", mac.ask("get").getString("error"))
        assertEquals("No connection.", mac.ask("put", plan(2).toString(), "file001:revision002").getString("error"))
        assertSame(plan(3), JSONObject(mac.drive.base()!!))
    }

    @Test
    fun `an unknown request is an error`() {
        assertTrue(mac.ask("delete").has("error"))
    }

    // Base

    @Test
    fun `the page can set the base`() {
        mac.put(plan(3))
        assertFalse(mac.ask("base", plan(2).toString()).has("error"))
        assertSame(plan(2), mac.ask("get").getJSONObject("base"))
    }

    @Test
    fun `a damaged base counts as none`() {
        mac.put(plan(3))
        File(mac.folder, "picks-synced.json").writeText("{\"picks\": {\"talk")
        assertNull(mac.drive.base())
        assertFalse(mac.ask("get").has("base"))
    }

    @Test
    fun `only the user can read the base`() {
        mac.drive.setBase("{}")
        assertEquals("rw-------", PosixFilePermissions.toString(Files.getPosixFilePermissions(File(mac.folder, "picks-synced.json").toPath())))
    }

    @Test
    fun `signing in forgets the base, a failed attempt does not`() {
        var told = 0
        Drive.onAccount = { told++ }
        mac.put(plan(3))
        mac.drive.signInDone("The sign-in was cancelled.")
        assertSame(plan(3), JSONObject(mac.drive.base()!!))
        assertEquals("The sign-in was cancelled.", mac.drive.account(true).getString("error"))
        mac.drive.signInDone(null)
        assertNull(mac.drive.base())
        assertFalse(mac.drive.account(true).has("error"))
        assertEquals(2, told)
    }

    // In the background

    @Test
    fun `picks of another device arrive in the background`() {
        phone.put(plan(3))
        mac.put(plan(2).withUnknown())
        quiet()
        var told = 0
        Drive.onPicks = { told++ }
        val store = MemoryPicks(plan(3).toString())
        assertTrue(phone.drive.syncInBackground(store))
        val now = JSONObject(store.text!!)
        assertEquals(plan(2).withUnknown().picked(), now.picked())
        assertTrue(now.has("fromTheFuture"))
        assertTrue(now.getLong("at") > plan(2).getLong("at"))
        assertSame(plan(2).withUnknown(), JSONObject(phone.drive.base()!!))
        assertEquals(1, told)
    }

    @Test
    fun `the device keeps its newer times and rooms in the background`() {
        phone.put(plan(3))
        mac.put(plan(2))
        quiet()
        val local = plan(3)
        local.getJSONArray("plan").getJSONObject(2).put("room", "Moved").put("start", "2026-12-27T20:00:00.000Z")
        val store = MemoryPicks(local.toString())
        assertTrue(phone.drive.syncInBackground(store))
        val talks = JSONObject(store.text!!).getJSONArray("plan").map { it as JSONObject }.associateBy { it.getString("guid") }
        assertEquals("Moved", talks.getValue(guid(6)).getString("room"))
        assertEquals("2026-12-27T20:00:00.000Z", talks.getValue(guid(6)).getString("start"))
        assertEquals("Hall 2", talks.getValue(guid(2)).getString("room"))
    }

    @Test
    fun `own picks are uploaded in the background`() {
        phone.put(plan(3))
        quiet()
        assertFalse(phone.drive.syncInBackground(MemoryPicks(plan(2).toString())))
        assertSame(plan(2), google.head())
        assertSame(plan(2), JSONObject(phone.drive.base()!!))
    }

    @Test
    fun `changes on both sides wait for the page`() {
        phone.put(plan(3))
        mac.put(plan(5))
        quiet()
        val store = MemoryPicks(plan(2).toString())
        assertFalse(phone.drive.syncInBackground(store))
        assertSame(plan(2), JSONObject(store.text!!))
        assertSame(plan(5), google.head())
        assertSame(plan(3), JSONObject(phone.drive.base()!!))
    }

    @Test
    fun `overwritten picks wait for the page as well`() {
        phone.put(plan(3))
        google.race = { google.revise(google.files.keys.single(), plan(5).toString()) }
        quiet()
        val store = MemoryPicks(plan(2).toString())
        assertFalse(phone.drive.syncInBackground(store))
        quiet()
        assertFalse(phone.drive.syncInBackground(store))
        assertSame(plan(2), JSONObject(store.text!!))
        assertSame(plan(5), phone.drive.fetch().state)
    }

    @Test
    fun `picks changed on the device in the meantime are kept`() {
        phone.put(plan(3))
        mac.put(plan(5))
        quiet()
        val store = object : Picks {
            override fun read() = plan(3).toString()

            override fun writeIfStill(expected: String, text: String) = false
        }
        assertFalse(phone.drive.syncInBackground(store))
        assertSame(plan(3), JSONObject(phone.drive.base()!!))
    }

    @Test
    fun `the background sync stays away when it has no business`() {
        phone.put(plan(3))
        mac.put(plan(5))
        val store = MemoryPicks(plan(3).toString())
        assertFalse(phone.drive.syncInBackground(store), "the last sync was just now")
        quiet()
        Drive.visible = true
        assertFalse(phone.drive.syncInBackground(store), "the page is on screen")
        quiet()
        phone.signedIn = false
        assertFalse(phone.drive.syncInBackground(store), "nobody is signed in")
        phone.signedIn = true
        phone.drive.forget()
        assertFalse(phone.drive.syncInBackground(store), "there is no base to compare with")
        assertSame(plan(3), JSONObject(store.text!!))
    }

    @Test
    fun `an emptied Drive does not empty the device in the background`() {
        phone.put(plan(3))
        google.files.clear()
        quiet()
        val store = MemoryPicks(plan(3).toString())
        assertFalse(phone.drive.syncInBackground(store))
        assertSame(plan(3), JSONObject(store.text!!))
    }

    @Test
    fun `an error in the background leaves the picks alone`() {
        phone.put(plan(3))
        mac.put(plan(5))
        quiet()
        google.instead = { 500 to "{}" }
        val store = MemoryPicks(plan(3).toString())
        assertThrows<Drive.Problem> { phone.drive.syncInBackground(store) }
        assertSame(plan(3), JSONObject(store.text!!))
    }
}
