package dev.cmdjulian.fahrplan

import com.google.android.gms.cast.MediaStatus
import org.json.JSONObject
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

class TvTest {
    private val talk = JSONObject().put("g", "some-talk").put("n", 3)

    private fun media(state: Int, reason: Int = MediaStatus.IDLE_REASON_NONE, length: Long = 3_000_000) = tvMedia(state, reason, 61_500, length, talk)

    @Test
    fun `tells which talk runs and where it is`() {
        val now = media(MediaStatus.PLAYER_STATE_PLAYING)!!
        assertEquals("some-talk", now.getString("g"))
        assertEquals(3, now.getInt("n"))
        assertEquals(61.5, now.getDouble("at"))
        assertEquals(3000.0, now.getDouble("len"))
        assertEquals(listOf(true, false, ""), listOf(now["run"], now["wait"], now["over"]))
    }

    @Test
    fun `tells pausing from loading`() {
        assertEquals(listOf(false, false), media(MediaStatus.PLAYER_STATE_PAUSED)!!.let { listOf(it["run"], it["wait"]) })
        for (state in listOf(MediaStatus.PLAYER_STATE_BUFFERING, MediaStatus.PLAYER_STATE_LOADING)) {
            assertEquals(listOf(true, true), media(state)!!.let { listOf(it["run"], it["wait"]) })
        }
    }

    @Test
    fun `tells why a video is over`() {
        val reasons = mapOf(
            MediaStatus.IDLE_REASON_FINISHED to "finished",
            MediaStatus.IDLE_REASON_ERROR to "error",
            MediaStatus.IDLE_REASON_CANCELED to "stopped",
            MediaStatus.IDLE_REASON_INTERRUPTED to "stopped",
        )
        for ((reason, word) in reasons) assertEquals(listOf(word, false), media(MediaStatus.PLAYER_STATE_IDLE, reason)!!.let { listOf(it["over"], it["run"]) })
    }

    @Test
    fun `says nothing while nothing is known`() {
        assertNull(media(MediaStatus.PLAYER_STATE_IDLE))
        assertNull(media(MediaStatus.PLAYER_STATE_UNKNOWN))
        assertNull(tvMedia(MediaStatus.PLAYER_STATE_PLAYING, 0, 0, 0, null))
    }

    @Test
    fun `an unknown length is none`() = assertEquals(0.0, media(MediaStatus.PLAYER_STATE_PLAYING, length = -1)!!.getDouble("len"))
}
