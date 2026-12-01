"""3D head icons (Steve / Alex) for player buttons in menus.
Real player skins can't be read by scripts, so every player gets one of these
(always the same one for the same name).
Usage: python3 tools/gen_heads.py <bedrock-samples checkout>"""
import os, sys
from PIL import Image, ImageDraw
BS = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), "..", "NewSMP_RP", "textures", "smp", "heads")
os.makedirs(OUT, exist_ok=True)
K, CX, CY = 3.4, 32, 37
def P(x, y, z):
    return (CX + (x - z) * K, CY + (x + z) * K / 2 - y * K)
def face_px(skin, ox, oy):
    return [[skin.getpixel((ox + u, oy + v)) for u in range(8)] for v in range(8)]
def draw(img, faces, s=8.0, o=0.0):
    d = ImageDraw.Draw(img)
    lo, hi = -o, s + o
    sz = (hi - lo) / 8
    # top (y = hi): u → x, v → z
    for v in range(8):
        for u in range(8):
            c = faces["top"][v][u]
            if c[3] < 10: continue
            x0, z0 = lo + u * sz, lo + v * sz
            d.polygon([P(x0, hi, z0), P(x0 + sz, hi, z0), P(x0 + sz, hi, z0 + sz), P(x0, hi, z0 + sz)], fill=c[:3] + (255,))
    # front (z = hi): u → x, v → down
    for v in range(8):
        for u in range(8):
            c = faces["front"][v][u]
            if c[3] < 10: continue
            x0, y0 = lo + u * sz, hi - v * sz
            k = 0.82
            d.polygon([P(x0, y0, hi), P(x0 + sz, y0, hi), P(x0 + sz, y0 - sz, hi), P(x0, y0 - sz, hi)], fill=tuple(int(c[i] * k) for i in range(3)) + (255,))
    # side (x = hi): u → z going back, v → down
    for v in range(8):
        for u in range(8):
            c = faces["side"][v][u]
            if c[3] < 10: continue
            z0, y0 = hi - (u + 1) * sz, hi - v * sz
            k = 0.62
            d.polygon([P(hi, y0, z0 + sz), P(hi, y0, z0), P(hi, y0 - sz, z0), P(hi, y0 - sz, z0 + sz)], fill=tuple(int(c[i] * k) for i in range(3)) + (255,))
for name in ("steve", "alex"):
    skin = Image.open(os.path.join(BS, "resource_pack", "textures", "entity", f"{name}.png")).convert("RGBA")
    base = {"top": face_px(skin, 8, 0), "front": face_px(skin, 8, 8), "side": face_px(skin, 0, 8)}
    hat = {"top": face_px(skin, 40, 0), "front": face_px(skin, 40, 8), "side": face_px(skin, 32, 8)}
    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    draw(img, base)
    draw(img, hat, o=0.5)
    img.save(os.path.join(OUT, f"{name}.png"))
print("heads ok")
