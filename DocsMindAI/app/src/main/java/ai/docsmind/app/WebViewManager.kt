package ai.docsmind.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintManager
import android.util.Log
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

/**
 * Configures and secures the DocsMind AI WebView, enforces strict HTTPS / SSL validation,
 * manages trusted origin checks, prevents blank white screens, and connects safe native bridges.
 */
class WebViewManager(
    private val context: Context,
    private val webView: WebView,
    private val downloadManager: DownloadManager,
    private val googleAuthManager: GoogleAuthManager,
    private val webChromeHandler: WebChromeHandler,
    private val networkManager: NetworkManager,
    private val onPageStartedCallback: () -> Unit,
    private val onPageVisibleCallback: () -> Unit,
    private val onLoadErrorCallback: (title: String, message: String) -> Unit
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val allowedHosts: Set<String> = BuildConfig.ALLOWED_HOSTS
        .split(",")
        .map { it.trim().lowercase() }
        .filter { it.isNotEmpty() }
        .toSet()

    // Strict exact HTTPS origin allowlist for the Google Drive token bridge.
    // Excludes firebaseapp.com auth-handler domains so only our own web app origin receives Drive tokens.
    private val driveBridgeOrigins: Set<String> = allowedHosts
        .filterNot { it.endsWith(".firebaseapp.com") || it == "firebaseapp.com" }
        .map { "https://$it" }
        .toSet()

    private var mainFrameFailed = false
    private var loadTimeoutRunnable: Runnable? = null

    @SuppressLint("SetJavaScriptEnabled")
    fun initialize() {
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(true)
            mediaPlaybackRequiresUserGesture = false
            loadWithOverviewMode = true
            useWideViewPort = true
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            textZoom = 100
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = true
            }
            userAgentString = "$userAgentString DocsMindAI-Android/${BuildConfig.VERSION_NAME}"
        }

        webView.addJavascriptInterface(NativeAuthBridge(), "DocsMindNativeAuth")
        webView.addJavascriptInterface(NativeDownloadBridge(), "DocsMindDownloads")
        webView.addJavascriptInterface(NativePrintBridge(), "DocsMindPrint")
        registerDriveMessageBridge()

        webView.webChromeClient = webChromeHandler
        webView.webViewClient = createWebViewClient()
        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            downloadManager.handleWebDownload(url, userAgent, contentDisposition, mimeType)
        }
    }

    fun loadAppUrl(url: String = BuildConfig.APP_URL) {
        if (!networkManager.isOnline()) {
            onLoadErrorCallback(
                context.getString(R.string.error_offline_title),
                context.getString(R.string.error_offline_message)
            )
            return
        }

        val parsed = Uri.parse(url)
        val safeUrl = if (isTrustedHost(parsed.host)) url else BuildConfig.APP_URL
        mainFrameFailed = false
        startLoadTimeout()
        Log.d(TAG, "Loading URL: $safeUrl")
        webView.loadUrl(safeUrl)
    }

    fun reload() {
        val current = webView.url
        if (current.isNullOrBlank() || current == "about:blank") {
            loadAppUrl(BuildConfig.APP_URL)
        } else {
            loadAppUrl(current)
        }
    }

    fun canGoBack(): Boolean = webView.canGoBack()

    fun goBack() {
        webView.goBack()
    }

    fun flushCookies() {
        try {
            CookieManager.getInstance().flush()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to flush cookies", e)
        }
    }

    fun deliverGoogleIdToken(idToken: String?, errorMessage: String?) {
        mainHandler.post {
            val currentUri = webView.url?.let { Uri.parse(it) }
            if (!isTrustedOrigin(currentUri)) {
                Log.w(TAG, "Blocked Google token delivery to untrusted origin: $currentUri")
                return@post
            }
            val tokenJson = if (idToken != null) JSONObject.quote(idToken) else "null"
            val errorJson = if (errorMessage != null) JSONObject.quote(errorMessage) else "null"
            val js = "window.__documindOnNativeGoogleToken && window.__documindOnNativeGoogleToken($tokenJson, $errorJson);"
            webView.evaluateJavascript(js, null)
            flushCookies()
        }
    }

    fun isTrustedOrigin(uri: Uri?): Boolean {
        if (uri == null) return false
        if (!uri.scheme.equals("https", ignoreCase = true)) return false
        return isTrustedHost(uri.host)
    }

    fun destroy() {
        cancelLoadTimeout()
        flushCookies()
        webView.stopLoading()
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.removeWebMessageListener(webView, DRIVE_BRIDGE_NAME)
        }
        webView.removeJavascriptInterface("DocsMindNativeAuth")
        webView.removeJavascriptInterface("DocsMindDownloads")
        webView.removeJavascriptInterface("DocsMindPrint")
    }

    private fun isTrustedHost(host: String?): Boolean {
        if (host.isNullOrBlank()) return false
        val normalized = host.lowercase()
        return allowedHosts.contains(normalized)
    }

    private fun isDriveBridgeOrigin(uri: Uri?): Boolean {
        if (uri == null) return false
        if (!uri.scheme.equals("https", ignoreCase = true)) return false
        val host = uri.host?.lowercase() ?: return false
        if (uri.port != -1 && uri.port != 443) return false
        return driveBridgeOrigins.contains("https://$host")
    }

    /**
     * Registers a Chromium-enforced WebMessageListener (`window.DocsMindNativeDrive`)
     * that is ONLY injected into our exact allowlisted HTTPS origins and main frame.
     * Access tokens are returned solely via the origin-bound `replyProxy`.
     */
    private fun registerDriveMessageBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Log.w(TAG, "WEB_MESSAGE_LISTENER not supported by this WebView version")
            return
        }
        if (driveBridgeOrigins.isEmpty()) {
            Log.w(TAG, "No HTTPS origins configured for DocsMindNativeDrive bridge")
            return
        }

        WebViewCompat.addWebMessageListener(
            webView,
            DRIVE_BRIDGE_NAME,
            driveBridgeOrigins
        ) { _, message, sourceOrigin, isMainFrame, replyProxy ->
            if (!isMainFrame || !isDriveBridgeOrigin(sourceOrigin)) {
                Log.w(TAG, "Blocked Drive bridge message from untrusted origin/frame")
                return@addWebMessageListener
            }

            val raw = message.data ?: return@addWebMessageListener
            val payload = try {
                JSONObject(raw)
            } catch (_: Exception) {
                return@addWebMessageListener
            }

            val requestId = payload.optString("requestId", "").take(64)
            val action = payload.optString("action", "")
            if (requestId.isBlank() || action.isBlank()) {
                return@addWebMessageListener
            }

            val sendReply: (JSONObject) -> Unit = { response ->
                mainHandler.post {
                    val currentUri = webView.url?.let { Uri.parse(it) }
                    if (!isDriveBridgeOrigin(currentUri)) {
                        Log.w(TAG, "Blocked Drive token reply because origin changed")
                        return@post
                    }
                    response.put("requestId", requestId)
                    replyProxy.postMessage(response.toString())
                }
            }

            mainHandler.post {
                when (action) {
                    "authorize" -> {
                        val forceRefresh = payload.optBoolean("forceRefresh", false)
                        val accountHint = payload.optString("accountEmail", "").takeIf { it.isNotBlank() }
                        googleAuthManager.authorizeGoogleDrive(
                            forceRefresh = forceRefresh,
                            accountEmailHint = accountHint
                        ) { result ->
                            val reply = JSONObject()
                            if (result.accessToken != null) {
                                reply.put("ok", true)
                                reply.put("accessToken", result.accessToken)
                                val scopesArray = JSONArray()
                                result.grantedScopes.forEach { scopesArray.put(it) }
                                reply.put("grantedScopes", scopesArray)
                            } else {
                                reply.put("ok", false)
                                reply.put("errorCode", result.errorCode ?: "drive/unknown-error")
                                reply.put(
                                    "errorMessage",
                                    result.errorMessage ?: "Unable to connect to Google Drive."
                                )
                            }
                            sendReply(reply)
                        }
                    }

                    "disconnect" -> {
                        googleAuthManager.disconnectGoogleDrive { ok, errorMessage ->
                            val reply = JSONObject().put("ok", ok)
                            if (errorMessage != null) {
                                reply.put("errorMessage", errorMessage)
                            }
                            sendReply(reply)
                        }
                    }

                    "getScopes" -> {
                        val scopesArray = JSONArray()
                        scopesArray.put(GoogleAuthManager.SCOPE_DRIVE_READONLY)
                        scopesArray.put(GoogleAuthManager.SCOPE_DRIVE_FILE)
                        sendReply(JSONObject().put("ok", true).put("scopes", scopesArray))
                    }

                    else -> {
                        sendReply(
                            JSONObject()
                                .put("ok", false)
                                .put("errorCode", "drive/unknown-action")
                                .put("errorMessage", "Unsupported Drive bridge action.")
                        )
                    }
                }
            }
        }
    }

    private fun startLoadTimeout() {
        cancelLoadTimeout()
        val runnable = Runnable {
            if (!mainFrameFailed && webView.progress < 25) {
                Log.w(TAG, "WebView load timed out waiting for first paint")
                onLoadErrorCallback(
                    context.getString(R.string.error_timeout_title),
                    context.getString(R.string.error_timeout_message)
                )
            }
        }
        loadTimeoutRunnable = runnable
        mainHandler.postDelayed(runnable, LOAD_TIMEOUT_MS)
    }

    private fun cancelLoadTimeout() {
        loadTimeoutRunnable?.let { mainHandler.removeCallbacks(it) }
        loadTimeoutRunnable = null
    }

    private fun createWebViewClient(): WebViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val uri = request?.url ?: return false
            val scheme = uri.scheme?.lowercase() ?: return false

            if (scheme == "mailto" || scheme == "tel" || scheme == "sms") {
                return try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, uri))
                    true
                } catch (e: Exception) {
                    Log.w(TAG, "No handler for scheme $scheme", e)
                    true
                }
            }

            if (scheme != "https" && scheme != "http") {
                return true
            }

            val host = uri.host?.lowercase() ?: return true

            // Never run Google OAuth inside an embedded WebView.
            if (host == "accounts.google.com" || host == "oauth2.googleapis.com") {
                Log.d(TAG, "Redirecting Google OAuth URL to Chrome Custom Tabs: $host")
                GoogleAuthManager.openInCustomTab(context, uri)
                return true
            }

            if (isTrustedHost(host)) {
                return false
            }

            // Open all external links safely in Chrome Custom Tabs.
            GoogleAuthManager.openInCustomTab(context, uri)
            return true
        }

        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
            super.onPageStarted(view, url, favicon)
            mainFrameFailed = false
            onPageStartedCallback()
        }

        override fun onPageCommitVisible(view: WebView?, url: String?) {
            super.onPageCommitVisible(view, url)
            cancelLoadTimeout()
            if (!mainFrameFailed) {
                onPageVisibleCallback()
            }
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            super.onPageFinished(view, url)
            cancelLoadTimeout()
            flushCookies()
            if (isTrustedOrigin(url?.let { Uri.parse(it) })) {
                view?.evaluateJavascript(PRINT_SHIM_JS, null)
            }
            if (!mainFrameFailed) {
                onPageVisibleCallback()
            }
        }

        override fun onReceivedError(
            view: WebView?,
            request: WebResourceRequest?,
            error: WebResourceError?
        ) {
            super.onReceivedError(view, request, error)
            if (request?.isForMainFrame == true) {
                cancelLoadTimeout()
                mainFrameFailed = true
                val detail = error?.description?.toString() ?: context.getString(R.string.error_generic_message)
                Log.e(TAG, "Main frame error (${error?.errorCode}): $detail")
                onLoadErrorCallback(context.getString(R.string.error_connection_title), detail)
            }
        }

        override fun onReceivedHttpError(
            view: WebView?,
            request: WebResourceRequest?,
            errorResponse: WebResourceResponse?
        ) {
            super.onReceivedHttpError(view, request, errorResponse)
            val status = errorResponse?.statusCode ?: return
            if (request?.isForMainFrame == true && status >= 400) {
                cancelLoadTimeout()
                mainFrameFailed = true
                Log.e(TAG, "Main frame HTTP error $status for ${request.url}")
                onLoadErrorCallback(
                    context.getString(R.string.error_http_title, status),
                    context.getString(R.string.error_http_message)
                )
            }
        }

        override fun onReceivedSslError(
            view: WebView?,
            handler: SslErrorHandler?,
            error: SslError?
        ) {
            // Strictly cancel SSL errors — never bypass certificate validation.
            handler?.cancel()
            cancelLoadTimeout()
            mainFrameFailed = true
            Log.e(TAG, "SSL certificate validation failed: ${error?.primaryError}")
            onLoadErrorCallback(
                context.getString(R.string.error_ssl_title),
                context.getString(R.string.error_ssl_message)
            )
        }

        override fun onRenderProcessGone(
            view: WebView?,
            detail: RenderProcessGoneDetail?
        ): Boolean {
            cancelLoadTimeout()
            mainFrameFailed = true
            Log.e(TAG, "WebView renderer gone (didCrash=${detail?.didCrash()})")
            onLoadErrorCallback(
                context.getString(R.string.error_renderer_title),
                context.getString(R.string.error_renderer_message)
            )
            return true
        }
    }

    private fun printCurrentPage() {
        val printManager = context.getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return
        val jobName = "${context.getString(R.string.app_name)} Document"
        val adapter = webView.createPrintDocumentAdapter(jobName)
        printManager.print(jobName, adapter, PrintAttributes.Builder().build())
    }

    private inner class NativeAuthBridge {
        @JavascriptInterface
        fun requestGoogleSignIn() {
            mainHandler.post {
                if (!isTrustedOrigin(webView.url?.let { Uri.parse(it) })) {
                    Log.w(TAG, "Ignored native auth request from untrusted origin")
                    return@post
                }
                googleAuthManager.signIn()
            }
        }

        @JavascriptInterface
        fun clearGoogleSession() {
            mainHandler.post {
                if (!isTrustedOrigin(webView.url?.let { Uri.parse(it) })) return@post
                googleAuthManager.clearSession()
            }
        }
    }

    private inner class NativeDownloadBridge {
        @JavascriptInterface
        fun saveTextFile(content: String, fileName: String, mimeType: String) {
            mainHandler.post {
                if (!isTrustedOrigin(webView.url?.let { Uri.parse(it) })) {
                    Log.w(TAG, "Ignored download request from untrusted origin")
                    return@post
                }
                downloadManager.saveTextExport(content, fileName, mimeType)
            }
        }
    }

    private inner class NativePrintBridge {
        @JavascriptInterface
        fun printPage() {
            mainHandler.post {
                if (!isTrustedOrigin(webView.url?.let { Uri.parse(it) })) return@post
                printCurrentPage()
            }
        }
    }

    companion object {
        private const val TAG = "DocsMindWebView"
        private const val DRIVE_BRIDGE_NAME = "DocsMindNativeDrive"
        private const val LOAD_TIMEOUT_MS = 20_000L
        private const val PRINT_SHIM_JS =
            "(function(){if(window.DocsMindPrint&&!window.__dmPrintPatched){window.__dmPrintPatched=true;window.print=function(){window.DocsMindPrint.printPage();};}})();"
    }
}
