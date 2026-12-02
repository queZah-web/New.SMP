"""The roulette stations at spawn (entity smp:roulette, scripts/roulette.js).
A wheel on a golden stand, 2 blocks big, with 8 coloured slices, a golden rim,
lights and a pointer on top. The wheel turns slowly, and fast while someone
spins (entity property smp:spin). smp:kind 0 = tools (purple / gold),
1 = armor (blue / silver).
Writes the textures, the model, the client entity, the render controller and the entity."""
import json, math, os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..")
RP, BP = os.path.join(ROOT, "NewSMP_RP"), os.path.join(ROOT, "NewSMP_BP")
TEX = os.path.join(RP, "textures", "smp", "roulette")
os.makedirs(TEX, exist_ok=True)

S = 64  # wheel face 64x64 px (drawn on a 32x32 px face of the model = 2 blocks)
def hx(c):
    return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) + (255,)

THEMES = {
    "tools": {"slices": ["#7b2cff", "#f5b51e", "#b44dff", "#ffd35a", "#5a17c9", "#e89b0c", "#9a3cff", "#ffe08a"],
              "rim": "#f7c331", "rim_dark": "#8a5a00", "hub": "#2b0f52", "light": "#fff6c2", "icon": "#ffffff"},
    "armor": {"slices": ["#1e6bff", "#c9d1dc", "#3aa0ff", "#eef2f7", "#1647b8", "#a7b1bf", "#58b8ff", "#dfe5ec"],
              "rim": "#dfe6ee", "rim_dark": "#5b6675", "hub": "#0d2350", "light": "#bfe9ff", "icon": "#ffffff"},
}

