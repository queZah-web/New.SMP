"""Builds the one-block farms (custom blocks, work like the spawners: no mobs, loot is stored inside).

  Cobblestone Generator : lava + water + cobblestone on a stone brick base
  Gold Farm             : obsidian nether portal on nether bricks, with gold blocks
  Sugar Cane Farm       : sand + water channel + sugar cane (bone meal makes it faster)

Writes BP/blocks/farm_*.json, RP/models/blocks/farm_*.geo.json, RP/textures/smp/farm/*.png,
RP/textures/smp/farms/*.png (shop icons), terrain_texture.json entries, BP/scripts/farmdata.js

Usage: python3 tools/gen_farms.py <bedrock-samples checkout>"""
import json, math, os, sys
from PIL import Image, ImageDraw

BS = sys.argv[1]
SRC = os.path.join(BS, "resource_pack", "textures", "blocks")
ROOT = os.path.join(os.path.dirname(__file__), "..")
BP, RP = os.path.join(ROOT, "NewSMP_BP"), os.path.join(ROOT, "NewSMP_RP")
for d in ("textures/smp/farm", "textures/smp/farms", "models/blocks"):
    os.makedirs(os.path.join(RP, d), exist_ok=True)

def tex(name, opaque=False):
    for ext in (".png", ".tga"):
        p = os.path.join(SRC, name + ext)
        if os.path.exists(p):
            im = Image.open(p).convert("RGBA")
            w, h = im.size
            if h > w: im = im.crop((0, 0, w, w))       # animated -> first frame
            if im.size != (16, 16): im = im.resize((16, 16), Image.NEAREST)
            if opaque:
                px = im.load()
                for y in range(16):
                    for x in range(16):
                        r, g, b, a = px[x, y]
                        px[x, y] = (r, g, b, 255)
            return im
    raise FileNotFoundError(name)

TEXTURES = {  # material name -> (source texture, make opaque)
    "stonebrick": ("stonebrick", False), "cobble": ("cobblestone", False), "lava": ("lava_still", True),
    "water": ("water_still", True), "obsidian": ("obsidian", False), "portal": ("portal", True),
    "gold": ("gold_block", False), "netherbrick": ("nether_brick", False), "sand": ("sand", False),
    "cane": ("reeds", False), "bone_top": ("bone_block_top", False), "bone_side": ("bone_block_side", False),
    "smooth": ("stone_slab_top", False), "magma": ("magma", False),
}
IMG = {}
terrain = {}
for m, (src, opq) in TEXTURES.items():
    im = tex(src, opq)
    im.save(os.path.join(RP, "textures", "smp", "farm", f"{m}.png"))
    IMG[m] = im
    terrain[f"smp_farm_{m}"] = {"textures": f"textures/smp/farm/{m}"}

# ------------------------------------------------------------------ shapes
def box(x0, y0, z0, x1, y1, z1, mat, top=None, bottom=None):
    """axis-aligned cube; uv keeps 1 texel per pixel. mat may be overridden for top/bottom"""
    sx, sy, sz = x1 - x0, y1 - y0, z1 - z0
    face = lambda w, h, m: {"uv": [0, 0], "uv_size": [min(w, 16), min(h, 16)], "material_instance": m}
    return {"kind": "box", "b": (x0, y0, z0, x1, y1, z1), "cube": {
        "origin": [x0, y0, z0], "size": [sx, sy, sz],
        "uv": {"north": face(sx, sy, mat), "south": face(sx, sy, mat), "east": face(sz, sy, mat),
               "west": face(sz, sy, mat), "up": face(sx, sz, top or mat), "down": face(sx, sz, bottom or mat)}},
        "mats": {"side": mat, "up": top or mat}}

def plane(cx, cz, w, y0, y1, angle, mat):
    """vertical, zero-thickness plane (for plants), rotated around Y"""
    f = {"uv": [0, 16 - (y1 - y0)], "uv_size": [16, y1 - y0], "material_instance": mat}
    return {"kind": "plane", "c": (cx, cz, w, y0, y1, angle), "mat": mat, "cube": {
        "origin": [cx - w / 2, y0, cz], "size": [w, y1 - y0, 0], "pivot": [cx, y0, cz], "rotation": [0, angle, 0],
        "uv": {"north": f, "south": f}}}

