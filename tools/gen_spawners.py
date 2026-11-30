"""Builds the SMP spawners: custom blocks = vanilla spawner cage + a small 3D copy of the real mob model.

Writes:
  NewSMP_BP/blocks/spawner_<mob>.json              block definitions
  NewSMP_RP/models/blocks/spawner_<mob>.geo.json   cage + mini mob geometry (from Mojang's entity models)
  NewSMP_RP/textures/smp/mobs/<mob>.png            mob texture (padded square)
  NewSMP_RP/textures/smp/spawners/<mob>.png        shop icon (isometric render)
  NewSMP_RP/textures/terrain_texture.json          texture names for the blocks
  NewSMP_BP/scripts/spawnerdata.js                 loot, xp, prices for the scripts

Usage: python3 tools/gen_spawners.py <bedrock-samples checkout>"""
import json, math, os, re, sys
from PIL import Image, ImageDraw

BS = sys.argv[1]
RP_SRC = os.path.join(BS, "resource_pack")
ROOT = os.path.join(os.path.dirname(__file__), "..")
BP, RP = os.path.join(ROOT, "NewSMP_BP"), os.path.join(ROOT, "NewSMP_RP")
for d in ("blocks",):
    os.makedirs(os.path.join(BP, d), exist_ok=True)
for d in ("models/blocks", "textures/smp/mobs", "textures/smp/spawners"):
    os.makedirs(os.path.join(RP, d), exist_ok=True)

