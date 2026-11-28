plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val build = (System.getenv("BUILD") ?: "1").toInt()
val dlKey = System.getenv("DL_KEY") ?: ""
val ksPass = System.getenv("KEYSTORE_PASSWORD")

android {
    lint { checkReleaseBuilds = false; abortOnError = false }
    namespace = "app.misyi.manager"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.misyi.manager"
        minSdk = 26
        targetSdk = 35
        versionCode = 1000 + build
        versionName = "1.0.$build"
        buildConfigField("String", "DL_KEY", "\"$dlKey\"")
    }
    signingConfigs {
        create("misyi") {
            storeFile = file("../../tool/hulhup.p12")
            storePassword = ksPass
            keyAlias = "hulhup"
            keyPassword = ksPass
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (!ksPass.isNullOrEmpty()) signingConfigs.getByName("misyi") else signingConfigs.getByName("debug")
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
}
