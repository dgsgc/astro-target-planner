"""Windows pictures for Astro Plan Sender, from the drawing in ../tools/make_icon.swift.

    swift ../tools/make_icon.swift        (writes $TMPDIR/asiair-icons/AppIcon-full-1024.png)
    python3 make_icons.py                 (needs Pillow; writes icon.ico and msix/Assets/*.png)

Only needed when the icon changes; the results are committed.
"""
import os
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(os.environ.get("TMPDIR", "/tmp")) / "asiair-icons" / "AppIcon-full-1024.png"
icon = Image.open(src).convert("RGBA")


def sized(n):
    return icon.resize((n, n), Image.LANCZOS)


sized(256).save(HERE / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
assets = HERE / "msix" / "Assets"
for name, n in [("Square44x44Logo", 44), ("Square44x44Logo.targetsize-44_altform-unplated", 44),
                ("Square150x150Logo", 150), ("StoreLogo", 50)]:
    sized(n).save(assets / f"{name}.png")
wide = Image.new("RGBA", (310, 150), (0, 0, 0, 0))
small = sized(110)
wide.paste(small, (100, 20), small)
wide.save(assets / "Wide310x150Logo.png")
print("wrote icon.ico and", len(list(assets.glob("*.png"))), "MSIX pictures")