def wheel(theme):
    t = THEMES[theme]
    im = Image.new("RGBA", (128, 64), (0, 0, 0, 0))  # left 64: wheel face, right: stand / pointer colours
    c = (S - 1) / 2
    for y in range(S):
        for x in range(S):
            dx, dy = x - c, y - c
            r = math.hypot(dx, dy)
            if r > 31.5:
                continue
            if r > 28.5:  # golden rim with a darker edge
                col = hx(t["rim_dark"]) if r > 30.6 else hx(t["rim"])
            elif r < 6:  # hub
                col = hx(t["rim"]) if r > 4.6 else hx(t["hub"])
            else:
                a = (math.degrees(math.atan2(dy, dx)) + 360 + 90) % 360
                k = int(a // 45)
                col = hx(t["slices"][k])
                if r * math.sin(math.radians(min(a % 45, 45 - a % 45))) < 0.75:  # thin lines between slices
                    col = hx(t["rim_dark"])
                elif r > 25.5:  # a lighter band near the rim
                    col = tuple(min(255, v + 30) for v in col[:3]) + (255,)
            im.putpixel((x, y), col)
    # 16 lights on the rim
    for i in range(16):
        ang = math.radians(i * 22.5)
        lx, ly = round(c + 30 * math.cos(ang)), round(c + 30 * math.sin(ang))
        for ox, oy in [(0, 0), (1, 0), (0, 1), (1, 1)]:
            if 0 <= lx + ox < S and 0 <= ly + oy < S:
                im.putpixel((lx + ox, ly + oy), hx(t["light"]))
    # a small white star in each slice
    for k in range(8):
        ang = math.radians(k * 45 + 22.5 - 90)
        sx, sy = round(c + 17 * math.cos(ang)), round(c + 17 * math.sin(ang))
        for ox, oy in [(0, 0), (-1, 0), (1, 0), (0, -1), (0, 1)]:
            im.putpixel((sx + ox, sy + oy), hx(t["icon"]))
    # right side: solid colours for the stand (gold), the back and the pointer (red)
    for y in range(64):
        for x in range(64, 128):
            if y < 16:
                col = hx(t["rim"]) if (x + y) % 6 else hx(t["rim_dark"])
            elif y < 32:
                col = hx(t["rim_dark"])
            elif y < 48:
                col = (220, 30, 40, 255) if (x % 8) else (140, 10, 20, 255)
            else:
                col = hx(t["hub"])
            im.putpixel((x, y), col)
    im.save(os.path.join(TEX, f"{theme}.png"))

for th in THEMES:
    wheel(th)

def face(u, v, w, h):
    return {"uv": [u, v], "uv_size": [w, h]}
SOLID_GOLD, SOLID_DARK, SOLID_RED, SOLID_HUB = face(66, 2, 8, 8), face(66, 18, 8, 8), face(66, 34, 8, 8), face(66, 50, 8, 8)
def solid(f):
    return {k: f for k in ("north", "south", "east", "west", "up", "down")}

geo = {"format_version": "1.12.0", "minecraft:geometry": [{
    "description": {"identifier": "geometry.smp_roulette", "texture_width": 128, "texture_height": 64,
                    "visible_bounds_width": 4, "visible_bounds_height": 5, "visible_bounds_offset": [0, 2, 0]},
    "bones": [
        {"name": "root", "pivot": [0, 0, 0], "cubes": [
            {"origin": [-8, 0, -6], "size": [16, 2, 12], "uv": solid(SOLID_HUB)},       # base
            {"origin": [-6, 2, -4], "size": [12, 1, 8], "uv": solid(SOLID_GOLD)},       # base trim
            {"origin": [-1.5, 3, -1.5], "size": [3, 13, 3], "uv": solid(SOLID_GOLD)},   # post
        ]},
        {"name": "pointer", "parent": "root", "pivot": [0, 50, 0], "cubes": [
            {"origin": [-2, 48, -2.5], "size": [4, 3, 3], "uv": solid(SOLID_RED)},
            {"origin": [-1, 46, -2.5], "size": [2, 2, 3], "uv": solid(SOLID_RED)},
        ]},
        {"name": "wheel", "parent": "root", "pivot": [0, 32, 0], "cubes": [
            {"origin": [-16, 16, -1], "size": [32, 32, 2], "uv": {
                "north": face(0, 0, 64, 64), "south": face(0, 0, 64, 64),
                # the edges of the disc: a see-through corner of the texture (a square
                # box edge turning around the round wheel looked like a frame)
                "east": face(0, 0, 1, 1), "west": face(0, 0, 1, 1), "up": face(0, 0, 1, 1), "down": face(0, 0, 1, 1)}},
        ]},
    ]}]}
json.dump(geo, open(os.path.join(RP, "models", "entity", "smp_roulette.geo.json"), "w"), indent=1)

os.makedirs(os.path.join(RP, "animations"), exist_ok=True)
anim = {"format_version": "1.8.0", "animations": {"animation.smp_roulette.turn": {"loop": True, "bones": {
    "wheel": {"rotation": [0, 0, "v.angle"]},
    "pointer": {"position": [0, "q.property('smp:spin') ? math.sin(q.life_time * 2000) * 0.4 : 0", 0]}}}}}
json.dump(anim, open(os.path.join(RP, "animations", "smp_roulette.animation.json"), "w"), indent=1)

client = {"format_version": "1.10.0", "minecraft:client_entity": {"description": {
    "identifier": "smp:roulette",
    "materials": {"default": "entity_alphatest"},
    "textures": {"tools": "textures/smp/roulette/tools", "armor": "textures/smp/roulette/armor"},
    "geometry": {"default": "geometry.smp_roulette"},
    "animations": {"turn": "animation.smp_roulette.turn"},
    # the angle keeps growing: slowly when idle, very fast while spinning
    "scripts": {"initialize": ["v.angle = 0;"],
                "pre_animation": ["v.angle = v.angle + q.delta_time * (q.property('smp:spin') ? 1080 : 25);"],
                "animate": ["turn"]},
    "render_controllers": ["controller.render.smp_roulette"]}}}
json.dump(client, open(os.path.join(RP, "entity", "roulette.entity.json"), "w"), indent=1)
rc = {"format_version": "1.8.0", "render_controllers": {"controller.render.smp_roulette": {
    "geometry": "Geometry.default", "materials": [{"*": "Material.default"}],
    "textures": ["q.property('smp:kind') == 1 ? Texture.armor : Texture.tools"]}}}
json.dump(rc, open(os.path.join(RP, "render_controllers", "smp_roulette.render_controllers.json"), "w"), indent=1)

ent = {"format_version": "1.21.60", "minecraft:entity": {
    "description": {"identifier": "smp:roulette", "is_spawnable": False, "is_summonable": True,
                    "properties": {"smp:kind": {"type": "int", "range": [0, 1], "default": 0, "client_sync": True},
                                   "smp:spin": {"type": "bool", "default": False, "client_sync": True}}},
    "components": {
        "minecraft:type_family": {"family": ["inanimate", "smp_roulette"]},
        "minecraft:collision_box": {"width": 1.4, "height": 3.0},
        "minecraft:physics": {"has_gravity": False, "has_collision": False},
        "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
        "minecraft:damage_sensor": {"triggers": [{"cause": "all", "deals_damage": "no"}]},
        "minecraft:health": {"value": 1, "max": 1},
        "minecraft:knockback_resistance": {"value": 1},
        "minecraft:fire_immune": True,
        "minecraft:persistent": {},
        "minecraft:nameable": {"always_show": True, "allow_name_tag_renaming": False},
        "minecraft:breathable": {"breathes_air": True, "breathes_water": True, "breathes_lava": True, "breathes_solids": True},
        "minecraft:interact": {"interactions": [{"interact_text": "Spin!", "swing": True}]},
    }}}
json.dump(ent, open(os.path.join(BP, "entities", "roulette.json"), "w"), indent=1)
print("roulette ok")
