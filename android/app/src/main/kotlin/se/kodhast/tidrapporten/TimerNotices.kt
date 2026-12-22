package se.kodhast.tidrapporten

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Bundle
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Draws the timer notice (issue 169) in one place: two channels, one notice id, so that a pause,
 * the running timer and nothing replace each other. The phone counts the time.
 */
object TimerNotices {
    private const val NOTICE_ID = 169
    private const val CHANNEL_PAUSE = "paus"
    private const val CHANNEL_TIMER = "timern"
    private const val PREFS = "timer_notice"
    private const val SHOWN_AT = "shownAt"
    private const val AFTER = "after"

    // Notification.EXTRA_REQUEST_PROMOTED_ONGOING (API 36.1), as its value so that older phones
    // need no check.
    private const val REQUEST_PROMOTED_ONGOING = "android.requestPromotedOngoing"
    private val CLOCK = DateTimeFormatter.ofPattern("HH:mm")

    /** A clock time on the phone, as the web app shows it in Swedish time. */
    fun clock(instant: Long): String = CLOCK.format(Instant.ofEpochMilli(instant).atZone(ZoneId.systemDefault()))

    /**
     * Shows or removes the notice for a message, unless a newer one is shown already (messages
     * can arrive out of order).
     */
    fun onMessage(context: Context, data: Map<String, String>) {
        if (!TimerNotice.isTimer(data)) return
        val at = data.getValue("at").toLong()
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (at < prefs.getLong(SHOWN_AT, 0)) return
        prefs.edit().putLong(SHOWN_AT, at).remove(AFTER).apply()
        cancelAfter(context)
        val notice = TimerNotice.from(data, ::clock)
        val manager = context.getSystemService(NotificationManager::class.java)
        if (notice == null) {
            manager.cancel(NOTICE_ID)
            return
        }
        show(context, notice)
        val after = notice.after
        val endsAt = notice.endsAt
        if (after != null && endsAt != null) {
            // The running timer after a pause with an end: kept here and shown by the alarm.
            prefs.edit().putString(AFTER, encode(data, after)).apply()
            scheduleAfter(context, endsAt)
        }
    }

    /** The alarm at a pause's end: the running timer, if no newer message came meanwhile. */
    fun onPauseOver(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val data = prefs.getString(AFTER, null)?.let(::decode) ?: return
        prefs.edit().remove(AFTER).apply()
        TimerNotice.from(data, ::clock)?.let { show(context, it) }
    }

    private fun show(context: Context, notice: TimerNotice) {
        val manager = context.getSystemService(NotificationManager::class.java)
        ensureChannels(manager)
        val channel = if (notice.channel == TimerNotice.Channel.PAUSE) CHANNEL_PAUSE else CHANNEL_TIMER
        val icon = Icon.createWithBitmap(BitmapFactory.decodeResource(context.resources, R.drawable.notification_icon))
        // The lock screen shows only the app and "Paus" or "Timern": no code or assignment.
        val public = Notification.Builder(context, channel)
            .setSmallIcon(icon)
            .setContentTitle(notice.header)
            .build()
        val builder = Notification.Builder(context, channel)
            .setSmallIcon(icon)
            .setSubText(notice.header)
            .setContentTitle(notice.title)
            .setContentText(notice.text)
            .setWhen(notice.chronometerAt)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(notice.countDown)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_STOPWATCH)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setContentIntent(open(context, null, 0))
        // Lunch and errands ask to be a Live Update (Android 16 and later; the key is read there
        // and ignored before): the time then shows as a chip in the status bar, like the clock's
        // timer. The whole-day notice stays quiet and is not asked for.
        if (notice.channel == TimerNotice.Channel.PAUSE) {
            builder.addExtras(Bundle().apply { putBoolean(REQUEST_PROMOTED_ONGOING, true) })
        }
        notice.actions.forEachIndexed { i, action ->
            builder.addAction(Notification.Action.Builder(null as Icon?, action.label, open(context, action.action, i + 1)).build())
        }
        // A pause with an end goes when it is over; with the whole day the alarm then shows the
        // timer, which an idle phone may show some minutes late, and never one below zero.
        if (notice.endsAt != null) {
            builder.setTimeoutAfter((notice.endsAt - System.currentTimeMillis()).coerceAtLeast(1))
        }
        manager.notify(NOTICE_ID, builder.build())
    }

    private fun ensureChannels(manager: NotificationManager) {
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_PAUSE, "Paus", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Lunch och ärende medan de pågår"
                setShowBadge(false)
            },
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_TIMER, "Timern", NotificationManager.IMPORTANCE_MIN).apply {
                description = "Timern hela dagen, tyst och utan ikon i statusraden"
                setShowBadge(false)
            },
        )
    }

    /** Opens the web app, with `?gor=<action>` for a button. */
    private fun open(context: Context, action: String?, request: Int): PendingIntent {
        val host = context.getString(R.string.web_host)
        val url = Uri.parse("https://$host/" + (action?.let { "?gor=$it" } ?: ""))
        val intent = Intent(Intent.ACTION_VIEW, url)
            .setPackage(context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return PendingIntent.getActivity(
            context,
            request,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    private fun alarm(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, PauseOverReceiver::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun scheduleAfter(context: Context, at: Long) {
        context.getSystemService(AlarmManager::class.java)
            .setAndAllowWhileIdle(AlarmManager.RTC, at, alarm(context))
    }

    private fun cancelAfter(context: Context) {
        context.getSystemService(AlarmManager::class.java).cancel(alarm(context))
    }

    /** The running timer's message, kept until the pause is over: the same fields, state running. */
    private fun encode(data: Map<String, String>, after: TimerNotice): String =
        listOf(
            "type" to "timer",
            "state" to "running",
            "since" to after.chronometerAt.toString(),
            "code" to data["code"].orEmpty(),
            "assignment" to data["assignment"].orEmpty(),
            "allDay" to "1",
            "at" to after.at.toString(),
        ).joinToString("\n") { (key, value) -> "$key=${value.replace("\n", " ")}" }

    private fun decode(text: String): Map<String, String> =
        text.lines().mapNotNull { line ->
            val eq = line.indexOf('=')
            if (eq < 0) null else line.substring(0, eq) to line.substring(eq + 1)
        }.toMap()
}
