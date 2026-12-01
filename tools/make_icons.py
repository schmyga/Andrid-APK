#!/usr/bin/env python3
"""Генерация иконок и графики магазина из логотипа AndrozonTV (images/icon.png).

    pip install pillow numpy          # один раз
    python3 tools/make_icons.py       # пересобрать всё

Что создаётся:
  app/src/main/res/mipmap-*/ic_launcher.png, ic_launcher_round.png   — классические иконки 48dp
  app/src/main/res/mipmap-*/ic_launcher_foreground.png                — адаптивная иконка: слово «AndrozonTV» 108dp
  app/src/main/res/drawable/ic_launcher_background.xml               — тёмный радиальный фон адаптивной иконки
  app/src/main/res/mipmap-anydpi-v26/ic_launcher*.xml                — adaptive-icon
  app/src/main/res/drawable-xhdpi/tv_banner.png                       — баннер Android TV 320×180
  store/google-play/icon-512x512.png, feature-graphic-1024x500.png, tv-banner-1280x720.png
  store/rustore/icon-512x512.png, cover-1240x600.png
"""
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
    import numpy as np
except ImportError:
    print("нужны pillow и numpy:  pip install pillow numpy", file=sys.stderr)
    sys.exit(2)

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "app" / "src" / "main" / "assets" / "www" / "images" / "icon.png"
RES = ROOT / "app" / "src" / "main" / "res"
STORE = ROOT / "store"

DARK_BG = (27, 25, 22, 255)
DARK_EDGE = (18, 16, 14, 255)
SILVER = (214, 203, 187)
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def px(dp: float, scale: float) -> int:
    return int(round(dp * scale))


def wordmark() -> Image.Image:
    """Вырезаем надпись «AndrozonTV» из иконки: альфа по яркости, фон убираем."""
    im = Image.open(SRC).convert("RGBA")
    a = np.asarray(im).astype(float)
    crop = a[185:310, 44:472]                     # область надписи
    lum = (crop[:, :, 0] * 299 + crop[:, :, 1] * 587 + crop[:, :, 2]) / 1000.0
    bg = 42.0
    alpha = np.clip((lum - bg) / (175.0 - bg), 0, 1)
    alpha = alpha * (crop[:, :, 3] / 255.0)
    # убираем тёмный фон из цвета (un-premultiply относительно bg)
    out = np.zeros_like(crop)
    for c in range(3):
        ch = crop[:, :, c]
        out[:, :, c] = np.where(alpha > 0.02, np.clip((ch - bg * (1 - alpha)) / np.maximum(alpha, 0.02), 0, 255), 0)
    out[:, :, 3] = alpha * 255
    img = Image.fromarray(out.astype("uint8"), "RGBA")
    bbox = img.getbbox()
    return img.crop(bbox) if bbox else img


def dark_background(size: tuple, edge=False) -> Image.Image:
    """Тёмный радиальный градиент, как на логотипе."""
    w, h = size
    y = np.linspace(0, 1, h)[:, None]
    x = np.linspace(0, 1, w)[None, :]
    cx, cy = 0.5, 0.42
    d = np.sqrt(((x - cx) * w / max(w, h)) ** 2 + ((y - cy) * h / max(w, h)) ** 2)
    t = np.clip(d / 0.72, 0, 1)[..., None]
    center = np.array([52, 48, 44], float)
    outer = np.array([DARK_EDGE[0], DARK_EDGE[1], DARK_EDGE[2]], float)
    rgb = center * (1 - t) + outer * t
    arr = np.concatenate([rgb, np.full((h, w, 1), 255.0)], axis=2).astype("uint8")
    return Image.fromarray(arr, "RGBA")


