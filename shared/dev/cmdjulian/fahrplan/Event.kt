package dev.cmdjulian.fahrplan

import org.json.JSONObject

/** The congress this app is for, read from event.json. */
class Event(json: String) {
    private val values = JSONObject(json)
    val name: String = values.getString("name")
    val schedule: String = values.getString("schedule")
    val workshops: String = values.getString("workshops")
}
