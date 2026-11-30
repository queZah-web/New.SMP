"""Builds NewSMP_BP/scripts/catalog.js — the full shop catalog.

Pricing (anti-exploit):
  * BASE holds prices for natural / raw things (mined, farmed, dropped).
  * Every other item costs the sum of its cheapest vanilla recipe (crafting, smelting,
    stonecutting, smithing), computed from Mojang's recipe files. So crafting or un-crafting
    can never create money.
  * buy  = ceil(cost)
  * sell = 25% of the value (at least $1), then checked against EVERY recipe:
    if crafting/smelting something could sell for more than its ingredients cost
    to buy, that sell price is lowered. So no recipe can ever make money.
  * Non-stackable items (tools, armour, buckets) are never sellable (checked in game).
  * Items that villagers buy for emeralds are priced so trading loops never pay.

Usage: python3 tools/gen_catalog.py <bedrock-samples checkout>"""
import json, glob, math, os, re, sys
from collections import defaultdict

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), "..", "NewSMP_BP", "scripts", "catalog.js")
SELL_RATIO = 0.28
FUEL = 1.5  # fuel cost added to every smelt (1/8 coal)

COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray",
          "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"]
WOODS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar"]
NETHER_WOODS = ["crimson", "warped"]

# ------------------------------------------------------------------ base prices
BASE = {
    # ores & minerals
    "coal": 12, "charcoal": 10, "raw_iron": 30, "raw_gold": 50, "raw_copper": 12, "diamond": 350, "emerald": 80,
    "lapis_lazuli": 10, "redstone": 8, "quartz": 12, "amethyst_shard": 15, "netherite_scrap": 1600,
    "ancient_debris": 1600, "glowstone_dust": 8, "flint": 4, "clay_ball": 3, "echo_shard": 400,
    "prismarine_shard": 10, "prismarine_crystals": 15, "obsidian": 50, "crying_obsidian": 70,
    "coal_ore": 25, "iron_ore": 45, "gold_ore": 70, "copper_ore": 25, "diamond_ore": 500, "emerald_ore": 140,
    "lapis_ore": 45, "redstone_ore": 40, "nether_gold_ore": 50, "quartz_ore": 35, "gilded_blackstone": 60,
    "amethyst_cluster": 40, "large_amethyst_bud": 30, "medium_amethyst_bud": 20, "small_amethyst_bud": 10,
    # stone & earth
    "stone": 3, "cobblestone": 2, "deepslate": 3, "cobbled_deepslate": 2, "granite": 2, "diorite": 2,
    "andesite": 2, "tuff": 3, "calcite": 4, "dripstone_block": 4, "pointed_dripstone": 3, "dirt": 1,
    "grass_block": 6, "podzol": 6, "mycelium": 12, "mud": 3, "sand": 2, "red_sand": 3, "gravel": 2,
    "ice": 6, "snowball": 1, "moss_block": 6, "pale_moss_block": 6, "sculk": 8, "sculk_vein": 4,
    "sculk_catalyst": 300, "sculk_sensor": 150, "sculk_shrieker": 300, "basalt": 2, "blackstone": 2,
    "netherrack": 1, "soul_sand": 4, "soul_soil": 4, "magma": 10, "end_stone": 5, "sponge": 300,
    "dirt_with_roots": 3, "hanging_roots": 3, "smooth_basalt": 3, "mossy_cobblestone": 6,
    "cinnabar": 4, "sulfur": 4, "resin_clump": 8, "bone_block": 12,
    # wood & trees
    **{f"{w}_log": 6 for w in WOODS}, **{f"stripped_{w}_log": 6 for w in WOODS},
    **{f"{w}_wood": 8 for w in WOODS}, **{f"stripped_{w}_wood": 8 for w in WOODS},
    "crimson_stem": 6, "warped_stem": 6, "stripped_crimson_stem": 6, "stripped_warped_stem": 6,
    "crimson_hyphae": 8, "warped_hyphae": 8, "stripped_crimson_hyphae": 8, "stripped_warped_hyphae": 8,
    **{f"{w}_leaves": 2 for w in WOODS}, "azalea_leaves": 3, "azalea_leaves_flowered": 4,
    "orange_poplar_leaves": 2, "red_poplar_leaves": 2, "yellow_poplar_leaves": 2,
    **{f"{w}_sapling": 8 for w in WOODS}, "mangrove_propagule": 8, "azalea": 10, "flowering_azalea": 12,
    "mangrove_roots": 3, "crimson_fungus": 8, "warped_fungus": 8, "crimson_nylium": 6, "warped_nylium": 6,
    "crimson_roots": 2, "warped_roots": 2, "nether_sprouts": 2, "shroomlight": 20, "warped_wart_block": 10,
    "weeping_vines": 3, "twisting_vines": 3, "bamboo": 1,
    # farming & plants
    "wheat": 3, "wheat_seeds": 1, "carrot": 3, "potato": 3, "beetroot": 3, "beetroot_seeds": 1,
    "melon_slice": 1.5, "pumpkin": 8, "sugar_cane": 3, "cactus": 4, "cocoa_beans": 4, "sweet_berries": 2,
    "glow_berries": 4, "kelp": 1, "sea_pickle": 6, "seagrass": 1, "waterlily": 3, "vine": 2, "glow_lichen": 3,
    "brown_mushroom": 3, "red_mushroom": 3, "brown_mushroom_block": 3, "red_mushroom_block": 3,
    "mushroom_stem": 3, "egg": 3, "brown_egg": 3, "blue_egg": 3, "honeycomb": 10, "honey_bottle": 14,
    "torchflower_seeds": 30, "pitcher_pod": 30, "torchflower": 30, "pitcher_plant": 30,
    "dandelion": 3, "poppy": 3, "blue_orchid": 3, "allium": 3, "azure_bluet": 3, "red_tulip": 3,
    "orange_tulip": 3, "white_tulip": 3, "pink_tulip": 3, "oxeye_daisy": 3, "cornflower": 3,
    "lily_of_the_valley": 3, "sunflower": 4, "lilac": 4, "rose_bush": 4, "peony": 4, "wither_rose": 60,
    "spore_blossom": 30, "pink_petals": 2, "wildflowers": 2, "cactus_flower": 4, "open_eyeblossom": 10,
    "closed_eyeblossom": 10, "leaf_litter": 1, "short_grass": 1, "tall_grass": 2, "fern": 1, "large_fern": 2,
    "deadbush": 1, "short_dry_grass": 1, "tall_dry_grass": 2, "bush": 1, "firefly_bush": 5,
    "big_dripleaf": 6, "small_dripleaf_block": 6, "chorus_fruit": 4, "chorus_flower": 30, "chorus_plant": 6,
    "pale_hanging_moss": 3, "golden_dandelion": 40,
    **{f"{c}_coral": 6 for c in ["tube", "brain", "bubble", "fire", "horn"]},
    **{f"{c}_coral_block": 10 for c in ["tube", "brain", "bubble", "fire", "horn"]},
    **{f"{c}_coral_fan": 6 for c in ["tube", "brain", "bubble", "fire", "horn"]},
    **{f"dead_{c}_coral": 3 for c in ["tube", "brain", "bubble", "fire", "horn"]},
    **{f"dead_{c}_coral_block": 4 for c in ["tube", "brain", "bubble", "fire", "horn"]},
    **{f"dead_{c}_coral_fan": 3 for c in ["tube", "brain", "bubble", "fire", "horn"]},
    # mob drops & food
    "rotten_flesh": 1, "bone": 4, "string": 4, "feather": 3, "leather": 10, "rabbit_hide": 4,
    "rabbit_foot": 40, "ink_sac": 5, "glow_ink_sac": 10, "spider_eye": 5, "gunpowder": 12, "slime_ball": 15,
    "ender_pearl": 40, "blaze_rod": 50, "ghast_tear": 120, "phantom_membrane": 40, "shulker_shell": 400,
    "turtle_scute": 60, "armadillo_scute": 30, "breeze_rod": 80, "nether_wart": 6, "dragon_breath": 400,
    "beef": 6, "porkchop": 6, "chicken": 4, "mutton": 5, "rabbit": 5, "cod": 4, "salmon": 5,
    "tropical_fish": 10, "pufferfish": 10, "apple": 6, "poisonous_potato": 1, "magma_cream": 25,
    "wither_skeleton_skull": 2500, "skeleton_skull": 300, "zombie_head": 300, "creeper_head": 500,
    "piglin_head": 500, "turtle_egg": 200, "sniffer_egg": 2000,
    # rare / special (no recipe)
    "totem_of_undying": 6000, "nether_star": 25000, "heart_of_the_sea": 3000, "nautilus_shell": 300,
    "name_tag": 300, "saddle": 300, "elytra": 60000, "enchanted_golden_apple": 15000, "experience_bottle": 40,
    "trident": 10000, "bell": 250, "cobweb": 10, "web": 10, "milk_bucket": 100, "water_bucket": 95,
    "lava_bucket": 110, "powder_snow_bucket": 100, "heavy_core": 8000,
    "netherite_upgrade_smithing_template": 4000, "chainmail_helmet": 250, "chainmail_chestplate": 400,
    "chainmail_leggings": 350, "chainmail_boots": 200, "carved_pumpkin": 9, "ochre_froglight": 30,
    "verdant_froglight": 30, "pearlescent_froglight": 30, "bee_nest": 60, "sulfur_spike": 4, "firework_rocket": 6,
    "white_wool": 10,
    # more items (no crafting recipe that prices them)
    "bed": 35, "decorated_pot": 20, "wet_sponge": 300, "goat_horn": 300, "lodestone_compass": 3000, "dragon_head": 20000,
    **{f"{c}_harness": 60 for c in COLORS},
    "leather_horse_armor": 50, "copper_horse_armor": 40, "iron_horse_armor": 120, "golden_horse_armor": 200,
    "diamond_horse_armor": 1500, "netherite_horse_armor": 4000,
    "copper_nautilus_armor": 40, "iron_nautilus_armor": 120, "golden_nautilus_armor": 200, "diamond_nautilus_armor": 1500,
    "netherite_nautilus_armor": 4000,
    "cod_bucket": 120, "salmon_bucket": 130, "pufferfish_bucket": 150, "tropical_fish_bucket": 200, "axolotl_bucket": 500,
    "tadpole_bucket": 150,
    **{f"music_disc_{d}": 800 for d in ["11", "13", "blocks", "cat", "chirp", "far", "mall", "mellohi", "stal", "strad", "wait",
                                        "ward", "bounce", "creator_music_box", "lava_chicken", "tears"]},
    **{f"music_disc_{d}": 2000 for d in ["5", "pigstep", "otherside", "relic", "creator", "precipice"]},
    **{f"{n}_pottery_sherd": 150 for n in ["angler", "archer", "arms_up", "blade", "brewer", "burn", "danger", "explorer", "flow",
                                           "friend", "guster", "heart", "heartbreak", "howl", "miner", "mourner", "plenty", "prize",
                                           "scrape", "sheaf", "shelter", "skull", "snort"]},
    **{f"{n}_banner_pattern": 60 for n in ["bordure_indented", "creeper", "field_masoned", "flow", "flower", "globe", "guster",
                                           "mojang", "piglin", "skull"]},
    **{f"{n}_armor_trim_smithing_template": 1500 for n in ["bolt", "coast", "dune", "flow", "host", "raiser", "rib", "sentry",
                                                           "shaper", "snout", "tide", "vex", "wayfinder", "wild"]},
    **{f"{n}_armor_trim_smithing_template": 4000 for n in ["silence", "eye", "ward", "spire"]},
}

