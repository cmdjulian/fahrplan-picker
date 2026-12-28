package dev.cmdjulian.fahrplan

import org.json.JSONObject
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
import kotlin.concurrent.thread

class FilesTest {
    @TempDir
    lateinit var home: File
    private val file by lazy { File(home, "settings.json") }

    private fun rights(file: File) = PosixFilePermissions.toString(Files.getPosixFilePermissions(file.toPath()))

    @Test
    fun `a file is replaced as a whole`() {
        file.writeText("old")
        val texts = List(2) { "$it".repeat(300_000) }
        replace(file, texts[0])
        val writer = thread { repeat(200) { replace(file, texts[it % 2]) } }
        while (writer.isAlive) assertTrue(file.readText() in texts, "a reader saw half a file")
        assertEquals(listOf(file.name), home.list()!!.toList())
    }

    @Test
    fun `only the user can read a file`() {
        replace(file, "secret")
        assertEquals("rw-------", rights(file))
    }

    @Test
    fun `what an interrupted write has left does not matter`() {
        file.writeText("old")
        File(home, "settings.json.new").writeText("half of a much longer text")
        replace(file, "new")
        assertEquals("new", file.readText())
    }

    @Test
    fun `if writing fails, the old file stays`() {
        file.writeText("old")
        privately(home, "r-x------")
        try {
            assertThrows<Exception> { replace(file, "new") }
        } finally {
            privately(home, "rwx------")
        }
        assertEquals("old", file.readText())
    }

    @Test
    fun `settings survive a restart and null removes one`() {
        FileSettings(file).set("a" to "1", "b" to "2")
        FileSettings(file).set("a" to null)
        val settings = FileSettings(file)
        assertNull(settings["a"])
        assertEquals("2", settings["b"])
    }

    @Test
    fun `settings of another version stay in the file`() {
        file.writeText("""{"driveFile": "file001", "fromTheFuture": {"list": [1, 2]}}""")
        FileSettings(file).set("driveLost" to "revision001")
        val now = JSONObject(file.readText())
        assertEquals("file001", now.getString("driveFile"))
        assertEquals(2, now.getJSONObject("fromTheFuture").getJSONArray("list").length())
    }

    @Test
    fun `damaged settings count as none`() {
        file.writeText("{\"driveFile\": \"fi")
        val settings = FileSettings(file)
        assertNull(settings["driveFile"])
        settings.set("error" to "x")
        assertEquals("x", FileSettings(file)["error"])
        assertFalse(File(home, "settings.json.new").exists())
    }
}
