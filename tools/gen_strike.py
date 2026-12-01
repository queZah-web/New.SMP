"""Struck-through prices (Bedrock has no strikethrough text code).
The game draws every character of a glyph page in a box of the same width (wider than
a normal letter), so each glyph holds TWO characters side by side: \\uE600 + 16*i + j is
CHARS[i] followed by CHARS[j]. They are drawn in Minecraft's pixel font (5 px per font
pixel, 1024x1024 page = 64 px boxes, a bit smaller than normal text), light gray with the usual dark text shadow, and a
red line through the middle that runs over the whole box, so the line never breaks.
The letter shapes come from the font sheet given as the first argument
(a 128x128 default8.png: 16x16 cells of 8x8 pixels, ASCII order).
Keep CHARS the same as STRIKE_CHARS in NewSMP_BP/scripts/playerranks.js."""
import os, sys
from PIL import Image

CHARS = "0123456789$,. km"   # 16 -> 256 pairs = one full page
ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT = os.path.join(ROOT, "NewSMP_RP", "font", "glyph_E6.png")
font = Image.open(sys.argv[1]).convert("RGBA")
TEXT, SHADOW = (214, 214, 214, 255), (53, 53, 53, 255)
RED = (255, 51, 51, 255)
PX, CELL, HALF = 5, 64, 32   # the box is ~10.7 font pixels wide: two letters fit at 5/6 size
TOP = 21  # first pixel row of a digit (7 font rows tall, bottom on the text line)

def shape(ch):
    """pixels (x, y) of a character in font pixels, and its width"""
    if ch == " ":
        return [], 0
    code = ord(ch)
    cx, cy = (code % 16) * 8, (code // 16) * 8
    pts = [(x, y) for y in range(8) for x in range(8) if font.getpixel((cx + x, cy + y))[3] > 0]
    return pts, (max(x for x, _ in pts) + 1) if pts else 0

SHAPES = {c: shape(c) for c in CHARS}
sheet = Image.new("RGBA", (CELL * 16, CELL * 16), (0, 0, 0, 0))

def put(ox, oy, x, y, col, box, size=PX):
    for dx in range(size):
        for dy in range(size):
            X, Y = ox + x + dx, oy + y + dy
            if box[0] <= X < box[0] + CELL and box[1] <= Y < box[1] + CELL:
                sheet.putpixel((X, Y), col)

for i, a in enumerate(CHARS):
    for j, b in enumerate(CHARS):
        ox, oy = j * CELL, i * CELL
        for half, ch in ((0, a), (1, b)):
            pts, w = SHAPES[ch]
            left = ox + half * HALF + (HALF - w * PX) // 2  # centred in its half
            for x, y in pts:  # shadow first, then the letter (like game text)
                put(left, oy + TOP, x * PX + PX, y * PX + PX, SHADOW, (ox, oy))
            for x, y in pts:
                put(left, oy + TOP, x * PX, y * PX, TEXT, (ox, oy))
        # the red line over every half that has a character
        for half, ch in ((0, a), (1, b)):
            if ch == " ":
                continue
            x0 = ox + half * HALF
            mid = oy + TOP + 3 * PX - 3  # thin line just above the middle bar (an 8 stays an 8)
            for x in range(HALF):
                for y in range(3):
                    sheet.putpixel((x0 + x, mid + y), RED)
sheet.save(OUT)
print("strike pairs:", len(CHARS) ** 2)
