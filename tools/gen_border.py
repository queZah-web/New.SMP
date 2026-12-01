"""World border wall like Minecraft Java: blue diagonal lines (still, not moving).
Panels (entity smp:border_wall) are 16 blocks wide and 32 high; border.js puts them
on the border line next to players, starting exactly at a corner, and the last one
is made narrower (entity property smp:w = width in blocks) so the wall stops exactly
at the next corner: a clean square that never sticks out.
The lines use a cut-out material (pixels are either solid or empty), so nothing
behind the wall (water, glass...) can disappear.
Writes the texture, model, animation, client entity, render controller and the entity."""
import json, os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..")
RP, BP = os.path.join(ROOT, "NewSMP_RP"), os.path.join(ROOT, "NewSMP_BP")
TEX = os.path.join(RP, "textures", "smp", "border")
os.makedirs(TEX, exist_ok=True)
for f in os.listdir(TEX):  # old animated textures
    if f.startswith("wall_"): os.remove(os.path.join(TEX, f))
PX, W, H = 16, 16, 32            # pixels per block, panel width / height in blocks
COLOR = (70, 165, 255, 255)
im = Image.new("RGBA", (W * PX, H * PX), (0, 0, 0, 0))
px = im.load()
for y in range(H * PX):
    for x in range(W * PX):
        if (x + y) % 16 < 3:      # one line per block, 3 px thick
            px[x, y] = COLOR
im.save(os.path.join(TEX, "wall.png"), optimize=True)

SX, SY = W * PX, H * PX
def plane(axis):
    if axis == "z":   # along x (north / south border); starts at x = 0
        cube = {"origin": [0, 0, 0], "size": [SX, SY, 0],
                "uv": {"north": {"uv": [0, 0], "uv_size": [SX, SY]}, "south": {"uv": [0, 0], "uv_size": [SX, SY]}}}
    else:             # along z (east / west border); starts at z = 0
        cube = {"origin": [0, 0, 0], "size": [0, SY, SX],
                "uv": {"east": {"uv": [0, 0], "uv_size": [SX, SY]}, "west": {"uv": [0, 0], "uv_size": [SX, SY]}}}
    return {"description": {"identifier": f"geometry.smp_border_{axis}", "texture_width": SX, "texture_height": SY,
                            "visible_bounds_width": 40, "visible_bounds_height": 40, "visible_bounds_offset": [0, H / 2, 0]},
            "bones": [{"name": "wall", "pivot": [0, 0, 0], "cubes": [cube]}]}
json.dump({"format_version": "1.12.0", "minecraft:geometry": [plane("z"), plane("x")]},
          open(os.path.join(RP, "models", "entity", "smp_border.geo.json"), "w"), indent=1)

# the last panel before a corner is narrower: scale along the wall = w / 16
os.makedirs(os.path.join(RP, "animations"), exist_ok=True)
anim = {"format_version": "1.8.0", "animations": {"animation.smp_border.width": {"loop": True, "bones": {"wall": {"scale": [
    "q.property('smp:axis') == 1 ? 1 : q.property('smp:w') / 16", 1, "q.property('smp:axis') == 1 ? q.property('smp:w') / 16 : 1"]}}}}}
json.dump(anim, open(os.path.join(RP, "animations", "smp_border.animation.json"), "w"), indent=1)

client = {"format_version": "1.10.0", "minecraft:client_entity": {"description": {
    "identifier": "smp:border_wall",
    "materials": {"default": "entity_alphatest"},
    "textures": {"default": "textures/smp/border/wall"},
    "geometry": {"z": "geometry.smp_border_z", "x": "geometry.smp_border_x"},
    "animations": {"width": "animation.smp_border.width"},
    "scripts": {"animate": ["width"]},
    "render_controllers": ["controller.render.smp_border"]}}}
json.dump(client, open(os.path.join(RP, "entity", "border_wall.entity.json"), "w"), indent=1)
rc = {"format_version": "1.8.0", "render_controllers": {"controller.render.smp_border": {
    "geometry": "q.property('smp:axis') == 1 ? Geometry.x : Geometry.z",
    "materials": [{"*": "Material.default"}],
    "textures": ["Texture.default"],
    "ignore_lighting": True}}}
json.dump(rc, open(os.path.join(RP, "render_controllers", "smp_border.render_controllers.json"), "w"), indent=1)

ent = {"format_version": "1.21.60", "minecraft:entity": {
    "description": {"identifier": "smp:border_wall", "is_spawnable": False, "is_summonable": True,
                    "properties": {"smp:axis": {"type": "int", "range": [0, 1], "default": 0, "client_sync": True},
                                   "smp:w": {"type": "int", "range": [1, W], "default": W, "client_sync": True}}},
    "components": {
        "minecraft:type_family": {"family": ["inanimate", "smp_border"]},
        "minecraft:collision_box": {"width": 0.01, "height": 0.01},
        "minecraft:physics": {"has_gravity": False, "has_collision": False},
        "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
        "minecraft:damage_sensor": {"triggers": [{"cause": "all", "deals_damage": "no"}]},
        "minecraft:health": {"value": 1, "max": 1},
        "minecraft:knockback_resistance": {"value": 1},
        "minecraft:fire_immune": True,
        "minecraft:breathable": {"breathes_air": True, "breathes_water": True, "breathes_lava": True, "breathes_solids": True},
        "minecraft:conditional_bandwidth_optimization": {},
    }}}
json.dump(ent, open(os.path.join(BP, "entities", "border_wall.json"), "w"), indent=1)
print("border wall ok")
