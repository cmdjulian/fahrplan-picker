package dev.cmdjulian.fahrplan

private val SHARED = Regex("(?:/fahrplan-picker/t|)/([a-z0-9-]+-[0-9a-f]{8})/?")

/** The view of the page for the path of a shared talk, such as /fahrplan-picker/t/40c3-1234abcd/, or null for anything else. */
fun sharedTalk(path: String?): String? = path?.let(SHARED::matchEntire)?.let { "talk=${it.groupValues[1]}" }