# Harder economy: the owner's other SMP add-on prices (tools/ref_prices.json, id -> [buy, sell])
# are used for the raw items; raw items it doesn't have are ~2.3x more expensive than before.
# Everything crafted is still worked out from its recipe, so no recipe can make money.
REF = json.load(open(os.path.join(os.path.dirname(__file__), "ref_prices.json")))
REF_FACTOR = 2.3
for _k in list(BASE):
    BASE[_k] = REF[_k][0] / 1.15 if _k in REF else BASE[_k] * REF_FACTOR

EXCLUDE = re.compile(
    r"spawn_egg|^element_|compound|_double_slab$|^hard_|^chemistry|^colored_torch|^balloon|^sparkler|^glow_stick|"
    r"^ice_bomb|^medicine|^bleach|^lab_table|^material_reducer|^underwater_t|^camera|^chalkboard|^board|"
    r"^portfolio|^border_block|^allow$|^deny$|^info_update|^reserved|^unknown|^client_request|^structure_|"
    r"^jigsaw|command_block|^light_block|^barrier$|^moving_block|^piston_arm|^frame$|^fire$|^soul_fire|"
    r"^end_gateway|^end_portal|^portal$|^water$|^lava$|^flowing_|^bubble_column|^lit_(?!pumpkin)|^powered_|^unpowered_|"
    r"_wall_sign$|^wall_|_wall_banner|inverted|^netherreactor|^glowingobsidian|^stonecutter$|"
    r"^invisible_bedrock|^bedrock$|^debug_stick|^agent|^npc|^filled_map|"
    r"^tripwire$|^redstone_wire|^double_|_standing_sign|^trial_spawner|^mob_spawner|^vault$|^spawner|"
    r"^reinforced_deepslate|^budding_amethyst|^petrified|^frosted_ice|^infested|^suspicious|"
    r"^disc_fragment|golem_statue|^dragon_egg|trial_key|"
    r"^ominous|^potion$|^splash_potion$|^lingering_potion$|^enchanted_book$|^firework_star$|^player_head$|"
    r"^frog_spawn$|^written_book$|^farmland$|^grass_path$|^dried_ghast$|_bundle$|"
    r"_cushion$|^bundle$|"
    r"^sulfur_cube_bucket|^chipped_anvil|^damaged_anvil|^ice_ball|^ice_crystal|"
    r"^icicle|^shelf_mushroom|^potent_sulfur|"
    r"^creaking_heart|^suspicious_stew|"
    r"^straw_bed|^stonecutter_block$|^red_shrub|^normal_stone|^netherbrick$"
)
# copper oxidation/waxed variants: keep only the plain (unwaxed, unoxidised) versions
COPPER_VARIANT = re.compile(r"^(waxed_)|^(exposed|weathered|oxidized)_")

