"""World border wall like Minecraft Java: blue diagonal stripes, see-through,
slowly moving, stronger when you are close. Panels of 32 x 32 blocks (entity
smp:border_wall) are put on the border line next to players (border.js).
Writes the textures, model, client entity, render controller and the entity."""
import json, os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..")
RP, BP = os.path.join(ROOT, "NewSMP_RP"), os.path.join(ROOT, "NewSMP_BP")
TEX = os.path.join(RP, "textures", "smp", "border")
os.makedirs(TEX, exist_ok=True)
PX = 16          # pixels per block
BLOCKS = 32      # panel size in blocks
SIZE = PX * BLOCKS
COLOR = (32, 160, 255)
FADES = [70, 120, 190]   # far, middle, near (alpha of the stripes)
FRAMES = 4

names = []
for f, a in enumerate(FADES):
    for fr in range(FRAMES):
        im = Image.new("RGBA", (SIZE, SIZE), COLOR + (0,))
        px = im.load()
        shift = fr * 2
        for y in range(SIZE):
            for x in range(SIZE):
                d = (x + y + shift) % 8          # thin diagonal lines like Java's force field
                if d < 2:
                    px[x, y] = COLOR + (a,)
                elif d == 2:
                    px[x, y] = COLOR + (a // 3,)
        name = f"wall_{f}_{fr}"
        im.save(os.path.join(TEX, name + ".png"), optimize=True)
        names.append(name)

H = SIZE // 2
def plane(axis):
    if axis == "z":  # the panel stands along x (for the north / south border)
        cube = {"origin": [-H, 0, 0], "size": [SIZE, SIZE, 0],
                "uv": {"north": {"uv": [0, 0], "uv_size": [SIZE, SIZE]}, "south": {"uv": [0, 0], "uv_size": [SIZE, SIZE]}}}
    else:            # the panel stands along z (for the east / west border)
        cube = {"origin": [0, 0, -H], "size": [0, SIZE, SIZE],
                "uv": {"east": {"uv": [0, 0], "uv_size": [SIZE, SIZE]}, "west": {"uv": [0, 0], "uv_size": [SIZE, SIZE]}}}
    return {"description": {"identifier": f"geometry.smp_border_{axis}", "texture_width": SIZE, "texture_height": SIZE,
                            "visible_bounds_width": BLOCKS + 8, "visible_bounds_height": BLOCKS + 8, "visible_bounds_offset": [0, BLOCKS / 2, 0]},
            "bones": [{"name": "wall", "pivot": [0, 0, 0], "cubes": [cube]}]}
json.dump({"format_version": "1.12.0", "minecraft:geometry": [plane("z"), plane("x")]},
          open(os.path.join(RP, "models", "entity", "smp_border.geo.json"), "w"), indent=1)

client = {"format_version": "1.10.0", "minecraft:client_entity": {"description": {
    "identifier": "smp:border_wall",
    "materials": {"default": "entity_alphablend"},
    "textures": {n: f"textures/smp/border/{n}" for n in names},
    "geometry": {"z": "geometry.smp_border_z", "x": "geometry.smp_border_x"},
    "render_controllers": ["controller.render.smp_border"]}}}
json.dump(client, open(os.path.join(RP, "entity", "border_wall.entity.json"), "w"), indent=1)
rc = {"format_version": "1.8.0", "render_controllers": {"controller.render.smp_border": {
    "arrays": {"textures": {"Array.frames": [f"Texture.{n}" for n in names]}},
    "geometry": "q.property('smp:axis') == 1 ? Geometry.x : Geometry.z",
    "materials": [{"*": "Material.default"}],
    "textures": [f"Array.frames[q.property('smp:fade') * {FRAMES} + math.mod(math.floor(q.life_time * 5), {FRAMES})]"],
    "ignore_lighting": True}}}
json.dump(rc, open(os.path.join(RP, "render_controllers", "smp_border.render_controllers.json"), "w"), indent=1)

ent = {"format_version": "1.21.60", "minecraft:entity": {
    "description": {"identifier": "smp:border_wall", "is_spawnable": False, "is_summonable": True,
                    "properties": {"smp:axis": {"type": "int", "range": [0, 1], "default": 0, "client_sync": True},
                                   "smp:fade": {"type": "int", "range": [0, len(FADES) - 1], "default": 0, "client_sync": True}}},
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
print("border wall ok:", len(names), "textures")
