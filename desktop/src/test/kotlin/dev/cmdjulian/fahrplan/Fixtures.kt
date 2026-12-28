package dev.cmdjulian.fahrplan

import org.json.JSONArray
import org.json.JSONObject

/** Made up picks: every [step]th of thirty talks. */
fun plan(step: Int, at: Long = 1000): JSONObject = JSONObject()
    .put("picks", JSONObject((0 until 30 step step).associate { guid(it) to "go" }))
    .put("skipped", JSONObject())
    .put("breaks", JSONObject())
    .put("done", JSONObject())
    .put("accepted", JSONObject())
    .put("at", at)
    .put("plan", JSONArray((0 until 30 step step).map(::talk)))

fun guid(n: Int) = "talk-" + n.toString().padStart(4, '0')

private fun time(n: Int, minute: String) = "2026-12-27T${(8 + n % 12).toString().padStart(2, '0')}:$minute:00.000Z"

fun talk(n: Int): JSONObject = JSONObject().put("kind", "talk").put("guid", guid(n)).put("title", "Talk $n").put("room", "Hall ${n % 3}")
    .put("start", time(n, "00")).put("end", time(n, "45"))

fun JSONObject.picked(): Set<String> = getJSONObject("picks").keySet()

/** Adds what no version of the app knows: a field, a talk that is not in the schedule and an unknown kind of answer. */
fun JSONObject.withUnknown() = apply {
    put("fromTheFuture", JSONObject().put("list", JSONArray(listOf(1, 2, 3))))
    getJSONObject("picks").put("gone-from-the-schedule", "some-day")
}

class MemorySettings : Settings {
    val values = mutableMapOf<String, String>()

    override fun get(name: String) = values[name]

    override fun set(vararg values: Pair<String, String?>) = values.forEach { (name, value) -> if (value == null) this.values.remove(name) else this.values[name] = value }
}

class MemoryPicks(var text: String?) : Picks {
    override fun read() = text

    override fun writeIfStill(expected: String, text: String): Boolean {
        if (this.text != expected) return false
        this.text = text
        return true
    }
}
