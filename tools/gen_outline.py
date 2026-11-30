"""Block outline (wireframe cube) shown around the blocks the Hammer / Vein Miner /
Timber will break. One small entity per block: 12 thin edges, exactly 1 block big
(+ a hair so it is drawn on top of the block faces), glowing so it is clear in caves.
Colours: 8 textures picked with the entity property smp:color."""
import json, os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..")
RP, BP = os.path.join(ROOT, "NewSMP_RP"), os.path.join(ROOT, "NewSMP_BP")
COLORS = [("white", (255, 255, 255)), ("aqua", (60, 230, 255)), ("lime", (110, 255, 80)), ("yellow", (255, 225, 60)),
          ("orange", (255, 150, 40)), ("red", (255, 70, 70)), ("pink", (255, 110, 220)), ("purple", (180, 100, 255))]

os.makedirs(os.path.join(RP, "textures", "smp", "outline"), exist_ok=True)
for name, rgb in COLORS:
    # opaque colour; "ignore_lighting" in the render controller keeps it bright in caves
    Image.new("RGBA", (4, 4), rgb + (255,)).save(os.path.join(RP, "textures", "smp", "outline", f"{name}.png"))

T = 0.32   # line thickness (pixels, 16 = one block)
E = 0.06   # how far the lines sit outside the block
lo, hi = -8 - E, 8 + E
cubes = []
def box(x0, y0, z0, x1, y1, z1):
    cubes.append({"origin": [x0, y0, z0], "size": [x1 - x0, y1 - y0, z1 - z0], "uv": [0, 0]})
ylo, yhi = 0 - E, 16 + E
for y in (ylo, yhi - T):                       # 4 edges on the bottom and 4 on the top
    box(lo, y, lo, hi, y + T, lo + T); box(lo, y, hi - T, hi, y + T, hi)
    box(lo, y, lo, lo + T, y + T, hi); box(hi - T, y, lo, hi, y + T, hi)
for x in (lo, hi - T):                         # 4 standing edges
    for z in (lo, hi - T):
        box(x, ylo, z, x + T, yhi, z + T)
geo = {"format_version": "1.12.0", "minecraft:geometry": [{
    "description": {"identifier": "geometry.smp_outline", "texture_width": 4, "texture_height": 4,
                    "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]},
    "bones": [{"name": "outline", "pivot": [0, 0, 0], "cubes": cubes}]}]}
json.dump(geo, open(os.path.join(RP, "models", "entity", "smp_outline.geo.json"), "w"), indent=1)

client = {"format_version": "1.10.0", "minecraft:client_entity": {"description": {
    "identifier": "smp:outline",
    "materials": {"default": "entity_alphatest"},
    "textures": {name: f"textures/smp/outline/{name}" for name, _ in COLORS},
    "geometry": {"default": "geometry.smp_outline"},
    "render_controllers": ["controller.render.smp_outline"]}}}
json.dump(client, open(os.path.join(RP, "entity", "outline.entity.json"), "w"), indent=1)
rc = {"format_version": "1.8.0", "render_controllers": {"controller.render.smp_outline": {
    "arrays": {"textures": {"Array.colors": [f"Texture.{name}" for name, _ in COLORS]}},
    "geometry": "Geometry.default",
    "materials": [{"*": "Material.default"}],
    "textures": ["Array.colors[q.property('smp:color')]"],
    "ignore_lighting": True}}}
json.dump(rc, open(os.path.join(RP, "render_controllers", "smp_outline.render_controllers.json"), "w"), indent=1)

ent = {"format_version": "1.21.60", "minecraft:entity": {
    "description": {"identifier": "smp:outline", "is_spawnable": False, "is_summonable": True,
                    "properties": {"smp:color": {"type": "int", "range": [0, len(COLORS) - 1], "default": 0, "client_sync": True}}},
    "components": {
        "minecraft:type_family": {"family": ["inanimate", "smp_outline"]},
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
json.dump(ent, open(os.path.join(BP, "entities", "outline.json"), "w"), indent=1)
print("outline ok:", len(cubes), "edges")
