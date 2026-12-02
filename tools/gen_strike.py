"""Struck-through prices (Bedrock has no strikethrough text code).
Every glyph holds TWO characters side by side: \\uE600 + 16*i + j is CHARS[i] followed
by CHARS[j]. The page is 256x256 (16 px boxes), like the crown page (glyph_E5): with the
Arabic font pages in the pack the game draws every glyph page at the same pixel size,
so a 16 px box is about one letter high.
The letters come from Minecraft's pixel font (5x7), made 7x10 (some rows / columns
doubled) so they are as big as normal text: two of them fill one 16 px box exactly.
Light gray with a dark shadow, a red line through the middle over the whole box.
The letter shapes come from the font sheet given as the first argument
(a 128x128 default8.png: 16x16 cells of 8x8 pixels, ASCII order).
Keep CHARS the same as STRIKE_CHARS in NewSMP_BP/scripts/playerranks.js."""
import os, sys
from PIL import Image

CHARS = "0123456789$,. km"   # 16 -> 256 pairs = one full page
ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT = os.path.join(ROOT, "NewSMP_RP", "font", "glyph_E6.png")
font = Image.open(sys.argv[1]).convert("RGBA")
TEXT, SHADOW, RED = (214, 214, 214, 255), (55, 55, 55, 255), (255, 51, 51, 255)
CELL, HALF, TOP = 16, 8, 2     # box, half box, first row of a letter (digits 10 rows: bottom at 12)
ROWS = [0, 0, 1, 2, 3, 3, 4, 5, 6, 6, 7]  # 8 font rows -> 11 rows (row 8 = the tail of , and $)
COLS = [0, 0, 1, 2, 3, 4, 4]           # 5 font columns -> 7 columns

def shape(ch):
    """the letter as a set of (x, y) pixels, 7x10, and its width"""
    if ch == " ":
        return set(), 0
    code = ord(ch)
    cx, cy = (code % 16) * 8, (code // 16) * 8
    on = lambda x, y: font.getpixel((cx + x, cy + y))[3] > 0
    w = max((x + 1 for y in range(8) for x in range(8) if on(x, y)), default=0)
    cols = COLS if w >= 5 else list(range(w))  # narrow ones (, . 1): only taller
    pts = set()
    for ny, fy in enumerate(ROWS):
        for nx, fx in enumerate(cols):
            if fx < w and on(fx, fy):
                pts.add((nx, ny))
    return pts, len(cols)

SHAPES = {c: shape(c) for c in CHARS}
sheet = Image.new("RGBA", (CELL * 16, CELL * 16), (0, 0, 0, 0))
for i, a in enumerate(CHARS):
    for j, b in enumerate(CHARS):
        ox, oy = j * CELL, i * CELL
        for half, ch in ((0, a), (1, b)):
            pts, w = SHAPES[ch]
            left = ox + half * HALF + max(0, (HALF - 1 - w) // 2)
            for x, y in pts:  # shadow first (1 px down-right), then the letter
                X, Y = left + x + 1, oy + TOP + y + 1
                if ox <= X < ox + CELL and oy <= Y < oy + CELL:
                    sheet.putpixel((X, Y), SHADOW)
            for x, y in pts:
                X, Y = left + x, oy + TOP + y
                if ox <= X < ox + CELL:
                    sheet.putpixel((X, Y), TEXT)
        # the red line (just above the middle bar, so an 8 stays an 8)
        for half, ch in ((0, a), (1, b)):
            if ch == " ":
                continue
            for x in range(HALF):
                sheet.putpixel((ox + half * HALF + x, oy + TOP + 4), RED)
sheet.save(OUT)
print("strike pairs:", len(CHARS) ** 2, sheet.size)
