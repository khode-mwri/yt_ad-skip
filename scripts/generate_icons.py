#!/usr/bin/env python3
"""Create extension PNG icons and the Edge/Chrome store artwork.

Works with Pillow; if Pillow is missing, the four manifest icons are still
written by a tiny raw PNG writer (store artwork is skipped).
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
STORE = ROOT / "store"
OUT.mkdir(parents=True, exist_ok=True)

ICON_SIZES = (16, 32, 48, 128)
STORE_LOGO = 300
SMALL_TILE = (440, 280)
LARGE_TILE = (1400, 560)
BG = (9, 9, 11, 255)
ACCENT = (94, 234, 212, 255)


def draw_icon(size):
    """Rounded dark square with a teal play triangle."""
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = max(1, size // 16)
    d.rounded_rectangle(
        [pad, pad, size - 1 - pad, size - 1 - pad],
        radius=max(2, size // 5),
        fill=BG,
    )
    left, right = int(size * 0.36), int(size * 0.72)
    top, bot, mid = int(size * 0.28), int(size * 0.72), size // 2
    d.polygon([(left, top), (left, bot), (right, mid)], fill=ACCENT)
    return img


def tile(size):
    """Store tile: the icon centred on the brand background."""
    from PIL import Image

    w, h = size
    img = Image.new("RGBA", (w, h), BG)
    inner = int(min(w, h) * 0.62)
    icon = draw_icon(inner)
    img.alpha_composite(icon, ((w - inner) // 2, (h - inner) // 2))
    return img


def via_pillow():
    for s in ICON_SIZES:
        dest = OUT / f"icon{s}.png"
        draw_icon(s).save(dest, "PNG")
        print("wrote", dest, dest.stat().st_size)

    STORE.mkdir(parents=True, exist_ok=True)
    for rel, image in (
        ("logo-300.png", draw_icon(STORE_LOGO)),
        ("tile-440x280.png", tile(SMALL_TILE)),
        ("tile-1400x560.png", tile(LARGE_TILE)),
    ):
        dest = STORE / rel
        image.save(dest, "PNG")
        print("wrote", dest, dest.stat().st_size)


def via_raw():
    import struct
    import zlib

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    def png(size, rgba_rows):
        raw = b"".join(b"\x00" + bytes(row) for row in rgba_rows)
        return (
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9))
            + chunk(b"IEND", b"")
        )

    def make(size):
        pixels = []
        pad = max(1, size // 16)
        radius = max(2, size // 5)
        left, right = int(size * 0.36), int(size * 0.72)
        top, bot, midy = int(size * 0.28), int(size * 0.72), size // 2
        for y in range(size):
            row = []
            for x in range(size):
                ix = min(x - pad, size - 1 - pad - x)
                iy = min(y - pad, size - 1 - pad - y)
                inside = ix >= 0 and iy >= 0 and (ix >= radius or iy >= radius or (ix - radius) ** 2 + (iy - radius) ** 2 <= radius * radius)
                in_tri = False
                if top <= y <= bot and left <= x <= right:
                    max_x = left + (right - left) * (1 - abs((y - midy) / max(1, midy - top)))
                    in_tri = x <= max_x and x >= left
                if in_tri:
                    row.extend(ACCENT)
                elif inside:
                    row.extend(BG)
                else:
                    row.extend((0, 0, 0, 0))
            pixels.append(row)
        dest = OUT / f"icon{size}.png"
        dest.write_bytes(png(size, pixels))
        print("wrote", dest, dest.stat().st_size)

    for s in ICON_SIZES:
        make(s)


if __name__ == "__main__":
    try:
        via_pillow()
    except Exception as e:
        print("pillow fallback", e)
        via_raw()
