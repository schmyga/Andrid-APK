plugins {
    id("com.android.library")
}

/* FFmpeg-декодеры для ExoPlayer (модуль androidx.media3.decoder.ffmpeg из Media3 1.5.1,
   Java-источники и JNI — без изменений, см. ffmpeg/README.md).
   Модуль включается в сборку только если подготовлен исходник FFmpeg
   (ffmpeg/src/main/jni/ffmpeg — checkout n6.0, libs собирает build_ffmpeg.sh),
   иначе settings.gradle.kts его не подключает. */
android {
    namespace = "androidx.media3.decoder.ffmpeg"
    compileSdk = 35

    defaultConfig {
        minSdk = 21
        // только ARM: телефоны и приставки; x86 — эмуляторы, для них FFmpeg не собираем
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
        consumerProguardFiles("consumer-rules.pro")
    }

    if (file("src/main/jni/ffmpeg").exists()) {
        externalNativeBuild {
            cmake {
                path = file("src/main/jni/CMakeLists.txt")
                version = "3.22.1"
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.media3:media3-decoder:1.5.1")
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    // androidx.annotation у media3-common — runtime-зависимость (1.6.0), на compile-classpath
    // его нет; объявляем ту же версию, иначе compile- и runtime-classpath расходятся
    // (consistent resolution между конфигурациями модуля)
    compileOnly("androidx.annotation:annotation:1.6.0")
    compileOnly("org.checkerframework:checker-qual:3.13.0")
}
