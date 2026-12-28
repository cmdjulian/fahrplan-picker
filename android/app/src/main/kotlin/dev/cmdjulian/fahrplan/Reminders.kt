package dev.cmdjulian.fahrplan

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Tells you where to go before each talk or break, and asks afterwards whether you were there. */
class Reminders : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            WAS_THERE, MISSED, FULL -> {
                val guid = intent.getStringExtra("guid") ?: return
                Store(context).mark(guid, mapOf(WAS_THERE to "yes", FULL to "full")[intent.action] ?: "no")
                context.getSystemService(NotificationManager::class.java).cancel(guid, ASK_ID)
            }
            TICK -> showDue(context)
        }
        schedule(context)
    }

    companion object {
        private const val TICK = "dev.cmdjulian.fahrplan.TICK"
        const val WAS_THERE = "dev.cmdjulian.fahrplan.WAS_THERE"
        private const val MISSED = "dev.cmdjulian.fahrplan.MISSED"
        const val FULL = "dev.cmdjulian.fahrplan.FULL"
        private const val GO = "go"
        private const val ASK = "ask"
        const val CHANGES = "changes"
        const val LIVE = "live"
        private const val GO_ID = 1
        private const val ASK_ID = 2
        private const val MINUTE = 60_000L
        private val DAY = DateTimeFormatter.ofPattern("EEE", Locale.ENGLISH).withZone(ZoneId.of("Europe/Berlin"))
        private val CLOCK = DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.of("Europe/Berlin"))

        fun channels(context: Context) = context.getSystemService(NotificationManager::class.java).createNotificationChannels(
            listOf(
                NotificationChannel(GO, "Where to go next", NotificationManager.IMPORTANCE_HIGH).apply { enableVibration(true) },
                // Not "silent": many phones hide silent notifications on the lock screen.
                NotificationChannel(LIVE, "Live on the lock screen", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    setSound(null, null)
                    enableVibration(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                },
                NotificationChannel(CHANGES, "Schedule changes", NotificationManager.IMPORTANCE_DEFAULT),
                NotificationChannel(ASK, "Were you there?", NotificationManager.IMPORTANCE_LOW),
            ),
        )

        /** Sets one alarm for the next thing to say; it sets the following one when it fires. */
        fun schedule(context: Context) {
            val store = Store(context)
            val now = System.currentTimeMillis()
            Live.update(context)
            val entries = store.entries()
            val next = (entries.flatMap { listOfNotNull(remindAt(it, store), askAt(it)) } + Live.changes(entries, store) + store.previewUntil).filter { it > now }.minOrNull()
            val alarms = context.getSystemService(AlarmManager::class.java)
            val tick = PendingIntent.getBroadcast(context, 0, Intent(context, Reminders::class.java).setAction(TICK), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            when {
                next == null -> alarms.cancel(tick)
                android.os.Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms() -> alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, tick)
                else -> alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, tick)
            }
        }

        private fun remindAt(entry: Entry, store: Store) = store.remindAt(entry).takeIf { store.remind && entry.attended.isEmpty() }

        private fun askAt(entry: Entry) = entry.end.takeIf { entry.talk && entry.attended.isEmpty() }

        private fun showDue(context: Context) {
            val store = Store(context)
            val now = System.currentTimeMillis()
            // After the phone was off, skip what is long over.
            val since = maxOf(store.shownUntil, now - 60 * MINUTE)
            val all = store.entries()
            all.filter { entry -> remindAt(entry, store)?.let { it in (since + 1)..now } == true && entry.start > now - 5 * MINUTE }.forEach { remind(context, it, now) }
            all.filter { entry -> askAt(entry)?.let { it in (since + 1)..now } == true }.forEach { entry -> ask(context, entry, all.firstOrNull { it.start >= entry.end }) }
            store.shownUntil = now
        }

        /** Removes reminders that are still showing. */
        fun clear(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.activeNotifications.filter { it.id == GO_ID }.forEach { manager.cancel(it.tag, it.id) }
        }

        private fun remind(context: Context, entry: Entry, now: Long) {
            val minutes = ((entry.start - now + MINUTE / 2) / MINUTE).coerceAtLeast(0)
            val whenText = if (minutes == 0L) "now" else "in $minutes min"
            val note = Notification.Builder(context, GO)
                .setContentTitle(if (entry.talk) "Go to ${entry.room}, starts $whenText" else "${entry.title} $whenText")
                .setContentText(if (entry.talk) entry.title else "Until ${time(entry.end)}")
                .setStyle(
                    Notification.BigTextStyle().bigText(
                        listOfNotNull(
                            entry.title.takeIf { entry.talk },
                            "${time(entry.start)} to ${time(entry.end)}",
                            "Leave now to get a seat".takeIf { entry.talk && Store(context).lead == 0 },
                            "Overlaps another pick. Open the app to choose.".takeIf { entry.conflict },
                        ).joinToString("\n"),
                    ),
                )
                .setCategory(Notification.CATEGORY_REMINDER)
                .setTimeoutAfter(entry.end - now)
            show(context, note, entry.guid.ifEmpty { entry.start.toString() }, GO_ID)
        }

        private fun ask(context: Context, entry: Entry, next: Entry?) {
            context.getSystemService(NotificationManager::class.java).cancel(entry.guid, GO_ID)
            val then = next?.let { "\nNext at ${time(it.start)}: ${listOf(it.room, it.title).filter(String::isNotEmpty).joinToString(", ")}" }.orEmpty()
            val note = Notification.Builder(context, ASK)
                .setContentTitle("Were you there?")
                .setContentText(entry.title)
                .setStyle(Notification.BigTextStyle().bigText(entry.title + then))
                .addAction(answer(context, "I was there", WAS_THERE, entry.guid))
                .addAction(answer(context, "Too full", FULL, entry.guid))
                .addAction(answer(context, "Missed it", MISSED, entry.guid))
            show(context, note, entry.guid, ASK_ID)
        }

        fun answer(context: Context, label: String, action: String, guid: String): Notification.Action {
            val intent = Intent(context, Reminders::class.java).setAction(action).putExtra("guid", guid)
            val pending = PendingIntent.getBroadcast(context, guid.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            return Notification.Action.Builder(null, label, pending).build()
        }

        private fun show(context: Context, note: Notification.Builder, tag: String, id: Int) {
            note.setSmallIcon(R.drawable.ic_note).setColor(0xFFFFBC40.toInt()).setAutoCancel(true)
                .setContentIntent(openNow(context))
            context.getSystemService(NotificationManager::class.java).notify(tag, id, note.build())
        }

        fun openNow(context: Context): PendingIntent = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java).putExtra("view", "now"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        fun time(ms: Long): String = CLOCK.format(Instant.ofEpochMilli(ms))

        /** Weekday with a trailing space, or nothing if it is within the next twelve hours. */
        fun day(ms: Long, now: Long): String = if (ms - now < 12 * 60 * MINUTE) "" else DAY.format(Instant.ofEpochMilli(ms)) + " "
    }
}
