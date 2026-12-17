// ======================================================================
//  SHOP LAYOUT — the categories of /shop, in 4 rows on the main page:
//    BLOCKS (9)  stone, dirt & sand, wood, glass, wool, concrete, dyes, nether, lighting
//    NATURE (7)  ores, farming, saplings, plants, ocean, food, mob drops
//    GEAR   (9)  PVP, weapons, tools, armor, enchantments, brewing, redstone, transport, workstations
//    MORE   (7)  decoration, shulker boxes, rare items, collectibles, eggs, spawners, farms
//  The price list (catalog.js) has fewer, bigger groups; items are moved
//  into these categories here. PVP is a "best of" list: those items also
//  stay in their normal category.
// ======================================================================
export const GROUPS = ["blocks", "nature", "gear", "more"];
export const GROUP_NAME = { blocks: "§6Blocks", nature: "§aNature", gear: "§cGear", more: "§dMore" };

export const LAYOUT = [
  // BLOCKS (9)
  { id: "stone", group: "blocks", name: "§7Stone & Bricks", icon: "minecraft:stone_bricks" },
  { id: "earth", group: "blocks", name: "§6Dirt, Sand & Gravel", icon: "minecraft:grass_block" },
  { id: "wood", group: "blocks", name: "§6Wood", icon: "minecraft:oak_log" },
  { id: "glass", group: "blocks", name: "§bGlass", icon: "minecraft:glass" },
  { id: "wool", group: "blocks", name: "§fWool & Carpets", icon: "minecraft:light_blue_wool" },
  { id: "concrete", group: "blocks", name: "§3Concrete & Terracotta", icon: "minecraft:cyan_concrete" },
  { id: "colors", group: "blocks", name: "§dDyes & Candles", icon: "minecraft:magenta_dye" },
  { id: "nether", group: "blocks", name: "§cNether & End", icon: "minecraft:netherrack" },
  { id: "lighting", group: "blocks", name: "§eLighting", icon: "minecraft:lantern" },
  // NATURE (7)
  { id: "ores", group: "nature", name: "§bOres & Minerals", icon: "minecraft:diamond" },
  { id: "farming", group: "nature", name: "§2Farming", icon: "minecraft:wheat" },
  { id: "saplings", group: "nature", name: "§2Saplings & Leaves", icon: "minecraft:oak_sapling" },
  { id: "plants", group: "nature", name: "§aFlowers & Plants", icon: "minecraft:poppy" },
  { id: "ocean", group: "nature", name: "§3Ocean & Ice", icon: "minecraft:prismarine" },
  { id: "food", group: "nature", name: "§eFood", icon: "minecraft:cooked_beef" },
  { id: "mobs", group: "nature", name: "§4Mob Drops", icon: "minecraft:bone" },
  // GEAR (9)
  { id: "pvp", group: "gear", name: "§c§lPVP", icon: "minecraft:totem_of_undying" },
  { id: "weapons", group: "gear", name: "§cWeapons", icon: "minecraft:diamond_sword" },
  { id: "tools", group: "gear", name: "§fTools", icon: "minecraft:diamond_pickaxe" },
  { id: "armor", group: "gear", name: "§7Armor", icon: "minecraft:diamond_chestplate" },
  { id: "enchants", group: "gear", special: true },
  { id: "magic", group: "gear", name: "§5Brewing & Enchanting", icon: "minecraft:brewing_stand" },
  { id: "redstone", group: "gear", name: "§cRedstone", icon: "minecraft:redstone" },
  { id: "transport", group: "gear", name: "§9Transport", icon: "minecraft:minecart" },
  { id: "utility", group: "gear", name: "§6Workstations", icon: "minecraft:crafting_table" },
  // MORE (7)
  { id: "deco", group: "more", name: "§aDecoration", icon: "minecraft:flower_pot" },
  { id: "shulkers", group: "more", name: "§dShulker Boxes", icon: "minecraft:purple_shulker_box" },
  { id: "special", group: "more", name: "§6Rare Items", icon: "minecraft:nether_star" },
  { id: "waystones", group: "more", name: "§d🗿 Waystones", icon: "wayst:waystone" },
  { id: "collect", group: "more", name: "§6Discs & Collectibles", icon: "minecraft:music_disc_cat" },
  { id: "eggs", group: "more", name: "§eSpawn Eggs", icon: "minecraft:villager_spawn_egg" },
  { id: "spawners", group: "more", special: true },
  { id: "farms", group: "more", special: true },
];

