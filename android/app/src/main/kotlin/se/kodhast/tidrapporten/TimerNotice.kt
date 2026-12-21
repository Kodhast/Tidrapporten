package se.kodhast.tidrapporten

/**
 * What the timer notice shows (issue 169), read from the function's data message
 * (firebase-functions/src/timerlage.ts). Kept free of Android so that it runs as a JVM test. It
 * decides nothing about time: it shows the instants the server sent.
 */
data class TimerNotice(
    val channel: Channel,
    /** Next to the app's name in the notice's header, and all the lock screen shows. */
    val header: String,
    val title: String,
    val text: String,
    /** The chronometer's instant: counted up from it, or down to it when [countDown]. */
    val chronometerAt: Long,
    val countDown: Boolean,
    val actions: List<Action>,
    /** A pause with an end: when the notice ends; what follows is [after]. */
    val endsAt: Long?,
    /** The running timer to show when a pause with an end is over (whole day chosen), else null. */
    val after: TimerNotice?,
    /** The message's time: a message older than the one shown is dropped. */
    val at: Long,
) {
    enum class Channel { PAUSE, TIMER }

    /** A button; it opens the web app with `?gor=<action>`, which does the rest. */
    data class Action(val label: String, val action: String)

    companion object {
        private val PAUSE_NAMES = mapOf("lunch" to "Lunch", "errand" to "Ärende")

        /**
         * The notice for a message; null when the notice is to be taken away (state off), or for a
         * message that is not the timer's or cannot be read.
         */
        fun from(data: Map<String, String>, clock: (Long) -> String): TimerNotice? {
            if (data["type"] != "timer") return null
            val at = data["at"]?.toLongOrNull() ?: return null
            val since = data["since"]?.toLongOrNull()
            val until = data["until"]?.toLongOrNull()
            val code = data["code"].orEmpty()
            val assignment = data["assignment"].orEmpty()
            val allDay = data["allDay"] == "1"
            return when (data["state"]) {
                "pause" -> {
                    val name = PAUSE_NAMES[data["kind"]] ?: "Paus"
                    if (until != null) {
                        val running = running(until, code, assignment, at)
                        TimerNotice(
                            channel = Channel.PAUSE,
                            header = "Paus",
                            title = name,
                            text = listOf("timern fortsätter ${clock(until)}", assignment)
                                .filter { it.isNotEmpty() }.joinToString(" · "),
                            chronometerAt = until,
                            countDown = true,
                            actions = listOf(Action("Tillbaka nu", "tillbaka")),
                            endsAt = until,
                            after = if (allDay) running else null,
                            at = at,
                        )
                    } else {
                        since ?: return null
                        TimerNotice(
                            channel = Channel.PAUSE,
                            header = "Paus",
                            title = name,
                            text = listOf("sedan ${clock(since)}", assignment)
                                .filter { it.isNotEmpty() }.joinToString(" · "),
                            chronometerAt = since,
                            countDown = false,
                            actions = listOf(Action("Tillbaka nu", "tillbaka"), Action("Stoppa dagen", "stoppa")),
                            endsAt = null,
                            after = null,
                            at = at,
                        )
                    }
                }
                "running" -> running(since ?: return null, code, assignment, at)
                else -> null
            }
        }

        private fun running(since: Long, code: String, assignment: String, at: Long) = TimerNotice(
            channel = Channel.TIMER,
            header = "Timern",
            title = code.ifEmpty { "Timern går" },
            text = assignment,
            chronometerAt = since,
            countDown = false,
            actions = listOf(Action("Lunch", "lunch"), Action("Stoppa", "stoppa")),
            endsAt = null,
            after = null,
            at = at,
        )

        /** Whether a message is the timer's, whatever it shows; one that is not is left alone. */
        fun isTimer(data: Map<String, String>) = data["type"] == "timer" && data["at"]?.toLongOrNull() != null
    }
}
