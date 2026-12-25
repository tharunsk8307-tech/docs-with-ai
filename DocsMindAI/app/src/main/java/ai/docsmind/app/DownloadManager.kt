package ai.docsmind.app

import android.app.DownloadManager as SystemDownloadManager
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream

/**
 * Handles file downloads from the WebView:
 * - Standard HTTPS URLs via Android's system DownloadManager.
 * - Exported text/JSON/CSV/Markdown/data URLs via MediaStore (Android 10+) or Downloads folder.
 */
class DownloadManager(private val context: Context) {

    private val mainHandler = Handler(Looper.getMainLooper())

    fun handleWebDownload(
        url: String,
        userAgent: String,
        contentDisposition: String,
        mimeType: String
    ) {
        if (url.startsWith("data:")) {
            saveDataUrl(url, contentDisposition, mimeType)
            return
        }

        if (url.startsWith("blob:")) {
            Log.w(TAG, "Direct blob: URL ignored; exports use DocsMindDownloads bridge.")
            notifyUser(context.getString(R.string.download_blob_hint))
            return
        }

        if (!url.startsWith("https://", ignoreCase = true)) {
            Log.w(TAG, "Blocked non-HTTPS download URL: $url")
            notifyUser(context.getString(R.string.download_blocked_insecure))
            return
        }

        val fileName = sanitizeFileName(URLUtil.guessFileName(url, contentDisposition, mimeType))
        try {
            val request = SystemDownloadManager.Request(Uri.parse(url)).apply {
                setMimeType(mimeType.ifBlank { "application/octet-stream" })
                addRequestHeader("User-Agent", userAgent)
                CookieManager.getInstance().getCookie(url)?.let { cookies ->
                    addRequestHeader("Cookie", cookies)
                }
                setTitle(fileName)
                setDescription(context.getString(R.string.download_in_progress))
                setNotificationVisibility(SystemDownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }

            val systemManager =
                context.getSystemService(Context.DOWNLOAD_SERVICE) as SystemDownloadManager
            systemManager.enqueue(request)
            Log.d(TAG, "Enqueued download: $fileName")
            notifyUser(context.getString(R.string.download_started, fileName))
        } catch (e: Exception) {
            Log.e(TAG, "Failed to enqueue download: $fileName", e)
            notifyUser(context.getString(R.string.download_failed))
        }
    }

    fun saveTextExport(content: String, fileName: String, mimeType: String) {
        val safeName = sanitizeFileName(fileName)
        val safeMime = mimeType.ifBlank { "text/plain" }.substringBefore(";").trim()
        saveBytes(content.toByteArray(Charsets.UTF_8), safeName, safeMime)
    }

    private fun saveDataUrl(dataUrl: String, contentDisposition: String, fallbackMime: String) {
        try {
            val commaIdx = dataUrl.indexOf(',')
            if (commaIdx <= 0) return
            val header = dataUrl.substring(5, commaIdx)
            val payload = dataUrl.substring(commaIdx + 1)
            val isBase64 = header.endsWith(";base64", ignoreCase = true)
            val mime = header.substringBefore(";").ifBlank { fallbackMime.ifBlank { "application/octet-stream" } }
            val bytes = if (isBase64) {
                Base64.decode(payload, Base64.DEFAULT)
            } else {
                Uri.decode(payload).toByteArray(Charsets.UTF_8)
            }
            val fileName = sanitizeFileName(URLUtil.guessFileName("https://docsmind.ai.studio/export", contentDisposition, mime))
            saveBytes(bytes, fileName, mime)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to decode data URL download", e)
            notifyUser(context.getString(R.string.download_failed))
        }
    }

    private fun saveBytes(bytes: ByteArray, fileName: String, mimeType: String) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("MediaStore returned null URI")
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                } ?: throw IllegalStateException("Unable to open MediaStore output stream")

                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } else {
                @Suppress("DEPRECATION")
                val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                downloadsDir.mkdirs()
                val target = File(downloadsDir, fileName)
                FileOutputStream(target).use { out ->
                    out.write(bytes)
                }
            }
            Log.d(TAG, "Saved export to Downloads: $fileName (${bytes.size} bytes)")
            notifyUser(context.getString(R.string.download_saved, fileName))
        } catch (e: Exception) {
            Log.e(TAG, "Failed to save file: $fileName", e)
            notifyUser(context.getString(R.string.download_failed))
        }
    }

    private fun sanitizeFileName(raw: String): String {
        val trimmed = raw.trim().substringAfterLast('/').substringAfterLast('\\')
        val cleaned = trimmed.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        return if (cleaned.isBlank() || cleaned == "." || cleaned == "..") {
            "documind-export.txt"
        } else {
            cleaned.take(120)
        }
    }

    private fun notifyUser(message: String) {
        mainHandler.post {
            Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
        }
    }

    companion object {
        private const val TAG = "DocsMindDownloads"
    }
}
