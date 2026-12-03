"""Builds the crowns: wearable custom items shown ON TOP of the head (above any helmet)
when held in the off-hand or worn in the helmet slot.

Writes BP/items/crown_*.json, RP/attachables/crown_*.json, RP/models/entity/crown_*.geo.json,
RP/textures/smp/crowns/*.png (model texture + icon), RP/textures/item_texture.json,
RP/render_controllers/smp_crown.render_controllers.json"""
import json, math, os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..")
BP, RP = os.path.join(ROOT, "NewSMP_BP"), os.path.join(ROOT, "NewSMP_RP")
for d in ("items",):
    os.makedirs(os.path.join(BP, d), exist_ok=True)
for d in ("attachables", "models/entity", "textures/smp/crowns", "render_controllers"):
    os.makedirs(os.path.join(RP, d), exist_ok=True)

def hexc(h): return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))

# ------------------------------------------------------------------ crowns
#  colors: metal (light, mid, dark), gem, gem2, accent
CROWNS = [
    {"key": "war", "name": "§4§l⚔ Crown of War", "style": "blades",
     "metal": ("#6b6168", "#4a4248", "#2b2529"), "gem": "#ff2236", "gem2": "#9e0b1c", "accent": "#b3122e"},
    {"key": "wealth", "name": "§6§l$ Crown of Wealth", "style": "orbs",
     "metal": ("#ffe680", "#f5c542", "#b8862a"), "gem": "#36e27a", "gem2": "#67e8f9", "accent": "#d6304a"},
    {"key": "death", "name": "§7§l☠ Crown of Death", "style": "skull",
     "metal": ("#f2d36b", "#c9a43a", "#8a6a1f"), "gem": "#e0213a", "gem2": "#7a0f1c", "accent": "#e8dcc0"},
    {"key": "owner", "name": "§6§l♛ Owner Crown", "style": "royal",
     "metal": ("#fff0a0", "#f2c94c", "#a9781f"), "gem": "#7ef9ff", "gem2": "#d14bff", "accent": "#5a1a8c"},
    {"key": "admin", "name": "§d§l✦ Admin Crown", "style": "tall",
     "metal": ("#e0b8ff", "#a86ee0", "#6a3d99"), "gem": "#ff7ae6", "gem2": "#ffffff", "accent": "#c79bff"},
    {"key": "mod", "name": "§a§l✦ Mod Crown", "style": "orbs",
     "metal": ("#b6ffb0", "#4fd65e", "#24883a"), "gem": "#ffffff", "gem2": "#ffe14d", "accent": "#7ef08a"},
]

# texture: 32x32 with 4x4 swatches
SW = {"metal_l": (0, 0), "metal": (4, 0), "metal_d": (8, 0), "gem": (12, 0), "gem2": (16, 0), "accent": (20, 0),
      "bone": (24, 0), "eye": (28, 0)}

def make_texture(c):
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cols = {"metal_l": hexc(c["metal"][0]), "metal": hexc(c["metal"][1]), "metal_d": hexc(c["metal"][2]),
            "gem": hexc(c["gem"]), "gem2": hexc(c["gem2"]), "accent": hexc(c["accent"]),
            "bone": (226, 214, 186), "eye": (24, 16, 18)}
    for n, (x, y) in SW.items():
        base = cols[n]
        for j in range(4):
            k = 1.18 - j * 0.12   # lighter on top, darker at the bottom (pixel-art shading)
            col = tuple(max(0, min(255, int(v * k))) for v in base) + (255,)
            d.line([(x, y + j), (x + 3, y + j)], fill=col)
        if n in ("gem", "gem2", "metal_l"):
            im.putpixel((x + 1, y + 1), (255, 255, 255, 255))  # shine
    return im, cols

def face(sw):
    x, y = SW[sw]
    return {"uv": [x, y], "uv_size": [4, 4]}

