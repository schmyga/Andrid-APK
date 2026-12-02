# AndrozonTV для Android — телефон и ТВ-приставка

Android-версия Tizen-виджета [AndrozonTV](https://github.com/schmyga/samsung)
(там же — портал `iptv.androzon.de` на PHP). Интерфейс, логика и поведение —
**один в один** с телевизионной версией: те же HTML/CSS/JS, тот же портал по
MAC/ID, те же Xtream / M3U / Media24, EPG, архив, видеотека, три языка.
Отличия — только то, что требует платформа: нативный плеер, MAC/ID, пульт.

| | Tizen-виджет | Android (этот репозиторий) |
|---|---|---|
| Плеер | AVPlay | **Media3 / ExoPlayer** (нативный): HLS, DASH, MPEG-TS, MP4/MKV/AVI/MOV/WebM, RTSP/RTMP, аппаратные кодеки устройства (H.264, HEVC, VP9, AV1…) + программные **FFmpeg** (звук: MP2, AC3/E-AC3, DTS, TrueHD, FLAC…; видео H.264/HEVC — запасные), 1080p/4K, 24–60 кадров/с, несколько аудиодорожек, формат кадра; в панели видно формат звука и декодер; **сторож звука** — если через 5 с звук не пошёл, поток перечитывается с другим декодером (FFmpeg ↔ MediaCodec) |
| Адрес устройства | `webapis.network.getMac` / DUID | **MAC Ethernet** (`eth0`) → иначе постоянный **ID** устройства; оба показаны на экране ожидания |
| Цветные кнопки пульта | на пульте | на пульте, если есть; иначе **долгое OK / долгое касание экрана → круглое меню** (красная сверху, зелёная справа, жёлтая снизу, синяя слева) |
| Управление | пульт | пульт (DPAD, OK, цветные, медиа) **и** касания на телефоне |
| Обновления | WGT вручную | Google Play / RuStore + подсказка с портала |

## Как это устроено

```
┌─────────────────────────────── MainActivity (Kotlin) ───────────────────────────────┐
│  WebView  ← интерфейс AndrozonTV (assets/www: html/css/js виджета + js/android.js)   │
│    │  window.AndrozonNative (JavascriptInterface)                                   │
│  PlayerView (Media3 SurfaceView)  ← видео под прозрачным веб-слоем, как AVPlay      │
│    │                                                                              │
│  NativePlayer  ExoPlayer + HLS/DASH/RTSP/RTMP/TS/MP4… ─ события ─▶ __azPlayerEvent  │
│    └ запасные декодеры ffmpeg/ (звук MP2/AC3/DTS/TrueHD/FLAC…, видео H.264/HEVC) — ffmpeg/ │
│  AndroidBridge плеер · MAC/ID · exit · openUrl · keepScreenOn                       │
│  DeviceAddress MAC eth0 → NetworkInterface → /sys → Wi-Fi (≤5); ID → ANDROID_ID     │
│  KeyCodes      KEYCODE_PROG_RED … → Tizen 403/404/405/406 …                         │
└────────────────────────────────────────────────────────────────────────────────────┘
```

`js/android.js` подменяет `webapis.avplay`, `webapis.network`, `webapis.productinfo`
и `tizen.application` мостом в Kotlin, поэтому `js/player.js`, `js/app.js`, `js/ui.js`
работают без изменений — включая восстановление эфира, варианты `tracks-v1aN`,
переключение дорожек, формат кадра, опрос портала, паузу/блокировку.

Доступ к любым источникам (портал, M3U/Xtream провайдеров, XMLTV, постеры) в Tizen даёт
`<access origin="*" subdomains="true"/>` из config.xml; здесь его заменяет
`setAllowUniversalAccessFromFileURLs(true)` — иначе WebView шлёт CORS-preflight
(из-за своего заголовка `X-Requested-With`), а серверы провайдеров OPTIONS не понимают.

## Структура

```
app/src/main/
  AndroidManifest.xml      телефон + Android TV (LEANBACK), INTERNET, cleartext для http-потоков
  java/de/androzon/tv/
    MainActivity.kt        WebView + PlayerView, клавиши пульта, долгое OK, BACK, касания
    NativePlayer.kt        ExoPlayer с интерфейсом AVPlay (open/prepare/play/pause/seek/треки/размер кадра)
    AzMediaSourceFactory.java  HLS без chunkless-подготовки (звук из .ts даже без CODECS аудио в m3u8)
    AzHlsExtractorFactory.java MPEG-TS в HLS без сброса AAC (FLAG_IGNORE_AAC_STREAM)
    AndroidBridge.kt       @JavascriptInterface-мост (window.AndrozonNative)
    DeviceAddress.kt       MAC Ethernet / ID устройства, слежение за сетью
    KeyCodes.kt            таблица клавиш Android → Tizen
  res/                     тема, иконки (адаптивная + классические), баннер Android TV, строки ru/de/en
  assets/www/              веб-слой виджета (css/ js/ images/ index.html) + js/android.js + css/android.css
tools/
  sync_web.py              скопировать веб-слой из репозитория Tizen и наложить Android-правки
  make_icons.py            иконки/баннеры/обложки магазинов из images/icon.png
  make_keystore.py         ключ подписи (PKCS12) без Java
  smoke/                   дымовой тест веб-слоя в jsdom (мост, MAC/ID, плеер, круглое меню)
ffmpeg/                   модуль FFmpeg-декодеров (Media3 decoder_ffmpeg + сборка FFmpeg в CI)
keystore/                 тестовый ключ подписи для CI без секретов (не для магазинов)
docs/
  BUILD.md                 сборка (Android Studio, CLI, GitHub Actions) и подпись
  PUBLISHING.md            Google Play и RuStore по шагам, Data safety, возрастной рейтинг
  MAC-AND-ID.md            как получается MAC/ID и как выглядит привязка
  REMOTE-AND-KEYS.md       пульт, телефон, круглое меню, таблица клавиш
store/
  google-play/  rustore/   тексты карточек (en/de/ru), иконки, обложки
  privacy-policy.html     политика конфиденциальности (ru/de/en) — разместить на портале
.github/workflows/build.yml   сборка debug/release APK + release AAB на каждый push
```

## Проверка без устройства

Веб-слой можно прогнать без APK и телефона — в jsdom с подделкой нативного моста
(этот же тест выполняется в CI перед сборкой):

```bash
cd tools/smoke && npm install && npm test
```

## Готовые APK

Готовые сборки — на странице **Releases** (https://github.com/schmyga/Andrid-APK/releases):
по тегу `v*` CI собирает APK/AAB и создаёт релиз с файлами. Для установки на телефон
и приставку нужен `app-release.apk` (пока не заданы секреты `AZ_KEYSTORE_*` — подписан
debug-ключом, только для теста).

## Сборка

Нужны JDK 17 и Android SDK 35 (Android Studio — достаточно открыть папку).

```bash
./gradlew assembleDebug        # тестовый APK
./gradlew assembleRelease      # APK для RuStore (подпись — docs/BUILD.md)
./gradlew bundleRelease        # AAB для Google Play
```

Без Android Studio — вкладка **Actions** этого репозитория: на каждый push
собираются APK и AAB, файлы в Artifacts. Релизная подпись берётся из секретов
`AZ_KEYSTORE_*` (docs/BUILD.md).

## Привязка устройства (MAC / ID)

При первом запуске приложение показывает адрес устройства и просит передать его
провайдеру; провайдер вносит адрес на портале, и в течение 10–20 секунд устройство
получает плейлисты. Больше ничего вводить не нужно — адрес хранится в приложении.

* **ТВ-приставка по кабелю** — реальный MAC Ethernet (`eth0`), тот самый, что видит роутер.
* **Телефон / Wi-Fi** — Android 6+ не отдаёт Wi-Fi MAC приложениям, поэтому показывается
  постоянный **ID устройства** (`ID-…`, создаётся один раз и переживает переустановку).
* Портал принимает и MAC, и ID и находит устройство по любому из них; на экране
  ожидания показаны оба. Подробно: `docs/MAC-AND-ID.md`.

## Пульт и телефон

* **OK** — выбрать / список каналов поверх эфира; **длинное OK** — круглое меню цветных кнопок.
* На телефоне (интерфейс рассчитан на пульт, поэтому жесты повторяют его кнопки):
  * **касание** строки канала / плитки фильма / программы в EPG — выбрать (переход к
    элементу стрелками + OK), касание категории слева — перейти в неё;
  * **список листается пальцем** как обычный (фокус идёт за прокруткой, у края списка
    свайп листает на следующую страницу); в сетке фильмов свайп влево/вправо —
    фокус по плиткам; во время просмотра свайп вверх/вниз переключает канал;
  * касание во время просмотра (видео без списка) = OK — список каналов,
    **долгое касание** — круглое меню цветных кнопок, BACK-жест — назад (двойное — выход);
  * **свайп вправо** — всегда стрелка «▶», **влево** — «◀», **вниз** — «▼», **вверх** — «▲»
    (там, где список не прокручивается пальцем: программа, сезоны, настройки; в эфире
    свайп вправо — программа канала / архив, как PLAY на пульте);
  * **касание карточки «канал · что идёт»** — большой логотип справа в списке каналов
    или карточка в панели плеера — программа канала / архив;
    в фильме, серии и архиве свайп влево/вправо — перемотка ±30 с (кнопки **−30 / +30**
    под полосой повтора), а **полоса перемотки активная**: ведёшь пальцем — полоса
    идёт за пальцем и показывает время, отпустил — перемотка;
  * вкладки «ТВ / Фильмы / Сериалы», кнопки карточки, экранная клавиатура поиска,
    кнопки настроек и языка нажимаются напрямую.
* Цветные кнопки, INFO, MENU, PLAY/PAUSE, FF/RW, CH+/− с пульта работают как на Tizen.
  Полная таблица — `docs/REMOTE-AND-KEYS.md`.

## Магазины

`docs/PUBLISHING.md` — Google Play (AAB, Data safety, возрастной рейтинг, тексты
en/de/ru, графика) и RuStore (APK, карточка, иконка без прозрачности). Политика
конфиденциальности — `store/privacy-policy.html`.

## Синхронизация с Tizen-виджетом

Веб-слой общий. Когда виджет обновляется:

```bash
git clone https://github.com/schmyga/samsung.git ../samsung
python3 tools/sync_web.py ../samsung
```

Android-специфичное — только `js/android.js` и `css/android.css` (скрипт их не трогает).

## Лицензия

Проприетарная, как у виджета — `LICENSE.md` (RU + EN). Контент предоставляет
провайдер пользователя; приложение не содержит ни каналов, ни ссылок, ни настроек.
