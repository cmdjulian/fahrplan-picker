package dev.cmdjulian.fahrplan

import android.content.Context
import org.json.JSONObject

private class Prefs(context: Context) : Settings {
    private val prefs = context.getSharedPreferences("sync", Context.MODE_PRIVATE)

    override fun get(name: String): String? = prefs.getString(name, null)

    override fun set(vararg values: Pair<String, String?>) =
        prefs.edit().apply { values.forEach { (name, value) -> if (value == null) remove(name) else putString(name, value) } }.apply()
}

fun login(context: Context) = PhoneLogin(context, Prefs(context))

// The synced copy does not belong in a backup that may be restored on another phone.
fun drive(context: Context) = Drive(context.noBackupFilesDir, Prefs(context), login(context))

fun updates(context: Context) = Updates(
    context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty(),
    "apk",
    // Only test builds contain this file.
    runCatching { JSONObject(context.assets.open("test.json").bufferedReader().use { it.readText() }).getString("updates") }.getOrDefault(Updates.SOURCE),
)
