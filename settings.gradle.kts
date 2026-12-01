pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "AndrozonTV"
include(":app")

// FFmpeg-декодеры (MP2, AC3/E-AC3, DTS, TrueHD, FLAC, ALAC, Opus, Vorbis, AMR, PCM) —
// модуль подключается, только если подготовлен исходник FFmpeg (ffmpeg/src/main/jni/ffmpeg:
// checkout n6.0 + статические библиотеки из build_ffmpeg.sh), иначе сборка идёт без него.
// См. ffmpeg/README.md.
if (file("ffmpeg/src/main/jni/ffmpeg/android-libs/arm64-v8a/libavcodec.a").exists()) {
    include(":ffmpeg")
}
