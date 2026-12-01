"""Struck-through price characters (Bedrock has no strikethrough text code).
Characters 0-9 $ , . k m b are drawn in Minecraft's pixel font, gray, with a red line
through the middle -> NewSMP_RP/font/glyph_E6.png, characters \\uE600 + index of CHARS.
The letter shapes come from the font sheet given as the first argument
(a 128x128 default8.png: 16x16 cells of 8x8 pixels, ASCII order).
Keep CHARS the same as STRIKE in NewSMP_BP/scripts/playerranks.js."""
import os, sys
from PIL import Image

CHARS = "0123456789$,.kmb"
ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT = os.path.join(ROOT, "NewSMP_RP", "font", "glyph_E6.png")
font = Image.open(sys.argv[1]).convert("RGBA")
GRAY, RED = (170, 170, 170, 255), (255, 59, 59, 255)
sheet = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
for i, ch in enumerate(CHARS):
    code = ord(ch)
    cx, cy = (code % 16) * 8, (code // 16) * 8
    cell = font.crop((cx, cy, cx + 8, cy + 8))
    cols = [x for x in range(8) if any(cell.getpixel((x, y))[3] > 0 for y in range(8))]
    w = (max(cols) + 1) if cols else 3
    ox, oy = (i % 16) * 16, (i // 16) * 16
    for y in range(8):
        for x in range(8):
            if cell.getpixel((x, y))[3] > 0:
                for dx in (0, 1):
                    for dy in (0, 1):
                        sheet.putpixel((ox + x * 2 + dx, oy + y * 2 + dy), GRAY)
    # the red line: font rows 3.5-4 (middle of a digit), over the whole letter
    for x in range(w * 2):
        for y in (7, 8):
            sheet.putpixel((ox + x, oy + y), RED)
sheet.save(OUT)
print("strike glyphs:", CHARS)
