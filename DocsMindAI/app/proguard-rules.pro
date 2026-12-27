# Keep WebView JavaScript interface entry points
-keepclassmembers class ai.docsmind.app.** {
    @android.webkit.JavascriptInterface <methods>;
}

# Keep AndroidX Credential Manager / Google ID classes
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }

# Keep Google Play Services Identity AuthorizationClient (Drive OAuth)
-keep class com.google.android.gms.auth.api.identity.** { *; }
-keep class com.google.android.gms.common.api.Scope { *; }

# Keep BuildConfig
-keep class ai.docsmind.app.BuildConfig { *; }
