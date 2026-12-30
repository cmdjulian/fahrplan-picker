package dev.cmdjulian.fahrplan

import dev.nucleusframework.window.tao.NucleusPlatformView
import java.lang.foreign.MemorySegment

/** Settings of the Mac's web view that the library does not offer. On Linux the view needs none of them. */
internal object WebKit {
    private val window by lazy { ObjC.selector("window") }

    fun prepare(view: NucleusPlatformView) {
        if (view !is NucleusPlatformView.NsView) return
        val page = MemorySegment.ofAddress(view.nsViewHandle)
        // macOS would push the pages over each other like a pile. The page moves its views itself.
        switch(page, "setAllowsBackForwardNavigationGestures:", false)
        val preferences = listOf("configuration", "preferences").map(ObjC::selector).fold(page) { target, next -> if (ObjC.knows(target, next)) ObjC.ask(target, next) else MemorySegment.NULL }
        // Recordings may fill the screen or float above other apps. macOS leaves the buttons for that out of the player otherwise.
        switch(preferences, "setElementFullscreenEnabled:", true)
        switch(preferences, "_setAllowsPictureInPictureMediaPlayback:", true)
    }

    /** Does nothing if this version of macOS does not know the setting. */
    private fun switch(target: MemorySegment, name: String, on: Boolean) {
        val setting = ObjC.selector(name)
        if (ObjC.knows(target, setting)) ObjC.set(target, setting, on)
    }

    /** The window the page is in. While a video fills the screen this is another one. */
    fun window(view: NucleusPlatformView): Long = if (view is NucleusPlatformView.NsView) ObjC.ask(MemorySegment.ofAddress(view.nsViewHandle), window).address() else 0
}
