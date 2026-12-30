package dev.cmdjulian.fahrplan

import java.lang.foreign.Arena
import java.lang.foreign.FunctionDescriptor
import java.lang.foreign.Linker
import java.lang.foreign.MemorySegment
import java.lang.foreign.SymbolLookup
import java.lang.foreign.ValueLayout.ADDRESS
import java.lang.foreign.ValueLayout.JAVA_BOOLEAN
import java.lang.invoke.MethodHandle

/** The few calls to macOS that the libraries do not offer. Use them on the main thread. */
internal object ObjC {
    private val linker = Linker.nativeLinker()
    private val library = SymbolLookup.libraryLookup("/usr/lib/libobjc.A.dylib", Arena.global())
    private val send = library.find("objc_msgSend").get()
    private val byName = FunctionDescriptor.of(ADDRESS, ADDRESS)
    private val ask = call(FunctionDescriptor.of(ADDRESS, ADDRESS, ADDRESS))
    private val knows = call(FunctionDescriptor.of(JAVA_BOOLEAN, ADDRESS, ADDRESS, ADDRESS))
    private val set = call(FunctionDescriptor.ofVoid(ADDRESS, ADDRESS, JAVA_BOOLEAN))
    private val respondsTo = selector("respondsToSelector:")

    fun call(shape: FunctionDescriptor): MethodHandle = linker.downcallHandle(send, shape)

    fun type(name: String) = named("objc_getClass", name)

    fun selector(name: String) = named("sel_registerName", name)

    fun ask(target: MemorySegment, selector: MemorySegment) = ask.invokeWithArguments(target, selector) as MemorySegment

    fun knows(target: MemorySegment, selector: MemorySegment) = target.address() != 0L && knows.invokeWithArguments(target, respondsTo, selector) as Boolean

    fun set(target: MemorySegment, selector: MemorySegment, value: Boolean) {
        set.invokeWithArguments(target, selector, value)
    }

    private fun named(function: String, name: String) = linker.downcallHandle(library.find(function).get(), byName).invokeWithArguments(Arena.global().allocateFrom(name)) as MemorySegment
}
