package ai.docsmind.app

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import android.util.Log
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import androidx.core.content.FileProvider
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Handles WebView <input type="file"> requests for PDF, DOCX, TXT, XLSX, CSV, HTML,
 * Markdown, and image uploads, plus optional camera capture via FileProvider.
 */
class FileUploadManager(
    private val activity: Activity,
    private val launchChooser: (Intent) -> Unit
) {
    private var pendingCallback: ValueCallback<Array<Uri>>? = null
    private var cameraOutputUri: Uri? = null

    fun onShowFileChooser(
        filePathCallback: ValueCallback<Array<Uri>>,
        params: WebChromeClient.FileChooserParams
    ): Boolean {
        cancelPending()
        pendingCallback = filePathCallback

        val mimeTypes = resolveMimeTypes(params.acceptTypes)
        val allowMultiple = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE

        val docIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (mimeTypes.size == 1) mimeTypes.first() else "*/*"
            if (mimeTypes.size > 1) {
                putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
            }
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

        val initialIntents = mutableListOf<Intent>()
        if (shouldOfferCamera(params, mimeTypes)) {
            createCameraIntent()?.let { initialIntents.add(it) }
        }

        val chooser = Intent(Intent.ACTION_CHOOSER).apply {
            putExtra(Intent.EXTRA_INTENT, docIntent)
            putExtra(Intent.EXTRA_TITLE, activity.getString(R.string.choose_document_title))
            if (initialIntents.isNotEmpty()) {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, initialIntents.toTypedArray())
            }
        }

        return try {
            launchChooser(chooser)
            true
        } catch (e: Exception) {
            Log.e(TAG, "Unable to launch document chooser", e)
            cancelPending()
            false
        }
    }

    fun handleActivityResult(resultCode: Int, data: Intent?) {
        val callback = pendingCallback ?: return
        pendingCallback = null

        if (resultCode != Activity.RESULT_OK) {
            cameraOutputUri = null
            callback.onReceiveValue(null)
            return
        }

        val uris = mutableListOf<Uri>()
        val clipData: ClipData? = data?.clipData
        val singleData: Uri? = data?.data

        when {
            clipData != null -> {
                for (i in 0 until clipData.itemCount) {
                    clipData.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            }
            singleData != null -> uris.add(singleData)
            cameraOutputUri != null -> cameraOutputUri?.let { uris.add(it) }
        }

        cameraOutputUri = null
        Log.d(TAG, "File chooser returned ${uris.size} file(s)")
        callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    fun cancelPending() {
        pendingCallback?.onReceiveValue(null)
        pendingCallback = null
        cameraOutputUri = null
    }

    private fun shouldOfferCamera(
        params: WebChromeClient.FileChooserParams,
        mimeTypes: List<String>
    ): Boolean {
        if (params.isCaptureEnabled) return true
        return mimeTypes.any { it.startsWith("image/") || it == "*/*" }
    }

    private fun createCameraIntent(): Intent? {
        return try {
            val captureDir = File(activity.cacheDir, "camera_captures").apply { mkdirs() }
            val timestamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
            val photoFile = File(captureDir, "DOC_${timestamp}.jpg")
            val uri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                photoFile
            )
            cameraOutputUri = uri
            Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Camera intent unavailable", e)
            null
        }
    }

    private fun resolveMimeTypes(acceptTypes: Array<String>?): List<String> {
        if (acceptTypes.isNullOrEmpty()) return listOf("*/*")
        val resolved = linkedSetOf<String>()
        val mimeMap = MimeTypeMap.getSingleton()

        for (raw in acceptTypes) {
            for (token in raw.split(",")) {
                val entry = token.trim().lowercase(Locale.US)
                if (entry.isEmpty()) continue
                when {
                    entry.contains("/") -> resolved.add(entry)
                    entry.startsWith(".") -> {
                        val ext = entry.removePrefix(".")
                        val mapped = KNOWN_MIME_TYPES[ext] ?: mimeMap.getMimeTypeFromExtension(ext)
                        if (mapped != null) resolved.add(mapped)
                    }
                }
            }
        }

        return if (resolved.isEmpty()) listOf("*/*") else resolved.toList()
    }

    companion object {
        private const val TAG = "DocsMindFileUpload"

        private val KNOWN_MIME_TYPES = mapOf(
            "pdf" to "application/pdf",
            "doc" to "application/msword",
            "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "xls" to "application/vnd.ms-excel",
            "xlsx" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "csv" to "text/csv",
            "txt" to "text/plain",
            "md" to "text/markdown",
            "html" to "text/html",
            "htm" to "text/html",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "webp" to "image/webp"
        )
    }
}