# ------------------------------------------------------------------ recipes
TAGS = {
    "minecraft:planks": "oak_planks", "minecraft:logs": "oak_log", "minecraft:wool": "white_wool",
    "minecraft:wooden_slabs": "oak_slab", "minecraft:stone_tool_materials": "cobblestone",
    "minecraft:stone_crafting_materials": "cobblestone", "minecraft:coals": "charcoal",
    "minecraft:soul_fire_base_blocks": "soul_sand", "minecraft:egg": "egg",
    "minecraft:metal_nuggets": "iron_nugget", "minecraft:mushrooms_for_stew": "brown_mushroom",
}
DYE_DATA = {0: "ink_sac", 1: "red_dye", 2: "green_dye", 3: "cocoa_beans", 4: "lapis_lazuli", 5: "purple_dye",
            6: "cyan_dye", 7: "light_gray_dye", 8: "gray_dye", 9: "pink_dye", 10: "lime_dye", 11: "yellow_dye",
            12: "light_blue_dye", 13: "magenta_dye", 14: "orange_dye", 15: "bone_meal", 16: "black_dye",
            17: "brown_dye", 18: "blue_dye", 19: "white_dye"}

LEGACY = {"carrotonastick": "carrot_on_a_stick", "sealantern": "sea_lantern", "sign": "oak_sign",
          "chain": "iron_chain", "horsearmorleather": None, "boat": "oak_boat", "fireball": "fire_charge",
          "netherbrick": "nether_brick", "reeds": "sugar_cane", "speckled_melon": "glistering_melon_slice",
          "melon": "melon_slice", "emptymap": "empty_map", "netherstar": "nether_star",
          "appleenchanted": "enchanted_golden_apple", "cooked_fish": "cooked_cod", "fish": "cod",
          "muttonCooked": "cooked_mutton", "muttonRaw": "mutton", "darkoak_sign": "dark_oak_sign",
          "turtle_shell_piece": "turtle_scute", "chorus_fruit_popped": "popped_chorus_fruit", "skull": None,
          "horsearmorgold": None, "horsearmoriron": None, "banner_pattern": None, "record_5": None}
OLD_WOOD = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak"]
DATA_NAMES = {
    "planks": lambda d: f"{OLD_WOOD[d]}_planks" if d < 6 else None,
    "log": lambda d: f"{OLD_WOOD[d]}_log" if d < 4 else None,
    "log2": lambda d: f"{OLD_WOOD[4 + d]}_log" if d < 2 else None,
    "wood": lambda d: f"{OLD_WOOD[d % 6]}_wood",
    "boat": lambda d: f"{OLD_WOOD[d]}_boat" if d < 6 else None,
    "chest_boat": lambda d: f"{OLD_WOOD[d]}_chest_boat" if d < 6 else None,
    "carpet": lambda d: f"{COLORS[d]}_carpet" if d < 16 else None,
    "wool": lambda d: f"{COLORS[d]}_wool" if d < 16 else None,
}
COAL_DATA = {0: "coal", 1: "charcoal"}

def norm(name, data=None):
    if not name: return None
    name = name.replace("minecraft:", "")
    if ":" in name:
        name, d = name.split(":", 1)
        data = int(d) if d.lstrip("-").isdigit() else data
    if name == "coal" and data is not None: return COAL_DATA.get(data)
    if name in DATA_NAMES and data is not None and data >= 0: return DATA_NAMES[name](data)
    if name in LEGACY: return LEGACY[name]
    if name == "dye" and data is not None: return DYE_DATA.get(data)
    if name == "dye": return None
    return name

def ingredient(x):
    if isinstance(x, str): return norm(x)
    if "tag" in x: return TAGS.get(x["tag"])
    return norm(x.get("item"), x.get("data"))

recipes = []  # (output, count, [(ingredient, qty)], extra_cost)
for f in glob.glob(os.path.join(SRC, "behavior_pack", "recipes", "*.json")):
    d = json.load(open(f))
    for kind, r in d.items():
        if not kind.startswith("minecraft:") or "deprecated" in (r.get("tags") or []): continue
        if kind == "minecraft:recipe_shaped":
            counts = defaultdict(int)
            for row in r["pattern"]:
                for ch in row:
                    if ch != " ": counts[ch] += 1
            ings = [(ingredient(r["key"][ch]), n) for ch, n in counts.items()]
            res = r["result"]; res = res[0] if isinstance(res, list) else res
            recipes.append((norm(res["item"], res.get("data")), res.get("count", 1), ings, 0))
        elif kind == "minecraft:recipe_shapeless":
            ings = [(ingredient(i), i.get("count", 1) if isinstance(i, dict) else 1) for i in r["ingredients"]]
            res = r["result"]; res = res[0] if isinstance(res, list) else res
            recipes.append((norm(res["item"], res.get("data")), res.get("count", 1), ings, 0))
        elif kind == "minecraft:recipe_furnace":
            recipes.append((norm(r["output"] if isinstance(r["output"], str) else r["output"].get("item")), 1,
                            [(norm(r["input"] if isinstance(r["input"], str) else r["input"].get("item")), 1)], FUEL))
        elif kind == "minecraft:recipe_smithing_transform":
            recipes.append((norm(r["result"]), 1, [(norm(r["template"]), 1), (norm(r["base"]), 1),
                                                   (norm(r["addition"]), 1)], 0))

cost = {k: float(v) for k, v in BASE.items()}
# ---- recipes the engine has built in (no JSON file), with vanilla quantities
def add(out, n, ings): recipes.append((out, n, ings, 0))
for w in WOODS + NETHER_WOODS + ["bamboo"]:
    pl = f"{w}_planks"
    oak = w == "oak"
    add("wooden_button" if oak else f"{w}_button", 1, [(pl, 1)])
    add("wooden_pressure_plate" if oak else f"{w}_pressure_plate", 1, [(pl, 2)])
    add("trapdoor" if oak else f"{w}_trapdoor", 2, [(pl, 6)])
    add("wooden_door" if oak else f"{w}_door", 3, [(pl, 6)])
    add("oak_sign" if oak else f"{w}_sign", 3, [(pl, 6), ("stick", 1)])
    add("oak_fence" if oak else f"{w}_fence", 3, [(pl, 4), ("stick", 2)])
    add("fence_gate" if oak else f"{w}_fence_gate", 1, [(pl, 2), ("stick", 4)])
    add(f"{w}_slab", 6, [(pl, 3)]); add(f"{w}_stairs", 4, [(pl, 6)])
    add(f"{w}_boat" if w != "bamboo" else "bamboo_raft", 1, [(pl, 5)])
    add(f"{w}_chest_boat" if w != "bamboo" else "bamboo_chest_raft", 1,
        [(f"{w}_boat" if w != "bamboo" else "bamboo_raft", 1), ("chest", 1)])
    add(f"{w}_shelf", 1, [(f"stripped_{w}_log", 2)])
