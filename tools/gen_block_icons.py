"""Pre-renders 3D (isometric) inventory icons for blocks, like Minecraft's own inventory.

Reads Mojang's textures + blocks.json, writes NewSMP_RP/textures/smp/blocks/<id>.png and
NewSMP_BP/scripts/icondata3d.js (the list of rendered ids).

Because the icons are plain images (not numeric item ids), they never break when the game
updates or when other addons add items.

Usage: python3 tools/gen_block_icons.py <bedrock-samples checkout> <folder with blocks.json, terrain_texture.json, item_texture.json, items.json>"""
import json, os, re, sys
from PIL import Image, ImageDraw

BS, VAN = sys.argv[1], sys.argv[2]
ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT_DIR = os.path.join(ROOT, "NewSMP_RP", "textures", "smp", "blocks")
os.makedirs(OUT_DIR, exist_ok=True)

def load(p):
    t = open(p, encoding="utf-8").read()
    return json.loads(re.sub(r"^\s*//.*$", "", t, flags=re.M))

blocks = load(os.path.join(VAN, "blocks.json"))
terrain = load(os.path.join(VAN, "terrain_texture.json"))["texture_data"]
item_atlas = load(os.path.join(VAN, "item_texture.json"))["texture_data"]
ids = [i["name"][10:] for i in load(os.path.join(VAN, "items.json"))["data_items"] if i["name"].startswith("minecraft:")]

# ---------------------------------------------------------------- textures
def first_path(t):
    while isinstance(t, list): t = t[0] if t else None
    if isinstance(t, dict): t = t.get("path") or (t.get("variations") or [{}])[0].get("path")
    return t

_cache = {}
def tex(name):
    """terrain texture short name -> 16x16 RGBA image"""
    if name in _cache: return _cache[name]
    img = None
    entry = terrain.get(name)
    path = first_path(entry.get("textures")) if isinstance(entry, dict) else None
    if path:
        for ext in (".png", ".tga"):
            f = os.path.join(BS, "resource_pack", path + ext)
            if os.path.exists(f):
                img = Image.open(f).convert("RGBA"); break
    if img is not None:
        w, h = img.size
        if h > w: img = img.crop((0, 0, w, w))          # animated strip -> first frame
        if img.size != (16, 16): img = img.resize((16, 16), Image.NEAREST)
    _cache[name] = img
    return img

BLOCK_ALIAS = {"grass_block": "grass", "sea_lantern": "seaLantern", "dirt_path": "grass_path", "jack_o_lantern": "lit_pumpkin"}

def file_tex(path):
    for ext in (".png", ".tga"):
        f = os.path.join(BS, "resource_pack", path + ext)
        if os.path.exists(f):
            img = Image.open(f).convert("RGBA")
            w, h = img.size
            if h > w: img = img.crop((0, 0, w, w))
            return img.resize((16, 16), Image.NEAREST) if img.size != (16, 16) else img
    return None

# blocks whose inventory look needs specific texture files
FACE_OVERRIDE = {
    "grass_block": {"up": "textures/blocks/grass_carried", "side": "textures/blocks/grass_side_carried"},
}

def faces_for(block_id):
    if block_id in FACE_OVERRIDE:
        o = FACE_OVERRIDE[block_id]
        up, side = file_tex(o["up"]), file_tex(o["side"])
        if up and side: return {"up": up, "south": side, "east": side}
    """returns dict up/south/east -> texture image, or None"""
    b = blocks.get(BLOCK_ALIAS.get(block_id, block_id))
    if not isinstance(b, dict): return None
    t = b.get("carried_textures") or b.get("textures")
    if t is None: return None
    if isinstance(t, str):
        im = tex(t); return {"up": im, "south": im, "east": im} if im else None
    side = t.get("side")
    up = tex(t.get("up", side)) if t.get("up", side) else None
    south = tex(t.get("south", side) or t.get("north")) if (t.get("south", side) or t.get("north")) else None
    east = tex(t.get("east", side) or t.get("west")) if (t.get("east", side) or t.get("west")) else None
    if not (up and south and east): return None
    if block_id == "pumpkin": south = east  # uncarved pumpkin has no face
    return {"up": up, "south": south, "east": east}

# ---------------------------------------------------------------- renderer
SIZE = 256           # render size, downscaled to OUT
OUT = 64
A = 7.3              # horizontal scale per texel
B = A * 1.12         # vertical scale per texel
CX = SIZE / 2
CY = SIZE / 2 + 8 * (B - A)
SHADE = {"up": 1.0, "south": 0.82, "east": 0.64}

def proj(x, y, z):
    return (CX + (x - z) * A, CY + (x + z) * A / 2 - y * B)

def shade(img, k):
    r, g, b, a = img.split()
    f = lambda c: c.point(lambda v: int(v * k))
    return Image.merge("RGBA", (f(r), f(g), f(b), a))

