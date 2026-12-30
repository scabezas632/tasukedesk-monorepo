"""Web copies of Tasu in a category of company (ADR-0185), from the seven approved rasters docs/brand/tasu-<pose>-<category>.png.

    python3 tools/brand/tasu-copies.py construction

It writes the copies of the panel (apps/admin/public/brand/, longest side 560 px and 160 the avatar) and those the API serves to the widget
(packages/widget/src/brand/tasu/<category>/, 240 px), with the steps of the first ones (their provenance.json): alpha under 48 dropped, the
matte pulled in by one pixel, cropped to the figure, LANCZOS. Nothing is drawn. It needs Pillow, and prints the sizes that `utils/tasu.ts` of the panel holds.
"""

import sys
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
POSES = ["hello", "inbox-zero", "searching", "fixing", "at-work", "resting", "avatar"]
WIDGET_POSES = ["inbox-zero", "searching", "fixing"]
FAINT = 48


def figure(path: Path) -> Image.Image:
    image = Image.open(path).convert("RGBA")
    alpha = image.getchannel("A").point(lambda value: 0 if value < FAINT else value).filter(ImageFilter.MinFilter(3))
    image.putalpha(alpha)
    return image.crop(alpha.getbbox())


def save(image: Image.Image, longest: int, quality: int, target: Path) -> None:
    scale = longest / max(image.size)
    copy = image.resize((round(image.width * scale), round(image.height * scale)), Image.Resampling.LANCZOS)
    target.parent.mkdir(parents=True, exist_ok=True)
    copy.save(target, "WEBP", quality=quality, method=6)
    print(f"{target.relative_to(ROOT)}: {copy.width}x{copy.height}, {target.stat().st_size} bytes")


def main(category: str) -> None:
    for pose in POSES:
        image = figure(ROOT / f"docs/brand/tasu-{pose}-{category}.png")
        save(image, 160 if pose == "avatar" else 560, 84, ROOT / f"apps/admin/public/brand/tasu-{pose}-{category}.webp")
        if pose in WIDGET_POSES:
            save(image, 240, 80, ROOT / f"packages/widget/src/brand/tasu/{category}/{pose}.webp")


if __name__ == "__main__":
    main(sys.argv[1])
