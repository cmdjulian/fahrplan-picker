package dev.cmdjulian.fahrplan

import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions

fun privately(file: File, rights: String = "rw-------") {
    Files.setPosixFilePermissions(file.toPath(), PosixFilePermissions.fromString(rights))
}

fun replace(target: File, text: String) {
    val next = File(target.path + ".new")
    next.delete()
    next.createNewFile()
    privately(next)
    next.writeText(text)
    check(next.renameTo(target))
}

class FileSettings(private val file: File) : Settings {
    private val values = runCatching { JSONObject(file.readText()) }.getOrDefault(JSONObject())

    @Synchronized
    override fun get(name: String): String? = values.optString(name, null)

    @Synchronized
    override fun set(vararg values: Pair<String, String?>) {
        values.forEach { (name, value) -> this.values.put(name, value) }
        replace(file, this.values.toString())
    }
}