def draw_face(canvas, texture, crop, p0, p1, p2, k):
    u0, v0, u1, v1 = crop
    if u1 <= u0 or v1 <= v0: return
    t = texture.crop((int(u0), int(v0), int(u1), int(v1)))
    w, h = t.size
    # pad one texel (edge replicate) so neighbouring faces meet without seams
    pad = Image.new("RGBA", (w + 2, h + 2))
    pad.paste(t.resize((w + 2, h + 2), Image.NEAREST), (0, 0)); pad.paste(t, (1, 1))
    t = shade(pad, k)
    (x0, y0), (x1, y1), (x2, y2) = p0, p1, p2
    ax, ay, bx, by = x1 - x0, y1 - y0, x2 - x0, y2 - y0
    det = ax * by - ay * bx
    if abs(det) < 1e-6: return
    # output (X,Y) -> s,t in [0,1] -> texel (1 + s*w, 1 + t*h)
    ia, ib, ic, id_ = by / det, -bx / det, -ay / det, ax / det
    a_ = ia * w; b_ = ib * w; c_ = -(ia * x0 + ib * y0) * w + 1
    d_ = ic * h; e_ = id_ * h; f_ = -(ic * x0 + id_ * y0) * h + 1
    layer = t.transform((SIZE, SIZE), Image.AFFINE, (a_, b_, c_, d_, e_, f_), resample=Image.NEAREST)
    mask = Image.new("L", (SIZE, SIZE), 0)
    cx_, cy_ = x0 + (ax + bx) / 2, y0 + (ay + by) / 2
    pts = [(x0, y0), (x1, y1), (x1 + bx, y1 + by), (x2, y2)]
    pts = [(px + (px - cx_) * 0.012, py + (py - cy_) * 0.012) for px, py in pts]  # grow slightly
    ImageDraw.Draw(mask).polygon(pts, fill=255)
    alpha = Image.composite(layer.getchannel("A"), Image.new("L", (SIZE, SIZE), 0), mask)
    layer.putalpha(alpha)
    canvas.alpha_composite(layer)

def draw_box(canvas, faces, box):
    x0, y0, z0, x1, y1, z1 = box
    # east (right side)
    draw_face(canvas, faces["east"], (16 - z1, 16 - y1, 16 - z0, 16 - y0),
              proj(x1, y1, z1), proj(x1, y1, z0), proj(x1, y0, z1), SHADE["east"])
    # south (left side / front)
    draw_face(canvas, faces["south"], (x0, 16 - y1, x1, 16 - y0),
              proj(x0, y1, z1), proj(x1, y1, z1), proj(x0, y0, z1), SHADE["south"])
    # top
    draw_face(canvas, faces["up"], (x0, z0, x1, z1),
              proj(x0, y1, z0), proj(x1, y1, z0), proj(x0, y1, z1), SHADE["up"])

SHAPES = {
    "cube": [(0, 0, 0, 16, 16, 16)],
    "slab": [(0, 0, 0, 16, 8, 16)],
    "stairs": [(0, 0, 0, 16, 8, 16), (0, 8, 0, 16, 16, 8)],
    "wall": [(4, 0, 4, 12, 16, 12), (0, 0, 5, 4, 14, 11), (12, 0, 5, 16, 14, 11)],
    "fence": [(6, 0, 0, 10, 16, 4), (6, 0, 12, 10, 16, 16), (7, 12, 4, 9, 15, 12), (7, 6, 4, 9, 9, 12)],
    "fence_gate": [(7, 5, 0, 9, 16, 2), (7, 5, 14, 9, 16, 16), (7, 6, 2, 9, 9, 14), (7, 12, 2, 9, 15, 14)],
    "carpet": [(0, 0, 0, 16, 1, 16)],
    "plate": [(1, 0, 1, 15, 1, 15)],
    "trapdoor": [(0, 0, 0, 16, 3, 16)],
    "button": [(5, 0, 6, 11, 2, 10)],
    "cactus": [(1, 0, 1, 15, 16, 15)],
    "snow_layer": [(0, 0, 0, 16, 2, 16)],
    "chest": [(1, 0, 1, 15, 14, 15)],
    "daylight": [(0, 0, 0, 16, 6, 16)],
    "ench": [(0, 0, 0, 16, 12, 16)],
}

def render(faces, shape):
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    boxes = sorted(SHAPES[shape], key=lambda b: (b[1], b[0] + b[2]))
    for box in boxes: draw_box(canvas, faces, box)
    return canvas.resize((OUT, OUT), Image.LANCZOS)

