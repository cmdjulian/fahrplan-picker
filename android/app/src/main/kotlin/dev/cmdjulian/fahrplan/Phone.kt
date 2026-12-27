package dev.cmdjulian.fahrplan

import android.content.Context
import org.json.JSONObject

private class Prefs(context: Context, name: String) : Settings {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)

    override fun get(name: String): String? = prefs.getString(name, null)

    override fun set(vararg values: Pair<String, String?>) =
        prefs.edit().apply { values.forEach { (name, value) -> if (value == null) remove(name) else putString(name, value) } }.apply()
}

private fun defaults(context: Context) = context.assets.open("sync.json").bufferedReader().use { it.readText() }

// Neither the login nor the synced copy belongs in a backup that may be restored on another phone.
fun gitHub(context: Context) = GitHub(context.noBackupFilesDir, Prefs(context, "github"), "phone") { defaults(context) }

fun updates(context: Context) = Updates(
    context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty(),
    "apk",
    runCatching { JSONObject(defaults(context)).optString("updates") }.getOrDefault("").ifEmpty { Updates.SOURCE },
)