# ------------------------------------------------------------------ mobs
# loot: [item, min, max, chance]   (per kill)
MOBS = [
    # id, name, model file, geometry id (None = first), texture, xp per kill, loot
    ("zombie", "Zombie", "zombie.geo.json", None, "zombie/zombie", 5,
     [["rotten_flesh", 0, 2, 1], ["iron_ingot", 1, 1, 0.025], ["carrot", 1, 1, 0.025], ["potato", 1, 1, 0.025]]),
    ("skeleton", "Skeleton", "skeleton.geo.json", None, "skeleton/skeleton", 5,
     [["bone", 0, 2, 1], ["arrow", 0, 2, 1]]),
    ("creeper", "Creeper", "creeper.geo.json", "geometry.creeper.v1.8", "creeper/creeper", 5,
     [["gunpowder", 0, 2, 1]]),
    ("spider", "Spider", "spider.geo.json", None, "spider/spider", 5,
     [["string", 0, 2, 1], ["spider_eye", 1, 1, 0.33]]),
    ("cave_spider", "Cave Spider", "spider.geo.json", None, "spider/cave_spider", 5,
     [["string", 0, 2, 1], ["spider_eye", 1, 1, 0.33]]),
    ("husk", "Husk", "husk.geo.json", None, "zombie/husk", 5,
     [["rotten_flesh", 0, 2, 1], ["iron_ingot", 1, 1, 0.025]]),
    ("drowned", "Drowned", "drowned.geo.json", None, "zombie/drowned", 5,
     [["rotten_flesh", 0, 2, 1], ["copper_ingot", 1, 1, 0.11]]),
    ("stray", "Stray", "stray.geo.json", None, "skeleton/stray", 5,
     [["bone", 0, 2, 1], ["arrow", 0, 2, 1]]),
    ("slime", "Slime", "slime.geo.json", None, "slime/slime", 2,
     [["slime_ball", 0, 2, 1]]),
    ("magma_cube", "Magma Cube", "magma_cube.geo.json", None, "slime/magmacube", 2,
     [["magma_cream", 1, 1, 0.25]]),
    ("witch", "Witch", "witch.geo.json", None, "witch", 5,
     [["glowstone_dust", 0, 2, 0.4], ["redstone", 0, 2, 0.4], ["sugar", 0, 2, 0.4], ["gunpowder", 0, 2, 0.4],
      ["spider_eye", 0, 2, 0.4], ["glass_bottle", 0, 2, 0.4], ["stick", 0, 2, 0.4]]),
    ("enderman", "Enderman", "enderman.geo.json", None, "enderman/enderman", 5,
     [["ender_pearl", 1, 1, 0.5]]),
    ("blaze", "Blaze", "blaze.geo.json", None, "blaze", 10,
     [["blaze_rod", 1, 1, 0.5]]),
    ("zombie_pigman", "Zombified Piglin", "zombie_pigman.geo.json", None, "pig/pigzombie", 5,
     [["rotten_flesh", 0, 1, 1], ["gold_nugget", 0, 1, 1], ["gold_ingot", 1, 1, 0.025]]),
    ("wither_skeleton", "Wither Skeleton", "wither_skeleton.geo.json", None, "skeleton/wither_skeleton", 5,
     [["coal", 1, 1, 0.33], ["bone", 0, 2, 1], ["wither_skeleton_skull", 1, 1, 0.005]]),
    ("guardian", "Guardian", "guardian.geo.json", None, "guardian", 10,
     [["prismarine_shard", 0, 2, 1], ["prismarine_crystals", 1, 1, 0.4], ["cod", 1, 1, 0.4]]),
    ("ghast", "Ghast", "ghast.geo.json", None, "ghast/ghast", 5,
     [["ghast_tear", 1, 1, 0.5], ["gunpowder", 0, 2, 1]]),
    ("iron_golem", "Iron Golem", "iron_golem.geo.json", None, "iron_golem/iron_golem", 0,
     [["iron_ingot", 3, 5, 1], ["poppy", 0, 2, 1]]),
    ("cow", "Cow", "cow.geo.json", None, "cow/cow", 2,
     [["leather", 0, 2, 1], ["beef", 1, 3, 1]]),
    ("pig", "Pig", "pig.geo.json", None, "pig/pig", 2,
     [["porkchop", 1, 3, 1]]),
    ("chicken", "Chicken", "chicken.geo.json", None, "chicken/chicken", 2,
     [["feather", 0, 2, 1], ["chicken", 1, 1, 1], ["egg", 1, 1, 0.3]]),
    ("sheep", "Sheep", "sheep.geo.json", "geometry.sheep.sheared.v1.8", "sheep/sheep", 2,
     [["white_wool", 1, 1, 1], ["mutton", 1, 2, 1]]),
    ("squid", "Squid", "squid.geo.json", None, "squid", 2,
     [["ink_sac", 1, 3, 1]]),
    ("glow_squid", "Glow Squid", "glow_squid.geo.json", None, "glow_squid/glow_squid", 2,
     [["glow_ink_sac", 1, 3, 1]]),
]
SKIP_BONES = re.compile(r"(?i)item|hat|armor|^arms$|wool|outer|saddle|helmet|leftsleeve|rightsleeve|jacket|pants|cape|ear")
KILLS_PER_HOUR = 120          # one kill every 30 s while a player is near (see spawners.js)
PAYBACK_HOURS = 40            # spawner price ~= 40 hours of selling its loot
HARD = 2.3                    # harder economy (same factor as the shop prices)
MIN_PRICE = round(15000 * HARD / 500) * 500
# minimum price per spawner (harder mobs cost more even if their loot sells cheap)
TIER_PRICE = {
    "chicken": 15000, "pig": 15000, "sheep": 15000, "cow": 25000, "squid": 15000, "glow_squid": 25000,
    "zombie": 25000, "skeleton": 25000, "spider": 25000, "husk": 25000, "stray": 30000, "drowned": 30000,
    "cave_spider": 30000, "slime": 35000, "zombie_pigman": 35000, "creeper": 40000, "witch": 50000,
    "magma_cube": 50000, "enderman": 75000, "guardian": 80000, "blaze": 90000, "ghast": 100000,
    "wither_skeleton": 150000, "iron_golem": 200000,
}
TIER_PRICE = {k: round(v * HARD / 500) * 500 for k, v in TIER_PRICE.items()}

def load(p):
    return json.loads(re.sub(r"//[^\n]*", "", open(p, encoding="utf-8").read()))

# all geometries, for "child:parent" inheritance (witch -> villager)
GEOS = {}
for f in os.listdir(os.path.join(RP_SRC, "models", "entity")):
    try:
        d = load(os.path.join(RP_SRC, "models", "entity", f))
    except Exception:
        continue
    if "minecraft:geometry" in d:
        for g in d["minecraft:geometry"]:
            desc = g["description"]
            GEOS[desc["identifier"]] = {"tw": desc.get("texture_width", 64), "th": desc.get("texture_height", 64),
                                        "bones": g.get("bones", []), "file": f}
    else:
        for k, g in d.items():
            if not k.startswith("geometry"): continue
            name, _, parent = k.partition(":")
            GEOS[name] = {"tw": g.get("texturewidth", 64), "th": g.get("textureheight", 64), "bones": g.get("bones", []),
                          "parent": parent or None, "file": f}