def cube(o, s, sw, top=None, inflate=0):
    f = {k: face(sw) for k in ("north", "south", "east", "west", "down")}
    f["up"] = face(top or sw)
    c = {"origin": o, "size": s, "uv": f}
    if inflate: c["inflate"] = inflate
    return c

def crown_cubes(style):
    Y = 32.4  # top of the head is y=32; helmets sit ~1px higher
    cubes = []
    # band (ring) around the head/helmet
    cubes += [cube([-5.5, Y, -5.5], [11, 3, 1], "metal"), cube([-5.5, Y, 4.5], [11, 3, 1], "metal"),
              cube([-5.5, Y, -4.5], [1, 3, 9], "metal"), cube([4.5, Y, -4.5], [1, 3, 9], "metal")]
    # rim highlight
    cubes += [cube([-5.5, Y, -5.5], [11, 0.6, 1], "metal_d", inflate=0.05), cube([-5.5, Y, 4.5], [11, 0.6, 1], "metal_d", inflate=0.05)]
    T = Y + 3
    # gems on the band
    cubes += [cube([-1, Y + 0.8, -6], [2, 1.6, 0.6], "gem"), cube([-1, Y + 0.8, 5.4], [2, 1.6, 0.6], "gem"),
              cube([-6, Y + 0.8, -1], [0.6, 1.6, 2], "gem"), cube([5.4, Y + 0.8, -1], [0.6, 1.6, 2], "gem")]
    cubes += [cube([-3.8, Y + 1.1, -5.9], [1, 1, 0.5], "gem2"), cube([2.8, Y + 1.1, -5.9], [1, 1, 0.5], "gem2"),
              cube([-3.8, Y + 1.1, 5.4], [1, 1, 0.5], "gem2"), cube([2.8, Y + 1.1, 5.4], [1, 1, 0.5], "gem2")]
    # spikes on each side: positions along the side
    def spikes(heights, tip):
        out = []
        xs = [-4.5, -2.5, -0.5, 1.5, 3.5][: len(heights)] if len(heights) == 5 else [-4.5, -0.5, 3.5]
        for side in ("n", "s", "w", "e"):
            for x, h in zip(xs, heights):
                if side == "n": o = [x, T, -5.5]; s = [1, h, 1]
                elif side == "s": o = [x, T, 4.5]; s = [1, h, 1]
                elif side == "w": o = [-5.5, T, x]; s = [1, h, 1]
                else: o = [4.5, T, x]; s = [1, h, 1]
                out.append(cube(o, s, "metal", top="metal_l"))
                if tip:
                    out.append(cube([o[0] + 0.1, T + h, o[2] + 0.1], [0.8, 0.8, 0.8], tip))
        return out
    if style == "blades":       # tall sharp blades, highest in the middle
        cubes += spikes([3, 4, 6, 4, 3], None)
        cubes += [cube([-0.5, T + 6, -5.5], [1, 1.2, 1], "accent"), cube([-0.5, T + 6, 4.5], [1, 1.2, 1], "accent")]
        cubes += [cube([-1.5, T, -5.8], [3, 2, 0.4], "accent")]   # crimson plate in front
    elif style == "orbs":       # rounded spikes with gems on top
        cubes += spikes([2, 3, 4, 3, 2], "gem2")
        cubes += [cube([-0.8, T + 4, -5.8], [1.6, 1.6, 1.6], "gem")]
    elif style == "tall":       # elegant tall points
        cubes += spikes([3, 5, 3], "gem")
        cubes += [cube([-0.5, T + 5, -5.5], [1, 1.5, 1], "metal_l"), cube([-0.5, T + 5, 4.5], [1, 1.5, 1], "metal_l")]
    elif style == "royal":      # the owner's crown: velvet cap, many points, orb and cross on top
        cubes += spikes([3, 4, 5, 4, 3], "gem")
        cubes += [cube([-4.5, Y + 1, -4.5], [9, 3.2, 9], "accent"),                       # purple velvet cap
                  cube([-3.5, Y + 4.2, -3.5], [7, 1.3, 7], "accent"),
                  cube([-0.5, Y + 5.2, -4.6], [1, 0.8, 9.2], "metal"), cube([-4.6, Y + 5.2, -0.5], [9.2, 0.8, 1], "metal"),  # golden arches
                  cube([-1, Y + 6, -1], [2, 2, 2], "metal_l"),                             # orb
                  cube([-0.4, Y + 8, -0.4], [0.8, 2.4, 0.8], "metal_l"), cube([-1.2, Y + 9, -0.4], [2.4, 0.7, 0.8], "metal_l"),  # cross
                  cube([-1.2, Y + 0.6, -6.1], [2.4, 2.2, 0.7], "gem2"), cube([-1.2, Y + 0.6, 5.4], [2.4, 2.2, 0.7], "gem2")]
    elif style == "skull":      # golden crown with a small skull in front
        cubes += spikes([2, 3, 4, 3, 2], "gem")
        sx, sy, sz = -1.5, Y - 0.6, -7.2
        cubes += [cube([sx, sy + 0.8, sz], [3, 2.2, 1.6], "bone"), cube([sx + 0.4, sy, sz + 0.2], [2.2, 0.9, 1.2], "bone"),
                  cube([sx + 0.4, sy + 1.6, sz - 0.05], [0.8, 0.8, 0.1], "eye"), cube([sx + 1.8, sy + 1.6, sz - 0.05], [0.8, 0.8, 0.1], "eye")]
    return cubes

