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

/** Hands the picture of the congress to the app the user chose for sharing. Others get no access, and there is only this one file. */
class Pictures : ContentProvider() {
    override fun onCreate() = true

    override fun getType(uri: Uri) = "image/png"

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r" || uri.lastPathSegment != NAME) throw FileNotFoundException()
        return ParcelFileDescriptor.open(file(context!!), ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?): Cursor {
        val columns = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        return MatrixCursor(columns).apply {
            addRow(
                columns.map {
                    if (it == OpenableColumns.DISPLAY_NAME) {
                        NAME
                    } else if (it == OpenableColumns.SIZE) {
                        file(context!!).length()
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
        private const val NAME = "my-congress.png"

        private fun file(context: Context) = File(context.cacheDir, NAME)

        fun keep(context: Context, data: ByteArray): Uri {
            file(context).writeBytes(data)
            return Uri.parse("content://${context.packageName}.pictures/$NAME")
        }
    }
}