def resolve(gid):
    g = GEOS[gid]
    if g.get("parent") and g["parent"] in GEOS:
        p = resolve(g["parent"])
        bones = {b["name"]: b for b in p["bones"]}
        for b in g["bones"]: bones[b["name"]] = {**bones.get(b["name"], {}), **b}
        return {**p, **{k: v for k, v in g.items() if k not in ("bones", "parent")}, "bones": list(bones.values()),
                "tw": g.get("tw") or p["tw"], "th": g.get("th") or p["th"]}
    return g

def first_geo(model_file):
    d = load(os.path.join(RP_SRC, "models", "entity", model_file))
    if "minecraft:geometry" in d: return d["minecraft:geometry"][0]["description"]["identifier"]
    return [k for k in d if k.startswith("geometry")][0].split(":")[0]

def tex_file(rel):
    for ext in (".png", ".tga"):
        p = os.path.join(RP_SRC, "textures", "entity", rel + ext)
        if os.path.exists(p): return p
    raise FileNotFoundError(rel)

def box_faces(u, v, w, h, d):
    """Bedrock box-UV -> per-face uv (same layout Blockbench uses)"""
    return {
        "north": ([u + d, v + d], [w, h]),
        "east": ([u, v + d], [d, h]),
        "south": ([u + 2 * d + w, v + d], [w, h]),
        "west": ([u + d + w, v + d], [d, h]),
        "up": ([u + d + w, v + d], [-w, -d]),
        "down": ([u + 2 * w + d, v], [-w, d]),
    }

def mob_cubes(geo):
    """flatten bones (skipping hidden/armor ones) -> list of (bone, cube)"""
    out = []
    hidden = set()
    bones = geo["bones"]
    by = {b["name"]: b for b in bones}
    def is_hidden(b):
        if b.get("neverRender"): return True        # hides only this bone
        while b:                                     # armor / item bones hide their children too
            if SKIP_BONES.search(b.get("name", "")): return True
            b = by.get(b.get("parent"))
        return False
    for b in bones:
        if is_hidden(b): continue
        for c in b.get("cubes", []):
            out.append((b, c))
    return out

# ------------------------------------------------------------------ prices from the shop catalog
cat = open(os.path.join(BP, "scripts", "catalog.js")).read()
CAT = json.loads(cat[cat.index("CATALOG = ") + 10: cat.rindex("]") + 1])
SELL = {n[10:]: s for c in CAT for n, b, s, *_ in c["items"]}

def ev_per_kill(loot):
    return sum(((lo + hi) / 2) * ch * SELL.get(item, 0) for item, lo, hi, ch in loot)

def nice(v):
    for step in (1000, 5000, 10000):
        if v < step * 20: return int(math.ceil(v / step) * step)
    return int(math.ceil(v / 10000) * 10000)

# ------------------------------------------------------------------ build
CAGE_SIZE = 16
terrain_entries = {"smp_spawner_cage": {"textures": "textures/blocks/mob_spawner"}}
script_mobs = []
icon_jobs = []

