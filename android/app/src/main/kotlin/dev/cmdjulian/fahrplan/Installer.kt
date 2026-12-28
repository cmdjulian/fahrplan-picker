package dev.cmdjulian.fahrplan

import android.app.Activity
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File

/** Installs a downloaded version over the running one. Android checks that it is signed with the same key and asks the user. */
class Installer : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val ask = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                ask?.let { context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }
            PackageInstaller.STATUS_SUCCESS -> Unit
            PackageInstaller.STATUS_FAILURE_ABORTED -> onResult(null)
            else -> onResult("Android could not install the update. ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()}")
        }
    }

    companion object {
        @Volatile var onResult: (String?) -> Unit = {}

        /** Whether the user has allowed this app to install updates. Otherwise opens the setting for it. */
        fun allowed(activity: Activity): Boolean {
            if (activity.packageManager.canRequestPackageInstalls()) return true
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            return false
        }

        fun install(context: Context, apk: File) {
            val installer = context.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(context.packageName)
                setSize(apk.length())
            }
            installer.openSession(installer.createSession(params)).use { session ->
                session.openWrite("app", 0, apk.length()).use { output ->
                    apk.inputStream().use { it.copyTo(output) }
                    session.fsync(output)
                }
                // Mutable, because the system adds the result to it.
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                session.commit(PendingIntent.getBroadcast(context, 9, Intent(context, Installer::class.java), flags).intentSender)
            }
        }

        fun tell(context: Context, version: String) {
            val open = PendingIntent.getActivity(context, 2, Intent(context, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            Reminders.channels(context)
            context.getSystemService(NotificationManager::class.java).notify(
                "update",
                5,
                Notification.Builder(context, Reminders.CHANGES).setSmallIcon(R.drawable.ic_note).setColor(0xFFFFBC40.toInt()).setAutoCancel(true)
                    .setContentTitle("Version $version is available").setContentText("Open the app to update it.").setContentIntent(open).build(),
            )
        }
    }
}