add("stripped_bamboo_block", 1, [("bamboo_block", 1)])
for c in COLORS:
    add(f"{c}_wool", 1, [("white_wool", 1), (f"{c}_dye", 1)])
    add(f"{c}_concrete", 1, [(f"{c}_concrete_powder", 1)])
    add(f"{c}_concrete_slab", 6, [(f"{c}_concrete", 3)]); add(f"{c}_concrete_stairs", 4, [(f"{c}_concrete", 6)])
    add(f"{c}_wool_slab", 6, [(f"{c}_wool", 3)]); add(f"{c}_wool_stairs", 4, [(f"{c}_wool", 6)])
    add(f"{c}_shulker_box", 1, [("undyed_shulker_box", 1), (f"{c}_dye", 1)])
add("white_wool", 1, [("string", 4)])
for o in ["coal", "copper", "iron", "gold", "diamond", "emerald", "lapis", "redstone"]:
    BASE[f"deepslate_{o}_ore"] = BASE[f"{o}_ore"] + 5
    cost[f"deepslate_{o}_ore"] = float(BASE[f"{o}_ore"] + 5)

# containers returned by recipes (bucket of milk -> bucket back): ignore, close enough
for _ in range(40):  # iterate to a fixpoint: cheapest way to make everything
    changed = False
    for out, n, ings, extra in recipes:
        if not out or any(i is None for i, _ in ings): continue
        if any(i not in cost for i, _ in ings): continue
        c = (sum(cost[i] * q for i, q in ings) + extra) / max(n, 1)
        # the smithing template comes back when duplicated; netherite gear keeps the template cost
        if c > 0 and (out not in cost or c < cost[out] - 1e-9):
            # raw resources keep their base price as a floor-free maximum
            cost[out] = c; changed = True
    if not changed: break

# ------------------------------------------------------------------ items & categories
all_ids = [i["name"][10:] for i in json.load(open(os.path.join(SRC, "..", "vanilla", "items.json")))["data_items"]
           if i["name"].startswith("minecraft:")] if os.path.exists(os.path.join(SRC, "..", "vanilla", "items.json")) else []


# ---- hand-arranged categories: exact display order (rows of 9 in the chest).
W_ = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar"]
T_ = ["wooden", "stone", "copper", "iron", "golden", "diamond", "netherite"]
ARRANGED = {
    "plants": [
        # small flowers
        "dandelion", "poppy", "blue_orchid", "allium", "azure_bluet", "red_tulip", "orange_tulip", "white_tulip",
        "pink_tulip", "oxeye_daisy", "cornflower", "lily_of_the_valley", "torchflower", "wither_rose",
        "open_eyeblossom", "closed_eyeblossom", "golden_dandelion", "cactus_flower",
        # tall flowers & petals
        "sunflower", "lilac", "rose_bush", "peony", "pitcher_plant", "pink_petals", "wildflowers", "spore_blossom",
        "leaf_litter",
        # grass & bushes
        "short_grass", "tall_grass", "fern", "large_fern", "short_dry_grass", "tall_dry_grass", "bush",
        "firefly_bush", "deadbush",
        # vines, moss, dripleaf, azalea
        "vine", "glow_lichen", "hanging_roots", "pale_hanging_moss", "moss_carpet", "moss_block", "pale_moss_carpet",
        "pale_moss_block", "big_dripleaf", "small_dripleaf_block", "azalea", "flowering_azalea", "waterlily",
        # mushrooms
        "brown_mushroom", "red_mushroom", "brown_mushroom_block", "red_mushroom_block", "mushroom_stem",
        # saplings
        *[f"{w}_sapling" for w in W_], "mangrove_propagule",
        # leaves
        *[f"{w}_leaves" for w in W_], "azalea_leaves", "azalea_leaves_flowered",
        "orange_poplar_leaves", "red_poplar_leaves", "yellow_poplar_leaves",
    ],
    "farming": [
        "wheat_seeds", "wheat", "hay_block", "carrot", "potato", "beetroot_seeds", "beetroot", "melon_seeds",
        "melon_slice", "melon_block", "pumpkin_seeds", "pumpkin", "carved_pumpkin", "lit_pumpkin", "sugar_cane",
        "cactus", "bamboo", "cocoa_beans", "sweet_berries", "glow_berries", "torchflower_seeds", "pitcher_pod",
        "nether_wart", "kelp", "dried_kelp_block", "egg", "brown_egg", "blue_egg", "bone_meal", "honeycomb",
        "honeycomb_block", "honey_bottle", "bee_nest", "beehive", "composter",
    ],
    "food": [
        "apple", "golden_apple", "enchanted_golden_apple", "bread", "cookie", "cake", "pumpkin_pie", "carrot",
        "golden_carrot", "baked_potato", "poisonous_potato", "beetroot", "beetroot_soup", "melon_slice",
        "glistering_melon_slice", "sweet_berries", "glow_berries", "dried_kelp", "chorus_fruit", "honey_bottle",
        "beef", "cooked_beef", "porkchop", "cooked_porkchop", "chicken", "cooked_chicken", "mutton", "cooked_mutton",
        "rabbit", "cooked_rabbit", "cod", "cooked_cod", "salmon", "cooked_salmon", "tropical_fish", "pufferfish",
        "mushroom_stew", "rabbit_stew",
    ],
    "mobs": [
        "rotten_flesh", "bone", "bone_meal", "string", "spider_eye", "fermented_spider_eye", "gunpowder", "arrow",
        "feather", "leather", "rabbit_hide", "rabbit_foot", "ink_sac", "glow_ink_sac", "slime_ball", "magma_cream",
        "ender_pearl", "blaze_rod", "blaze_powder", "ghast_tear", "phantom_membrane", "breeze_rod", "turtle_scute",
        "armadillo_scute", "nautilus_shell", "prismarine_shard", "prismarine_crystals", "shulker_shell",
        "skeleton_skull", "zombie_head", "creeper_head", "piglin_head", "wither_skeleton_skull", "turtle_egg",
        "sniffer_egg",
    ],
    "tools": [
        *[f"{t}_{k}" for t in T_ for k in ("sword", "pickaxe", "axe", "shovel", "hoe", "spear")],
        "bow", "crossbow", "arrow", "trident", "shield", "fishing_rod", "carrot_on_a_stick",
        "warped_fungus_on_a_stick", "shears", "flint_and_steel", "fire_charge", "wind_charge", "brush", "spyglass",
        "compass", "clock", "empty_map", "lead", "tnt", "bucket", "water_bucket", "lava_bucket", "milk_bucket",
        "powder_snow_bucket",
    ],
    "armor": [
        *[f"{t}_{k}" for t in ["leather", "chainmail", "copper", "iron", "golden", "diamond", "netherite"]
          for k in ("helmet", "chestplate", "leggings", "boots")],
        "turtle_helmet", "wolf_armor", "elytra",
    ],
    "ores": [
        "coal_ore", "deepslate_coal_ore", "coal", "charcoal", "coal_block",
        "copper_ore", "deepslate_copper_ore", "raw_copper", "raw_copper_block", "copper_ingot", "copper_nugget", "copper_block",
        "iron_ore", "deepslate_iron_ore", "raw_iron", "raw_iron_block", "iron_ingot", "iron_nugget", "iron_block",
        "gold_ore", "deepslate_gold_ore", "nether_gold_ore", "raw_gold", "raw_gold_block", "gold_ingot", "gold_nugget", "gold_block",
        "redstone_ore", "deepslate_redstone_ore", "redstone", "redstone_block",
        "lapis_ore", "deepslate_lapis_ore", "lapis_lazuli", "lapis_block",
        "emerald_ore", "deepslate_emerald_ore", "emerald", "emerald_block",
        "diamond_ore", "deepslate_diamond_ore", "diamond", "diamond_block",
        "quartz_ore", "quartz", "glowstone_dust", "flint", "gilded_blackstone",
        "amethyst_shard", "amethyst_block", "small_amethyst_bud", "medium_amethyst_bud", "large_amethyst_bud", "amethyst_cluster",
        "ancient_debris", "netherite_scrap", "netherite_ingot", "netherite_block", "echo_shard",
    ],
    "redstone": [
        "redstone", "redstone_block", "redstone_torch", "repeater", "comparator", "lever", "stone_button",
        "wooden_button", "stone_pressure_plate", "wooden_pressure_plate", "light_weighted_pressure_plate",
        "heavy_weighted_pressure_plate", "tripwire_hook", "daylight_detector", "target", "sculk_sensor",
        "calibrated_sculk_sensor", "lightning_rod", "piston", "sticky_piston", "observer", "dispenser", "dropper",
        "hopper", "crafter", "redstone_lamp", "copper_bulb", "noteblock", "trapped_chest", "slime", "honey_block",
        "tnt", "rail", "golden_rail", "detector_rail", "activator_rail", "minecart", "chest_minecart",
        "hopper_minecart", "tnt_minecart",
    ],
}
ARRANGED_CAT = {}
for _c, _lst in ARRANGED.items():
    for _n in _lst:
        ARRANGED_CAT.setdefault(_n, _c)   # first list wins (e.g. carrot -> farming)

