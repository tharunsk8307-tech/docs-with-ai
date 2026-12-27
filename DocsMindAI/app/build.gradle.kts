plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val docsMindWebUrl: String = (project.findProperty("DOCS_MIND_WEB_URL") as String?)
    ?: "https://docsmind.ai.studio"
val docsMindAllowedHosts: String = (project.findProperty("DOCS_MIND_ALLOWED_HOSTS") as String?)
    ?: "docsmind.ai.studio"
val docsMindGoogleWebClientId: String = (project.findProperty("DOCS_MIND_GOOGLE_WEB_CLIENT_ID") as String?)
    ?: ""

android {
    namespace = "ai.docsmind.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "ai.docsmind.app"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "APP_URL", "\"$docsMindWebUrl\"")
        buildConfigField("String", "ALLOWED_HOSTS", "\"$docsMindAllowedHosts\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"$docsMindGoogleWebClientId\"")

        vectorDrawables {
            useSupportLibrary = true
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.constraintlayout:constraintlayout:2.2.0")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.browser:browser:1.8.0")

    // Native Google Sign-In via AndroidX Credential Manager (no insecure WebView OAuth)
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

    // Native Google Drive OAuth Authorization via Play Services AuthorizationClient
    implementation("com.google.android.gms:play-services-auth:21.4.0")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