FARMS = [
    {
        "key": "cobblestone", "name": "Cobblestone Generator", "price": 46000, "xp": 0,
        "loot": [["cobblestone", 4, 6, 1], ["stone", 1, 2, 0.1]],
        "parts": [
            box(-8, 0, -8, 8, 2, 8, "stonebrick", top="smooth"),
            *[box(x, 2, z, x + 2, 9, z + 2, "stonebrick") for x, z in ((-8, -8), (6, -8), (-8, 6), (6, 6))],
            box(-7, 2, -3, -2, 6, 3, "lava"),
            box(2, 2, -3, 7, 6, 3, "water"),
            box(-2, 2, -3, 2, 7, 3, "cobble"),
            box(-1.5, 7, -1.5, 1.5, 9, 1.5, "cobble"),
        ],
    },
    {
        "key": "gold", "name": "Gold Farm", "price": 140000, "xp": 5,
        "loot": [["gold_nugget", 1, 3, 1], ["rotten_flesh", 0, 1, 1], ["gold_ingot", 1, 1, 0.1], ["golden_sword", 1, 1, 0.03]],
        "parts": [
            box(-8, 0, -8, 8, 2, 8, "netherbrick"),
            box(-6, 2, -1, -4, 16, 1, "obsidian"), box(4, 2, -1, 6, 16, 1, "obsidian"),
            box(-4, 14, -1, 4, 16, 1, "obsidian"), box(-4, 2, -1, 4, 4, 1, "obsidian"),
            box(-4, 4, -0.3, 4, 14, 0.3, "portal"),
            box(-7, 2, 3, -3, 6, 7, "gold"), box(3, 2, 3, 7, 6, 7, "gold"),
            box(-7, 2, -7, -5, 3, -5, "magma"), box(5, 2, -7, 7, 3, -5, "magma"),
        ],
    },
    {
        "key": "sugarcane", "name": "Sugar Cane Farm", "price": 58000, "xp": 0,
        "loot": [["sugar_cane", 2, 4, 1]],
        "fuel": {"minecraft:bone_meal": 1, "minecraft:bone": 2, "minecraft:bone_block": 6}, "boost": 1.5,
        "parts": [
            box(-8, 0, -8, 8, 3, 8, "sand"),
            box(-8, 3, -1, 8, 3.5, 1, "water"),
            box(-8, 3, -8, -6, 5, -6, "bone_side", top="bone_top"), box(6, 3, 6, 8, 5, 8, "bone_side", top="bone_top"),
            *[p for x in (-5, 0, 5) for z in (-4.5, 4.5)
              for p in (plane(x, z, 5, 3, 15, 45, "cane"), plane(x, z, 5, 3, 15, -45, "cane"))],
        ],
    },
]