for mob, name, model, gid, tex, xp, loot in MOBS:
    gid = gid or first_geo(model)
    geo = resolve(gid)
    cubes = mob_cubes(geo)
    tw, th = geo["tw"], geo["th"]
    img = Image.open(tex_file(tex)).convert("RGBA")
    # texture may be bigger than the model expects (e.g. ghast 128x64 for a 64x32 model)
    k = img.size[0] / tw
    W = max(img.size)
    sq = Image.new("RGBA", (W, W), (0, 0, 0, 0)); sq.paste(img, (0, 0))
    sq.save(os.path.join(RP, "textures", "smp", "mobs", f"{mob}.png"))
    terrain_entries[f"smp_mob_{mob}"] = {"textures": f"textures/smp/mobs/{mob}"}

    # model bounds -> scale to fit inside the cage (12 px tall / 11 px wide)
    xs, ys, zs = [], [], []
    for b, c in cubes:
        o, s = c["origin"], c["size"]
        xs += [o[0], o[0] + s[0]]; ys += [o[1], o[1] + s[1]]; zs += [o[2], o[2] + s[2]]
    hgt, wid, dep = max(ys) - min(ys), max(xs) - min(xs), max(zs) - min(zs)
    S = min(11.5 / hgt, 11 / wid, 11 / dep, 1.0)   # never bigger than the real mob
    ox, oy, oz = -(min(xs) + max(xs)) / 2 * S, 2 - min(ys) * S, -(min(zs) + max(zs)) / 2 * S
    T = lambda p: [round(p[0] * S + ox, 4), round(p[1] * S + oy, 4), round(p[2] * S + oz, 4)]

    bones = [{
        "name": "cage", "pivot": [0, 0, 0],
        "cubes": [{"origin": [-8, 0, -8], "size": [16, 16, 16],
                   "uv": {f: {"uv": [0, 0], "uv_size": [W, W]} for f in ("north", "south", "east", "west", "up", "down")}}],
    }]
    mob_bones = {}
    for b, c in cubes:
        bn = b["name"]
        if bn not in mob_bones:
            mb = {"name": "m_" + bn, "pivot": T(b.get("pivot", [0, 0, 0]))}
            rot = b.get("rotation") or b.get("bind_pose_rotation")
            if rot and any(rot): mb["rotation"] = rot
            mb["cubes"] = []
            mob_bones[bn] = mb
        uv = c.get("uv", [0, 0])
        size = c["size"]
        if isinstance(uv, list):
            faces = box_faces(uv[0], uv[1], abs(size[0]), abs(size[1]), abs(size[2]))
            if c.get("mirror") or b.get("mirror"):
                faces["east"], faces["west"] = faces["west"], faces["east"]
                for f in faces: faces[f] = ([faces[f][0][0] + faces[f][1][0], faces[f][0][1]], [-faces[f][1][0], faces[f][1][1]])
        else:
            faces = {f: (v["uv"], v.get("uv_size", [0, 0])) for f, v in uv.items()}
        cube = {"origin": T(c["origin"]), "size": [round(x * S, 4) for x in size],
                "uv": {f: {"uv": [a * k for a in st], "uv_size": [a * k for a in sz], "material_instance": "mob"}
                       for f, (st, sz) in faces.items()}}
        if c.get("inflate"): cube["inflate"] = round(c["inflate"] * S, 4)
        if c.get("rotation") and any(c["rotation"]):
            cube["rotation"] = c["rotation"]; cube["pivot"] = T(c.get("pivot", [0, 0, 0]))
        mob_bones[bn]["cubes"].append(cube)
    # parents (so rotations stack like in the real model)
    names = set(mob_bones)
    for b in geo["bones"]:
        if b["name"] in mob_bones and b.get("parent") in names:
            mob_bones[b["name"]]["parent"] = "m_" + b["parent"]
    bones += list(mob_bones.values())

    geo_out = {"format_version": "1.16.0", "minecraft:geometry": [{
        "description": {"identifier": f"geometry.smp_spawner_{mob}", "texture_width": W, "texture_height": W,
                        "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]},
        "bones": bones}]}
    json.dump(geo_out, open(os.path.join(RP, "models", "blocks", f"spawner_{mob}.geo.json"), "w"), indent=1)

    block = {"format_version": "1.21.60", "minecraft:block": {
        "description": {
            "identifier": f"smp:spawner_{mob}",
            "menu_category": {"category": "items"},
            "traits": {"minecraft:placement_direction": {"enabled_states": ["minecraft:cardinal_direction"]}},
        },
        "components": {
            "minecraft:display_name": f"{name} Spawner",
            "minecraft:geometry": f"geometry.smp_spawner_{mob}",
            "minecraft:material_instances": {
                "*": {"texture": "smp_spawner_cage", "render_method": "alpha_test"},
                "mob": {"texture": f"smp_mob_{mob}", "render_method": "alpha_test"},
            },
            "minecraft:destructible_by_mining": {"seconds_to_destroy": 4},
            "minecraft:destructible_by_explosion": {"explosion_resistance": 1200},
            "minecraft:loot": "loot_tables/empty.json",
            "minecraft:light_dampening": 0,
            "minecraft:map_color": "#1d2b3a",
        },
        "permutations": [
            {"condition": f"q.block_state('minecraft:cardinal_direction') == '{d}'",
             "components": {"minecraft:transformation": {"rotation": [0, r, 0]}}}
            for d, r in (("north", 180), ("south", 0), ("east", 90), ("west", 270))
        ],
    }}
    json.dump(block, open(os.path.join(BP, "blocks", f"spawner_{mob}.json"), "w"), indent=1)

    ev = ev_per_kill(loot)
    price = max(TIER_PRICE.get(mob, MIN_PRICE), nice(ev * KILLS_PER_HOUR * PAYBACK_HOURS + xp * KILLS_PER_HOUR * 4))
    script_mobs.append({"id": f"smp:spawner_{mob}", "mob": mob, "name": f"{name} Spawner", "xp": xp,
                        "loot": [["minecraft:" + i, lo, hi, ch] for i, lo, hi, ch in loot], "price": price,
                        "icon": f"textures/smp/spawners/{mob}"})
    # the icon shows the mob bigger so it is easy to recognise in the shop
    SI = min(14 / hgt, 13.5 / wid, 13.5 / dep, 1.6)
    icon_jobs.append((mob, sq, W, cubes, SI, -(min(xs) + max(xs)) / 2 * SI, 1 - min(ys) * SI, -(min(zs) + max(zs)) / 2 * SI, k))
    print(f"{mob:16s} geo={gid:40s} cubes={len(cubes):2d} scale={S:.2f} price=${price}")

# terrain_texture.json (merge, keeps anything else)
tt_path = os.path.join(RP, "textures", "terrain_texture.json")
tt = json.load(open(tt_path)) if os.path.exists(tt_path) else {"resource_pack_name": "newsmp", "texture_name": "atlas.terrain", "padding": 8, "num_mip_levels": 4, "texture_data": {}}
tt["texture_data"].update(terrain_entries)
json.dump(tt, open(tt_path, "w"), indent=1)

# block sounds (resource pack blocks.json)
bj_path = os.path.join(RP, "blocks.json")
bj = json.load(open(bj_path)) if os.path.exists(bj_path) else {"format_version": [1, 1, 0]}
for m in script_mobs: bj[m["id"]] = {"sound": "metal"}
json.dump(bj, open(bj_path, "w"), indent=1)

# empty loot table (the script drops the spawner itself when mined with silk touch)
os.makedirs(os.path.join(BP, "loot_tables"), exist_ok=True)
json.dump({"pools": []}, open(os.path.join(BP, "loot_tables", "empty.json"), "w"))

with open(os.path.join(BP, "scripts", "spawnerdata.js"), "w") as f:
    f.write("// Generated by tools/gen_spawners.py — spawner loot (per kill: [item, min, max, chance]), xp and price\n")
    f.write("export const SPAWNERS = " + json.dumps(script_mobs, indent=1) + ";\n")

# ------------------------------------------------------------------ shop icons (isometric render, like gen_block_icons)
SIZE, OUT, A = 256, 64, 7.3
B_ = A * 1.12
CX, CY = SIZE / 2, SIZE / 2 + 8 * (B_ - A)
def proj(x, y, z):  # block space: x,z in -8..8 -> 0..16
    x += 8; z += 8
    return (CX + (x - z) * A, CY + (x + z) * A / 2 - y * B_)

def shade(img, f):
    r, g, b, a = img.split()
    return Image.merge("RGBA", [c.point(lambda v: int(v * f)) for c in (r, g, b)] + [a])

def face(canvas, tex, uv, uvs, p0, p1, p2, f, alpha=1.0):
    (u, v), (w, h) = uv, uvs
    if w == 0 or h == 0: return
    x0, x1 = sorted((u, u + w)); y0, y1 = sorted((v, v + h))
    t = tex.crop((int(x0), int(y0), max(int(x0) + 1, int(math.ceil(x1))), max(int(y0) + 1, int(math.ceil(y1)))))
    if w < 0: t = t.transpose(Image.FLIP_LEFT_RIGHT)
    if h < 0: t = t.transpose(Image.FLIP_TOP_BOTTOM)
    t = shade(t, f)
    tw_, th_ = t.size
    (ax, ay), (bx, by), (cx_, cy_) = p0, p1, p2
    ux, uy, vx, vy = bx - ax, by - ay, cx_ - ax, cy_ - ay
    det = ux * vy - uy * vx
    if abs(det) < 1e-6: return
    ia, ib, ic, id_ = vy / det, -vx / det, -uy / det, ux / det
    coef = (ia * tw_, ib * tw_, -(ia * ax + ib * ay) * tw_, ic * th_, id_ * th_, -(ic * ax + id_ * ay) * th_)
    layer = t.transform((SIZE, SIZE), Image.AFFINE, coef, resample=Image.NEAREST)
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).polygon([p0, p1, (bx + vx, by + vy), p2], fill=255)
    a_ = Image.composite(layer.getchannel("A"), Image.new("L", (SIZE, SIZE), 0), mask)
    if alpha < 1: a_ = a_.point(lambda v: int(v * alpha))
    layer.putalpha(a_)
    canvas.alpha_composite(layer)

