package ai.docsmind.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Message
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.core.content.ContextCompat

/**
 * Handles WebView progress, file chooser uploads, camera/microphone runtime permission
 * bridging, popup/new-window external links, and JavaScript console debugging logs.
 */
class WebChromeHandler(
    private val context: Context,
    private val fileUploadManager: FileUploadManager,
    private val isTrustedOrigin: (Uri?) -> Boolean,
    private val onProgressChanged: (Int) -> Unit,
    private val requestRuntimePermissions: (Array<String>, () -> Unit) -> Unit
) : WebChromeClient() {

    override fun onProgressChanged(view: WebView?, newProgress: Int) {
        super.onProgressChanged(view, newProgress)
        onProgressChanged(newProgress)
    }

    override fun onShowFileChooser(
        webView: WebView?,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: FileChooserParams
    ): Boolean {
        return fileUploadManager.onShowFileChooser(filePathCallback, fileChooserParams)
    }

    override fun onPermissionRequest(request: PermissionRequest?) {
        if (request == null) return

        if (!isTrustedOrigin(request.origin)) {
            Log.w(TAG, "Denied WebView permission request from untrusted origin: ${request.origin}")
            request.deny()
            return
        }

        val neededAndroidPermissions = mutableListOf<String>()
        val grantedResources = mutableListOf<String>()

        for (resource in request.resources) {
            when (resource) {
                PermissionRequest.RESOURCE_AUDIO_CAPTURE -> {
                    grantedResources.add(resource)
                    if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
                        neededAndroidPermissions.add(Manifest.permission.RECORD_AUDIO)
                    }
                }
                PermissionRequest.RESOURCE_VIDEO_CAPTURE -> {
                    grantedResources.add(resource)
                    if (!hasPermission(Manifest.permission.CAMERA)) {
                        neededAndroidPermissions.add(Manifest.permission.CAMERA)
                    }
                }
            }
        }

        if (grantedResources.isEmpty()) {
            request.deny()
            return
        }

        if (neededAndroidPermissions.isEmpty()) {
            request.grant(grantedResources.toTypedArray())
            return
        }

        requestRuntimePermissions(neededAndroidPermissions.toTypedArray()) {
            val stillAllowed = grantedResources.filter { res ->
                when (res) {
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE -> hasPermission(Manifest.permission.RECORD_AUDIO)
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE -> hasPermission(Manifest.permission.CAMERA)
                    else -> false
                }
            }
            if (stillAllowed.isNotEmpty()) {
                request.grant(stillAllowed.toTypedArray())
            } else {
                request.deny()
            }
        }
    }

    override fun onCreateWindow(
        view: WebView?,
        isDialog: Boolean,
        isUserGesture: Boolean,
        resultMsg: Message?
    ): Boolean {
        val hitUrl = view?.hitTestResult?.extra ?: return false
        val uri = Uri.parse(hitUrl)
        if (uri.scheme.equals("https", ignoreCase = true) || uri.scheme.equals("http", ignoreCase = true)) {
            GoogleAuthManager.openInCustomTab(context, uri)
            return true
        }
        return false
    }

    override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
        if (consoleMessage != null) {
            val level = consoleMessage.messageLevel()
            val text = "${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})"
            when (level) {
                ConsoleMessage.MessageLevel.ERROR -> Log.e(TAG, "JS ERROR: $text")
                ConsoleMessage.MessageLevel.WARNING -> Log.w(TAG, "JS WARN: $text")
                else -> if (BuildConfig.DEBUG) Log.d(TAG, "JS: $text")
            }
        }
        return true
    }

    private fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    }

    companion object {
        private const val TAG = "DocsMindWebChrome"
    }
}
