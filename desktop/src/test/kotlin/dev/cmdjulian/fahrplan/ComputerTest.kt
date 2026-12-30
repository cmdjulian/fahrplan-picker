package dev.cmdjulian.fahrplan

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.condition.EnabledOnOs
import org.junit.jupiter.api.condition.OS
import java.io.File

class ComputerTest {
    private val user = File("/people/me")

    @Test
    @EnabledOnOs(OS.MAC)
    fun `on a Mac the picks stay where they have always been`() {
        assertEquals(File(user, "Library/Application Support/40C3 Talk Picker"), Computer.home(user, "/elsewhere"))
        assertEquals("dmg", Computer.download)
    }

    @Test
    @EnabledOnOs(OS.LINUX)
    fun `on Linux the picks are where the system keeps data`() {
        assertEquals(File(user, ".local/share/talk-picker"), Computer.home(user, null))
        assertEquals(File(user, ".local/share/talk-picker"), Computer.home(user, ""))
        assertEquals(File("/elsewhere/talk-picker"), Computer.home(user, "/elsewhere"))
        assertTrue(Computer.download in listOf("deb-amd64", "deb-arm64"))
    }
}
