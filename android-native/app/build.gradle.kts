plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Nomor build dari CI (github.run_number). versionCode besar supaya selalu di atas APK Flutter lama (versionCode 4).
val build = (System.getenv("BUILD") ?: "1").toInt()
val dlKey = System.getenv("DL_KEY") ?: ""
val certSha = (System.getenv("CERT_SHA256") ?: "").replace(":", "").lowercase() // sidik jari kunci resmi, diisi CI
val ksPass = System.getenv("KEYSTORE_PASSWORD")

android {
    lint { checkReleaseBuilds = false; abortOnError = false }
    namespace = "app.misyi.hulhup"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.misyi.hulhup" // sama dengan APK Flutter lama, supaya memperbarui di atasnya
        minSdk = 24
        targetSdk = 35
        versionCode = 100000 + build
        versionName = "2.0.$build"
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") } // HP saja; pustaka emulator (x86) membuat APK membengkak
        buildConfigField("String", "API_URL", "\"https://hulhup-api.vercel.app\"")
        buildConfigField("int", "BUILD", "$build")
        buildConfigField("String", "DL_KEY", "\"$dlKey\"")
        buildConfigField("String", "CERT_SHA256", "\"$certSha\"")
    }
    signingConfigs {
        create("hulhup") {
            // Kunci yang sama dengan APK Flutter (tool/hulhup.p12), kata sandi dari GitHub Secret KEYSTORE_PASSWORD.
            storeFile = file("../../tool/hulhup.p12")
            storePassword = ksPass
            keyAlias = "hulhup"
            keyPassword = ksPass
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true // hanya mengacak nama (lihat proguard-rules.pro)
            isShrinkResources = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (!ksPass.isNullOrEmpty()) signingConfigs.getByName("hulhup") else signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        isCoreLibraryDesugaringEnabled = true
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-ui:1.5.1")
    implementation("androidx.media3:media3-transformer:1.5.1")
    implementation("androidx.media3:media3-effect:1.5.1")
    implementation("androidx.media3:media3-common:1.5.1")
    implementation("dev.ffmpegkit-maintained:ffmpeg-kit-full:8.1.7") // LGPL-3.0 (Opus & WebP); arm64-v8a & x86_64 saja
    implementation("androidx.exifinterface:exifinterface:1.3.7")
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.firebase:firebase-messaging:24.1.0")
    implementation("androidx.browser:browser:1.8.0")
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("io.getstream:stream-webrtc-android:1.3.10") // org.webrtc (Maven Central; BOM 1.3.10 terverifikasi, minSdk 21)
}