# worn crown: 81% size, sitting on top of the head / helmet (helmet top is y=33)
SCALE, BASE_Y, NEW_Y = 0.81, 32.4, 32.6  # v3.6: 8% bigger (was 0.75), a little lower on the head (was 33.0)
def small(cubes):
    out = []
    for c in cubes:
        c = json.loads(json.dumps(c))
        o, sz = c["origin"], c["size"]
        c["origin"] = [round(o[0] * SCALE, 3), round(NEW_Y + (o[1] - BASE_Y) * SCALE, 3), round(o[2] * SCALE, 3)]
        c["size"] = [round(v * SCALE, 3) for v in sz]
        if "inflate" in c: c["inflate"] = round(c["inflate"] * SCALE, 3)
        out.append(c)
    return out

# ------------------------------------------------------------------ files
rc = {"format_version": "1.8.0", "render_controllers": {"controller.render.smp_crown": {
    "geometry": "Geometry.default", "materials": [{"*": "Material.default"}], "textures": ["Texture.default"]}}}
json.dump(rc, open(os.path.join(RP, "render_controllers", "smp_crown.render_controllers.json"), "w"), indent=1)

it_path = os.path.join(RP, "textures", "item_texture.json")
item_tex = json.load(open(it_path)) if os.path.exists(it_path) else {"resource_pack_name": "newsmp", "texture_name": "atlas.items", "texture_data": {}}

