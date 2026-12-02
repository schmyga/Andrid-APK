#!/usr/bin/env python3
"""Синхронизация веб-слоя AndrozonTV из репозитория Tizen-виджета в Android-проект.

Веб-интерфейс (HTML/CSS/JS) один и тот же для Samsung Tizen и Android. Этот скрипт
копирует его из checkout'а https://github.com/schmyga/samsung в
app/src/main/assets/www/ и накладывает две Android-правки в index.html:
  • вместо $WEBAPIS/webapis/webapis.js подключается js/android.js (слой-адаптер);
  • после css/app.css подключается css/android.css (круглое меню цветных кнопок);
  • из <meta viewport> убирается initial-scale=1.0 — масштаб задаёт WebView
    (overview mode) и js/android.js (fitCentered), а не страница.
И две правки в js/ui.js (строки «MAC» в настройках): если MAC недоступен, там
показывается ID устройства, а не «недоступен».
Файлы js/android.js и css/android.css — только для Android, скрипт их не трогает.

    python3 tools/sync_web.py [/путь/к/samsung]      # по умолчанию ../samsung
"""
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DST = ROOT / "app" / "src" / "main" / "assets" / "www"
IMAGES = ["icon.png", "splash-logo.png", "qr-portal.png", "qr-whatsapp.png", "qr-mail.png", "qr-site.png"]
ANDROID_ONLY = {"js/android.js", "css/android.css"}


def main() -> int:
    src = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT.parent / "samsung"
    if not (src / "index.html").is_file() or not (src / "js" / "ui.js").is_file():
        print(f"не найден веб-слой виджета в {src} (ожидаю index.html и js/ui.js)", file=sys.stderr)
        return 2

    for sub in ("css", "js", "images"):
        (DST / sub).mkdir(parents=True, exist_ok=True)

    copied = 0
    for f in sorted((src / "js").glob("*.js")):
        if ("js/" + f.name) in ANDROID_ONLY:
            continue
        shutil.copy2(f, DST / "js" / f.name)
        copied += 1
    for f in sorted((src / "css").glob("*.css")):
        shutil.copy2(f, DST / "css" / f.name)
        copied += 1
    for name in IMAGES:
        f = src / "images" / name
        if f.is_file():
            shutil.copy2(f, DST / "images" / name)
            copied += 1

    html = (src / "index.html").read_text(encoding="utf-8")
    html, n1 = re.subn(
        r'<script src="\$WEBAPIS/webapis/webapis\.js"></script>',
        '<script src="js/android.js"></script>', html)
    html, n2 = re.subn(
        r'<link rel="stylesheet" href="css/app\.css">',
        '<link rel="stylesheet" href="css/app.css">\n<link rel="stylesheet" href="css/android.css">', html)
    html, n3 = re.subn(
        r'<meta name="viewport" content="width=1920, initial-scale=1\.0, user-scalable=no">',
        '<meta name="viewport" content="width=1920, user-scalable=no">', html)
    if n1 != 1 or n2 != 1:
        print("index.html виджета изменился: не нашёл строку webapis.js или css/app.css — правь вручную", file=sys.stderr)
        return 3
    if n3 != 1:
        print("ВНИМАНИЕ: не нашёл <meta viewport> в index.html — проверь initial-scale вручную", file=sys.stderr)
    (DST / "index.html").write_text(html, encoding="utf-8")
    copied += 1

    # js/ui.js: в «Настройках» показывать ID, когда MAC недоступен
    ui_path = DST / "js" / "ui.js"
    ui = ui_path.read_text(encoding="utf-8")
    ui, n4 = re.subn(
        r"v: \(S\.macKind === 'mac' && S\.mac\) \? S\.mac : T\('wait\.macUnavailable'\)",
        "v: S.mac || T('wait.macUnavailable')", ui)
    ui, n5 = re.subn(
        r"k: T\('settings\.mac'\),",
        "k: S.macKind === 'mac' ? T('settings.mac') : 'ID',", ui)
    if n4 != 1 or n5 != 1:
        print("ВНИМАНИЕ: не нашёл строки MAC в настройках js/ui.js — правь вручную", file=sys.stderr)
    ui_path.write_text(ui, encoding="utf-8")

    for rel in ANDROID_ONLY:
        if not (DST / rel).is_file():
            print(f"ВНИМАНИЕ: нет Android-файла {rel}", file=sys.stderr)

    print(f"OK: {copied} файлов из {src} → {DST.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
