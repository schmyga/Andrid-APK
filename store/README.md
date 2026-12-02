# Материалы для магазинов

| Магазин | Тексты | Графика | Файл | Инструкция |
|---|---|---|---|---|
| Google Play | `google-play/listing.md` (en-US, de-DE, ru-RU) | `google-play/icon-512x512.png`, `feature-graphic-1024x500.png`, `tv-banner-1280x720.png` | `app-release.aab` | `../docs/PUBLISHING.md` |
| RuStore | `rustore/listing.md` | `rustore/icon-512x512.png`, `cover-1240x600.png` | `app-release.apk` | `../docs/PUBLISHING.md` |
| Оба | политика конфиденциальности `privacy-policy.html` → разместить по адресу `https://iptv.androzon.de/privacy.html` | скриншоты — сделать с работающего приложения | — | — |

Пересобрать иконки и обложки из логотипа: `python3 tools/make_icons.py`
(логотип берётся из `app/src/main/assets/www/images/icon.png`).

Скриншоты (минимум):
1. экран ожидания с MAC/ID и QR-кодом;
2. список каналов с программой передач;
3. программа (EPG) с архивом;
4. видеотека — фильмы;
5. плеер с инфо-панелью (разрешение, дорожка);
6. круглое меню цветных кнопок (долгое OK).

Для Google Play ТВ: те же кадры в 1920×1080 с приставки.
