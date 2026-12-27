package ai.docsmind.app

import android.accounts.Account
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import android.util.Log
import androidx.activity.result.IntentSenderRequest
import androidx.browser.customtabs.CustomTabsIntent
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.auth.api.identity.RevokeAccessRequest
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.security.SecureRandom

/**
 * Result payload returned to the WebView bridge for native Google Drive authorization.
 * Never log [accessToken].
 */
data class DriveAuthResult(
    val accessToken: String? = null,
    val errorCode: String? = null,
    val errorMessage: String? = null,
    val grantedScopes: List<String> = emptyList()
)

/**
 * Handles:
 * 1. Google Sign-In via AndroidX Credential Manager (Play Services), returning a verified ID token
 *    for Firebase Auth without embedding Google login in a WebView.
 * 2. Google Drive OAuth authorization via Play Services Identity.getAuthorizationClient(),
 *    requesting drive.readonly and drive.file scopes natively inside the app.
 *
 * Security notes:
 * - No client secrets are embedded in the APK.
 * - ID tokens and Drive access tokens are kept strictly in memory and never logged.
 */
class GoogleAuthManager(
    private val activity: Activity,
    private val scope: CoroutineScope,
    private val webClientId: String,
    private val launchIntentSender: (IntentSenderRequest) -> Unit,
    private val onResult: (idToken: String?, errorMessage: String?) -> Unit
) {
    private val credentialManager = CredentialManager.create(activity)
    private val authorizationClient = Identity.getAuthorizationClient(activity)

    // In-memory only — cleared on disconnect, sign-out, or activity destroy.
    private var lastDriveAccessToken: String? = null
    private var lastAuthorizedAccount: Account? = null
    private var pendingDriveCallback: ((DriveAuthResult) -> Unit)? = null
    private var driveAuthInFlight = false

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
                    context = activity,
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
                Log.w(TAG, "No Google account available via Credential Manager")
                onResult(null, "No Google account found on this device. Add an account in Settings and retry.")
            } catch (e: Exception) {
                Log.e(TAG, "Google Credential Manager sign-in failed (${e.javaClass.simpleName})")
                onResult(null, e.localizedMessage ?: "Google sign-in failed.")
            }
        }
    }

    /**
     * Requests a Google Drive OAuth access token natively using Play Services AuthorizationClient.
     *
     * @param forceRefresh If true (for example after a 401 from Drive API), clears the cached
     *                     token in Google Play Services before requesting a fresh one.
     * @param accountEmailHint Optional email hint to stay aligned with the signed-in user.
     * @param callback Invoked once on completion with either an access token or a structured error.
     */
    fun authorizeGoogleDrive(
        forceRefresh: Boolean = false,
        accountEmailHint: String? = null,
        callback: (DriveAuthResult) -> Unit
    ) {
        if (driveAuthInFlight) {
            callback(
                DriveAuthResult(
                    errorCode = "drive/request-in-progress",
                    errorMessage = "A Google Drive authorization request is already in progress."
                )
            )
            return
        }

        driveAuthInFlight = true
        pendingDriveCallback = callback

        val staleToken = if (forceRefresh) lastDriveAccessToken else null
        if (forceRefresh) {
            lastDriveAccessToken = null
        }

        if (!staleToken.isNullOrBlank()) {
            val clearRequest = ClearTokenRequest.builder()
                .setToken(staleToken)
                .build()
            authorizationClient.clearToken(clearRequest)
                .addOnCompleteListener {
                    // Proceed to re-authorize whether clearing succeeded or token was already expired.
                    runAuthorizeRequest(accountEmailHint)
                }
        } else {
            runAuthorizeRequest(accountEmailHint)
        }
    }

    private fun runAuthorizeRequest(accountEmailHint: String?) {
        val builder = AuthorizationRequest.builder()
            .setRequestedScopes(DRIVE_SCOPES)

        val accountToUse = lastAuthorizedAccount
            ?: accountEmailHint?.trim()?.takeIf { it.contains("@") }?.let { Account(it, GOOGLE_ACCOUNT_TYPE) }
        if (accountToUse != null) {
            builder.setAccount(accountToUse)
        }

        val request = builder.build()

        authorizationClient.authorize(request)
            .addOnSuccessListener { result ->
                if (result.hasResolution()) {
                    val pendingIntent = result.pendingIntent
                    if (pendingIntent == null) {
                        finishDriveAuth(
                            DriveAuthResult(
                                errorCode = "drive/missing-resolution",
                                errorMessage = "Unable to open Google Drive permission screen. Please try again."
                            )
                        )
                        return@addOnSuccessListener
                    }
                    try {
                        val intentSenderRequest = IntentSenderRequest.Builder(pendingIntent.intentSender).build()
                        Log.d(TAG, "Launching native Google Drive consent screen")
                        launchIntentSender(intentSenderRequest)
                    } catch (e: Exception) {
                        Log.e(TAG, "Failed to launch Drive consent IntentSender (${e.javaClass.simpleName})")
                        finishDriveAuth(
                            DriveAuthResult(
                                errorCode = "drive/consent-launch-failed",
                                errorMessage = "Could not open Google Drive consent screen. Please try again."
                            )
                        )
                    }
                } else {
                    processAuthorizationResult(result)
                }
            }
            .addOnFailureListener { e ->
                finishDriveAuth(mapAuthorizationException(e))
            }
    }

    /**
     * Handles the ActivityResult returned after launching the Google Drive consent PendingIntent.
     */
    fun handleDriveAuthActivityResult(resultCode: Int, data: Intent?) {
        if (pendingDriveCallback == null) {
            return
        }
        if (resultCode != Activity.RESULT_OK || data == null) {
            Log.d(TAG, "Google Drive consent dismissed or cancelled (resultCode=$resultCode)")
            finishDriveAuth(
                DriveAuthResult(
                    errorCode = "drive/cancelled",
                    errorMessage = "Google Drive permission request was cancelled."
                )
            )
            return
        }

        try {
            val result = authorizationClient.getAuthorizationResultFromIntent(data)
            processAuthorizationResult(result)
        } catch (e: Exception) {
            finishDriveAuth(mapAuthorizationException(e))
        }
    }

    private fun processAuthorizationResult(result: AuthorizationResult) {
        val granted = result.grantedScopes.toList()
        val hasReadonly = granted.contains(SCOPE_DRIVE_READONLY)
        val hasFile = granted.contains(SCOPE_DRIVE_FILE)
        val accessToken = result.accessToken

        if (accessToken.isNullOrBlank()) {
            Log.w(TAG, "Authorization completed without an access token")
            finishDriveAuth(
                DriveAuthResult(
                    errorCode = "drive/missing-access-token",
                    errorMessage = "Google did not return a Drive access token. Please allow the requested Google Drive permissions and retry."
                )
            )
            return
        }

        if (!hasReadonly && !hasFile) {
            Log.w(TAG, "User denied required Google Drive scopes")
            finishDriveAuth(
                DriveAuthResult(
                    errorCode = "drive/permission-denied",
                    errorMessage = "Google Drive permissions were not granted. Please allow Drive access to browse and save files."
                )
            )
            return
        }

        lastDriveAccessToken = accessToken
        result.toGoogleSignInAccount()?.account?.let { account ->
            lastAuthorizedAccount = account
        }

        Log.d(TAG, "Native Google Drive authorization succeeded (scopesCount=${granted.size})")
        finishDriveAuth(
            DriveAuthResult(
                accessToken = accessToken,
                grantedScopes = granted
            )
        )
    }

    /**
     * Clears the cached Drive access token locally and revokes the app's Drive scopes
     * in Google Play Services when the user explicitly clicks Disconnect.
     */
    fun disconnectGoogleDrive(onComplete: (ok: Boolean, errorMessage: String?) -> Unit) {
        val tokenToClear = lastDriveAccessToken
        val accountToRevoke = lastAuthorizedAccount

        lastDriveAccessToken = null
        lastAuthorizedAccount = null

        val proceedRevoke = {
            if (accountToRevoke != null) {
                val revokeRequest = RevokeAccessRequest.builder()
                    .setAccount(accountToRevoke)
                    .setScopes(DRIVE_SCOPES)
                    .build()
                authorizationClient.revokeAccess(revokeRequest)
                    .addOnSuccessListener {
                        Log.d(TAG, "Revoked native Google Drive access")
                        onComplete(true, null)
                    }
                    .addOnFailureListener { e ->
                        Log.w(TAG, "Drive revokeAccess failed (${e.javaClass.simpleName})")
                        // Local token is already cleared; still treat disconnect as successful for UX.
                        onComplete(true, null)
                    }
            } else {
                onComplete(true, null)
            }
        }

        if (!tokenToClear.isNullOrBlank()) {
            val clearRequest = ClearTokenRequest.builder()
                .setToken(tokenToClear)
                .build()
            authorizationClient.clearToken(clearRequest)
                .addOnCompleteListener {
                    proceedRevoke()
                }
        } else {
            proceedRevoke()
        }
    }

    fun clearSession() {
        val tokenToClear = lastDriveAccessToken
        lastDriveAccessToken = null
        lastAuthorizedAccount = null

        if (!tokenToClear.isNullOrBlank()) {
            try {
                authorizationClient.clearToken(
                    ClearTokenRequest.builder().setToken(tokenToClear).build()
                )
            } catch (e: Exception) {
                Log.w(TAG, "Failed to clear Drive token cache (${e.javaClass.simpleName})")
            }
        }

        scope.launch(Dispatchers.Main) {
            try {
                credentialManager.clearCredentialState(ClearCredentialStateRequest())
                Log.d(TAG, "Cleared native Credential Manager session")
            } catch (e: Exception) {
                Log.w(TAG, "Failed to clear credential state (${e.javaClass.simpleName})")
            }
        }
    }

    fun cancelPendingDriveAuth() {
        if (pendingDriveCallback != null) {
            finishDriveAuth(
                DriveAuthResult(
                    errorCode = "drive/cancelled",
                    errorMessage = "Google Drive authorization was interrupted."
                )
            )
        }
        lastDriveAccessToken = null
        lastAuthorizedAccount = null
    }

    private fun finishDriveAuth(result: DriveAuthResult) {
        val callback = pendingDriveCallback
        pendingDriveCallback = null
        driveAuthInFlight = false
        callback?.invoke(result)
    }

    private fun mapAuthorizationException(error: Throwable): DriveAuthResult {
        if (error is ApiException) {
            val code = error.statusCode
            Log.w(TAG, "Google Drive authorization ApiException (statusCode=$code)")
            return when (code) {
                CommonStatusCodes.CANCELED -> DriveAuthResult(
                    errorCode = "drive/cancelled",
                    errorMessage = "Google Drive permission request was cancelled."
                )
                CommonStatusCodes.NETWORK_ERROR -> DriveAuthResult(
                    errorCode = "drive/network-error",
                    errorMessage = "Network error while connecting to Google Drive. Check your internet connection and try again."
                )
                CommonStatusCodes.DEVELOPER_ERROR -> DriveAuthResult(
                    errorCode = "drive/developer-error",
                    errorMessage = "Google Drive authorization is misconfigured for this Android app (check package name and SHA-1 in Google Cloud Console)."
                )
                CommonStatusCodes.SIGN_IN_REQUIRED -> DriveAuthResult(
                    errorCode = "drive/permission-denied",
                    errorMessage = "Please sign in with your Google account on this device and grant Google Drive access."
                )
                CommonStatusCodes.API_NOT_CONNECTED,
                CommonStatusCodes.RESOLUTION_REQUIRED -> DriveAuthResult(
                    errorCode = "drive/play-services-error",
                    errorMessage = "Google Play Services is temporarily unavailable. Please update Google Play Services and try again."
                )
                CommonStatusCodes.TIMEOUT -> DriveAuthResult(
                    errorCode = "drive/timeout",
                    errorMessage = "Google Drive authorization timed out. Please try again."
                )
                else -> DriveAuthResult(
                    errorCode = "drive/api-error-$code",
                    errorMessage = "Google Drive authorization failed (code $code). Please try again."
                )
            }
        }
        Log.e(TAG, "Google Drive authorization failed (${error.javaClass.simpleName})")
        return DriveAuthResult(
            errorCode = "drive/unknown-error",
            errorMessage = "Unable to connect to Google Drive. Please try again."
        )
    }

    private fun generateNonce(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    companion object {
        private const val TAG = "DocsMindGoogleAuth"
        private const val GOOGLE_ACCOUNT_TYPE = "com.google"

        const val SCOPE_DRIVE_READONLY = "https://www.googleapis.com/auth/drive.readonly"
        const val SCOPE_DRIVE_FILE = "https://www.googleapis.com/auth/drive.file"

        private val DRIVE_SCOPES = listOf(
            Scope(SCOPE_DRIVE_READONLY),
            Scope(SCOPE_DRIVE_FILE)
        )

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
                Log.w(TAG, "Custom Tabs unavailable, falling back to system browser")
                try {
                    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                        addCategory(Intent.CATEGORY_BROWSABLE)
                    }
                    context.startActivity(intent)
                } catch (inner: Exception) {
                    Log.e(TAG, "No browser available to open URL")
                }
            }
        }
    }
}