def category(n):
    if n in ARRANGED_CAT: return ARRANGED_CAT[n]
    if re.search(r"^music_disc_|_pottery_sherd$|_banner_pattern$|_armor_trim_smithing_template$|_horse_armor$|"
                 r"_nautilus_armor$|_harness$|^goat_horn$|^dragon_head$|^lodestone_compass$", n):
        return "collect"
    if re.search(r"^(cod|salmon|pufferfish|tropical_fish|axolotl|tadpole)_bucket$|^wet_sponge$", n): return "ocean"
    if n.endswith("_sapling") or n.endswith("_leaves"): return "plants"
    col = next((c for c in COLORS if n.startswith(c + "_")), None)
    if re.search(r"_(ore)$|^raw_|_ingot$|_nugget$|^(coal|charcoal|diamond|emerald|lapis_lazuli|redstone|quartz|"
                 r"amethyst_shard|netherite_scrap|ancient_debris|flint|echo_shard|glowstone_dust)$|"
                 r"^(coal|iron|gold|copper|diamond|emerald|lapis|redstone|netherite|raw_iron|raw_gold|raw_copper|amethyst)_block$|"
                 r"amethyst|^gilded_blackstone$", n):
        return "ores"
    if re.search(r"(sword|pickaxe|_axe|shovel|_hoe|_spear)$|^(bow|crossbow|arrow|shield|trident|fishing_rod|shears|"
                 r"flint_and_steel|brush|spyglass|carrot_on_a_stick|warped_fungus_on_a_stick|wind_charge|fire_charge|"
                 r"tnt|compass|clock|lead|empty_map|bucket|water_bucket|lava_bucket|milk_bucket|powder_snow_bucket)$", n):
        return "tools"
    if re.search(r"(helmet|chestplate|leggings|boots)$|^wolf_armor$|^turtle_helmet$|^elytra$", n): return "armor"
    if re.search(r"^(cooked_|baked_)|^(apple|golden_apple|enchanted_golden_apple|bread|cookie|cake|pumpkin_pie|"
                 r"beef|porkchop|chicken|mutton|rabbit|cod|salmon|tropical_fish|pufferfish|golden_carrot|"
                 r"mushroom_stew|rabbit_stew|beetroot_soup|dried_kelp|honey_bottle|melon_slice|sweet_berries|"
                 r"glow_berries|poisonous_potato|chorus_fruit|glistering_melon_slice)$", n): return "food"
    if re.search(r"^(rotten_flesh|bone|bone_meal|string|feather|leather|rabbit_hide|rabbit_foot|ink_sac|glow_ink_sac|"
                 r"spider_eye|fermented_spider_eye|gunpowder|slime_ball|ender_pearl|blaze_rod|blaze_powder|ghast_tear|"
                 r"phantom_membrane|shulker_shell|turtle_scute|armadillo_scute|breeze_rod|magma_cream|egg|brown_egg|"
                 r"blue_egg|nautilus_shell|prismarine_shard|prismarine_crystals|honeycomb|"
                 r"skeleton_skull|wither_skeleton_skull|zombie_head|creeper_head|piglin_head|turtle_egg|sniffer_egg)$", n):
        return "mobs"
    if re.search(r"redstone|repeater|comparator|piston|observer|hopper|dispenser|dropper|lever|_button$|"
                 r"pressure_plate|daylight|target|noteblock|rail$|minecart|tripwire_hook|crafter|copper_bulb|"
                 r"lightning_rod|sculk_sensor|trapped_chest|^slime$|honey_block", n): return "redstone"
    if re.search(r"^(brewing_stand|cauldron|enchanting_table|bookshelf|chiseled_bookshelf|book|writable_book|"
                 r"experience_bottle|glass_bottle|nether_wart|blaze_powder|lectern|anvil|grindstone|"
                 r"dragon_breath|paper|sugar)$", n): return "magic"
    if re.search(r"^(totem_of_undying|nether_star|heart_of_the_sea|name_tag|saddle|beacon|conduit|"
                 r"netherite_upgrade_smithing_template|heavy_core|ender_chest|shulker_box|undyed_shulker_box|"
                 r"respawn_anchor|lodestone|end_crystal|echo_shard|recovery_compass|ender_eye|bell)$|shulker_box$", n):
        return "special"
    if col and re.search(r"_(wool|carpet|concrete|concrete_powder|terracotta|glazed_terracotta|stained_glass|"
                         r"stained_glass_pane|candle|dye|bed|wool_slab|wool_stairs|concrete_slab|concrete_stairs)$", n):
        return "colors"
    if n in ("silver_glazed_terracotta", "hardened_clay", "candle", "white_dye", "black_dye", "brown_dye", "blue_dye"):
        return "colors"
    if re.search(r"(_log|_wood|_planks|_leaves|_sapling|_stem|_hyphae|_fungus|_nylium|_roots|_propagule|^azalea|"
                 r"flowering_azalea|bamboo|_fence|_fence_gate|_door|_trapdoor|_sign|_boat|_raft|_shelf|^stick$|"
                 r"^ladder$|^bowl$|^trapdoor$|^fence_gate$|^wooden_door$|^chest$|^barrel$|^crafting_table$|"
                 r"_chest_boat$)$|^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|poplar|crimson|warped|bamboo)_(slab|stairs)$", n):
        if "iron_" in n or "copper" in n: return "deco"
        return "wood"
    if re.search(r"nether|blackstone|basalt|soul_|magma|shroomlight|wart_block|weeping|twisting|crimson|warped|"
                 r"glowstone|quartz|crying_obsidian|^obsidian$|end_|purpur|chorus|end_rod|cinnabar|sulfur", n):
        return "nether"
    if re.search(r"prismarine|coral|sea_lantern|sea_pickle|seagrass|kelp|sponge|waterlily|nautilus|conduit|"
                 r"^ice$|packed_ice|blue_ice|snow", n): return "nether" if False else "ocean"
    if re.search(r"^(wheat|wheat_seeds|carrot|potato|beetroot|beetroot_seeds|melon_block|melon_seeds|pumpkin|"
                 r"carved_pumpkin|pumpkin_seeds|sugar_cane|cactus|cactus_flower|cocoa_beans|hay_block|vine|glow_lichen|"
                 r"brown_mushroom|red_mushroom|brown_mushroom_block|red_mushroom_block|mushroom_stem|torchflower|"
                 r"torchflower_seeds|pitcher_plant|pitcher_pod|dandelion|poppy|blue_orchid|allium|azure_bluet|"
                 r"red_tulip|orange_tulip|white_tulip|pink_tulip|oxeye_daisy|cornflower|lily_of_the_valley|sunflower|"
                 r"lilac|rose_bush|peony|wither_rose|spore_blossom|pink_petals|wildflowers|open_eyeblossom|"
                 r"closed_eyeblossom|leaf_litter|short_grass|tall_grass|fern|large_fern|deadbush|short_dry_grass|"
                 r"tall_dry_grass|bush|firefly_bush|big_dripleaf|small_dripleaf_block|moss_block|moss_carpet|"
                 r"pale_moss_block|pale_moss_carpet|pale_hanging_moss|composter|beehive|bee_nest|golden_dandelion|"
                 r"honeycomb_block|dried_kelp_block)$", n): return "farming"
    if re.search(r"stone|cobble|deepslate|granite|diorite|andesite|tuff|calcite|dripstone|dirt|grass_block|podzol|"
                 r"mycelium|mud|sand|gravel|clay|brick|terracotta|glass|sculk|bone_block|resin|smooth_|^moss", n):
        return "stone"
    return "deco"