def legacy_icon(size: int, round_: bool) -> Image.Image:
    im = Image.open(SRC).convert("RGBA").resize((size, size), Image.LANCZOS)
    if round_:
        mask = Image.new("L", (size * 4, size * 4), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
        mask = mask.resize((size, size), Image.LANCZOS)
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(im, (0, 0), mask)
        return out
    return im


def adaptive_foreground(size: int, mark: Image.Image) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    target_w = px(64, size / 108.0)
    scale = target_w / mark.width
    m = mark.resize((target_w, int(mark.height * scale)), Image.LANCZOS)
    canvas.alpha_composite(m, ((size - m.width) // 2, (size - m.height) // 2))
    return canvas


def banner(size, mark: Image.Image, tagline: str, pad_ratio=0.08) -> Image.Image:
    w, h = size
    img = dark_background(size)
    mark_w = int(w * 0.56)
    scale = mark_w / mark.width
    m = mark.resize((mark_w, int(mark.height * scale)), Image.LANCZOS)
    x = (w - m.width) // 2
    y = h // 2 - m.height // 2 - (int(h * 0.06) if tagline else 0)
    img.alpha_composite(m, (x, y))
    if tagline:
        try:
            font = ImageFont.truetype(FONT_REG, int(h * 0.085))
        except OSError:
            font = ImageFont.load_default()
        d = ImageDraw.Draw(img)
        tw = d.textlength(tagline, font=font)
        d.text(((w - tw) / 2, y + m.height + int(h * 0.06)), tagline, font=font, fill=SILVER + (235,))
    # тонкая рамка, как на логотипе
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, w - 1, h - 1), outline=(90, 86, 80, 255), width=max(1, h // 180))
    return img


def main() -> int:
    if not SRC.is_file():
        print(f"нет {SRC} — сначала python3 tools/sync_web.py", file=sys.stderr)
        return 2
    mark = wordmark()

    for name, scale in DENSITIES.items():
        folder = RES / f"mipmap-{name}"
        folder.mkdir(parents=True, exist_ok=True)
        legacy_icon(px(48, scale), False).save(folder / "ic_launcher.png")
        legacy_icon(px(48, scale), True).save(folder / "ic_launcher_round.png")
        adaptive_foreground(px(108, scale), mark).save(folder / "ic_launcher_foreground.png")

    (RES / "drawable").mkdir(parents=True, exist_ok=True)
    (RES / "drawable" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n'
        '    <gradient android:type="radialGradient" android:centerX="0.5" android:centerY="0.42"\n'
        '        android:gradientRadius="70%p" android:startColor="#FF34302C" android:endColor="#FF12100E" />\n'
        '</shape>\n', encoding="utf-8")

    anydpi = RES / "mipmap-anydpi-v26"
    anydpi.mkdir(parents=True, exist_ok=True)
    for fn in ("ic_launcher.xml", "ic_launcher_round.xml"):
        (anydpi / fn).write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
            '    <background android:drawable="@drawable/ic_launcher_background" />\n'
            '    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n'
            '</adaptive-icon>\n', encoding="utf-8")

    tvdir = RES / "drawable-xhdpi"
    tvdir.mkdir(parents=True, exist_ok=True)
    banner((320, 180), mark, "").convert("RGB").save(tvdir / "tv_banner.png")

    gp = STORE / "google-play"
    ru = STORE / "rustore"
    gp.mkdir(parents=True, exist_ok=True)
    ru.mkdir(parents=True, exist_ok=True)
    icon512 = Image.open(SRC).convert("RGBA").resize((512, 512), Image.LANCZOS)
    flat = dark_background((512, 512))
    flat.alpha_composite(icon512)
    flat.convert("RGB").save(gp / "icon-512x512.png")
    flat.convert("RGB").save(ru / "icon-512x512.png")
    banner((1024, 500), mark, "Live TV  ·  Archive  ·  Video library").convert("RGB").save(gp / "feature-graphic-1024x500.png")
    banner((1280, 720), mark, "Live TV  ·  Archive  ·  Video library").convert("RGB").save(gp / "tv-banner-1280x720.png")
    banner((1240, 600), mark, "Live TV  ·  Archive  ·  Video library").convert("RGB").save(ru / "cover-1240x600.png")
    print("OK: иконки и графика магазинов собраны")
    return 0


if __name__ == "__main__":
    sys.exit(main())