SIZE, OUT, A = 256, 32, 6.0
B_ = A * 1.12
for c in CROWNS:
    k = c["key"]
    tex, cols = make_texture(c)
    tex.save(os.path.join(RP, "textures", "smp", "crowns", f"{k}.png"))
    cubes = crown_cubes(c["style"])
    geo_cubes = small(cubes)
    geo = {"format_version": "1.16.0", "minecraft:geometry": [{
        "description": {"identifier": f"geometry.smp_crown_{k}", "texture_width": 32, "texture_height": 32,
                        "visible_bounds_width": 3, "visible_bounds_height": 4, "visible_bounds_offset": [0, 2, 0]},
        "bones": [{"name": "smp_crown", "binding": "q.item_slot_to_bone_name('head')", "pivot": [0, 24, 0], "cubes": geo_cubes}]}]}
    json.dump(geo, open(os.path.join(RP, "models", "entity", f"crown_{k}.geo.json"), "w"), indent=1)
    att = {"format_version": "1.10.0", "minecraft:attachable": {"description": {
        "identifier": f"smp:crown_{k}",
        "materials": {"default": "entity_alphatest"},
        "textures": {"default": f"textures/smp/crowns/{k}"},
        "geometry": {"default": f"geometry.smp_crown_{k}"},
        # shown on top of the head (above the helmet) while held in the off-hand
        "render_controllers": [{"controller.render.smp_crown": "c.item_slot == 'off_hand' && !c.is_first_person"}]}}}
    json.dump(att, open(os.path.join(RP, "attachables", f"crown_{k}.json"), "w"), indent=1)
    item = {"format_version": "1.21.60", "minecraft:item": {
        "description": {"identifier": f"smp:crown_{k}", "menu_category": {"category": "equipment"}},
        "components": {
            "minecraft:icon": f"smp_crown_{k}",
            "minecraft:display_name": {"value": c["name"]},
            "minecraft:max_stack_size": 1,
            "minecraft:allow_off_hand": True,
            "minecraft:glint": True,
            "minecraft:tags": {"tags": ["smp:crown"]},
        }}}
    json.dump(item, open(os.path.join(BP, "items", f"crown_{k}.json"), "w"), indent=1)

    # icon: the death crown uses the drawn skull icon; the others are rendered from the model
    icon_path = os.path.join(RP, "textures", "smp", "crowns", f"{k}_icon.png")
    if k != "death" or not os.path.exists(icon_path):
        canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
        # front view with a little depth: draw cubes front-to-back sorted by z (far first)
        dr = ImageDraw.Draw(canvas)
        s = 16.0
        cx, cy = SIZE / 2, SIZE / 2 + 60
        def P(x, y, z): return (cx + x * s + z * 4.5, cy - (y - 32) * s - z * 4.5 * 0.0 + z * 2.2)
        for cu in sorted(cubes, key=lambda q: -(q["origin"][2] + q["size"][2])):
            (x, y, z), (w, h, dd) = cu["origin"], cu["size"]
            sw = [n for n, pos in SW.items() if pos == tuple(cu["uv"]["north"]["uv"])][0]
            col = cols[sw]
            dark = tuple(int(v * 0.65) for v in col)
            top = tuple(min(255, int(v * 1.15)) for v in col)
            # side (east), top, front
            dr.polygon([P(x + w, y, z), P(x + w, y + h, z), P(x + w, y + h, z + dd), P(x + w, y, z + dd)], fill=dark + (255,))
            dr.polygon([P(x, y + h, z), P(x + w, y + h, z), P(x + w, y + h, z + dd), P(x, y + h, z + dd)], fill=top + (255,))
            dr.polygon([P(x, y, z), P(x + w, y, z), P(x + w, y + h, z), P(x, y + h, z)], fill=col + (255,))
        bb = canvas.getbbox()
        canvas = canvas.crop(bb)
        w, h = canvas.size
        side = max(w, h)
        sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        sq.paste(canvas, ((side - w) // 2, (side - h) // 2))
        sq.resize((OUT, OUT), Image.LANCZOS).save(icon_path)
    item_tex["texture_data"][f"smp_crown_{k}"] = {"textures": f"textures/smp/crowns/{k}_icon"}

json.dump(item_tex, open(it_path, "w"), indent=1)
with open(os.path.join(BP, "scripts", "crowndata.js"), "w") as f:
    f.write("// Generated by tools/gen_crowns.py\n")
    f.write("export const CROWN_ITEMS = " + json.dumps({c["key"]: {"id": f"smp:crown_{c['key']}", "name": c["name"],
            "icon": f"textures/smp/crowns/{c['key']}_icon"} for c in CROWNS}, indent=1) + ";\n")
print("crowns:", [c["key"] for c in CROWNS])