# ---------------------------------------------------------------- which items, which shape, which textures
FLAT = re.compile(
    r"sapling|flower_pot|_flower$|^flower|tulip|orchid|allium|bluet|daisy|cornflower|lily_of|dandelion|poppy|rose|peony|lilac|sunflower|"
    r"fern$|short_grass|tall_grass|dry_grass|^bush$|firefly_bush|deadbush|fungus$|sprouts|vines$|^vine$|^(crimson|warped|hanging)_roots$|lichen|torch|"
    r"rail$|lever|ladder|pane$|bars$|chain$|cobweb|^web$|_coral$|coral_fan$|seagrass|sea_pickle|kelp$|_bud$|cluster$|"
    r"pointed_dripstone|sculk_vein|dripleaf|eyeblossom|petals|leaf_litter|wildflowers|propagule|hanging_moss|"
    r"spore_blossom|waterlily|_mushroom$|tripwire_hook|end_rod|lightning_rod|candle$|pitcher|torchflower|^frog_spawn|_egg$|"
    r"^azalea$|^flowering_azalea$|^bamboo$|sugar_cane|hanging_roots|^chorus_flower$|^chorus_plant$|^scaffolding$|"
    r"^cake$|^bell$|^lantern$|soul_lantern|copper_lantern|_door$|_sign$|^brewing_stand|^cauldron|^hopper|^campfire|"
    r"^soul_campfire|^flower_pot|^repeater|^comparator|^item_frame|^frame$|^glow_frame|^painting|^armor_stand|"
    r"^conduit|^skull|_head$|_skull$|^decorated_pot|^heavy_core|^beacon$|_shelf$|^bed$|^grindstone|^anvil|^lectern|"
    r"^bell|^end_portal_frame|^dragon_egg|^sniffer|^turtle_egg|^daylight_detector|^stonecutter|"
    r"^big_dripleaf|^small_dripleaf|^pitcher_plant|copper_chest|_golem_statue")

def shape_of(n):
    if n.endswith("_stairs"): return "stairs"
    if n.endswith("_slab"): return "slab"
    if n.endswith("_wall"): return "wall"
    if n.endswith("_fence_gate") or n == "fence_gate": return "fence_gate"
    if n.endswith("_fence"): return "fence"
    if n.endswith("_carpet"): return "carpet"
    if n.endswith("pressure_plate"): return "plate"
    if n.endswith("trapdoor") and "copper" not in n or n == "trapdoor": return "trapdoor"
    if n.endswith("_trapdoor"): return "trapdoor"
    if n.endswith("_button"): return "button"
    if n == "cactus": return "cactus"
    if n == "snow_layer": return "snow_layer"
    if n in ("chest", "trapped_chest", "ender_chest"): return "chest"
    if n == "daylight_detector": return "daylight"
    if n == "enchanting_table": return "ench"
    return "cube"

def base_block(n):
    """block whose textures a slab / stair / wall / fence / ... uses"""
    for suf in ("_stairs", "_slab", "_wall", "_fence_gate", "_fence", "_carpet", "_pressure_plate", "_button", "_trapdoor"):
        if n.endswith(suf):
            b = n[: -len(suf)]
            break
    else:
        return n
    WOOD = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar",
            "crimson", "warped", "bamboo"]
    special = {"wooden": "oak_planks", "fence": "oak_planks", "trapdoor": "oak_planks", "stone": "cobblestone",
               "brick": "brick_block", "stone_brick": "stone_bricks", "mossy_stone_brick": "mossy_stone_bricks",
               "nether_brick": "nether_brick", "red_nether_brick": "red_nether_brick", "quartz": "quartz_block",
               "smooth_quartz": "smooth_quartz", "purpur": "purpur_block", "end_stone_brick": "end_bricks",
               "end_brick": "end_bricks", "prismarine_brick": "prismarine_bricks", "prismarine_bricks": "prismarine_bricks",
               "deepslate_brick": "deepslate_bricks", "deepslate_tile": "deepslate_tiles", "mud_brick": "mud_bricks",
               "tuff_brick": "tuff_bricks", "polished_blackstone_brick": "polished_blackstone_bricks",
               "resin_brick": "resin_bricks", "cinnabar_brick": "cinnabar_bricks", "sulfur_brick": "sulfur_bricks",
               "smooth_stone": "smooth_stone", "light_weighted": "gold_block", "heavy_weighted": "iron_block",
               "polished_blackstone": "polished_blackstone", "iron": "iron_block", "bamboo_mosaic": "bamboo_mosaic"}
    if b in special: return special[b]
    if b in WOOD: return f"{b}_planks"
    if n.endswith("_carpet"):
        return f"{b}_wool" if b not in ("moss", "pale_moss") else f"{b}_block"
    return b

out_ids = []
skipped = []
for n in ids:
    if FLAT.search(n): continue
    shape = shape_of(n)
    faces = None
    for cand in ([n] if shape == "cube" else [n, base_block(n)]):
        faces = faces_for(cand)
        if faces: break
    if shape == "cube" and not faces:
        continue  # not a block (an item) -> flat item texture is correct
    if not faces:
        skipped.append(n); continue
    # items that the game shows with a flat item texture
    if shape == "cube" and n in item_atlas: continue
    render(faces, shape).quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(os.path.join(OUT_DIR, n + ".png"), optimize=True)
    out_ids.append(n)

with open(os.path.join(ROOT, "NewSMP_BP", "scripts", "icondata3d.js"), "w") as f:
    f.write("// Generated by tools/gen_block_icons.py — ids with a pre-rendered 3D icon in textures/smp/blocks/\n")
    f.write("export const BLOCK_ICONS = new Set(" + json.dumps(out_ids, separators=(",", ":")) + ");\n")
print("rendered", len(out_ids), "skipped (no textures)", len(skipped), skipped[:40])
