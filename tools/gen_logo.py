"""Draws the ZYTHER SMP² loading-screen logo (3D block letters).
Output: NewSMP_RP/textures/smp/loading_logo.png
Run: python3 tools/gen_logo.py [preview.png]
"""
import sys, os
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

FONT = {
"Z": ["#######","#######","....###","..###..","###....","#######","#######"],
"Y": ["##...##","##...##",".##.##.","..###..","..###..","..###..","..###.."],
"T": ["#######","#######","..###..","..###..","..###..","..###..","..###.."],
"H": ["##...##","##...##","##...##","#######","##...##","##...##","##...##"],
"E": ["#######","##.....","##.....","######.","##.....","##.....","#######"],
"R": ["######.","##...##","##...##","######.","##.##..","##..##.","##...##"],
"S": [".######","##.....","##.....",".#####.",".....##",".....##","######."],
"M": ["##...##","###.###","#######","##.#.##","##...##","##...##","##...##"],
"P": ["######.","##...##","##...##","######.","##.....","##.....","##....."],
"2": [".#####.","##...##",".....##","...###.",".###...","##.....","#######"],
}
rng = np.random.default_rng(7)


def grid(word):
    cols = []
    for i, ch in enumerate(word):
        if i:
            cols.append([0] * 7)
        g = FONT[ch]
        for x in range(7):
            cols.append([1 if g[y][x] == "#" else 0 for y in range(7)])
    return np.array(cols, dtype=np.uint8).T  # 7 x W


def word_layers(word, B, top, bot, side, depth):
    """RGBA image of one word: outline + 3D side + beveled block faces"""
    g = grid(word)
    h, w = g.shape
    D = int(depth * B)  # how deep (down)
    DX = int(D * 0.35)  # and a little to the right
    O = max(4, B // 7)  # outline
    W, H = w * B + DX + 2 * O + 4, h * B + D + 2 * O + 4
    face = np.zeros((H, W), bool)
    ox = oy = O + 2
    for y in range(h):
        for x in range(w):
            if g[y, x]:
                face[oy + y * B: oy + (y + 1) * B, ox + x * B: ox + (x + 1) * B] = True
    ext = np.zeros_like(face)
    for k in range(1, D + 1):
        kx = round(k * DX / D)
        if kx:
            ext[k:, kx:] |= face[:-k, :-kx]
        else:
            ext[k:, :] |= face[:-k, :]
    ext &= ~face
    allm = Image.fromarray(((face | ext) * 255).astype(np.uint8))
    outl = np.array(allm.filter(ImageFilter.MaxFilter(2 * O + 1))) > 0
    img = np.zeros((H, W, 4), np.float32)
    img[outl] = (12, 6, 8, 255)
    # the side: darker further from the face
    yy, xx = np.mgrid[0:H, 0:W]
    sidec = np.array(side, np.float32)
    shade = np.clip(0.75 + 0.35 * (1 - (yy - oy) / (h * B + D)), 0.5, 1.1)
    for c in range(3):
        img[..., c] = np.where(ext, sidec[c] * shade, img[..., c])
    img[ext, 3] = 255
    # side stripes between blocks (block look)
    stripe = (((yy - oy) % B) < 2) & ext
    img[stripe, :3] *= 0.8
    # faces: vertical gradient + bevel per block + a little noise
    t = np.clip((yy - oy) / (h * B), 0, 1)[..., None]
    grad = np.array(top, np.float32) * (1 - t) + np.array(bot, np.float32) * t
    noise = rng.normal(0, 1, (h * 4 + 4, w * 4 + 4))
    for y in range(h):
        for x in range(w):
            if not g[y, x]:
                continue
            y0, x0 = oy + y * B, ox + x * B
            blk = grad[y0:y0 + B, x0:x0 + B].copy()
            # pixel texture: 4x4 grain per block
            n = np.kron(noise[y * 4:(y + 1) * 4, x * 4:(x + 1) * 4], np.ones((B // 4 + 1, B // 4 + 1)))[:B, :B]
            blk *= (1 + 0.05 * n)[..., None]
            e = max(3, B // 8)
            up = not (y > 0 and g[y - 1, x]); lf = not (x > 0 and g[y, x - 1])
            dn = not (y < h - 1 and g[y + 1, x]); rt = not (x < w - 1 and g[y, x + 1])
            if up: blk[:e] = blk[:e] * 0.55 + 255 * 0.45
            if lf: blk[:, :e] = blk[:, :e] * 0.7 + 255 * 0.3
            if dn: blk[-e:] *= 0.62
            if rt: blk[:, -e:] *= 0.72
            # thin seams between blocks
            blk[:1] *= 0.9; blk[:, :1] *= 0.9
            # gloss on the top half of the letters
            if y < 3:
                blk *= 1.06
            img[y0:y0 + B, x0:x0 + B, :3] = blk
            img[y0:y0 + B, x0:x0 + B, 3] = 255
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGBA")


def build():
    red = word_layers("ZYTHER", 44, (255, 104, 92), (190, 12, 26), (150, 14, 26), 0.95)
    smp = word_layers("SMP", 36, (255, 255, 255), (165, 170, 184), (105, 110, 128), 0.95)
    two = word_layers("2", 28, (255, 236, 110), (240, 150, 10), (170, 90, 0), 0.95)
    pad = 40
    Wd = max(red.width, smp.width + two.width) + 2 * pad
    gap = -18  # SMP sits a little into ZYTHER (like the picture)
    Ht = red.height + smp.height + gap + 2 * pad
    out = Image.new("RGBA", (Wd, Ht), (0, 0, 0, 0))
    rx = (Wd - red.width) // 2
    sx = (Wd - smp.width - two.width + 10) // 2
    sy = pad + red.height + gap
    layers = [(red, rx, pad), (smp, sx, sy), (two, sx + smp.width - 6, sy - 4)]
    # soft shadow under everything
    sh = Image.new("RGBA", out.size, (0, 0, 0, 0))
    for im, x, y in layers:
        a = im.split()[3].point(lambda v: 150 if v else 0)
        sh.paste(Image.new("RGBA", im.size, (0, 0, 0, 255)), (x + 10, y + 14), a)
    sh = sh.filter(ImageFilter.GaussianBlur(14))
    out.alpha_composite(sh)
    # SMP first, ZYTHER over it
    for im, x, y in [layers[1], layers[2], layers[0]]:
        out.alpha_composite(im, (x, y))
    out = out.crop(out.getbbox())
    # final size: 1024 wide (sharp, not too big)
    s = 1024 / out.width
    out = out.resize((1024, round(out.height * s)), Image.LANCZOS)
    return out


if __name__ == "__main__":
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    logo = build()
    dst = os.path.join(root, "NewSMP_RP/textures/smp/loading_logo.png")
    logo.save(dst, optimize=True)
    print(dst, logo.size)
    if len(sys.argv) > 1:
        bg = Image.new("RGBA", (1400, logo.height + 120), (110, 150, 210, 255))
        bg.alpha_composite(logo, ((1400 - logo.width) // 2, 60))
        bg.convert("RGB").save(sys.argv[1])
