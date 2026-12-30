package dev.cmdjulian.fahrplan

import dev.nucleusframework.window.tao.NucleusPlatformView
import java.lang.foreign.MemorySegment

/** Lets a recording fill the whole screen. macOS leaves the button for that out of the player unless the app allows it. */
internal object FullScreen {
    private val allow = ObjC.selector("setElementFullscreenEnabled:")

    /** Returns false if this view or this version of macOS cannot do it. */
    fun allow(view: NucleusPlatformView): Boolean {
        if (view !is NucleusPlatformView.NsView) return false
        val preferences = listOf("configuration", "preferences").map(ObjC::selector).fold(MemorySegment.ofAddress(view.nsViewHandle)) { target, next ->
            if (ObjC.knows(target, next)) ObjC.ask(target, next) else MemorySegment.NULL
        }
        if (!ObjC.knows(preferences, allow)) return false
        ObjC.set(preferences, allow, true)
        return true
    }
}
