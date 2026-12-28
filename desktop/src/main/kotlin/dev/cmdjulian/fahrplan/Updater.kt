package dev.cmdjulian.fahrplan

import java.io.File
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess

/** Replaces the running app with a downloaded version and starts it again. */
class Updater(private val updates: Updates, private val home: File) {
    fun run() {
        val dmg = File(home, "update.dmg")
        if (!updates.download(dmg) {}) return
        val app = System.getProperty("jpackage.app-path")?.let(::File)?.parentFile?.parentFile?.parentFile
        // Without a writable place to install to, for example when started from the disk image, the user has to drag the app.
        if (app == null || !app.name.endsWith(".app") || app.path.contains("/AppTranslocation/") || app.path.startsWith("/Volumes/") || !app.parentFile.canWrite()) {
            command("/usr/bin/open", dmg.path)
            return updates.failed("Drag the new version from the opened window to your Applications.")
        }
        val next = File(app.parentFile, ".${app.name}.new")
        runCatching { unpack(dmg, next) }.onFailure {
            next.deleteRecursively()
            return updates.failed("The update could not be unpacked.")
        }
        dmg.delete()
        // The swap happens once this process is gone. If it fails, the old version is put back.
        ProcessBuilder("/bin/sh", "-c", SWAP, "swap", ProcessHandle.current().pid().toString(), app.path, next.path)
            .redirectErrorStream(true).redirectOutput(File(home, "update.log")).start()
        exitProcess(0)
    }

    private fun unpack(dmg: File, next: File) {
        val mount = File(home, "update").apply { mkdirs() }
        command("/usr/bin/hdiutil", "attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount.path, dmg.path)
        try {
            next.deleteRecursively()
            // The app may be named after another congress by now.
            val app = mount.listFiles().orEmpty().single { it.name.endsWith(".app") }
            command("/usr/bin/ditto", app.path, next.path)
        } finally {
            command("/usr/bin/hdiutil", "detach", "-force", mount.path)
        }
        command("/usr/bin/codesign", "--verify", "--deep", "--strict", next.path)
    }

    private fun command(vararg words: String) {
        val process = ProcessBuilder(*words).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start()
        check(process.waitFor(3, TimeUnit.MINUTES) && process.exitValue() == 0) { words.first() }
    }

    private companion object {
        val SWAP = """
            while kill -0 "${'$'}1" 2>/dev/null; do sleep 0.2; done
            rm -rf "${'$'}2.old"
            if mv "${'$'}2" "${'$'}2.old" && mv "${'$'}3" "${'$'}2"; then rm -rf "${'$'}2.old"; else [ -d "${'$'}2" ] || mv "${'$'}2.old" "${'$'}2"; fi
            open "${'$'}2"
        """.trimIndent()
    }
}
