// v3.30: items the generated price list leaves out (tools/gen_catalog.py excludes them because
// they have no recipe or come from loot). Prices are set by hand so nothing can be farmed for money:
// sell is always far below buy, and below what the crafting ingredients sell for.
// [itemId, buy, sell]   sell 0 = cannot be sold
export const CATALOG_EXTRA = {
  deco: [
    ["minecraft:frame", 30, 3], // 8 sticks + 1 leather
    ["minecraft:creaking_heart", 3600, 60], // 2 pale oak logs + 1 resin block
  ],
  tools: [["minecraft:firework_star", 25, 2]],
  food: [["minecraft:suspicious_stew", 50, 5]],
  collect: [["minecraft:disc_fragment_5", 300, 60]], // 9 make Music Disc 5 (sells 575)
  ocean: [["minecraft:frog_spawn", 70, 0]],
  redstone: [["minecraft:stonecutter_block", 65, 15]], // 1 iron ingot + 3 stone
  special: [
    ["minecraft:ominous_bottle", 3000, 150], // gives Bad Omen
    ["minecraft:trial_key", 600, 40],
    ["minecraft:ominous_trial_key", 4000, 150],
    ["minecraft:dragon_egg", 300000, 0],
    // waystones (v3.47: their own shop category, $5,000): can't be crafted, only bought here or on /ah;
    // never sold back to the shop. The Warp Stone opens your waystone list from anywhere.
    ["wayst:waystone", 5000, 0],
    ["wayst:waystone_mossy", 5000, 0],
    ["wayst:waystone_deepslate", 5000, 0],
    ["wayst:waystone_sandstone", 5000, 0],
    ["wayst:waystone_nether", 5000, 0],
    ["wayst:waystone_end", 5000, 0],
    ["wayst:warp_stone", 5000, 0],
  ],
};
