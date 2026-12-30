package dev.cmdjulian.fahrplan

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/** Hands the picture of the congress and the talks for a calendar to the app the user chose. Others get no access, and there are only these files. */
class Pictures : ContentProvider() {
    override fun onCreate() = true

    override fun getType(uri: Uri) = if (uri.lastPathSegment == CALENDAR) "text/calendar" else "image/png"

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r" || uri.lastPathSegment !in listOf(PICTURE, CALENDAR)) throw FileNotFoundException()
        return ParcelFileDescriptor.open(file(context!!, uri), ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?): Cursor {
        val columns = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        return MatrixCursor(columns).apply {
            addRow(
                columns.map {
                    if (it == OpenableColumns.DISPLAY_NAME) {
                        uri.lastPathSegment
                    } else if (it == OpenableColumns.SIZE) {
                        file(context!!, uri).length()
                    } else {
                        null
                    }
                },
            )
        }
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0

    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0

    companion object {
        const val PICTURE = "my-congress.png"
        const val CALENDAR = "talks.ics"

        private fun file(context: Context, uri: Uri) = File(context.cacheDir, if (uri.lastPathSegment == CALENDAR) CALENDAR else PICTURE)

        fun keep(context: Context, name: String, data: ByteArray): Uri = Uri.parse("content://${context.packageName}.pictures/$name").also { file(context, it).writeBytes(data) }
    }
}
