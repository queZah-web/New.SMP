"""Lifesteal: hearts.
  * NewSMP_BP/entities/player.json  = the normal player (tools/vanilla_player.json, game 1.26.30)
    + component groups / events "smp:hp_N" (N = 1..MAX hearts, max health 2N) and "smp:hp_clear"
  * the Heart item smp:heart (NewSMP_BP/items/heart.json) and its picture
  * hardcore-style hearts on the health bar (textures/ui/heart*.png, 9x9)
scripts/lifesteal.js uses all of it."""
import json, os
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..")
RP, BP = os.path.join(ROOT, "NewSMP_RP"), os.path.join(ROOT, "NewSMP_BP")
MAX = 60

# ---- player.json
d = json.load(open(os.path.join(os.path.dirname(__file__), "vanilla_player.json")))
e = d["minecraft:entity"]
groups = [f"smp:hp_{n}" for n in range(1, MAX + 1)]
for n in range(1, MAX + 1):
    e["component_groups"][f"smp:hp_{n}"] = {"minecraft:health": {"value": 2 * n, "max": 2 * n}}
    e["events"][f"smp:hp_{n}"] = {"sequence": [{"remove": {"component_groups": groups}}, {"add": {"component_groups": [f"smp:hp_{n}"]}}]}
e["events"]["smp:hp_clear"] = {"remove": {"component_groups": groups}}
os.makedirs(os.path.join(BP, "entities"), exist_ok=True)
json.dump(d, open(os.path.join(BP, "entities", "player.json"), "w"), indent=1)

# ---- pictures
O, R, D, L, W, K = (40, 0, 0, 255), (220, 20, 30, 255), (140, 10, 20, 255), (255, 120, 120, 255), (255, 255, 255, 255), (20, 20, 20, 255)
# hardcore heart (9x9): the normal heart with the two little white "eyes" of hardcore mode
HEART = [
    ".oo...oo.",
    "oLRo.oLRo",
    "oWRRoRWRo",
    "oRRRRRRDo",
    ".oRRRRDo.",
    "..oRRDo..",
    "...oDo...",
    "....o....",
    ".........",
]
PAL = {"o": O, "R": R, "D": D, "L": L, "W": W}
def draw(rows, half=False):
    im = Image.new("RGBA", (9, 9), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch in PAL and (not half or x <= 4):
                im.putpixel((x, y), PAL[ch])
    return im
ui = os.path.join(RP, "textures", "ui")
os.makedirs(ui, exist_ok=True)
draw(HEART).save(os.path.join(ui, "heart.png"))
draw(HEART, half=True).save(os.path.join(ui, "heart_half.png"))

# item: a big hardcore heart (16x16) with a soft glow
ITEM = [
    "................",
    "...oooo..oooo...",
    "..oLLRRooLRRRo..",
    ".oLWWRRRRWWRRDo.",
    ".oLWRRRRRWRRRDo.",
    ".oRRRRRRRRRRRDo.",
    ".oRRRRRRRRRRRDo.",
    "..oRRRRRRRRRDo..",
    "...oRRRRRRRDo...",
    "....oRRRRRDo....",
    ".....oRRRDo.....",
    "......oRDo......",
    ".......oo.......",
    "................",
    "................",
    "................",
]
it = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
for y, row in enumerate(ITEM):
    for x, ch in enumerate(row):
        if ch in PAL:
            it.putpixel((x, y), PAL[ch])
os.makedirs(os.path.join(RP, "textures", "items"), exist_ok=True)
it.save(os.path.join(RP, "textures", "items", "smp_heart.png"))
p = os.path.join(RP, "textures", "item_texture.json")
t = json.load(open(p))
t["texture_data"]["smp_heart"] = {"textures": "textures/items/smp_heart"}
json.dump(t, open(p, "w"), indent=1)

item = {"format_version": "1.21.0", "minecraft:item": {
    "description": {"identifier": "smp:heart", "menu_category": {"category": "items"}},
    "components": {
        "minecraft:icon": {"textures": {"default": "smp_heart"}},
        "minecraft:display_name": {"value": "§c§l❤ Heart"},
        "minecraft:max_stack_size": 16,
        "minecraft:glint": True,
        "minecraft:use_modifiers": {"use_duration": 0.6, "movement_modifier": 0.6},
        "minecraft:food": {"can_always_eat": True, "nutrition": 0, "saturation_modifier": 0},
        "minecraft:use_animation": "eat",
    }}}
json.dump(item, open(os.path.join(BP, "items", "heart.json"), "w"), indent=1)
big = it.resize((128, 128), Image.NEAREST)
print("lifesteal ok")
