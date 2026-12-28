package dev.cmdjulian.fahrplan

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews

/** Shows where to be now or next: as a Live Update (lock screen, status bar chip) and in the widget. */
object Live {
    private const val ID = 4
    private const val TAG = "live"
    const val HOUR = 60 * 60_000L

    /** Times at which the display has to change. */
    fun changes(entries: List<Entry>, store: Store) = entries.flatMap { listOf(it.start - HOUR, store.remindAt(it), it.leave, it.start, it.end) }

    fun update(context: Context) {
        val store = Store(context)
        val now = System.currentTimeMillis()
        val entries = store.entries()
        val current = entries.lastOrNull { it.start <= now && it.end > now }
        val next = entries.firstOrNull { it.start > now }
        val previewing = now < store.previewUntil
        val soon = next?.takeIf { previewing || it.start - now <= HOUR }
        val manager = context.getSystemService(NotificationManager::class.java)
        if ((store.live || previewing) && (current != null || soon != null)) manager.notify(TAG, ID, note(context, current, soon, next, now)) else manager.cancel(TAG, ID)
        NextWidget.draw(context, current, next, now)
    }

    private fun note(context: Context, current: Entry?, soon: Entry?, next: Entry?, now: Long): Notification {
        // In the last minutes of a talk the way to the next one matters more.
        val heading = soon?.takeIf { current == null || now >= Store(context).remindAt(it) }
        val shown = heading ?: current!!
        val place = shown.room.ifEmpty { shown.title }
        val title = if (heading != null) "Next: $place at ${Reminders.time(shown.start)}" else "Now: $place until ${Reminders.time(shown.end)}"
        val lines = listOfNotNull(
            shown.title.takeIf { shown.talk },
            (if (now >= shown.leave) "Leave now to get a seat" else "Leave at ${Reminders.time(shown.leave)} to get a seat").takeIf { heading != null && shown.talk },
            "Overlaps another pick".takeIf { shown.conflict },
            next?.takeIf { it != shown }?.let { "Then ${Reminders.time(it.start)}: ${listOf(it.room, it.title).filter(String::isNotEmpty).joinToString(", ")}" },
        )
        val target = if (heading != null) shown.start else shown.end
        val note = Notification.Builder(context, Reminders.LIVE)
            .setSmallIcon(R.drawable.ic_note).setColor(shown.color)
            .setContentTitle(title).setContentText(lines.firstOrNull())
            .setStyle(Notification.BigTextStyle().bigText(lines.joinToString("\n")))
            .setOngoing(true).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setCategory(Notification.CATEGORY_EVENT)
            // The system counts down in minutes. A chronometer would redraw the lock screen every second and drain the battery.
            .setWhen(target).setShowWhen(true)
            .setContentIntent(Reminders.openNow(context))
        if (heading == null && shown.talk && shown.attended.isEmpty()) {
            note.addAction(Reminders.answer(context, "I was there", Reminders.WAS_THERE, shown.guid))
            note.addAction(Reminders.answer(context, "Too full", Reminders.FULL, shown.guid))
        }
        if (Build.VERSION.SDK_INT >= 36) {
            note.extras.putBoolean("android.requestPromotedOngoing", true)
            // Without a text the chip shows the minutes left. Far away (only in a preview) the room says more.
            if (target - now > HOUR) note.setShortCriticalText(place.take(10))
        }
        return note.build()
    }
}

/** Home screen and lock screen widget with the current or next stop of the day. */
class NextWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = Live.update(context)

    companion object {
        fun draw(context: Context, current: Entry?, next: Entry?, now: Long) {
            val manager = AppWidgetManager.getInstance(context) ?: return
            val name = ComponentName(context, NextWidget::class.java)
            if (manager.getAppWidgetIds(name).isEmpty()) return
            manager.updateAppWidget(name, views(context, current, next, now))
        }

        private fun views(context: Context, current: Entry?, next: Entry?, now: Long) = RemoteViews(context.packageName, R.layout.widget).apply {
            val shown = current ?: next
            val then = if (current != null) next else null
            setOnClickPendingIntent(R.id.root, Reminders.openNow(context))
            setInt(R.id.card, "setColorFilter", shown?.color ?: Color.parseColor("#ffbc40"))
            setTextViewText(
                R.id.time,
                when {
                    shown == null -> context.applicationInfo.loadLabel(context.packageManager)
                    current != null -> "Now, until ${Reminders.time(shown.end)}"
                    else -> "Next, ${Reminders.day(shown.start, now)}${Reminders.time(shown.start)}"
                },
            )
            setTextViewText(R.id.room, shown?.let { it.room.ifEmpty { it.title } } ?: "Nothing planned")
            setTextViewText(R.id.title, shown?.title?.takeIf { shown.talk }.orEmpty())
            setTextViewText(R.id.then, then?.let { "Then ${Reminders.time(it.start)} ${it.room.ifEmpty { it.title }}" }.orEmpty())
            setViewVisibility(R.id.then, if (then == null) View.GONE else View.VISIBLE)
            val target = if (current != null) current.end else next?.start ?: 0
            val counting = target - now in 1..Live.HOUR
            setViewVisibility(R.id.left, if (counting) View.VISIBLE else View.GONE)
            if (counting) {
                setChronometer(R.id.left, SystemClock.elapsedRealtime() + target - now, null, true)
                setChronometerCountDown(R.id.left, true)
            } else {
                setChronometer(R.id.left, SystemClock.elapsedRealtime(), null, false)
            }
        }
    }
}
