package dev.cmdjulian.fahrplan

import org.json.JSONObject
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.net.URI
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
import java.util.concurrent.CopyOnWriteArrayList

class DesktopLoginTest {
    @TempDir
    lateinit var home: File
    private val google = FakeDrive()
    private val file by lazy { File(home, "google.json") }
    private var opened = ""
    private val results = CopyOnWriteArrayList<String?>()
    private val login by lazy {
        val config = JSONObject().put("clientId", "client").put("clientSecret", "made-up-secret").put("tokenUrl", "${google.address}/token").put("signInUrl", "https://accounts.example.org/auth")
        DesktopLogin(home, config) { opened = it }
    }

    @AfterEach
    fun stop() {
        google.close()
        Drive.onAccount = {}
    }

    private fun keep(minutes: Long) = file.writeText("""{"access_token": "kept", "refresh_token": "refresh", "until": ${System.currentTimeMillis() + minutes * 60_000}}""")

    private fun kept() = JSONObject(file.readText())

    /** Starts the sign-in and returns the address that the browser would come back to. */
    private fun start(): Pair<String, String> {
        login.start { results += it }
        val asked = fields(opened.substringAfter('?'))
        assertEquals("S256", asked["code_challenge_method"])
        assertEquals(Drive.SCOPE, asked["scope"])
        return asked.getValue("redirect_uri") to asked.getValue("state")
    }

    /** The browser gets its answer a moment before the app is told. */
    private fun assertResults(expected: List<String?>) {
        val end = System.nanoTime() + 5_000_000_000
        while (results.size < expected.size && System.nanoTime() < end) Thread.sleep(10)
        assertEquals(expected, results)
    }

    private fun visit(url: String) = URI(url).toURL().readText()

    @Test
    fun `a valid token is used again`() {
        keep(minutes = 30)
        assertEquals("kept", login.token(null))
    }

    @Test
    fun `an expired token is renewed and the login stays`() {
        keep(minutes = 0)
        val token = login.token(null)
        assertEquals(google.token, token)
        assertEquals("refresh", kept().getString("refresh_token"))
        assertEquals(token, login.token(null))
        assertEquals("rw-------", PosixFilePermissions.toString(Files.getPosixFilePermissions(file.toPath())))
    }

    @Test
    fun `a rejected token is renewed although it looks valid`() {
        keep(minutes = 30)
        val token = login.token("kept")
        assertEquals(google.token, token)
        assertEquals(token, kept().getString("access_token"))
    }

    @Test
    fun `a sign-in that Google has ended is removed`() {
        var told = 0
        Drive.onAccount = { told++ }
        keep(minutes = 0)
        google.renewal = { 400 to """{"error": "invalid_grant"}""" }
        assertEquals("Your Google sign-in has ended. Please sign in again.", assertThrows<Drive.Problem> { login.token(null) }.message)
        assertFalse(login.signedIn)
        assertEquals(1, told)
        assertThrows<Drive.Problem> { login.token(null) }
    }

    @Test
    fun `an error of Google does not end the sign-in`() {
        keep(minutes = 0)
        google.renewal = { 500 to """{"error": "internal"}""" }
        assertThrows<Drive.Problem> { login.token(null) }
        google.renewal = { 200 to "<html>Please accept the terms of this network</html>" }
        assertThrows<Exception> { login.token(null) }
        google.close()
        assertThrows<Exception> { login.token(null) }
        assertTrue(login.signedIn)
        assertEquals("refresh", kept().getString("refresh_token"))
    }

    @Test
    fun `signing in comes back to a port of its own`() {
        val (back, state) = start()
        google.renewal = { 200 to """{"access_token": "new", "refresh_token": "refresh", "expires_in": 3600, "scope": "openid ${Drive.SCOPE}"}""" }
        assertTrue("You are signed in" in visit("$back/?state=$state&code=abc"))
        assertResults(listOf<String?>(null))
        assertEquals("new", login.token(null))
    }

    @Test
    fun `somebody else's answer is ignored`() {
        val (back, state) = start()
        assertTrue("no longer valid" in visit("$back/?state=wrong&code=abc"))
        assertEquals(emptyList<String?>(), results)
        assertFalse(login.signedIn)
        assertTrue("cancelled" in visit("$back/?state=$state&error=access_denied"))
        assertResults(listOf<String?>("The sign-in was cancelled."))
    }

    @Test
    fun `without access to Drive nobody is signed in`() {
        val (back, state) = start()
        google.renewal = { 200 to """{"access_token": "new", "refresh_token": "refresh", "expires_in": 3600, "scope": "openid"}""" }
        assertTrue("tick the box" in visit("$back/?state=$state&code=abc"))
        assertFalse(login.signedIn)
    }

    @Test
    fun `without the secret of the app signing in is not offered`() {
        assertFalse(DesktopLogin(home, JSONObject().put("clientId", "client").put("clientSecret", "")) {}.ready)
        assertTrue(login.ready)
    }
}