// PVP: what you need for a fight, best first (also in their normal category)
export const PVP_ITEMS = [
  "totem_of_undying", "experience_bottle", "golden_apple", "enchanted_golden_apple", "end_crystal", "respawn_anchor", "glowstone",
  "obsidian", "crying_obsidian", "ender_pearl", "wind_charge", "mace", "diamond_sword", "netherite_sword", "diamond_axe", "netherite_axe",
  "bow", "crossbow", "arrow", "shield", "cobweb", "web", "tnt", "flint_and_steel", "fire_charge", "lava_bucket", "water_bucket",
  "elytra", "firework_rocket", "chorus_fruit", "golden_carrot", "cooked_beef", "milk_bucket", "netherite_helmet", "netherite_chestplate",
  "netherite_leggings", "netherite_boots", "diamond_helmet", "diamond_chestplate", "diamond_leggings", "diamond_boots",
].map((n) => "minecraft:" + n);

const GLASS = /^(tinted_)?glass(_pane)?$|_stained_glass(_pane)?$/;
const WEAPON = /_sword$|_spear$|^(bow|crossbow|arrow|spectral_arrow|tipped_arrow|trident|shield|mace|wind_charge)$/;
const TRANSPORT = /_boat$|_raft$|minecart|^rail$|_rail$|^saddle$|carrot_on_a_stick|warped_fungus_on_a_stick|_harness$|^lead$/;
const UTILITY = /^(crafting_table|furnace|blast_furnace|smoker|chest|barrel|ender_chest|anvil|grindstone|smithing_table|stonecutter_block|loom|cartography_table|fletching_table|composter|lectern|bell|beehive|bee_nest|crafter|lodestone|respawn_anchor|scaffolding|ladder)$/;
const SAPLING = /_sapling$|_leaves$|_propagule$|^azalea$|^flowering_azalea$|^azalea_leaves_flowered$/;
const LIGHT = /torch$|lantern$|^sea_lantern$|^glowstone$|froglight$|^shroomlight$|^end_rod$|^campfire$|^soul_campfire$|^lit_pumpkin$|^jack_o_lantern$|^redstone_lamp$|^copper_bulb$|_copper_bulb$/;
const EARTH = /^(dirt|coarse_dirt|grass_block|podzol|mycelium|mud|sand|red_sand|gravel|clay|dirt_with_roots|rooted_dirt|moss_block|moss_carpet|pale_moss_block|pale_moss_carpet|packed_mud|snow)$/;

/** the category an item goes to (catalog category → shop category) */
export function bucket(src, typeId) {
  const n = typeId.replace("minecraft:", "");
  if (typeId.startsWith("wayst:")) return "waystones"; // v3.47: their own category
  if (src === "eggs") return src;
  if (GLASS.test(n)) return "glass";
  if (/shulker_box$/.test(n)) return "shulkers";
  if (TRANSPORT.test(n)) return "transport";
  if (UTILITY.test(n)) return "utility";
  if (SAPLING.test(n)) return "saplings";
  if (src !== "redstone" && LIGHT.test(n)) return "lighting";
  if (WEAPON.test(n)) return "weapons";
  if (src === "colors") {
    if (/_wool(_slab|_stairs)?$|_carpet$|^bed$/.test(n)) return "wool";
    if (/concrete|terracotta|hardened_clay/.test(n)) return "concrete";
    return "colors";
  }
  if (EARTH.test(n) && src !== "ocean") return "earth";
  return src;
}

