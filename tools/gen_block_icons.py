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
    "brown_mushroom_block": {"up": "textures/blocks/mushroom_block_skin_brown", "side": "textures/blocks/mushroom_block_skin_brown"},
    "red_mushroom_block": {"up": "textures/blocks/mushroom_block_skin_red", "side": "textures/blocks/mushroom_block_skin_red"},
    "mushroom_stem": {"up": "textures/blocks/mushroom_block_skin_stem", "side": "textures/blocks/mushroom_block_skin_stem"},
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

def draw_box(canvas, faces, box, full=False):
    x0, y0, z0, x1, y1, z1 = box
    F = lambda im: (0, 0, im.size[0], im.size[1])
    # a face may be (image, crop) to use an exact part of the texture
    crops = {}
    faces = dict(faces)
    for k, v in list(faces.items()):
        if isinstance(v, tuple): faces[k], crops[k] = v
    if crops:
        for k in ("east", "south", "up"):
            if k in crops:
                draw_face(canvas, faces[k], crops[k], *{
                    "east": (proj(x1, y1, z1), proj(x1, y1, z0), proj(x1, y0, z1)),
                    "south": (proj(x0, y1, z1), proj(x1, y1, z1), proj(x0, y0, z1)),
                    "up": (proj(x0, y1, z0), proj(x1, y1, z0), proj(x0, y1, z1))}[k], SHADE[k])
        if len(crops) == 3: return
    # east (right side)
    draw_face(canvas, faces["east"], F(faces["east"]) if full else (16 - z1, 16 - y1, 16 - z0, 16 - y0),
              proj(x1, y1, z1), proj(x1, y1, z0), proj(x1, y0, z1), SHADE["east"])
    # south (left side / front)
    draw_face(canvas, faces["south"], F(faces["south"]) if full else (x0, 16 - y1, x1, 16 - y0),
              proj(x0, y1, z1), proj(x1, y1, z1), proj(x0, y0, z1), SHADE["south"])
    # top
    draw_face(canvas, faces["up"], F(faces["up"]) if full else (x0, z0, x1, z1),
              proj(x0, y1, z0), proj(x1, y1, z0), proj(x0, y1, z1), SHADE["up"])

