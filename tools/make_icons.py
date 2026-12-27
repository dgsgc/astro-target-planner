"""Draws every Target Planner icon: iPhone, iPad and Mac, Android, Windows and the web page's.

    python3 tools/make_icons.py          (needs Pillow; run it only when the icon changes: the results are committed)

One symbol everywhere, the suite's (dgsgc.github.io design/README.md): two overlapping frames on a 32-unit
grid, in the planner's teal on a #171b21 tile, with the grid over 70 % of the tile so it's the same size as the
other tools' symbols. The page's header and tab icon are the same shapes as SVG, in index.html.
Astro Plan Sender's icon adds a send badge: helper/tools/make_icon.swift.
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
TEAL, TILE = (0x3B, 0xB3, 0xA1), (0x17, 0x1B, 0x21)
FRAMES = [(3, 4.8), (13.8, 14.8)]     # top left corners; both are 15.2 × 12.4
WIDTH, HEIGHT, LINE, CORNER = 15.2, 12.4, 2.6, 1.5
BIG = 4096                            # drawn large, then scaled down


def draw(size, fill=0.70, tile=TILE):
    """The symbol on a square `size` pixels wide, its 32-unit grid over `fill` of it. tile=None: see-through."""
    k = BIG * fill / 32
    edge = BIG * (1 - fill) / 2
    mask = Image.new("L", (BIG, BIG), 0)
    for x, y in FRAMES:
        ring = Image.new("L", (BIG, BIG), 0)
        pen = ImageDraw.Draw(ring)
        for grow, shade in ((LINE / 2, 255), (-LINE / 2, 0)):
            pen.rounded_rectangle([edge + (x - grow) * k, edge + (y - grow) * k,
                                   edge + (x + WIDTH + grow) * k, edge + (y + HEIGHT + grow) * k],
                                  max(CORNER + grow, 0) * k, fill=shade)
        mask.paste(255, (0, 0), ring)
    mask = mask.resize((size, size), Image.LANCZOS)
    if tile is None:
        image = Image.new("RGBA", (size, size), TEAL + (0,))
        image.putalpha(mask)
        return image
    image = Image.new("RGB", (size, size), tile)
    image.paste(TEAL, (0, 0), mask)
    return image


def save(image, path, **options):
    image.save(ROOT / path, optimize=True, **options)
    print("wrote", path)


# iPhone, iPad and Mac: iOS and macOS round the corners themselves.
save(draw(1024), "apple/App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png")

# The web page: home-screen icons. A maskable one can be cropped to the middle 80 %, so its symbol is a little smaller.
for n in (180, 192, 512):
    save(draw(n), f"src/icon-{n}.png")
save(draw(512, 0.60), "src/icon-maskable-512.png")

# Android: the launcher shows the middle 72 of the picture's 108 units; the tile colour is icon_bg in themes.xml.
for name, n in (("mdpi", 108), ("hdpi", 162), ("xhdpi", 216), ("xxhdpi", 324), ("xxxhdpi", 432)):
    save(draw(n, 0.70 * 72 / 108, None), f"android/app/src/main/res/mipmap-{name}/ic_launcher_foreground.png")

# Windows: the app file and the Store package.
sizes = (16, 24, 32, 48, 64, 128, 256)
save(draw(256), "windows-app/src/app.ico", sizes=[(n, n) for n in sizes], append_images=[draw(n) for n in sizes[:-1]])
assets = "windows-app/msix/Assets"
for name, n in (("Square44x44Logo", 44), ("Square44x44Logo.targetsize-44_altform-unplated", 44), ("StoreLogo", 50)):
    save(draw(n), f"{assets}/{name}.png")
for name, wide, n in (("Square150x150Logo", 150, 120), ("Wide310x150Logo", 310, 110)):
    picture = Image.new("RGBA", (wide, 150), (0, 0, 0, 0))
    picture.paste(draw(n), ((wide - n) // 2, (150 - n) // 2))
    save(picture, f"{assets}/{name}.png")
