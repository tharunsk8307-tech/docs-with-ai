package ai.docsmind.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import android.util.Log
import androidx.browser.customtabs.CustomTabsIntent
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.security.SecureRandom

/**
 * Handles Google Sign-In using AndroidX Credential Manager (Play Services),
 * returning a verified Google ID token to Firebase Auth inside the app.
 * Never embeds Google login inside a WebView.
 */
class GoogleAuthManager(
    private val activityContext: Context,
    private val scope: CoroutineScope,
    private val webClientId: String,
    private val onResult: (idToken: String?, errorMessage: String?) -> Unit
) {
    private val credentialManager = CredentialManager.create(activityContext)

    fun signIn() {
        if (webClientId.isBlank()) {
            Log.e(TAG, "DOCS_MIND_GOOGLE_WEB_CLIENT_ID is not configured in gradle.properties.")
            onResult(null, "Google Sign-In is not configured for this build.")
            return
        }

        val nonce = generateNonce()
        val googleIdOption = GetGoogleIdOption.Builder()
            .setServerClientId(webClientId)
            .setFilterByAuthorizedAccounts(false)
            .setAutoSelectEnabled(false)
            .setNonce(nonce)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        scope.launch(Dispatchers.Main) {
            try {
                val response = credentialManager.getCredential(
                    context = activityContext,
                    request = request
                )
                val credential = response.credential
                if (credential is CustomCredential &&
                    credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                    val googleCredential = GoogleIdTokenCredential.createFrom(credential.data)
                    Log.d(TAG, "Native Google ID token obtained cleanly")
                    onResult(googleCredential.idToken, null)
                } else {
                    Log.w(TAG, "Unexpected credential type: ${credential.type}")
                    onResult(null, "Unsupported Google credential returned.")
                }
            } catch (e: GetCredentialCancellationException) {
                Log.d(TAG, "Google sign-in cancelled by user")
                onResult(null, "Google sign-in was cancelled.")
            } catch (e: NoCredentialException) {
                Log.w(TAG, "No Google account available via Credential Manager", e)
                onResult(null, "No Google account found on this device. Add an account in Settings and retry.")
            } catch (e: Exception) {
                Log.e(TAG, "Google Credential Manager sign-in failed (${e.javaClass.simpleName})")
                onResult(null, e.localizedMessage ?: "Google sign-in failed.")
            }
        }
    }

    fun clearSession() {
        scope.launch(Dispatchers.Main) {
            try {
                credentialManager.clearCredentialState(ClearCredentialStateRequest())
                Log.d(TAG, "Cleared native Credential Manager session")
            } catch (e: Exception) {
                Log.w(TAG, "Failed to clear credential state", e)
            }
        }
    }

    private fun generateNonce(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    companion object {
        private const val TAG = "DocsMindGoogleAuth"

        /**
         * Opens external or OAuth URLs in Chrome Custom Tabs (supported Android browser auth).
         */
        fun openInCustomTab(context: Context, uri: Uri) {
            try {
                val customTabs = CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .build()
                customTabs.launchUrl(context, uri)
            } catch (e: Exception) {
                Log.w(TAG, "Custom Tabs unavailable, falling back to system browser", e)
                try {
                    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                        addCategory(Intent.CATEGORY_BROWSABLE)
                    }
                    context.startActivity(intent)
                } catch (inner: Exception) {
                    Log.e(TAG, "No browser available to open URL: $uri", inner)
                }
            }
        }
    }
}
