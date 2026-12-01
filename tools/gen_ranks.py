"""Rank crowns (pixel art, 16x16), one colour set per rank.
  * NewSMP_RP/font/glyph_E5.png  -> characters \\uE500.. (chat, name above the head, dashboard)
  * NewSMP_RP/textures/smp/ranks/<id>.png (64x64) -> icons in the chest menus
Order must match RANKS in NewSMP_BP/scripts/playerranks.js (glyph = index)."""
import os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..")
RP = os.path.join(ROOT, "NewSMP_RP")
os.makedirs(os.path.join(RP, "font"), exist_ok=True)
TEX = os.path.join(RP, "textures", "smp", "ranks")
os.makedirs(TEX, exist_ok=True)

# o outline, H highlight, M main, D shadow, g gem, s sparkle (only legend / master)
CROWN = [
    "................",
    ".......gg.......",
    "......oHHo......",
    "..oo..oMMo..oo..",
    ".oHgo.oMMo.ogHo.",
    ".oMMo.oMMo.oMMo.",
    ".oMMMoMMMMoMMMo.",
    ".oHMMMMMMMMMMMo.",
    ".oMMMMMMMMMMMDo.",
    ".oMMgMMggMMgMDo.",
    ".oMMMMMMMMMMMDo.",
    ".oooooooooooooo.",
    ".oHHHHHHHHHHHDo.",
    ".oDDDDDDDDDDDDo.",
    "..oooooooooooo..",
    "................",
]
SPARK = [(0, 1), (1, 0), (1, 1), (1, 2), (2, 1), (14, 0), (15, 1), (14, 1), (14, 2), (13, 1)]  # little stars at the top corners

def hx(c):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) + (255,)

#            id           H          M          D          o          gem        sparkle
RANKS = [
    ("silver",    "#ffffff", "#c9ced6", "#8a909a", "#2e3136", "#6fd0ff", None),
    ("gold",      "#fff4a3", "#f5c518", "#b8860b", "#4a3200", "#e8322b", None),
    ("emerald",   "#b8ffcb", "#2fd35f", "#148a3a", "#082e15", "#ffffff", None),
    ("diamond",   "#e0ffff", "#4fe3f0", "#1b9fb5", "#08343f", "#ffffff", None),
    ("netherite", "#ff8a7e", "#d8241c", "#7d0f0b", "#220404", "#ffcf3f", None),
    ("master",    "#fff4a3", "#ffb81c", "#c07a00", "#3d2500", "#3b7bff", "#fff4a3"),
    ("master2",   "#f3c4ff", "#b657ff", "#6f22b8", "#22073d", "#ffffff", "#f3c4ff"),
    ("master3",   "#d0fcff", "#2fd6e8", "#138a9e", "#052a33", "#c77dff", "#d0fcff"),
    ("legend",    "#fff4a3", "#f5c518", "#a8740a", "#2a0a4a", "#a63cff", "#e9b3ff"),
    ("owner",     "#e9b3ff", "#9b30d9", "#5a1484", "#1a0430", "#ffd23f", "#ffd23f"),
    ("admin",     "#ffa0a0", "#e33030", "#8f1010", "#250303", "#ffffff", None),
]

def crown(H, M, D, o, g, s):
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    pal = {"H": hx(H), "M": hx(M), "D": hx(D), "o": hx(o), "g": hx(g)}
    for y, row in enumerate(CROWN):
        for x, ch in enumerate(row):
            if ch in pal:
                im.putpixel((x, y), pal[ch])
    if s:
        for x, y in SPARK:
            im.putpixel((x, y), hx(s))
    return im

# shine frames (rows 1-3 of the page: \uE510 + i, \uE520 + i, \uE530 + i): a white glint
# runs over the crown from left to right; the name above the head plays them (ranks.js)
GLINTS = [(3, 4), (7, 3), (12, 4)]
WHITE, SOFT = (255, 255, 255, 255), (255, 255, 255, 170)
def shine(im, H, at):
    im = im.copy()
    x0, y0 = at
    # the band of the crown lights up under the glint too
    for x in range(max(2, x0 - 2), min(14, x0 + 3)):
        for y in (7, 8, 12):
            if im.getpixel((x, y))[3]:
                im.putpixel((x, y), hx(H))
    for dx, dy, c in [(0, 0, WHITE), (-1, 0, SOFT), (1, 0, SOFT), (0, -1, SOFT), (0, 1, SOFT)]:
        X, Y = x0 + dx, y0 + dy
        if 0 <= X < 16 and 0 <= Y < 16:
            im.putpixel((X, Y), c)
    return im

sheet = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
for i, (rid, *cols) in enumerate(RANKS):
    im = crown(*cols)
    sheet.paste(im, ((i % 16) * 16, (i // 16) * 16))
    im.resize((64, 64), Image.NEAREST).save(os.path.join(TEX, rid + ".png"))
    for f, at in enumerate(GLINTS, 1):
        sheet.paste(shine(im, cols[0], at), (i * 16, f * 16))
sheet.save(os.path.join(RP, "font", "glyph_E5.png"))
print("ranks:", len(RANKS), "glyphs \\uE500-\\uE5%02X" % (len(RANKS) - 1))