CATS = [  # id, group, name, icon id
    ("ores", "resources", "§bOres & Minerals", "diamond"),
    ("stone", "resources", "§7Stone & Earth", "stone_bricks"),
    ("wood", "resources", "§6Wood & Trees", "oak_log"),
    ("colors", "resources", "§dColored Blocks", "magenta_wool"),
    ("nether", "resources", "§cNether & End", "netherrack"),
    ("ocean", "resources", "§3Ocean & Ice", "prismarine"),
    ("farming", "resources", "§2Farming", "wheat"),
    ("plants", "resources", "§aFlowers & Plants", "poppy"),
    ("collect", "resources", "§6Discs & Collectibles", "music_disc_cat"),
    ("food", "items", "§eFood", "cooked_beef"),
    ("mobs", "items", "§4Mob Drops", "bone"),
    ("redstone", "items", "§cRedstone", "redstone"),
    ("tools", "items", "§fTools & Weapons", "diamond_pickaxe"),
    ("armor", "items", "§7Armor", "diamond_chestplate"),
    ("magic", "items", "§5Brewing & Enchanting", "enchanting_table"),
    ("deco", "items", "§aDecoration & Utility", "lantern"),
    ("special", "items", "§6Rare Items", "totem_of_undying"),
    ("eggs", "items", "§eSpawn Eggs", "villager_spawn_egg"),
]

BUY_MARKUP = 1.15   # the shop sells 15% above the real value (a bit of difficulty)

def _step(v):
    if v < 20: return 1
    if v < 100: return 5
    if v < 500: return 10
    if v < 2000: return 25
    if v < 10000: return 100
    if v < 50000: return 500
    return 1000

def nice(v):
    """Round a price UP to a clean number (buy prices)."""
    v = math.ceil(v - 1e-9)
    st = _step(v)
    return int(math.ceil(v / st) * st)

def nice_down(v):
    """Round a price DOWN to a clean number (sell prices) — rounding can never create profit."""
    v = math.floor(v + 1e-9)
    st = _step(v)
    return int(math.floor(v / st) * st)

# ---- villager trades (Bedrock). Used to make sure the shop + villagers can't be looped for money.
# villager BUYS: (item, amount) -> 1 emerald
VILLAGER_BUYS = [
    ("wheat", 20), ("potato", 26), ("carrot", 22), ("beetroot", 15), ("pumpkin", 6), ("melon_block", 4),
    ("string", 20), ("coal", 10), ("cod", 15), ("salmon", 13), ("tropical_fish", 6), ("pufferfish", 4),
    ("white_wool", 18), ("stick", 32), ("flint", 26), ("feather", 24), ("tripwire_hook", 8), ("paper", 24),
    ("book", 4), ("ink_sac", 5), ("glass_pane", 11), ("compass", 1), ("rotten_flesh", 32), ("gold_ingot", 3),
    ("rabbit_foot", 2), ("turtle_scute", 4), ("glass_bottle", 9), ("nether_wart", 22), ("iron_ingot", 4),
    ("lava_bucket", 1), ("diamond", 1), ("chicken", 14), ("porkchop", 7), ("rabbit", 4), ("mutton", 7),
    ("beef", 10), ("dried_kelp_block", 10), ("sweet_berries", 10), ("leather", 6), ("rabbit_hide", 9),
    ("clay_ball", 10), ("stone", 20), ("granite", 16), ("andesite", 16), ("diorite", 16), ("quartz", 12),
    ("emerald", 1),
]
# villager SELLS: (item, amount, emeralds)
VILLAGER_SELLS = [
    ("bread", 6, 1), ("pumpkin_pie", 4, 1), ("apple", 4, 1), ("cookie", 18, 3), ("cake", 1, 1),
    ("golden_carrot", 3, 3), ("glistering_melon_slice", 3, 4), ("arrow", 16, 1), ("flint", 10, 1),
    ("bow", 1, 2), ("crossbow", 1, 3), ("bookshelf", 1, 9), ("lantern", 1, 1), ("glass", 4, 1), ("clock", 1, 5),
    ("compass", 1, 4), ("name_tag", 1, 20), ("redstone", 2, 1), ("lapis_lazuli", 1, 1), ("glowstone", 1, 4),
    ("ender_pearl", 1, 5), ("experience_bottle", 1, 3), ("bell", 1, 36), ("shield", 1, 5), ("chainmail_helmet", 1, 1),
    ("chainmail_boots", 1, 1), ("chainmail_leggings", 1, 3), ("chainmail_chestplate", 1, 4), ("iron_helmet", 1, 5),
    ("iron_boots", 1, 4), ("iron_leggings", 1, 7), ("iron_chestplate", 1, 9), ("brick", 10, 1), ("chiseled_stone_bricks", 4, 1),
    ("polished_andesite", 4, 1), ("polished_diorite", 4, 1), ("polished_granite", 4, 1), ("dripstone_block", 4, 1),
    ("quartz_block", 1, 1), ("quartz_pillar", 1, 1), ("white_wool", 1, 1), ("white_carpet", 4, 1), ("white_bed", 1, 3),
    ("painting", 3, 2), ("rabbit_stew", 1, 1), ("cooked_porkchop", 5, 1), ("cooked_chicken", 8, 1), ("empty_map", 1, 7),
    ("frame", 1, 7), ("saddle", 1, 6), ("leather_horse_armor", 1, 6), ("stone_axe", 1, 1), ("stone_shovel", 1, 1),
    ("stone_pickaxe", 1, 1), ("stone_hoe", 1, 1), ("iron_axe", 1, 3), ("iron_sword", 1, 2), ("diamond_axe", 1, 12),
    ("diamond_sword", 1, 8), ("diamond_hoe", 1, 4), ("diamond_shovel", 1, 5), ("diamond_pickaxe", 1, 13),
    ("diamond_helmet", 1, 13), ("diamond_boots", 1, 13), ("diamond_leggings", 1, 21), ("diamond_chestplate", 1, 21),
    ("campfire", 1, 1), ("water_bucket", 1, 2), ("cooked_cod", 6, 1), ("cooked_salmon", 6, 1), ("terracotta", 1, 1),
    ("white_glazed_terracotta", 1, 1), ("leather_helmet", 1, 5), ("leather_boots", 1, 4), ("leather_leggings", 1, 3),
    ("leather_chestplate", 1, 7), ("suspicious_stew", 1, 1), ("map", 1, 7), ("lead", 1, 1),
]

