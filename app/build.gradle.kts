import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

/**
 * Версия приложения. Одна нумерация с Tizen-виджетом (js/config.js → ANDROZON.version),
 * чтобы портал (update.php) корректно сравнивал версии обеих платформ.
 * versionCode = major*10000 + minor*100 + patch  (1.5.28 → 10528).
 */
val appVersionName: String = (project.findProperty("AZ_VERSION_NAME") as String?) ?: "1.5.28"
val appVersionCode: Int = run {
    val parts = appVersionName.split('.').map { it.trim().toIntOrNull() ?: 0 }
    val major = parts.getOrElse(0) { 1 }
    val minor = parts.getOrElse(1) { 0 }
    val patch = parts.getOrElse(2) { 0 }
    major * 10000 + minor * 100 + patch
}

android {
    namespace = "de.androzon.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "de.androzon.tv"
        minSdk = 21
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersionName
        // Код версии виден и в веб-слое (окно «Настройки» → «Сборка»)
        buildConfigField("String", "WEB_VERSION", "\"$appVersionName\"")
    }

    // Подпись релиза. Ключи берём из переменных окружения (локально или GitHub Secrets):
    //   AZ_KEYSTORE_PATH, AZ_KEYSTORE_TYPE (pkcs12|jks), AZ_KEYSTORE_PASSWORD,
    //   AZ_KEYSTORE_ALIAS, AZ_KEYSTORE_KEY_PASSWORD
    // Если переменных нет — релиз подписывается debug-ключом (годится для теста,
    // но НЕ для Google Play / RuStore). CI без секретов подставляет тестовый ключ
    // keystore/androzon-test.p12 (стабильная подпись между сборками). См. docs/BUILD.md.
    val storeKeystorePath = System.getenv("AZ_KEYSTORE_PATH")
    val hasStoreKey = !storeKeystorePath.isNullOrBlank() && file(storeKeystorePath).exists()
    if (hasStoreKey) {
        signingConfigs.create("store") {
            storeFile = file(storeKeystorePath)
            storePassword = System.getenv("AZ_KEYSTORE_PASSWORD") ?: ""
            keyAlias = System.getenv("AZ_KEYSTORE_ALIAS") ?: ""
            keyPassword = System.getenv("AZ_KEYSTORE_KEY_PASSWORD") ?: System.getenv("AZ_KEYSTORE_PASSWORD") ?: ""
            storeType = System.getenv("AZ_KEYSTORE_TYPE") ?: "pkcs12"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (hasStoreKey) signingConfigs.getByName("store") else signingConfigs.getByName("debug")
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }

    packaging {
        resources.excludes += setOf("META-INF/DEPENDENCIES", "META-INF/LICENSE*", "META-INF/NOTICE*", "META-INF/versions/*/OSGI-INF/MANIFEST.MF")
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.annotation)
    // FFmpeg-декодеры — если модуль :ffmpeg подключён (см. settings.gradle.kts, ffmpeg/README.md)
    if (findProject(":ffmpeg") != null) implementation(project(":ffmpeg"))

    implementation(libs.media3.exoplayer)
    implementation(libs.media3.exoplayer.hls)
    implementation(libs.media3.exoplayer.dash)
    // RTSP-потоки и RTMP-источник: DefaultMediaSourceFactory/DefaultDataSource подхватывают
    // их сами, модули просто должны быть в classpath (как у Smart IPTV)
    implementation(libs.media3.exoplayer.rtsp)
    implementation(libs.media3.datasource.rtmp)
    implementation(libs.media3.ui)
}
