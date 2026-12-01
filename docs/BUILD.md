# Сборка AndrozonTV для Android

Что понадобится: **JDK 17** и **Android SDK** (platform 35, build-tools). Проще всего —
Android Studio (Koala 2024.1 или новее: File → Open → корень репозитория).
Для командной строки — Gradle wrapper (`gradlew`), он сам скачает Gradle 8.9;
SDK кладётся в `ANDROID_HOME` (Android Studio → SDK Manager, или `sdkmanager "platforms;android-35" "build-tools;35.0.0"`).

## Варианты сборки

```bash
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk      — для теста (id de.androzon.tv.debug)
./gradlew assembleRelease      # app/build/outputs/apk/release/app-release.apk    — RuStore / прямая установка
./gradlew bundleRelease        # app/build/outputs/bundle/release/app-release.aab  — Google Play
```

Версия берётся из `AZ_VERSION_NAME` (по умолчанию `1.5.26`, одна нумерация с Tizen-виджетом):
`versionCode = major*10000 + minor*100 + patch` (1.5.26 → 10526).

```bash
./gradlew assembleRelease -PAZ_VERSION_NAME=1.5.24
```

## Подпись релиза

Release-сборка подписывается ключом из переменных окружения:

| Переменная               | Что это                                                  |
|--------------------------|----------------------------------------------------------|
| `AZ_KEYSTORE_PATH`       | путь к файлу ключей (`.p12` или `.jks`)                   |
| `AZ_KEYSTORE_TYPE`       | `pkcs12` (по умолчанию) или `jks`                         |
| `AZ_KEYSTORE_PASSWORD`   | пароль хранилища                                          |
| `AZ_KEYSTORE_ALIAS`      | псевдоним ключа                                           |
| `AZ_KEYSTORE_KEY_PASSWORD` | пароль ключа (если не задан — пароль хранилища)         |

Если переменных нет, релиз подписывается debug-ключом (локально) или публичным тестовым
ключом `keystore/androzon-test.p12` (в CI — чтобы подпись и ID устройства не менялись от сборки
к сборке, см. `keystore/README.md`) — **такой файл нельзя публиковать**
(в Google Play и RuStore принимается только файл, подписанный вашим ключом; обновления
должны быть подписаны тем же ключом, что и первая версия).

### Создать ключ (один раз, навсегда)

```bash
pip install cryptography
python3 tools/make_keystore.py androzon.p12 --alias androzon --password 'длинный-пароль'
```

или классическим `keytool` из JDK:

```bash
keytool -genkeypair -v -keystore androzon.p12 -storetype PKCS12 -alias androzon \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Androzon, O=Androzon, C=DE" -storepass 'длинный-пароль' -keypass 'длинный-пароль'
```

> **Сохраните файл и пароль в надёжном месте.** Без них нельзя выпустить обновление
> приложения. В репозиторий ключ не коммитится (`.gitignore`: `*.p12`, `*.jks`, `*.keystore`).

### Локальная сборка с подписью

```bash
export AZ_KEYSTORE_PATH=$HOME/keys/androzon.p12 AZ_KEYSTORE_TYPE=pkcs12
export AZ_KEYSTORE_PASSWORD='...' AZ_KEYSTORE_ALIAS=androzon AZ_KEYSTORE_KEY_PASSWORD='...'
./gradlew bundleRelease assembleRelease
```

Или в Android Studio: создайте `keystore.properties` рядом с `app/build.gradle.kts`
не требуется — достаточно задать переменные в Run/Debug Configuration → Environment variables.

### Сборка на GitHub (без Android Studio на компьютере)

Workflow `.github/workflows/build.yml` собирает debug-APK, release-APK и release-AAB
на каждый push. Готовые файлы — во вкладке **Actions → последний запуск → Artifacts**
(`AndrozonTV-android`). Чтобы релиз был подписан вашим ключом, добавьте секреты
репозитория (Settings → Secrets and variables → Actions):

```bash
base64 -w0 androzon.p12        # → AZ_KEYSTORE_B64
# AZ_KEYSTORE_TYPE=pkcs12, AZ_KEYSTORE_PASSWORD=..., AZ_KEYSTORE_ALIAS=androzon, AZ_KEYSTORE_KEY_PASSWORD=...
```

## Веб-слой

Интерфейс (`app/src/main/assets/www/`) — это веб-слой Tizen-виджета из
<https://github.com/schmyga/samsung> плюс два Android-файла (`js/android.js`,
`css/android.css`). Когда виджет обновляется:

```bash
git clone https://github.com/schmyga/samsung.git ../samsung
python3 tools/sync_web.py ../samsung      # скопирует css/js/images/index.html и наложит Android-правки
```

Скрипт не трогает `js/android.js` и `css/android.css`; если в виджете изменились строки,
которые он правит в `index.html`/`ui.js`, он сообщит об ошибке — тогда поправьте вручную.

## Проверка APK

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb logcat | grep -E "AndrozonTV|AndrozonPlayer|chromium"   # логи приложения, плеера и WebView
```

В debug-сборке включена отладка WebView: `chrome://inspect` в Chrome на компьютере
при подключённом по USB устройстве — там видны консоль JS и сетевые запросы.

## FFmpeg-декодеры

Модуль `:ffmpeg` (см. `ffmpeg/README.md`) добавляет программные аудиодекодеры для форматов,
которых нет в Android: MP2, AC3/E-AC3, DTS, TrueHD, FLAC/ALAC, Opus/Vorbis, AMR, PCM.
Он подключается **только если** собран FFmpeg (`ffmpeg/src/main/jni/ffmpeg/android-libs/arm64-v8a/libavcodec.a`),
поэтому обычная сборка без NDK проходит без него. В CI FFmpeg n6.0 клонируется и собирается
автоматически (шаг «FFmpeg-декодеры», результат кэшируется); если шаг не удался — APK собирается
без этих декодеров, с предупреждением `::warning title=ffmpeg::` в аннотациях сборки.

