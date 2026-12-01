# Модуль `:ffmpeg` — программные аудиодекодеры для ExoPlayer

Это модуль `androidx.media3.decoder.ffmpeg` из [Media3 1.5.1](https://github.com/androidx/media/tree/1.5.1/libraries/decoder_ffmpeg)
(Apache 2.0, заголовки в файлах сохранены): Java-рендерер `FfmpegAudioRenderer`,
JNI-мост `ffmpeg_jni.cc`, `CMakeLists.txt` и скрипт сборки FFmpeg `build_ffmpeg.sh`.
Google не публикует этот модуль в Maven — его нужно собирать вместе с FFmpeg через NDK,
что и делает CI (`.github/workflows/build.yml`).

## Зачем

Системных декодеров Android не хватает на типичные для IPTV форматы звука:

| Формат | Где встречается | Android (MediaCodec) | FFmpeg-модуль |
|---|---|---|---|
| MPEG-1/2 Audio Layer I/II (**MP2**) | немецкое кабельное ТВ, DVB-T/S потоки | как правило нет | ✅ (`mp3`) |
| AC-3 / E-AC-3 | фильмы, некоторые каналы | не на всех устройствах | ✅ (`ac3`, `eac3`) |
| DTS / DTS-HD | фильмы (MKK/MP4) | редко | ✅ (`dca`) |
| TrueHD / MLP | фильмы | нет | ✅ (`mlp truehd`) |
| FLAC / ALAC | музыка, фильмы | FLAC есть, ALAC не везде | ✅ |
| Opus / Vorbis | веб-радио, IPTV | есть | ✅ |
| AMR-NB/WB, PCM μ/A-law | редко | частично | ✅ |
| H.264 / HEVC (видео, программно) | приставки без рабочего аппаратного декодера | обычно есть | ✅ запасной (`h264`, `hevc`) |

Так же устроен Smart IPTV (siptv.app): Media3/ExoPlayer + `media3-decoder-ffmpeg` + RTSP + RTMP
(см. ветку `apk-analysis` с разбором его APK). MPEG-2 видео ExoPlayer играет только через
аппаратный декодер устройства (на приставках он обычно есть, на телефонах — редко).

Рендерер подключается как **запасной**: сначала ExoPlayer берёт системный декодер
(`EXTENSION_RENDERER_MODE_ON` + `enableDecoderFallback` в `NativePlayer.kt`), и только если его
нет или он не завёлся на потоке — FFmpeg.

## Как собирается

1. `ffmpeg/src/main/jni/ffmpeg` — checkout [FFmpeg n6.0](https://github.com/FFmpeg/FFmpeg) (не хранится в репозитории).
2. `build_ffmpeg.sh <путь к ffmpeg/src/main> <NDK> linux-x86_64 21 mp3 ac3 … h264 hevc` конфигурирует FFmpeg
   с `--disable-everything` и только нужными декодерами и собирает статические библиотеки
   `android-libs/<abi>/lib{avutil,swresample,avcodec}.a` для `armeabi-v7a` и `arm64-v8a`.
   Отличия от оригинала: x86/x86_64 не собираются (abiFilters модуля — только ARM) и добавлен
   `--disable-x86asm`, чтобы не требовать nasm.
3. `settings.gradle.kts` подключает модуль **только если** `android-libs/arm64-v8a/libavcodec.a`
   существует — без собранного FFmpeg приложение строится как обычно, просто без этих декодеров.
4. CMake (из Android SDK, 3.22.1) линкует `libffmpegJNI.so` для каждого ABI.

В CI исходники и библиотеки кэшируются (`actions/cache`, ключ — хэш `build_ffmpeg.sh` и `CMakeLists.txt`),
полная сборка FFmpeg происходит один раз (~5–8 минут), дальше шаг занимает секунды.

## Локально

```bash
git clone --depth 1 --branch n6.0 https://github.com/FFmpeg/FFmpeg.git ffmpeg/src/main/jni/ffmpeg
bash ffmpeg/src/main/jni/build_ffmpeg.sh "$PWD/ffmpeg/src/main" "$ANDROID_HOME/ndk/27.0.12077973" linux-x86_64 21 \
  mp3 ac3 eac3 dca mlp truehd flac alac opus vorbis amrnb amrwb pcm_mulaw pcm_alac aac h264 hevc
./gradlew assembleRelease
```

Нужны Android SDK с NDK и `cmake;3.22.1`.

## Лицензии

Код модуля — Apache 2.0 (как и весь Media3). FFmpeg собирается без `--enable-gpl`
(LGPL 2.1+); декодеры AC-3/DTS/TrueHD в FFmpeg — LGPL. При публикации в магазинах это стоит
указать в списке open-source лицензий приложения.
