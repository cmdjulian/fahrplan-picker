package dev.cmdjulian.fahrplan

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlin.concurrent.thread

/** Looks for a new schedule every few hours while the app is closed. The app itself shows what changed. */
class ScheduleCheck : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        thread {
            if (download(this)) {
                val store = Store(this)
                val version = version(this)
                if (version != null && store.seenVersion.isNotEmpty() && version != store.seenVersion && version != store.toldVersion) {
                    store.toldVersion = version
                    tell()
                }
            }
            if (runCatching { drive(this).syncInBackground(Store(this)) }.getOrDefault(false)) Reminders.schedule(this)
            val updates = updates(this)
            val told = Store(this)
            if (updates.check()) {
                updates.found?.version?.takeIf { it != told.toldUpdate }?.let {
                    told.toldUpdate = it
                    Installer.tell(this, it)
                }
            }
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters) = true

    private fun tell() {
        val open = PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        Reminders.channels(this)
        getSystemService(NotificationManager::class.java).notify(
            "schedule",
            3,
            Notification.Builder(this, Reminders.CHANGES).setSmallIcon(R.drawable.ic_note).setColor(0xFFFFBC40.toInt()).setAutoCancel(true)
                .setContentTitle("The schedule has changed").setContentText("Open the app to see if your talks changed.").setContentIntent(open).build(),
        )
    }

    companion object {
        const val FILE = "latest.json"
        const val WORKSHOPS = "workshops-latest.json"
        private const val JOB = 2
        private const val OLD_JOB = 1

        fun plan(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java)
            jobs.cancel(OLD_JOB)
            if (jobs.getPendingJob(JOB) != null) return
            jobs.schedule(
                JobInfo.Builder(JOB, ComponentName(context, ScheduleCheck::class.java)).setPeriodic(2 * 60 * 60_000L)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setRequiresBatteryNotLow(true).setPersisted(true).build(),
            )
        }

        /** Changes whenever a talk's time, room, length or title does, even if the organisers keep the version number. */
        fun version(context: Context): String? = runCatching {
            val days = JSONObject(File(context.cacheDir, FILE).readText()).getJSONObject("schedule").getJSONObject("conference").getJSONArray("days")
            val talks = (0 until days.length()).map { days.getJSONObject(it).getJSONObject("rooms") }.flatMap { rooms ->
                rooms.keys().asSequence().toList().flatMap { room ->
                    val list = rooms.getJSONArray(room)
                    (0 until list.length()).map(list::getJSONObject).map { "${it.optString("guid")}|$room|${it.optString("date")}|${it.optString("duration")}|${it.optString("title")}" }
                }
            }
            val digest = MessageDigest.getInstance("SHA-256").digest(talks.sorted().joinToString("\n").toByteArray())
            digest.joinToString("") { "%02x".format(it) }
        }.getOrNull()

        fun download(context: Context) = download(context, FILE) { it.schedule }

        /** The workshops are only in the feed with every event of the congress. */
        fun downloadWorkshops(context: Context) = download(context, WORKSHOPS) { it.workshops }

        /** Replaces the downloaded copy only when the download is complete. */
        @Synchronized
        private fun download(context: Context, name: String, source: (Event) -> String): Boolean = runCatching {
            val event = Event(context.assets.open("event.json").bufferedReader().use { it.readText() })
            val part = File(context.cacheDir, "$name.part")
            val kept = File(context.cacheDir, name)
            // Names the copy that is already here, so an unchanged schedule is not sent again. That saves battery.
            val tag = File(context.cacheDir, "$name.etag")
            val connection = (URL(source(event)).openConnection() as HttpURLConnection).apply {
                connectTimeout = 10_000
                readTimeout = 30_000
                // The schedule server only recognises its own strong tags without the quotes.
                if (kept.exists() && tag.exists()) setRequestProperty("If-None-Match", tag.readText().removeSurrounding("\""))
            }
            val newTag = try {
                if (connection.responseCode == 304) return@runCatching
                check(connection.responseCode == 200)
                connection.inputStream.use { input -> part.outputStream().use(input::copyTo) }
                connection.getHeaderField("ETag")
            } finally {
                connection.disconnect()
            }
            JSONObject(part.readText()).getJSONObject("schedule")
            tag.delete()
            check(part.renameTo(kept))
            if (newTag != null) tag.writeText(newTag)
        }.isSuccess
    }
}
