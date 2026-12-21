package se.kodhast.tidrapporten

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The function's messages (test/timerlage.spec.ts gives the same) and the notice each one gives. */
class TimerNoticeTest {
    // 2026-11-25 11:52 and 12:30 Swedish time, as in the function's test.
    private val lunchStart = 1795603920000L
    private val errandEnd = 1795606200000L
    private val clock = { at: Long -> if (at == lunchStart) "11:52" else if (at == errandEnd) "12:30" else "?" }

    private fun message(vararg fields: Pair<String, String>) = mapOf(
        "type" to "timer",
        "kind" to "",
        "since" to "",
        "until" to "",
        "code" to "Utveckling",
        "assignment" to "Exempeluppdrag",
        "allDay" to "0",
        "at" to "1000",
    ) + fields

    @Test
    fun `an open lunch counts up in the pause channel, with both buttons`() {
        val notice = TimerNotice.from(message("state" to "pause", "kind" to "lunch", "since" to "$lunchStart"), clock)!!
        assertEquals(TimerNotice.Channel.PAUSE, notice.channel)
        assertEquals("Paus", notice.header)
        assertEquals("Lunch", notice.title)
        assertEquals("sedan 11:52 · Exempeluppdrag", notice.text)
        assertEquals(lunchStart, notice.chronometerAt)
        assertFalse(notice.countDown)
        assertEquals(listOf("tillbaka", "stoppa"), notice.actions.map { it.action })
        assertNull(notice.endsAt)
    }

    @Test
    fun `an errand with an end counts down to it and is followed by the timer only on the whole day`() {
        val pause = message("state" to "pause", "kind" to "errand", "until" to "$errandEnd")
        val notice = TimerNotice.from(pause, clock)!!
        assertEquals("Ärende", notice.title)
        assertEquals("timern fortsätter 12:30 · Exempeluppdrag", notice.text)
        assertEquals(errandEnd, notice.chronometerAt)
        assertTrue(notice.countDown)
        assertEquals(listOf("tillbaka"), notice.actions.map { it.action })
        assertEquals(errandEnd, notice.endsAt)
        assertNull(notice.after)
        val after = TimerNotice.from(pause + ("allDay" to "1"), clock)!!.after!!
        assertEquals(TimerNotice.Channel.TIMER, after.channel)
        assertEquals(errandEnd, after.chronometerAt)
    }

    @Test
    fun `the running timer is silent in its own channel, with the code`() {
        val notice = TimerNotice.from(message("state" to "running", "since" to "$lunchStart", "allDay" to "1"), clock)!!
        assertEquals(TimerNotice.Channel.TIMER, notice.channel)
        assertEquals("Utveckling", notice.title)
        assertEquals("Exempeluppdrag", notice.text)
        assertEquals(listOf("lunch", "stoppa"), notice.actions.map { it.action })
    }

    @Test
    fun `a pause without a kind is a pause`() {
        assertEquals("Paus", TimerNotice.from(message("state" to "pause", "kind" to "other", "since" to "1"), clock)!!.title)
    }

    @Test
    fun `off, another message or one that cannot be read gives no notice`() {
        assertNull(TimerNotice.from(message("state" to "off"), clock))
        assertTrue(TimerNotice.isTimer(message("state" to "off")))
        assertFalse(TimerNotice.isTimer(mapOf("title" to "Ingen timer igång")))
        assertNull(TimerNotice.from(message("state" to "running"), clock))
        assertNull(TimerNotice.from(message("state" to "pause", "kind" to "lunch"), clock))
    }
}
