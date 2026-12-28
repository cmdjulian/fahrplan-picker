package dev.cmdjulian.fahrplan

import org.json.JSONArray
import org.json.JSONObject
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import java.io.File
import java.time.Instant

/** Store.syncWithLaptop is left out: it asks a fixed port, on which a picker may be running. */
class StoreTest {
    @TempDir
    lateinit var root: File
    private val phone by lazy { FakePhone(root) }
    private val store by lazy { Store(phone) }
    private val file by lazy { File(phone.filesDir, "picks.json") }

    /** Made up picks: every [step]th of twelve talks, in the wrong order. */
    private fun plan(step: Int) = JSONObject()
        .put("picks", JSONObject((0 until 12 step step).associate { "talk-$it" to "go" }))
        .put("at", 1000)
        .put("plan", JSONArray((0 until 12 step step).reversed().map(::talk)))
        .put("fromTheFuture", JSONObject().put("list", JSONArray(listOf(1, 2, 3))))

    private fun time(hour: Int, minute: String) = "2026-12-27T${hour.toString().padStart(2, '0')}:$minute:00.000Z"

    private fun talk(n: Int) = JSONObject().put("kind", "talk").put("guid", "talk-$n").put("title", "Talk $n").put("room", "Hall $n").put("attended", "")
        .put("start", time(8 + n, "00")).put("end", time(8 + n, "45"))
        .put("leave", time(7 + n, "40"))

    private fun history() = File(phone.filesDir, "history").listFiles().orEmpty().sortedBy { it.name }.map { it.readText() }

    @Test
    fun `picks are stored word for word`() {
        assertNull(store.read())
        val text = plan(3).toString(1)
        assertTrue(store.write(text))
        assertEquals(text, Store(phone).read())
    }

    @ParameterizedTest
    @ValueSource(strings = ["", "null", "[]", "{}", "{\"picks\": 7}", "{\"picks\": {\"talk", "<html></html>"])
    fun `something else than picks is refused`(text: String) {
        store.write(plan(3).toString())
        assertFalse(store.write(text))
        assertEquals(plan(3).toString(), store.read())
    }

    @Test
    fun `the version before is kept`() {
        store.write(plan(3).toString())
        store.write(plan(2).toString())
        assertEquals(listOf(plan(3).toString()), history())
    }

    @Test
    fun `damaged picks count as none and are kept`() {
        file.writeText("{\"picks\": {\"talk")
        assertNull(store.read())
        assertTrue(store.entries().isEmpty())
        assertTrue(store.write(plan(3).toString()))
        assertEquals(listOf("{\"picks\": {\"talk"), history())
    }

    @Test
    fun `picks that have changed since are not replaced`() {
        store.write(plan(3).toString())
        assertFalse(store.writeIfStill(plan(2).toString(), plan(5).toString()))
        assertEquals(plan(3).toString(), store.read())
        assertTrue(store.writeIfStill(plan(3).toString(), plan(5).toString()))
        assertEquals(plan(5).toString(), store.read())
    }

    @ParameterizedTest
    @ValueSource(strings = ["yes", "no", "full"])
    fun `an answer to a reminder changes only that talk`(answer: String) {
        store.write(plan(3).toString())
        store.mark("talk-3", answer)
        val now = JSONObject(store.read()!!)
        assertEquals(answer, now.getJSONObject("done").getString("talk-3"))
        assertEquals(if (answer == "yes") "go" else "later", now.getJSONObject("picks").getString("talk-3"))
        for (other in listOf("talk-0", "talk-6", "talk-9")) assertEquals("go", now.getJSONObject("picks").getString(other))
        assertEquals(plan(3).getJSONObject("fromTheFuture").toString(), now.getJSONObject("fromTheFuture").toString())
        assertTrue(now.getLong("at") > 1000)
        assertEquals(if (answer == "yes") 4 else 3, store.entries().size)
    }

    @Test
    fun `an answer without any picks does nothing`() {
        store.mark("talk-3", "yes")
        assertFalse(file.exists())
    }

    @Test
    fun `the plan is read in the order of time`() {
        store.write(plan(3).toString())
        val entries = store.entries()
        assertEquals(listOf("talk-0", "talk-3", "talk-6", "talk-9"), entries.map { it.guid })
        val first = entries.first()
        assertTrue(first.talk)
        assertEquals(Instant.parse("2026-12-27T08:00:00Z").toEpochMilli(), first.start)
        assertEquals(first.leave, store.remindAt(first))
        store.lead = 15
        assertEquals(first.start - 15 * 60_000, store.remindAt(first))
    }

    @Test
    fun `a plan of an older version has no time to leave`() {
        val state = plan(12)
        state.getJSONArray("plan").getJSONObject(0).remove("leave")
        store.write(state.toString())
        val entry = store.entries().single()
        assertEquals(entry.start - 10 * 60_000, entry.leave)
    }

    @Test
    fun `a moved talk changes the version of the schedule, the order of the rooms does not`() {
        fun schedule(vararg talks: Pair<String, String>) {
            val rooms = JSONObject(talks.associate { (room, date) -> room to JSONArray().put(JSONObject().put("guid", "talk-of-$room").put("date", date)) })
            val days = JSONArray().put(JSONObject().put("rooms", rooms))
            File(phone.cacheDir, ScheduleCheck.FILE).writeText(JSONObject().put("schedule", JSONObject().put("conference", JSONObject().put("days", days))).toString())
        }
        assertNull(ScheduleCheck.version(phone))
        schedule("a" to "10:00", "b" to "11:00")
        val before = ScheduleCheck.version(phone)
        schedule("b" to "11:00", "a" to "10:00")
        assertEquals(before, ScheduleCheck.version(phone))
        schedule("a" to "10:00", "b" to "12:00")
        assertNotEquals(before, ScheduleCheck.version(phone))
        File(phone.cacheDir, ScheduleCheck.FILE).writeText("{\"schedule\"")
        assertNull(ScheduleCheck.version(phone))
    }

    @Test
    fun `times are shown as in Hamburg`() {
        val start = Instant.parse("2026-12-27T08:00:00Z").toEpochMilli()
        assertEquals("09:00", Reminders.time(start))
        assertEquals("", Reminders.day(start, start - 60 * 60_000))
        assertEquals("Sun ", Reminders.day(start, start - 24 * 60 * 60_000))
    }
}
