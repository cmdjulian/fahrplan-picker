package dev.cmdjulian.fahrplan

import android.content.ContextWrapper
import android.content.SharedPreferences
import java.io.File

/** As much of a phone as storing the picks needs: folders and settings. */
class FakePhone(private val root: File) : ContextWrapper(null) {
    private val settings = mutableMapOf<String, MemoryPreferences>()

    override fun getFilesDir() = File(root, "files").apply { mkdirs() }

    override fun getCacheDir() = File(root, "cache").apply { mkdirs() }

    override fun getSharedPreferences(name: String, mode: Int) = settings.getOrPut(name, ::MemoryPreferences)
}

class MemoryPreferences :
    SharedPreferences,
    SharedPreferences.Editor {
    private val values = mutableMapOf<String, Any?>()

    override fun edit() = this

    override fun getAll() = values

    override fun contains(key: String) = key in values

    override fun getString(key: String, default: String?) = values[key] as String? ?: default

    override fun getInt(key: String, default: Int) = values[key] as Int? ?: default

    override fun getLong(key: String, default: Long) = values[key] as Long? ?: default

    override fun getBoolean(key: String, default: Boolean) = values[key] as Boolean? ?: default

    override fun getFloat(key: String, default: Float) = values[key] as Float? ?: default

    override fun getStringSet(key: String, default: MutableSet<String>?) = default

    private fun put(key: String, value: Any?) = apply { values[key] = value }

    override fun putString(key: String, value: String?) = put(key, value)

    override fun putInt(key: String, value: Int) = put(key, value)

    override fun putLong(key: String, value: Long) = put(key, value)

    override fun putBoolean(key: String, value: Boolean) = put(key, value)

    override fun putFloat(key: String, value: Float) = put(key, value)

    override fun putStringSet(key: String, value: MutableSet<String>?) = put(key, value)

    override fun remove(key: String) = apply { values.remove(key) }

    override fun clear() = apply { values.clear() }

    override fun apply() = Unit

    override fun commit() = true

    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit

    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit
}
