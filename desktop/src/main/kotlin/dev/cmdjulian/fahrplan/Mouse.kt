package dev.cmdjulian.fahrplan

import java.lang.foreign.Arena
import java.lang.foreign.FunctionDescriptor
import java.lang.foreign.Linker
import java.lang.foreign.MemoryLayout
import java.lang.foreign.MemorySegment
import java.lang.foreign.SegmentAllocator
import java.lang.foreign.SymbolLookup
import java.lang.foreign.ValueLayout.ADDRESS
import java.lang.foreign.ValueLayout.JAVA_DOUBLE

/**
 * Asks macOS where the mouse is. The window hands only clicks to the page, and after a click it no longer gets
 * the movements itself, so waiting for events does not work. Call it on the main thread.
 */
internal object Mouse {
    private val linker = Linker.nativeLinker()
    private val objc = SymbolLookup.libraryLookup("/usr/lib/libobjc.A.dylib", Arena.global())
    private val point = MemoryLayout.structLayout(JAVA_DOUBLE, JAVA_DOUBLE)
    private val byName = FunctionDescriptor.of(ADDRESS, ADDRESS)
    private val send = objc.find("objc_msgSend").get()
    private val ask = linker.downcallHandle(send, FunctionDescriptor.of(ADDRESS, ADDRESS, ADDRESS))
    private val askPoint = linker.downcallHandle(send, FunctionDescriptor.of(point, ADDRESS, ADDRESS))

    private fun named(function: String, name: String) =
        linker.downcallHandle(objc.find(function).get(), byName).invokeWithArguments(Arena.global().allocateFrom(name)) as MemorySegment

    private val application = named("objc_getClass", "NSApplication")
    private val shared = named("sel_registerName", "sharedApplication")
    private val keyWindow = named("sel_registerName", "keyWindow")
    private val location = named("sel_registerName", "mouseLocationOutsideOfEventStream")

    /** Points from the left and from the bottom of the active window, or null if another app is active. */
    fun inWindow(): Pair<Double, Double>? {
        val app = ask.invokeWithArguments(application, shared) as MemorySegment
        val window = ask.invokeWithArguments(app, keyWindow) as MemorySegment
        if (window.address() == 0L) return null
        return Arena.ofConfined().use { arena ->
            val at = askPoint.invokeWithArguments(arena as SegmentAllocator, window, location) as MemorySegment
            at.get(JAVA_DOUBLE, 0) to at.get(JAVA_DOUBLE, 8)
        }
    }
}
