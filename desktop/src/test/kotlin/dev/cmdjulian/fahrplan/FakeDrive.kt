package dev.cmdjulian.fahrplan

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URLDecoder

/** Answers the calls that Drive makes, like Google Drive's hidden app folder, and the renewal of a sign-in. */
class FakeDrive : AutoCloseable {
    class Stored(val name: String, val revisions: MutableList<Pair<String, String>> = mutableListOf())

    /** What Drive asked for. The query is left out. */
    class Call(val verb: String, val path: String)

    private val http = HttpServer.create(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0)
    private var made = 0
    val address = "http://127.0.0.1:${http.address.port}"
    val files = linkedMapOf<String, Stored>()
    val calls = mutableListOf<Call>()
    var token = "token-1"

    /** Answers the token renewal. */
    var renewal: () -> Pair<Int, String> = {
        token = "token-${++made}-renewed"
        200 to """{"access_token": "$token", "expires_in": 3600, "scope": "${Drive.SCOPE}"}"""
    }

    /** Runs once, right before a new file or revision is stored. This is the moment in which another device can be faster. */
    var race: (() -> Unit)? = null

    /** Answers instead of Drive, unless it returns null. */
    var instead: (Call) -> Pair<Int, String>? = { null }

    init {
        http.createContext("/") { exchange -> exchange.use { answer(it) } }
        http.start()
    }

    override fun close() = http.stop(0)

    fun add(state: String, name: String = "picks.json"): String {
        val id = "file${number()}"
        files[id] = Stored(name)
        revise(id, state)
        return id
    }

    fun revise(id: String, state: String): String = "revision${number()}".also { files.getValue(id).revisions += it to state }

    /** What is stored now. */
    fun head() = JSONObject(files.values.single().revisions.last().second)

    /** Always as long, because Google's names are, too. */
    private fun number() = (++made).toString().padStart(3, '0')

    private fun answer(exchange: HttpExchange) = synchronized(this) {
        val body = exchange.requestBody.readBytes().decodeToString()
        val call = Call(exchange.requestHeaders.getFirst("X-HTTP-Method-Override") ?: exchange.requestMethod, exchange.requestURI.path)
        val (status, text) = when {
            call.path == "/token" -> renewal()
            exchange.requestHeaders.getFirst("Authorization") != "Bearer $token" -> 401 to "{}"
            else -> {
                calls += call
                instead(call) ?: drive(call, body)
            }
        }
        exchange.sendResponseHeaders(status, if (text.isEmpty()) -1 else text.toByteArray().size.toLong())
        if (text.isNotEmpty()) exchange.responseBody.write(text.toByteArray())
    }

    private fun drive(call: Call, body: String): Pair<Int, String> {
        val parts = call.path.trim('/').split('/')
        val id = parts.getOrNull(parts.indexOf("files") + 1).orEmpty()
        if (call.verb == "GET" && id.isEmpty()) return 200 to list()
        if (call.verb == "POST") return create(body)
        val file = files[id] ?: return 404 to "{}"
        return when {
            call.verb == "PATCH" -> {
                takeRace()
                200 to """{"headRevisionId": "${revise(id, body)}"}"""
            }
            call.verb == "DELETE" -> {
                files.remove(id)
                204 to ""
            }
            parts.last() == "revisions" -> 200 to JSONObject().put("revisions", JSONArray(file.revisions.map { JSONObject().put("id", it.first) })).toString()
            else -> file.revisions.firstOrNull { it.first == parts.last() }?.let { 200 to it.second } ?: (404 to "{}")
        }
    }

    private fun list(): String {
        val all = files.map { (id, file) -> JSONObject().put("id", id).put("name", file.name).put("headRevisionId", file.revisions.last().first) }
        return JSONObject().put("files", JSONArray(all)).toString()
    }

    private fun create(body: String): Pair<Int, String> {
        takeRace()
        val (about, state) = body.split("\r\n\r\n").drop(1).map { it.substringBefore("\r\n--") }
        check(JSONObject(about).getJSONArray("parents").getString(0) == "appDataFolder")
        return 200 to """{"id": "${add(state, JSONObject(about).getString("name"))}"}"""
    }

    private fun takeRace() = race?.also { race = null }?.invoke()
}

fun fields(query: String) = query.split('&').associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8") }
