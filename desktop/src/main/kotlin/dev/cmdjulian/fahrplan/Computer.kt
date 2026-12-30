package dev.cmdjulian.fahrplan

import java.io.File

/** What differs between a Mac and Linux. */
internal object Computer {
    val linux = System.getProperty("os.name") == "Linux"

    /** The AppImage this app runs from. The runtime of AppImages sets it. */
    val appImage: File? = System.getenv("APPIMAGE")?.let(::File)

    /** The entry of latest.json with the file for this computer. */
    val download: String = if (!linux) "dmg" else (if (appImage != null) "appimage-" else "deb-") + if (System.getProperty("os.arch") == "aarch64") "arm64" else "amd64"

    /** The folder keeps its first name, so the picks are still found after a new congress. */
    fun home(user: File = File(System.getProperty("user.home")), data: String? = System.getenv("XDG_DATA_HOME")): File = when {
        !linux -> File(user, "Library/Application Support/40C3 Talk Picker")
        data.isNullOrEmpty() -> File(user, ".local/share/talk-picker")
        else -> File(data, "talk-picker")
    }

    /** Opens an address or a file with the app that is meant for it. */
    fun open(target: String) = start(if (linux) "xdg-open" else "/usr/bin/open", target)

    /** Shows a file in the Finder, or its folder on Linux. */
    fun reveal(file: File) = if (linux) start("xdg-open", file.parent) else start("/usr/bin/open", "-R", file.path)

    /** The launcher of this app leaves a mark for itself. If another copy of the app got it, that copy would not start. */
    fun process(vararg words: String): ProcessBuilder = ProcessBuilder(*words).redirectErrorStream(true).apply { environment().remove("_JPACKAGE_LAUNCHER") }

    private fun start(vararg words: String) {
        process(*words).redirectOutput(ProcessBuilder.Redirect.DISCARD).start()
    }
}
