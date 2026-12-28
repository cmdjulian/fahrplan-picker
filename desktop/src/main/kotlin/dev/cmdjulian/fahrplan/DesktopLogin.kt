package dev.cmdjulian.fahrplan

import com.sun.net.httpserver.HttpServer
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** Signs in to Google in the browser, which then hands the result back to a short-lived address on this computer. */
class DesktopLogin(home: File, config: JSONObject, private val browse: (String) -> Unit) : GoogleLogin {
    // Google asks for this "secret" even from desktop apps, but does not treat it as one: every copy of the app contains it.
    private val id = config.optString("clientId")
    private val secret = config.optString("clientSecret")
    private val tokenUrl = config.optString("tokenUrl", "https://oauth2.googleapis.com/token")
    private val signInUrl = config.optString("signInUrl", "https://accounts.google.com/o/oauth2/v2/auth")
    private val file = File(home, "google.json")
    private var waiting: HttpServer? = null

    val ready get() = id.isNotEmpty() && secret.isNotEmpty()
    override val signedIn get() = file.exists()

    @Synchronized
    fun start(done: (String?) -> Unit) {
        waiting?.stop(0)
        val state = random()
        val verifier = random()
        val server = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
        val back = "http://127.0.0.1:${server.address.port}"
        server.createContext("/") { exchange ->
            val query = exchange.requestURI.rawQuery.orEmpty().split('&').associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8") }
            val mine = query["state"] == state
            val error = when {
                !mine -> "This sign-in is no longer valid."
                query["code"] == null -> "The sign-in was cancelled."
                else -> runCatching {
                    val answer = post("code" to query.getValue("code"), "code_verifier" to verifier, "grant_type" to "authorization_code", "redirect_uri" to back)
                    if (!answer.has("refresh_token")) error("no token")
                    if (Drive.SCOPE !in answer.optString("scope").split(' ')) return@runCatching "Google Drive was not allowed. Please sign in again and tick the box."
                    keep(answer)
                    null
                }.getOrElse { "Google did not complete the sign-in." }
            }
            val text = if (error == null) "You are signed in. You can close this window and go back to the app." else error
            val page =
                "<!doctype html><meta charset=utf-8><title>Talk picker</title><body style='background:#001300;color:#ebedf0;font:20px system-ui;padding:15vh 10vw'><h1>$text</h1>".toByteArray()
            exchange.responseHeaders.set("Content-Type", "text/html; charset=utf-8")
            exchange.sendResponseHeaders(200, page.size.toLong())
            exchange.use { it.responseBody.write(page) }
            if (mine) {
                done(error)
                Thread { server.stop(1) }.start()
            }
        }
        server.start()
        waiting = server
        val challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        browse(
            "$signInUrl?" + encode(
                "client_id" to id, "redirect_uri" to back, "response_type" to "code", "scope" to Drive.SCOPE, "state" to state,
                "code_challenge" to challenge, "code_challenge_method" to "S256", "access_type" to "offline", "prompt" to "consent select_account",
            ),
        )
    }

    fun signOut() {
        file.delete()
    }

    @Synchronized
    override fun token(rejected: String?): String {
        if (!signedIn) throw Drive.Problem("Please sign in with Google.")
        val kept = JSONObject(file.readText())
        val access = kept.optString("access_token")
        if (access != rejected && kept.optLong("until") > System.currentTimeMillis() + 60_000) return access
        val answer = post("grant_type" to "refresh_token", "refresh_token" to kept.getString("refresh_token"))
        if (answer.optString("error") == "invalid_grant") {
            signOut()
            Drive.onAccount()
            throw Drive.Problem("Your Google sign-in has ended. Please sign in again.")
        }
        if (!answer.has("access_token")) throw Drive.Problem("Google did not renew the sign-in.")
        keep(answer.put("refresh_token", answer.optString("refresh_token").ifEmpty { kept.getString("refresh_token") }))
        return answer.getString("access_token")
    }

    private fun keep(answer: JSONObject) {
        answer.put("until", System.currentTimeMillis() + answer.getLong("expires_in") * 1000)
        replace(file, answer.toString())
    }

    private fun post(vararg fields: Pair<String, String>): JSONObject {
        val connection = (URI(tokenUrl).toURL().openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 20_000
        }
        return try {
            connection.outputStream.use { it.write(encode("client_id" to id, "client_secret" to secret, *fields).toByteArray()) }
            JSONObject((if (connection.responseCode < 400) connection.inputStream else connection.errorStream).bufferedReader().readText())
        } finally {
            connection.disconnect()
        }
    }

    private fun encode(vararg fields: Pair<String, String>) = fields.joinToString("&") { (name, value) -> "$name=${URLEncoder.encode(value, "UTF-8")}" }

    private fun random() = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(SecureRandom()::nextBytes))
}