SHAPES = {
    "cube": [(0, 0, 0, 16, 16, 16)],
    "slab": [(0, 0, 0, 16, 8, 16)],
    "stairs": [(0, 0, 0, 16, 8, 16), (0, 8, 0, 16, 16, 8)],
    "wall": [(4, 0, 4, 12, 16, 12), (0, 0, 5, 4, 14, 11), (12, 0, 5, 16, 14, 11)],
    "fence": [(1, 0, 6, 5, 16, 10), (11, 0, 6, 15, 16, 10), (0, 12, 7, 16, 15, 9), (0, 6, 7, 16, 9, 9)],
    "fence_gate": [(0, 5, 7, 2, 16, 9), (14, 5, 7, 16, 16, 9), (2, 6, 7, 14, 9, 9), (2, 12, 7, 14, 15, 9),
                   (6, 9, 7, 8, 12, 9), (8, 9, 7, 10, 12, 9)],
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
    if n in ("chest", "trapped_chest", "ender_chest", "copper_chest"): return "chest"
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


# ---------------------------------------------------------------- special models
def ent(path, box):
    f = os.path.join(BS, "resource_pack", "textures", "entity", path)
    if not os.path.exists(f): return None
    return Image.open(f).convert("RGBA").crop(box)

def blk(name):
    return file_tex("textures/blocks/" + name)

def head(path, top, front, side, box=(2, 0, 2, 14, 12, 14)):
    t, fr, sd = ent(path, top), ent(path, front), ent(path, side)
    if not (t and fr and sd): return None
    return [(box, {"up": t, "south": fr, "east": sd}, True)]

def cube_faces(up, side, front=None):
    return {"up": up, "south": front or side, "east": side}

def custom_models():
    m = {}
    H = ((8, 0, 16, 8), (8, 8, 16, 16), (16, 8, 24, 16))
    m["skeleton_skull"] = head("skeleton/skeleton.png", *H)
    m["wither_skeleton_skull"] = head("skeleton/wither_skeleton.png", *H)
    m["zombie_head"] = head("zombie/zombie.png", *H)
    m["creeper_head"] = head("creeper/creeper.png", *H)
    m["piglin_head"] = head("piglin/piglin.png", (8, 0, 18, 8), (8, 8, 18, 16), (18, 8, 26, 16), (1, 0, 3, 15, 11, 13))
    ob, core, glass = blk("obsidian"), blk("beacon"), blk("glass")
    if ob and core and glass:
        m["beacon"] = [((2, 0, 2, 14, 3, 14), cube_faces(ob, ob), False),
                       ((3, 3, 3, 13, 13, 13), cube_faces(core, core), False),
                       ((0, 0, 0, 16, 16, 16), cube_faces(glass, glass), False)]
    ab, at = blk("anvil_base"), blk("anvil_top_damaged_0")
    if ab and at:
        m["anvil"] = [((2, 0, 2, 14, 4, 14), cube_faces(ab, ab), False), ((4, 4, 3, 12, 5, 13), cube_faces(ab, ab), False),
                      ((6, 5, 4, 10, 10, 12), cube_faces(ab, ab), False), ((0, 10, 3, 16, 16, 13), cube_faces(at, ab), False)]
    gs, gr = blk("grindstone_side"), blk("grindstone_round")
    if gs and gr:
        m["grindstone"] = [((4, 2, 2, 12, 14, 14), {"up": (gr, (0, 0, 8, 12)), "south": (gr, (0, 0, 8, 12)),
                                                     "east": (gs, (0, 0, 12, 12))}, False)]
    lb, lf, ls, lt = blk("lectern_base"), blk("lectern_front"), blk("lectern_sides"), blk("lectern_top")
    if lb and lf and ls and lt:
        m["lectern"] = [((0, 0, 0, 16, 2, 16), cube_faces(lb, lb), False),
                        ((4, 2, 4, 12, 13, 12), {"up": lb, "south": lf, "east": ls}, False),
                        ((0, 12, 0, 16, 16, 16), {"up": lt, "south": ls, "east": ls}, False)]
    hc = blk("heavy_core")
    if hc: m["heavy_core"] = [((4, 0, 4, 12, 8, 12), cube_faces(hc, hc), True)]
    cd = blk("conduit_closed")
    if cd: m["conduit"] = [((5, 4, 5, 11, 10, 11), cube_faces(cd, cd), True)]
    for n, top, side in (("azalea", "azalea_top", "azalea_side"), ("flowering_azalea", "flowering_azalea_top", "flowering_azalea_side")):
        t, sd = blk(top), blk(side)
        if t and sd: m[n] = [((0, 0, 0, 16, 16, 16), cube_faces(t, sd), False)]
    return {k: v for k, v in m.items() if v}

def render_custom(model):
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    for box, faces, full in model:
        draw_box(canvas, faces, box, full)
    return canvas.resize((OUT, OUT), Image.LANCZOS)

def flat_icon(img):
    w, h = img.size
    sq = Image.new("RGBA", (max(w, h), max(w, h)), (0, 0, 0, 0))
    sq.paste(img, ((max(w, h) - w) // 2, (max(w, h) - h) // 2))
    return sq.resize((OUT, OUT), Image.NEAREST)

out_ids = []
skipped = []
SAVE = lambda img, n: img.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(os.path.join(OUT_DIR, n + ".png"), optimize=True)
CUST = custom_models()
for n, model in CUST.items():
    SAVE(render_custom(model), n); out_ids.append(n)
sh = ent("shield.png", (2, 2, 14, 24))
if sh: SAVE(flat_icon(sh), "shield"); out_ids.append("shield")
NOT_FLAT = {"copper_chest", "daylight_detector", "scaffolding", "chorus_plant", "chorus_flower"}
for n in ids:
    if n in CUST or n == "shield": continue
    if FLAT.search(n) and n not in NOT_FLAT: continue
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
    SAVE(render(faces, shape), n)
    out_ids.append(n)

with open(os.path.join(ROOT, "NewSMP_BP", "scripts", "icondata3d.js"), "w") as f:
    f.write("// Generated by tools/gen_block_icons.py — ids with a pre-rendered 3D icon in textures/smp/blocks/\n")
    f.write("export const BLOCK_ICONS = new Set(" + json.dumps(out_ids, separators=(",", ":")) + ");\n")
print("rendered", len(out_ids), "skipped (no textures)", len(skipped), skipped[:40])
