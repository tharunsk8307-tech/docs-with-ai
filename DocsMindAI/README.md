# DocsMind AI — Android APK Project

Native Android wrapper (`ai.docsmind.app`) built with **Kotlin**, **AndroidX**, **Material Design 3**, **SplashScreen**, **WebView**, and **AndroidX Credential Manager** for Google Sign-In.

## 1. Website Compatibility Summary

- **Frontend URL**: Configured in `gradle.properties` (`DOCS_MIND_WEB_URL=https://docsmind.ai.studio`). Note: add your live Cloud Run URL as `DOCS_MIND_WEB_URL` before building if your custom domain is not yet pointed there.
- **Routes preserved**: `/login`, `/register`, `/dashboard`, `/documents`, `/documents/:id`, `/chat`, `/chat/:id`, `/ai-tutor`, `/quiz-generator`, `/comparison`, `/voice-chat`, `/notes`, `/flashcards`, `/mindmap`, `/collaboration`, `/analytics`, `/notifications`, `/about-me`, `/settings`, `/admin`.
- **Backend APIs preserved**: `/api/health`, `/api/documents/extract`, `/api/ai/ocr`, `/api/ai/chat/stream`, `/api/rag/search`, `/api/ai/summarize`, `/api/ai/tutor`, `/api/ai/quiz`, `/api/ai/flashcards`, `/api/ai/mindmap`, `/api/ai/compare`, `/api/ai/translate`, `/api/ai/tts`, `/api/ai/transcribe`.
- **Android-specific fixes applied**:
  - **Google Sign-In**: Google blocks OAuth inside embedded WebViews. `GoogleAuthManager.kt` uses AndroidX Credential Manager (Play Services) to get a verified Google ID token and passes it to Firebase Auth's `signInWithCredential`. External OAuth URLs open in Chrome Custom Tabs.
  - **Document & image uploads**: `FileUploadManager.kt` maps `.pdf`, `.doc`, `.docx`, `.xls`, `.xlsx`, `.csv`, `.txt`, `.md`, `.html`, `.png`, `.jpg`, `.jpeg`, `.webp` to MIME types and supports multi-select and camera capture via `FileProvider`.
  - **File exports & downloads**: `DownloadManager.kt` handles HTTPS downloads via the system `DownloadManager` and text/JSON/CSV/Markdown exports via `MediaStore` (`Downloads` folder) on Android 10+.
  - **Voice & camera permissions**: `WebChromeHandler.kt` requests runtime `RECORD_AUDIO` and `CAMERA` permissions and only grants them to trusted origins.
  - **Printing**: `window.print()` is bridged to Android's `PrintManager`.
  - **SSL & blank screen protection**: `onReceivedSslError` strictly calls `handler.cancel()` (never bypassed). Native splash screen, connectivity monitoring, load timeout, and `onRenderProcessGone` crash recovery prevent white screens.
  - **Session persistence**: `CookieManager.flush()` persists cookies on page load, auth completion, pause, and stop.

## 2. Google OAuth Configuration (Firebase Console & Google Cloud)

1. Generate your debug & release certificate fingerprints in Android Studio Terminal:
   ```bash
   ./gradlew signingReport
   ```
   Copy the **SHA-1** and **SHA-256** fingerprints for `debug` (and later for your release keystore).
2. In **Firebase Console** → Project `zinc-cipher-4smzh` → **Project Settings** → **Your apps** → **Add Android app**:
   - Package name (release): `ai.docsmind.app`
   - Package name (debug): `ai.docsmind.app.debug`
   - Paste both **SHA-1** and **SHA-256** fingerprints.
3. Verify `DOCS_MIND_GOOGLE_WEB_CLIENT_ID` in `gradle.properties` matches the **Web client ID** (OAuth 2.0 Web Client, currently `260157544299-gjvqnn2qu9ov2m6vbemd7o8rep3btqt2.apps.googleusercontent.com`) — **never** embed a client secret inside the APK.
4. In **Firebase Console** → **Authentication** → **Settings** → **Authorized domains**, ensure `docsmind.ai.studio` (and any Cloud Run hostname you test with) is listed.
5. In **Google Cloud Console** → **APIs & Services** → **Credentials** → your Web OAuth Client:
   - Authorized redirect URIs include `https://zinc-cipher-4smzh.firebaseapp.com/__/auth/handler`.

## 3. Open, Run & Build in Android Studio

1. Open the `DocsMindAI/` folder in Android Studio (Koala / Ladybug or newer).
2. Wait for **Gradle Sync** to complete (JDK 17, Android SDK 35).
3. Update `DOCS_MIND_WEB_URL` in `gradle.properties` if testing against your live Cloud Run URL instead of `https://docsmind.ai.studio`.
4. Enable **Developer Options** and **USB Debugging** on your Android phone, connect via USB, and click **Run ▶**.
5. Test: Google Sign-In, PDF/DOCX/image upload, AI chat streaming, voice/TTS, document summarization, quiz/flashcards, file export to `Downloads`, back button navigation, airplane mode offline recovery, and force-close/relaunch session persistence.

## 4. Debugging with Logcat

Filter Logcat by:
```
package:ai.docsmind.app tag:DocsMind
```
Tags included:
- `DocsMindWebView` — URL loads, HTTP errors, SSL failures, renderer crashes
- `DocsMindWebChrome` — JavaScript console errors (`JS ERROR:`), warnings, camera/mic permissions
- `DocsMindGoogleAuth` — Credential Manager token flow and Custom Tabs redirects
- `DocsMindFileUpload` — document chooser results
- `DocsMindDownloads` — `MediaStore` and system `DownloadManager` saves
- `DocsMindNetwork` — connectivity changes

You can also inspect live WebView console/network traffic in **Chrome** on desktop at `chrome://inspect` when running a `debug` build.

## 5. Generate Signed Release APK & Play Store AAB

1. In Android Studio: **Build → Generate Signed App Bundle / APK…**
2. Choose **Android App Bundle (.aab)** for Google Play Store or **APK** for direct installation.
3. Create or select your release `.jks` keystore (keep it backed up privately — never commit it to git).
4. Add the release keystore's **SHA-1** and **SHA-256** fingerprints (and Play App Signing SHA-1/SHA-256 if using Play Store) to Firebase Console so Google Sign-In works in release builds.
5. Select the `release` build variant and click **Create**.
   - Signed APK output: `app/release/app-release.apk`
   - Signed AAB output: `app/release/app-release.aab`