cage = Image.open(os.path.join(RP_SRC, "textures", "blocks", "mob_spawner.png")).convert("RGBA")
for mob, sq, W, cubes, S, ox, oy, oz, k in icon_jobs:
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    # cage back faces first (seen through the bars)
    face(canvas, cage, (0, 0), (16, 16), proj(-8, 16, -8), proj(8, 16, -8), proj(-8, 0, -8), 0.55)
    face(canvas, cage, (0, 0), (16, 16), proj(-8, 16, 8), proj(-8, 16, -8), proj(-8, 0, 8), 0.55)
    items = []
    for b, c in cubes:
        o, s = c["origin"], c["size"]
        x0, y0, z0 = o[0] * S + ox, o[1] * S + oy, o[2] * S + oz
        x1, y1, z1 = x0 + s[0] * S, y0 + s[1] * S, z0 + s[2] * S
        uv = c.get("uv", [0, 0])
        F = box_faces(uv[0], uv[1], abs(s[0]), abs(s[1]), abs(s[2])) if isinstance(uv, list) else \
            {f: (v["uv"], v.get("uv_size", [0, 0])) for f, v in uv.items()}
        rot = b.get("rotation") or [0, 0, 0]
        if abs(abs(rot[0]) - 90) < 1 and not rot[1] and not rot[2]:
            # body lying down (cow, pig, sheep): turn the box 90 degrees around X at the bone pivot
            pv = b.get("pivot", [0, 0, 0]); py, pz = pv[1] * S + oy, pv[2] * S + oz
            ny0, ny1 = sorted((py - (z0 - pz), py - (z1 - pz)))
            nz0, nz1 = sorted((pz + (y0 - py), pz + (y1 - py)))
            y0, y1, z0, z1 = ny0, ny1, nz0, nz1
            F = {"north": F["up"], "south": F["down"], "up": F["south"], "down": F["north"], "east": F["east"], "west": F["west"]}
        items.append(((x0 + z0 + x1 + z1) / 2 + y0 * 0.01, x0, y0, z0, x1, y1, z1, F))
    for _, x0, y0, z0, x1, y1, z1, F in sorted(items):
        # mob front (north in model space) faces the viewer on the left side
        if "south" in F:
            st, sz = F["north"]
            face(canvas, sq, (st[0] * k, st[1] * k), (sz[0] * k, sz[1] * k), proj(x0, y1, z1), proj(x1, y1, z1), proj(x0, y0, z1), 0.85)
        if "east" in F:
            st, sz = F["east"]
            face(canvas, sq, (st[0] * k, st[1] * k), (sz[0] * k, sz[1] * k), proj(x1, y1, z1), proj(x1, y1, z0), proj(x1, y0, z1), 0.65)
        if "up" in F:
            st, sz = F["up"]
            face(canvas, sq, (st[0] * k, st[1] * k), (sz[0] * k, sz[1] * k), proj(x0, y1, z0), proj(x1, y1, z0), proj(x0, y1, z1), 1.0)
    # cage front faces on top
    face(canvas, cage, (0, 0), (16, 16), proj(8, 16, 8), proj(8, 16, -8), proj(8, 0, 8), 0.7, 0.45)
    face(canvas, cage, (0, 0), (16, 16), proj(-8, 16, 8), proj(8, 16, 8), proj(-8, 0, 8), 0.85, 0.45)
    face(canvas, cage, (0, 0), (16, 16), proj(-8, 16, -8), proj(8, 16, -8), proj(-8, 16, 8), 1.0, 0.6)
    canvas.resize((OUT, OUT), Image.LANCZOS).save(os.path.join(RP, "textures", "smp", "spawners", f"{mob}.png"))
print("done:", len(script_mobs), "spawners")
