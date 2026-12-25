# Keep WebView JavaScript interface entry points
-keepclassmembers class ai.docsmind.app.** {
    @android.webkit.JavascriptInterface <methods>;
}

# Keep AndroidX Credential Manager / Google ID classes
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }

# Keep BuildConfig
-keep class ai.docsmind.app.BuildConfig { *; }