# ------------------------------------------------------------------ write blocks + geometry
def mat_name(m): return f"smp_farm_{m}"
script = []
for f in FARMS:
    fid = f"smp:farm_{f['key']}"
    mats = sorted({c["cube"]["uv"][k]["material_instance"] for c in f["parts"] for k in c["cube"]["uv"]})
    geo = {"format_version": "1.16.0", "minecraft:geometry": [{
        "description": {"identifier": f"geometry.smp_farm_{f['key']}", "texture_width": 16, "texture_height": 16,
                        "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]},
        "bones": [{"name": "farm", "pivot": [0, 0, 0], "cubes": [c["cube"] for c in f["parts"]]}]}]}
    json.dump(geo, open(os.path.join(RP, "models", "blocks", f"farm_{f['key']}.geo.json"), "w"), indent=1)
    first = mats[0]
    block = {"format_version": "1.21.60", "minecraft:block": {
        "description": {"identifier": fid, "menu_category": {"category": "items"},
                        "traits": {"minecraft:placement_direction": {"enabled_states": ["minecraft:cardinal_direction"]}}},
        "components": {
            "minecraft:display_name": f["name"],
            "minecraft:geometry": f"geometry.smp_farm_{f['key']}",
            "minecraft:material_instances": {"*": {"texture": mat_name(first), "render_method": "alpha_test"},
                                             **{m: {"texture": mat_name(m), "render_method": "alpha_test"} for m in mats}},
            "minecraft:destructible_by_mining": {"seconds_to_destroy": 4},
            "minecraft:destructible_by_explosion": {"explosion_resistance": 1200},
            "minecraft:loot": "loot_tables/empty.json",
            "minecraft:light_dampening": 0,
            "minecraft:map_color": "#6b6b6b",
        },
        "permutations": [
            {"condition": f"q.block_state('minecraft:cardinal_direction') == '{d}'",
             "components": {"minecraft:transformation": {"rotation": [0, r, 0]}}}
            for d, r in (("north", 180), ("south", 0), ("east", 90), ("west", 270))
        ],
    }}
    json.dump(block, open(os.path.join(BP, "blocks", f"farm_{f['key']}.json"), "w"), indent=1)
    entry = {"id": fid, "name": f["name"], "kind": "farm", "xp": f["xp"], "price": f["price"],
             "loot": [["minecraft:" + i, lo, hi, ch] for i, lo, hi, ch in f["loot"]],
             "icon": f"textures/smp/farms/{f['key']}"}
    if "fuel" in f: entry["fuel"], entry["boost"] = f["fuel"], f["boost"]
    script.append(entry)

tt_path = os.path.join(RP, "textures", "terrain_texture.json")
tt = json.load(open(tt_path))
tt["texture_data"].update(terrain)
json.dump(tt, open(tt_path, "w"), indent=1)
bj_path = os.path.join(RP, "blocks.json")
bj = json.load(open(bj_path))
for e in script: bj[e["id"]] = {"sound": "stone"}
json.dump(bj, open(bj_path, "w"), indent=1)

with open(os.path.join(BP, "scripts", "farmdata.js"), "w") as fh:
    fh.write("// Generated by tools/gen_farms.py — one-block farms (loot per cycle: [item, min, max, chance])\n")
    fh.write("export const FARMS = " + json.dumps(script, indent=1) + ";\n")

# ------------------------------------------------------------------ icons
SIZE, OUT, A = 256, 64, 7.3
B_ = A * 1.12
CX, CY = SIZE / 2, SIZE / 2 + 8 * (B_ - A)
def proj(x, y, z):
    x += 8; z += 8
    return (CX + (x - z) * A, CY + (x + z) * A / 2 - y * B_)

def shade(img, f):
    r, g, b, a = img.split()
    return Image.merge("RGBA", [c.point(lambda v: int(v * f)) for c in (r, g, b)] + [a])

def face(canvas, t, p0, p1, p2, f):
    t = shade(t, f)
    tw, th = t.size
    (ax, ay), (bx, by), (cx_, cy_) = p0, p1, p2
    ux, uy, vx, vy = bx - ax, by - ay, cx_ - ax, cy_ - ay
    det = ux * vy - uy * vx
    if abs(det) < 1e-6: return
    ia, ib, ic, id_ = vy / det, -vx / det, -uy / det, ux / det
    coef = (ia * tw, ib * tw, -(ia * ax + ib * ay) * tw, ic * th, id_ * th, -(ic * ax + id_ * ay) * th)
    layer = t.transform((SIZE, SIZE), Image.AFFINE, coef, resample=Image.NEAREST)
    mask = Image.new("L", (SIZE, SIZE), 0)
    pts = [p0, p1, (bx + vx, by + vy), p2]
    c0 = (sum(p[0] for p in pts) / 4, sum(p[1] for p in pts) / 4)
    pts = [(px + (px - c0[0]) * 0.015, py + (py - c0[1]) * 0.015) for px, py in pts]
    ImageDraw.Draw(mask).polygon(pts, fill=255)
    layer.putalpha(Image.composite(layer.getchannel("A"), Image.new("L", (SIZE, SIZE), 0), mask))
    canvas.alpha_composite(layer)

def crop(im, w, h):
    return im.crop((0, 0, max(1, int(min(w, 16))), max(1, int(min(h, 16)))))

for f in FARMS:
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    def depth(p):
        if p["kind"] == "box":
            x0, y0, z0, x1, y1, z1 = p["b"]; return ((x0 + x1) / 2 + (z0 + z1) / 2, y0)
        cx, cz, w, y0, y1, a = p["c"]; return (cx + cz, y0)
    for p in sorted(f["parts"], key=depth):
        if p["kind"] == "box":
            x0, y0, z0, x1, y1, z1 = p["b"]
            side, up = IMG[p["mats"]["side"]], IMG[p["mats"]["up"]]
            face(canvas, crop(side, z1 - z0, y1 - y0), proj(x1, y1, z1), proj(x1, y1, z0), proj(x1, y0, z1), 0.64)
            face(canvas, crop(side, x1 - x0, y1 - y0), proj(x0, y1, z1), proj(x1, y1, z1), proj(x0, y0, z1), 0.82)
            face(canvas, crop(up, x1 - x0, z1 - z0), proj(x0, y1, z0), proj(x1, y1, z0), proj(x0, y1, z1), 1.0)
        else:
            cx, cz, w, y0, y1, a = p["c"]
            r = math.radians(a)
            dx, dz = math.cos(r) * w / 2, -math.sin(r) * w / 2
            t = IMG[p["mat"]].crop((0, 16 - int(y1 - y0), 16, 16))
            face(canvas, t, proj(cx - dx, y1, cz - dz), proj(cx + dx, y1, cz + dz), proj(cx - dx, y0, cz - dz), 0.9)
    canvas.resize((OUT, OUT), Image.LANCZOS).save(os.path.join(RP, "textures", "smp", "farms", f"{f['key']}.png"))
print("farms:", [e["name"] for e in script])
