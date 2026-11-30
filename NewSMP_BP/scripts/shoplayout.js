// ======================================================================
//  SHOP LAYOUT — the categories of /shop, in 4 rows on the main page:
//    BLOCKS  stone, dirt & sand, wood, glass, wool, concrete, dyes, nether, ocean
//    NATURE  ores, farming, plants, food, mob drops
//    GEAR    PVP, weapons, tools, armor, enchantments, brewing, redstone
//    MORE    decoration, rare items, collectibles, eggs, spawners, farms
//  The price list (catalog.js) has fewer, bigger groups; items are moved
//  into these categories here. PVP is a "best of" list: those items also
//  stay in their normal category.
// ======================================================================
export const GROUPS = ["blocks", "nature", "gear", "more"];
export const GROUP_NAME = { blocks: "§6Blocks", nature: "§aNature", gear: "§cGear", more: "§dMore" };

export const LAYOUT = [
  { id: "stone", group: "blocks", name: "§7Stone & Bricks", icon: "minecraft:stone_bricks" },
  { id: "earth", group: "blocks", name: "§6Dirt, Sand & Gravel", icon: "minecraft:grass_block" },
  { id: "wood", group: "blocks", name: "§6Wood", icon: "minecraft:oak_log" },
  { id: "glass", group: "blocks", name: "§bGlass", icon: "minecraft:glass" },
  { id: "wool", group: "blocks", name: "§fWool & Carpets", icon: "minecraft:light_blue_wool" },
  { id: "concrete", group: "blocks", name: "§3Concrete & Terracotta", icon: "minecraft:cyan_concrete" },
  { id: "colors", group: "blocks", name: "§dDyes & Candles", icon: "minecraft:magenta_dye" },
  { id: "nether", group: "blocks", name: "§cNether & End", icon: "minecraft:netherrack" },
  { id: "ocean", group: "blocks", name: "§3Ocean & Ice", icon: "minecraft:prismarine" },
  { id: "ores", group: "nature", name: "§bOres & Minerals", icon: "minecraft:diamond" },
  { id: "farming", group: "nature", name: "§2Farming", icon: "minecraft:wheat" },
  { id: "plants", group: "nature", name: "§aFlowers & Plants", icon: "minecraft:poppy" },
  { id: "food", group: "nature", name: "§eFood", icon: "minecraft:cooked_beef" },
  { id: "mobs", group: "nature", name: "§4Mob Drops", icon: "minecraft:bone" },
  { id: "pvp", group: "gear", name: "§c§lPVP", icon: "minecraft:totem_of_undying" },
  { id: "weapons", group: "gear", name: "§cWeapons", icon: "minecraft:diamond_sword" },
  { id: "tools", group: "gear", name: "§fTools", icon: "minecraft:diamond_pickaxe" },
  { id: "armor", group: "gear", name: "§7Armor", icon: "minecraft:diamond_chestplate" },
  { id: "enchants", group: "gear", special: true },
  { id: "magic", group: "gear", name: "§5Brewing & Enchanting", icon: "minecraft:enchanting_table" },
  { id: "redstone", group: "gear", name: "§cRedstone", icon: "minecraft:redstone" },
  { id: "deco", group: "more", name: "§aDecoration", icon: "minecraft:lantern" },
  { id: "special", group: "more", name: "§6Rare Items", icon: "minecraft:nether_star" },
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
const EARTH = /^(dirt|coarse_dirt|grass_block|podzol|mycelium|mud|sand|red_sand|gravel|clay|dirt_with_roots|rooted_dirt|moss_block|moss_carpet|pale_moss_block|pale_moss_carpet|packed_mud|snow)$/;

/** the category an item goes to (catalog category → shop category) */
export function bucket(src, typeId) {
  const n = typeId.replace("minecraft:", "");
  if (src === "eggs") return src;
  if (GLASS.test(n)) return "glass";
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
  if (cat === "earth") {
    const E = ["grass_block", "dirt", "coarse_dirt", "dirt_with_roots", "rooted_dirt", "podzol", "mycelium", "mud", "packed_mud", "clay", "sand", "red_sand", "gravel", "moss_block", "moss_carpet", "pale_moss_block", "pale_moss_carpet", "snow"];
    const i = E.indexOf(n);
    return i < 0 ? 99 : i;
  }
  return undefined;
}