// a nicer order inside some categories (lower first); others keep the price-list order
const W_ORDER = ["sword", "spear", "bow", "crossbow", "arrow", "spectral_arrow", "tipped_arrow", "trident", "mace", "shield", "wind_charge"];
const MAT = ["wooden", "stone", "copper", "iron", "golden", "diamond", "netherite"];
const C_ORDER = ["concrete", "concrete_powder", "terracotta", "glazed_terracotta", "concrete_slab", "concrete_stairs"];
export function rankIn(cat, typeId) {
  const n = typeId.replace("minecraft:", "");
  if (cat === "weapons") {
    const kind = W_ORDER.findIndex((k) => n === k || n.endsWith("_" + k));
    const mat = MAT.findIndex((m) => n.startsWith(m + "_"));
    return (kind < 0 ? 99 : kind) * 10 + (mat < 0 ? 0 : mat);
  }
  if (cat === "concrete") {
    const kind = n === "terracotta" || n === "hardened_clay" ? 2 : C_ORDER.slice().reverse().findIndex((k) => n.endsWith(k));
    return kind < 0 ? 99 : kind === 2 && (n === "terracotta" || n === "hardened_clay") ? 2 : C_ORDER.length - 1 - kind;
  }
  if (cat === "lighting") {
    const L = ["torch", "soul_torch", "copper_torch", "lantern", "soul_lantern", "copper_lantern", "campfire", "soul_campfire",
      "glowstone", "sea_lantern", "shroomlight", "ochre_froglight", "verdant_froglight", "pearlescent_froglight", "end_rod",
      "jack_o_lantern", "lit_pumpkin", "redstone_lamp", "copper_bulb"];
    const i = L.indexOf(n);
    return i < 0 ? (n.includes("lantern") ? 6 : n.includes("bulb") ? 99 : 50) : i;
  }
  if (cat === "saplings") return n.endsWith("_sapling") ? 0 : n.endsWith("_propagule") ? 1 : n.includes("azalea") && !n.includes("leaves") ? 2 : 3;
  if (cat === "earth") {
    const E = ["grass_block", "dirt", "coarse_dirt", "dirt_with_roots", "rooted_dirt", "podzol", "mycelium", "mud", "packed_mud", "clay", "sand", "red_sand", "gravel", "moss_block", "moss_carpet", "pale_moss_block", "pale_moss_carpet", "snow"];
    const i = E.indexOf(n);
    return i < 0 ? 99 : i;
  }
  return undefined;
}

// where every category sits on the main /shop page (a plugin-style page: gray glass top
// and bottom, one group per row, PVP and Hearts in the middle column)
//   row 0  ░ ░ ░ ░ Money ░ ░ ░ ░
//   row 1  Stone  Dirt   Wood   Glass  Wool   Concrete Dyes  Nether  Lighting     (blocks)
//   row 2  Ores   Farm   Saplng Plants Potions Ocean   Food   Mobs    Eggs         (nature)
//   row 3  Weapon Tools  Armor  Enchant PVP   Brewing Redst  Transp  Workst       (gear)
//   row 4   ░     Deco   Shulk  Rare   Hearts Collect Spawn  Farms    ░          (more)
//   row 5  AutoSell Sell SellAll ░ Search ░ Auction ░ Close
export const SHOP_SLOTS = {
  stone: 9, earth: 10, wood: 11, glass: 12, wool: 13, concrete: 14, colors: 15, nether: 16, lighting: 17,
  ores: 18, farming: 19, saplings: 20, plants: 21, ocean: 23, food: 24, mobs: 25, eggs: 26,
  weapons: 27, tools: 28, armor: 29, enchants: 30, pvp: 31, magic: 32, redstone: 33, transport: 34, utility: 35,
  deco: 37, shulkers: 38, special: 39, waystones: 40, collect: 41, spawners: 42, farms: 43,
};
export const SHOP_HEARTS = 40;
export const SHOP_POTIONS = 22; // v3.31: the potions (potions.js)
export const SHOP_KITS = 36; // v3.40: the armor kits (armorkits.js)
export const SHOP_CLAIMS = 44; // v3.50: 🛡 Land Claims (claims.js)
export const SHOP_FREE = [0, 1, 2, 3, 5, 6, 7, 8]; // a new category without a place goes here
