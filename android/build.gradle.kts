plugins {
    id("com.android.application") version "8.12.0"
    id("org.jetbrains.kotlin.android") version "2.2.10"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.10"
}

android {
    namespace = "chat.cryp.app"
    compileSdk = 36
    defaultConfig {
        applicationId = "chat.cryp.app"
        manifestPlaceholders["appLabel"] = "CrypChat"
        minSdk = 26
        targetSdk = 36
        resValue("string","nfc_invitation","CrypChat invitation")
        versionCode = 2
        versionName = "1.0"
        testInstrumentationRunner = "chat.cryp.app.InteropRunner"
        ndk { abiFilters += "arm64-v8a" }
    }
    buildFeatures { compose = true }
    buildTypes {
        create("beta") {
            initWith(getByName("release"))
            applicationIdSuffix = ".beta.v1"
            manifestPlaceholders["appLabel"] = "CrypChat 1.0"
            isDebuggable = false
            // Local sideloads only. The debug signing identity is never exported.
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += "release"
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("privacy"))
    sourceSets["main"].jniLibs.srcDir(layout.buildDirectory.dir("native"))
}

dependencies {
    implementation("com.google.zxing:core:3.5.4")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.compose.material3:material3:1.4.0")
}

val stageCore by tasks.registering(Sync::class) {
    val library = file("../target/aarch64-linux-android/release/libcrypchat_core.so")
    inputs.file(library)
    doFirst { check(library.isFile) { "Run sh scripts/build.sh android first." } }
    from(library)
    into(layout.buildDirectory.dir("native/arm64-v8a"))
}
val stagePrivacy by tasks.registering(Sync::class) {
    from("../web/public/privacy.txt")
    into(layout.buildDirectory.dir("privacy"))
}
tasks.named("preBuild").configure { dependsOn(stageCore, stagePrivacy) }
