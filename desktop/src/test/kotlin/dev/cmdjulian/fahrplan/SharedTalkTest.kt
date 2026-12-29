package dev.cmdjulian.fahrplan

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource

class SharedTalkTest {
    @Test
    fun `a link leads to the talk`() {
        for (path in listOf("/fahrplan-picker/t/40c3-1234abcd/", "/fahrplan-picker/t/40c3-1234abcd", "/40c3-1234abcd")) assertEquals("talk=40c3-1234abcd", sharedTalk(path))
        assertNull(sharedTalk(null))
    }

    /** The result becomes part of a script in the Android app. */
    @ParameterizedTest
    @ValueSource(strings = ["", "/", "/fahrplan-picker/", "/fahrplan-picker/t/", "/40c3", "/40c3-1'+alert(1)+'", "/40c3-1234abcd/x", "/40c3-1234abcd\n", "/T/40C3-1234", "/other/t/40c3-1234abcd/"])
    fun `anything else is ignored`(path: String) = assertNull(sharedTalk(path))
}
