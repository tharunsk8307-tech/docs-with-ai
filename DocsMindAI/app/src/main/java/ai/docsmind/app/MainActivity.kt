package ai.docsmind.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import ai.docsmind.app.databinding.ActivityMainBinding

/**
 * Main host activity for DocsMind AI Android app.
 * Presents a branded splash screen, responsive full-screen WebView, loading progress bar,
 * pull-to-refresh, native error/offline recovery screen, and full back navigation.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var networkManager: NetworkManager
    private lateinit var downloadManager: DownloadManager
    private lateinit var fileUploadManager: FileUploadManager
    private lateinit var googleAuthManager: GoogleAuthManager
    private lateinit var webChromeHandler: WebChromeHandler
    private lateinit var webViewManager: WebViewManager

    private var keepSplash = true
    private var pendingPermissionCallback: (() -> Unit)? = null
    private var lastBackPressMs = 0L

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        fileUploadManager.handleActivityResult(result.resultCode, result.data)
    }

    private val runtimePermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        val callback = pendingPermissionCallback
        pendingPermissionCallback = null
        callback?.invoke()
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        // Notification permission is optional; downloads continue either way.
    }

    private val driveAuthLauncher = registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        googleAuthManager.handleDriveAuthActivityResult(result.resultCode, result.data)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val splashScreen = installSplashScreen()
        super.onCreate(savedInstanceState)

        splashScreen.setKeepOnScreenCondition { keepSplash }

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        applySystemBarInsets()
        setupManagers()
        setupListeners()
        setupBackNavigation()
        requestOptionalNotificationPermission()

        val initialUrl = intent?.dataString?.takeIf { it.startsWith("https://") }
            ?: BuildConfig.APP_URL
        webViewManager.loadAppUrl(initialUrl)

        // Never trap the user on the splash screen if initial network is slow.
        binding.root.postDelayed({ keepSplash = false }, 2200)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val deepLink = intent.dataString
        if (!deepLink.isNullOrBlank() && deepLink.startsWith("https://")) {
            webViewManager.loadAppUrl(deepLink)
        }
    }

    private fun applySystemBarInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(binding.rootContainer) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
    }

    private fun setupManagers() {
        networkManager = NetworkManager(this) { isOnline ->
            runOnUiThread {
                if (isOnline && binding.errorOverlay.visibility == View.VISIBLE) {
                    hideError()
                    webViewManager.reload()
                }
            }
        }

        downloadManager = DownloadManager(this)

        fileUploadManager = FileUploadManager(this) { intent ->
            fileChooserLauncher.launch(intent)
        }

        googleAuthManager = GoogleAuthManager(
            activity = this,
            scope = lifecycleScope,
            webClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID,
            launchIntentSender = { request ->
                driveAuthLauncher.launch(request)
            }
        ) { idToken, errorMessage ->
            webViewManager.deliverGoogleIdToken(idToken, errorMessage)
        }

        webChromeHandler = WebChromeHandler(
            context = this,
            fileUploadManager = fileUploadManager,
            isTrustedOrigin = { uri -> webViewManager.isTrustedOrigin(uri) },
            onProgressChanged = { progress ->
                binding.progressBar.progress = progress
                binding.progressBar.visibility = if (progress in 1..99) View.VISIBLE else View.GONE
                if (progress >= 100) {
                    binding.swipeRefresh.isRefreshing = false
                }
            },
            requestRuntimePermissions = { permissions, onComplete ->
                pendingPermissionCallback = onComplete
                runtimePermissionsLauncher.launch(permissions)
            }
        )

        webViewManager = WebViewManager(
            context = this,
            webView = binding.webView,
            downloadManager = downloadManager,
            googleAuthManager = googleAuthManager,
            webChromeHandler = webChromeHandler,
            networkManager = networkManager,
            onPageStartedCallback = {
                runOnUiThread {
                    hideError()
                    binding.loadingOverlay.visibility = View.VISIBLE
                }
            },
            onPageVisibleCallback = {
                runOnUiThread {
                    keepSplash = false
                    binding.loadingOverlay.visibility = View.GONE
                    binding.swipeRefresh.isRefreshing = false
                    hideError()
                }
            },
            onLoadErrorCallback = { title, message ->
                runOnUiThread {
                    keepSplash = false
                    binding.loadingOverlay.visibility = View.GONE
                    binding.swipeRefresh.isRefreshing = false
                    showError(title, message)
                }
            }
        )

        webViewManager.initialize()
    }

    private fun setupListeners() {
        binding.swipeRefresh.setColorSchemeResources(R.color.brand_blue)
        binding.swipeRefresh.setOnRefreshListener {
            webViewManager.reload()
        }

        // Only allow pull-to-refresh when the WebView is scrolled to the very top.
        binding.swipeRefresh.setOnChildScrollUpCallback { _, _ ->
            binding.webView.scrollY > 0
        }

        binding.retryButton.setOnClickListener {
            hideError()
            binding.loadingOverlay.visibility = View.VISIBLE
            webViewManager.reload()
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (binding.errorOverlay.visibility == View.VISIBLE && webViewManager.canGoBack()) {
                    hideError()
                    webViewManager.goBack()
                    return
                }
                if (webViewManager.canGoBack()) {
                    webViewManager.goBack()
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressMs < 2000) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                } else {
                    lastBackPressMs = now
                    Toast.makeText(
                        this@MainActivity,
                        getString(R.string.press_back_again_to_exit),
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        })
    }

    private fun requestOptionalNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun showError(title: String, message: String) {
        binding.errorTitle.text = title
        binding.errorMessage.text = message
        binding.errorOverlay.visibility = View.VISIBLE
        binding.webView.visibility = View.INVISIBLE
    }

    private fun hideError() {
        binding.errorOverlay.visibility = View.GONE
        binding.webView.visibility = View.VISIBLE
    }

    override fun onStart() {
        super.onStart()
        networkManager.startMonitoring()
    }

    override fun onResume() {
        super.onResume()
        binding.webView.onResume()
    }

    override fun onPause() {
        binding.webView.onPause()
        webViewManager.flushCookies()
        super.onPause()
    }

    override fun onStop() {
        networkManager.stopMonitoring()
        webViewManager.flushCookies()
        super.onStop()
    }

    override fun onDestroy() {
        googleAuthManager.cancelPendingDriveAuth()
        fileUploadManager.cancelPending()
        webViewManager.destroy()
        binding.webView.destroy()
        super.onDestroy()
    }
}
