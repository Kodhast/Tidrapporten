package se.kodhast.tidrapporten

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingTest {
    private val token = "fA1b-C_2:APA91bH-x_y"

    @Test
    fun `gives the fragment the web app reads`() {
        assertEquals("android=3f2a-9c.$token", Pairing.fragment("3f2a-9c", token))
    }

    @Test
    fun `gives no fragment without a token`() {
        assertNull(Pairing.fragment("3f2a", null))
        assertNull(Pairing.fragment("3f2a", ""))
    }

    @Test
    fun `gives no fragment for characters the web app refuses`() {
        assertNull(Pairing.fragment("3f2a", "abc.def"))
        assertNull(Pairing.fragment("3f2a", "abc def"))
        assertNull(Pairing.fragment("3f.2a", token))
        assertNull(Pairing.fragment("", token))
        assertNull(Pairing.fragment("3f2a", "a".repeat(4097)))
    }

    @Test
    fun `passes a version the web app reads and drops anything else`() {
        assertEquals("0.4.0", Pairing.version("0.4.0"))
        assertEquals("1.12.3", Pairing.version("1.12.3"))
        assertNull(Pairing.version(null))
        assertNull(Pairing.version("0.4"))
        assertNull(Pairing.version("0.4.0-test"))
    }
}