# oxidized copper (exposed / weathered / oxidized, not waxed): a bit more than the fresh copper
known_ids = set(all_ids)
for _n in sorted(known_ids):
    _m = re.match(r"^(exposed|weathered|oxidized)_(.+)$", _n)
    if not _m: continue
    _base = _m.group(2)
    if _base == "copper": _base = "copper_block"
    if _base in cost and cost[_base] > 0:
        cost[_n] = cost[_base] * {"exposed": 1.1, "weathered": 1.2, "oxidized": 1.3}[_m.group(1)]
COPPER_VARIANT = re.compile(r"^waxed_")

items = defaultdict(list)
seen = set()
known = set(all_ids)
BUY, SELL = {}, {}
for n in sorted(known):
    if n in seen or EXCLUDE.search(n) or COPPER_VARIANT.search(n): continue
    if n not in cost or cost[n] <= 0: continue
    seen.add(n)
    BUY[n] = max(2, nice(cost[n] * BUY_MARKUP))                      # nothing costs less than $2
    SELL[n] = max(1, nice_down(cost[n] * SELL_RATIO))                # everything sells for at least $1

# ---- anti-exploit: for every recipe, what you get by selling the output must
# never be more than what the ingredients cost to buy in the shop (repeat until stable)
for _ in range(20):
    changed = False
    for out, n, ings, extra in recipes:
        if out not in SELL or not ings or any(i is None or i not in BUY for i, _ in ings): continue
        cost_in = sum(BUY[i] * q for i, q in ings) + extra
        if SELL[out] * n > cost_in:
            SELL[out] = int(cost_in // n)
            changed = True
    # villagers: shop items -> emeralds -> shop must never pay
    if "emerald" in SELL:
        worst = min((BUY[i] * q for i, q in VILLAGER_BUYS if i in BUY and i != "emerald"), default=10 ** 9)
        if SELL["emerald"] >= worst:
            SELL["emerald"] = max(0, worst - 1); changed = True
    # emeralds -> villager goods -> shop must never pay
    if "emerald" in BUY:
        for item, qty, ems in VILLAGER_SELLS:
            if item in SELL and SELL[item] * qty >= BUY["emerald"] * ems:
                SELL[item] = max(0, (BUY["emerald"] * ems - 1) // qty); changed = True
    # selling must always be below buying
    for k in SELL:
        if SELL[k] >= BUY[k]:
            SELL[k] = BUY[k] - 1
            changed = True
    if not changed: break
# ---- crown perk margin: how far an item's sell price may be multiplied before ANY recipe
# (or villager trade) that makes it would pay. Used by the game for crown sell bonus / buy discount.
MARGIN = {}
for out, n, ings, extra in recipes:
    if out not in SELL or SELL[out] <= 0 or not ings or any(i is None or i not in BUY for i, _ in ings): continue
    r = (sum(BUY[i] * q for i, q in ings) + extra) / (SELL[out] * n)
    MARGIN[out] = min(MARGIN.get(out, 99), r)
if "emerald" in BUY:
    for item, qty, ems in VILLAGER_SELLS:
        if item in SELL and SELL[item] > 0:
            MARGIN[item] = min(MARGIN.get(item, 99), BUY["emerald"] * ems / (SELL[item] * qty))
    if SELL.get("emerald", 0) > 0:
        worst = min((BUY[i] * q for i, q in VILLAGER_BUYS if i in BUY and i != "emerald"), default=10 ** 9)
        MARGIN["emerald"] = min(MARGIN.get("emerald", 99), worst / SELL["emerald"])
for n in BUY:
    m = MARGIN.get(n)
    if m is not None and m < 10:
        items[category(n)].append((n, BUY[n], SELL[n], math.floor(m * 100) / 100))
    else:
        items[category(n)].append((n, BUY[n], SELL[n]))
zero = [n for n in SELL if SELL[n] <= 0]
print("items that can't be sold (a recipe would make money):", zero)

ORDER_HINT = ["ore", "raw_", "ingot", "nugget", "_block", "log", "wood", "planks", "slab", "stairs", "wall", "fence"]
def sort_key(e):
    n = e[0]
    return (next((i for i, h in enumerate(ORDER_HINT) if h in n), 99), e[1], n)

# ---- ordering inside a category: family by family (all oak things together, ...),
# each family in a fixed form order, families ordered by their cheapest item.
FORMS = ["_ore", "raw_", "", "_ingot", "_nugget", "_block", "_log", "_wood", "_stem", "_hyphae", "stripped_",
         "_planks", "_bricks", "_tiles", "_stairs", "_slab", "_wall", "_fence", "_fence_gate", "_door", "_trapdoor",
         "_pressure_plate", "_button", "_sign", "_shelf", "_boat", "_chest_boat", "_raft", "_chest_raft",
         "_leaves", "_sapling", "_propagule"]
COLOR_FORMS = ["_wool", "_carpet", "_wool_slab", "_wool_stairs", "_concrete", "_concrete_powder", "_concrete_slab",
               "_concrete_stairs", "_terracotta", "_glazed_terracotta", "_stained_glass", "_stained_glass_pane",
               "_candle", "_dye", "_shulker_box"]
SUFFIXES = ["_chest_boat", "_chest_raft", "_boat", "_raft", "_fence_gate", "_fence", "_trapdoor", "_door",
            "_pressure_plate", "_button", "_sign", "_shelf", "_stairs", "_slab", "_wall", "_leaves", "_sapling",
            "_propagule", "_log", "_wood", "_stem", "_hyphae", "_planks", "_block", "_ore", "_ingot", "_nugget"]

OAK_NAMES = {"trapdoor": "oak_trapdoor", "wooden_door": "oak_door", "fence_gate": "oak_fence_gate",
             "wooden_button": "oak_button", "wooden_pressure_plate": "oak_pressure_plate"}

def family_form(n):
    m = OAK_NAMES.get(n, n)
    form = ""
    for pre in ("stripped_", "deepslate_", "raw_"):
        if m.startswith(pre) and not m in ("deepslate",):
            if pre == "stripped_": form = "stripped_"
            if pre == "raw_": form = "raw_"
            m = m[len(pre):]
    for suf in SUFFIXES:
        if m.endswith(suf):
            if form == "": form = suf
            m = m[: -len(suf)]
            break
    if m.endswith("_brick"): m = m[:-6]
    if m.endswith("_bricks"): m = m[:-7]; form = form or "_bricks"
    for pre in ("polished_", "chiseled_", "cut_", "smooth_", "cracked_", "mossy_"):
        if m.startswith(pre): m = m[len(pre):]
    WOOD_ALIAS = {"wooden": "oak", "trapdoor": "oak", "fence": "oak"}
    m = WOOD_ALIAS.get(m, m)
    return m, (FORMS.index(form) if form in FORMS else len(FORMS)), n

def color_key(n):
    col = next((c for c in sorted(COLORS, key=len, reverse=True) if n.startswith(c + "_")), None)
    if col is None:
        if n.startswith("silver_"): col, rest = "light_gray", n[6:]
        else: return (99, 99, n)
    rest = n[len(col):] if not n.startswith("silver_") else rest
    return (COLOR_FORMS.index(rest) if rest in COLOR_FORMS else 50, COLORS.index(col), n)

def ordered(cid, lst):
    if cid in ARRANGED:
        order = {n: i for i, n in enumerate(ARRANGED[cid])}
        return sorted(lst, key=lambda e: (order.get(e[0], 10 ** 6), e[1], e[0]))
    if cid == "colors":
        return sorted(lst, key=lambda e: color_key(e[0]))
    if cid in ("food", "mobs", "tools", "armor", "magic", "special", "redstone", "farming"):
        return sorted(lst, key=lambda e: (e[1], e[0]))
    fam_min = {}
    for n, b, *_ in lst:
        f = family_form(n)[0]
        fam_min[f] = min(fam_min.get(f, 10 ** 9), b)
    WOOD_ORDER = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak",
                  "poplar", "bamboo", "crimson", "warped", "azalea"]
    def fam_rank(f):
        if cid == "wood": return WOOD_ORDER.index(f) if f in WOOD_ORDER else 50
        return fam_min[f]
    return sorted(lst, key=lambda e: (fam_rank(family_form(e[0])[0]), family_form(e[0])[0], family_form(e[0])[1], e[0]))

# ---- spawn eggs (bought only; bosses and technical mobs are left out)
EGGS = [
    ("villager", 15000), ("wandering_trader", 15000), ("iron_golem", 40000), ("snow_golem", 4000), ("copper_golem", 10000),
    ("allay", 15000),
    ("chicken", 1500), ("cow", 2500), ("pig", 2000), ("sheep", 2500), ("rabbit", 1500), ("mooshroom", 8000),
    ("horse", 6000), ("donkey", 5000), ("mule", 6000), ("skeleton_horse", 12000), ("llama", 5000), ("trader_llama", 5000),
    ("camel", 8000), ("camel_husk", 8000), ("wolf", 5000), ("cat", 4000), ("ocelot", 4000), ("parrot", 5000),
    ("fox", 4000), ("panda", 8000), ("polar_bear", 6000), ("goat", 4000), ("bee", 4000), ("armadillo", 4000),
    ("sniffer", 25000), ("happy_ghast", 20000), ("frog", 3000), ("tadpole", 2000), ("turtle", 5000), ("axolotl", 5000),
    ("bat", 1000), ("strider", 6000), ("dolphin", 6000), ("squid", 1500), ("glow_squid", 3000), ("nautilus", 6000),
    ("cod", 800), ("salmon", 800), ("tropical_fish", 1000), ("pufferfish", 1200),
    ("zombie", 3000), ("skeleton", 3000), ("creeper", 4000), ("spider", 3000), ("cave_spider", 3000), ("husk", 3000),
    ("drowned", 4000), ("stray", 4000), ("bogged", 4000), ("parched", 4000), ("zombie_villager", 8000), ("slime", 4000),
    ("magma_cube", 5000), ("witch", 6000), ("enderman", 8000), ("endermite", 2000), ("silverfish", 1500),
    ("phantom", 6000), ("blaze", 8000), ("ghast", 10000), ("zombie_pigman", 5000), ("piglin", 6000),
    ("piglin_brute", 10000), ("hoglin", 8000), ("zoglin", 8000), ("wither_skeleton", 15000), ("guardian", 8000),
    ("shulker", 40000), ("vex", 6000), ("pillager", 6000), ("vindicator", 8000), ("evoker", 25000),
    ("ravager", 15000), ("breeze", 10000), ("creaking", 8000), ("sulfur_cube", 4000),
]
items["eggs"] = [(f"{m}_spawn_egg", p, int(p * SELL_RATIO)) for m, p in EGGS if f"{m}_spawn_egg" in known]
ARRANGED["eggs"] = [f"{m}_spawn_egg" for m, _ in EGGS]

out = []
for cid, group, name, icon in CATS:
    lst = ordered(cid, items.get(cid, []))
    out.append({"id": cid, "group": group, "name": name, "icon": "minecraft:" + icon,
                "items": [["minecraft:" + e[0], *e[1:]] for e in lst]})

with open(OUT, "w", encoding="utf-8") as f:
    f.write("// Generated by tools/gen_catalog.py — prices derived from vanilla recipes (see that file).\n")
    f.write("// [itemId, buy, sell]   sell 0 = cannot be sold\n")
    f.write("export const CATALOG = " + json.dumps(out, separators=(",", ":")) + ";\n")
total = sum(len(c["items"]) for c in out)
unpriced = [n for n in sorted(known) if n not in cost and not EXCLUDE.search(n) and not COPPER_VARIANT.search(n)]
print("UNPRICED:", " ".join(unpriced))
print("items:", total, {c["id"]: len(c["items"]) for c in out})

if os.environ.get("CATALOG_DEBUG"):
    json.dump({"excluded": sorted(n for n in known if EXCLUDE.search(n)), "copper": sorted(n for n in known if COPPER_VARIANT.search(n)),
               "unpriced": unpriced}, open(os.environ["CATALOG_DEBUG"], "w"), indent=0)
