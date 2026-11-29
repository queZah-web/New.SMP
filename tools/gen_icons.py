"""Builds NewSMP_BP/scripts/icondata.js: item id -> texture path for every vanilla item,
using Mojang's bedrock-samples (item_texture.json, terrain_texture.json, blocks.json, mojang-items.json).
Usage: python3 tools/gen_icons.py <folder with those 4 files>"""
import json, os, re, sys

src = sys.argv[1]
def load(name):
    txt = open(os.path.join(src, name), encoding="utf-8").read()
    txt = re.sub(r"^\s*//.*$", "", txt, flags=re.M)
    return json.loads(txt)

items_tex = load("item_texture.json")["texture_data"]
terrain = load("terrain_texture.json")["texture_data"]
blocks = load("blocks.json")
ids = [i["name"].split(":", 1)[1] for i in load("items.json")["data_items"] if i["name"].startswith("minecraft:")]

def first_path(entry):
    t = entry.get("textures") if isinstance(entry, dict) else entry
    while isinstance(t, list): t = t[0] if t else None
    if isinstance(t, dict): t = t.get("path") or (t.get("variations") or [{}])[0].get("path")
    return t if isinstance(t, str) else None

# every item texture file, by file name (arrays like "sword" hold wood_sword, stone_sword, ...)
FILES = {}
def _collect(t):
    if isinstance(t, str): FILES.setdefault(t.rsplit("/", 1)[-1], t)
    elif isinstance(t, list): [_collect(x) for x in t]
    elif isinstance(t, dict):
        if "path" in t: _collect(t["path"])
        for v in t.get("variations", []): _collect(v)
for e in items_tex.values(): _collect(e.get("textures") if isinstance(e, dict) else e)

def item_tex(key):
    if key in items_tex and isinstance(first_path(items_tex[key]), str) and not isinstance(items_tex[key].get("textures"), list):
        return first_path(items_tex[key])
    return FILES.get(key)

def block_tex(bid):
    b = blocks.get(bid)
    if not isinstance(b, dict): return None
    t = b.get("carried_textures") or b.get("textures")
    if isinstance(t, dict): t = t.get("side") or t.get("north") or t.get("up") or next(iter(t.values()))
    if isinstance(t, str) and t in terrain: return first_path(terrain[t])
    return None

ALIAS = {
    "golden_apple": "apple_golden", "enchanted_golden_apple": "apple_golden", "golden_carrot": "carrot_golden",
    "cooked_beef": "beef_cooked", "beef": "beef_raw", "cooked_porkchop": "porkchop_cooked", "porkchop": "porkchop_raw",
    "cooked_chicken": "chicken_cooked", "chicken": "chicken_raw", "cooked_mutton": "mutton_cooked", "mutton": "mutton_raw",
    "cooked_cod": "fish_cooked", "cod": "fish_raw", "cooked_salmon": "fish_salmon_cooked", "salmon": "fish_salmon_raw",
    "cooked_rabbit": "rabbit_cooked", "rabbit": "rabbit_raw", "baked_potato": "potato_baked", "poisonous_potato": "potato_poisonous",
    "redstone": "redstone_dust", "lapis_lazuli": "dye_powder_blue", "ink_sac": "dye_powder_black", "bone_meal": "dye_powder_white",
    "cocoa_beans": "dye_powder_brown", "glow_ink_sac": "glow_ink_sac", "sugar_cane": "reeds", "wheat_seeds": "seeds_wheat",
    "melon_seeds": "seeds_melon", "pumpkin_seeds": "seeds_pumpkin", "beetroot_seeds": "seeds_beetroot", "melon_slice": "melon",
    "slime_ball": "slimeball", "totem_of_undying": "totem", "firework_rocket": "fireworks", "firework_star": "fireworksCharge",
    "bow": "bow_standby", "crossbow": "crossbow_standby", "fishing_rod": "fishing_rod_uncast", "compass": "compass_item",
    "recovery_compass": "recovery_compass_item", "clock": "clock_item", "bucket": "bucket_empty", "water_bucket": "bucket_water",
    "lava_bucket": "bucket_lava", "milk_bucket": "bucket_milk", "powder_snow_bucket": "bucket_powder_snow",
    "glass_bottle": "potion_bottle_empty", "potion": "potion_bottle_drinkable", "splash_potion": "potion_bottle_splash",
    "lingering_potion": "potion_bottle_lingering", "experience_bottle": "experience_bottle", "book": "book_normal",
    "writable_book": "book_writable", "written_book": "book_written", "enchanted_book": "book_enchanted",
    "map": "map_empty", "empty_map": "map_empty", "filled_map": "map_filled", "minecart": "minecart_normal",
    "chest_minecart": "minecart_chest", "hopper_minecart": "minecart_hopper", "tnt_minecart": "minecart_tnt",
    "furnace_minecart": "minecart_furnace", "oak_boat": "boat", "glistering_melon_slice": "melon_speckled",
    "fermented_spider_eye": "spider_eye_fermented", "heart_of_the_sea": "heartofthesea_closed", "armor_stand": "armor_stand",
    "turtle_helmet": "turtle_helmet", "rabbit_foot": "rabbit_foot", "glowstone_dust": "glowstone_dust",
    "music_disc_13": "record_13", "cod_bucket": "bucket_cod", "iron_chain": "chain",
    "wooden_spear": "wood_spear", "golden_spear": "gold_spear", "popped_chorus_fruit": "chorus_fruit_popped",
    "fire_charge": "fireball", "lodestone_compass": "lodestonecompass_item", "tropical_fish": "fish_clownfish_raw",
    "turtle_scute": "turtle_shell_piece", "glow_ink_sac": "dye_powder_glow", "oak_sign": "sign",
    
}
TOOL_MAT = {"wooden": "wood", "golden": "gold"}

def guess(name):
    for key in [ALIAS.get(name), name]:
        if key and item_tex(key): return item_tex(key)
    m = re.match(r"(wooden|golden)_(sword|pickaxe|axe|shovel|hoe)$", name)
    if m and item_tex(f"{TOOL_MAT[m[1]]}_{m[2]}"): return item_tex(f"{TOOL_MAT[m[1]]}_{m[2]}")
    m = re.match(r"golden_(helmet|chestplate|leggings|boots)$", name)
    if m and item_tex(f"gold_{m[1]}"): return item_tex(f"gold_{m[1]}")
    for pat, rep in [(r"(\w+)_bucket$", r"bucket_\1"), (r"(\w+)_sign$", r"sign_\1"), (r"(\w+)_harness$", r"harness_\1"),
                     (r"(\w+)_bundle$", r"bundle_\1"), (r"dark_oak_(\w+)$", r"\1_darkoak"), (r"(\w+)_boat$", r"boat_\1")]:
        k = re.sub(pat, rep, name)
        if k != name and item_tex(k): return item_tex(k)
    if name.startswith("dark_oak_") and item_tex(name.replace("dark_oak", "darkoak").replace("darkoak_boat", "boat_darkoak")):
        return item_tex(name.replace("dark_oak", "darkoak").replace("darkoak_boat", "boat_darkoak"))
    m = re.match(r"(\w+)_dye$", name)
    if m:
        c = "silver" if m[1] == "light_gray" else m[1]
        for k in [f"dye_powder_{c}_new", f"dye_powder_{c}"]:
            if item_tex(k): return item_tex(k)
    m = re.match(r"music_disc_(\w+)$", name)
    if m and item_tex(f"record_{m[1]}"): return item_tex(f"record_{m[1]}")
    m = re.match(r"(\w+)_bed$", name)
    if m and "bed" in items_tex:
        t = items_tex["bed"]["textures"]
        cols = ["white","orange","magenta","light_blue","yellow","lime","pink","gray","light_gray","cyan","purple","blue","brown","green","red","black"]
        if isinstance(t, list) and m[1] in cols: return t[cols.index(m[1])]
    m = re.match(r"(\w+)_boat$", name)
    if m:
        for k in [f"boat_{m[1]}", f"{m[1]}_boat"]:
            if item_tex(k): return item_tex(k)
    m = re.match(r"(\w+)_door$", name)
    if m:
        for k in [f"door_{m[1]}", f"{m[1]}_door"]:
            if item_tex(k): return item_tex(k)
    if name.endswith("_sign") and item_tex(name.replace("_sign", "") + "_sign"): return item_tex(name)
    if name.endswith("_spawn_egg"):
        mob = {"tropical_fish": "tropicalfish", "zombie_pigman": "zombified_piglin"}.get(name[:-10], name[:-10])
        return f"textures/items/spawn_eggs/spawn_egg_{mob}"
    if name == "grass_block": return "textures/blocks/grass_side_carried"
    FIXED = {"big_dripleaf": "textures/blocks/big_dripleaf_top", "small_dripleaf_block": "textures/blocks/small_dripleaf_top",
             "glow_frame": "textures/items/glow_item_frame", "frame": "textures/items/item_frame"}
    if name in FIXED: return FIXED[name]
    if name == "sea_lantern": return "textures/blocks/sea_lantern"
    bt = block_tex(name)
    if bt: return bt
    return None

out, missing = {}, []
for n in ids:
    t = guess(n)
    if t: out[n] = t
    else: missing.append(n)

dst = os.path.join(os.path.dirname(__file__), "..", "NewSMP_BP", "scripts", "icondata.js")
with open(dst, "w", encoding="utf-8") as f:
    f.write("// Generated by tools/gen_icons.py from Mojang/bedrock-samples. Item id -> texture path.\n")
    f.write("export const VANILLA_ICONS = " + json.dumps(out, separators=(",", ":")) + ";\n")
print(len(out), "mapped,", len(missing), "missing")
print(" ".join(m for m in missing if "spawn_egg" not in m)[:3000])
