// Icons for items shown in the player's inventory part of the chest.
import { CATEGORIES } from "./shopdata.js";
import { VANILLA_ICONS } from "./icondata.js";

const T = (p) => "textures/" + p;
const MAP = new Map();

// common items that are not in the shop
const EXTRA = {
  stick: "items/stick", torch: "blocks/torch_on", crafting_table: "blocks/crafting_table_front",
  furnace: "blocks/furnace_front_off", chest: "blocks/chest_front", barrel: "blocks/barrel_side",
  paper: "items/paper", sugar: "items/sugar", clay_ball: "items/clay_ball", brick: "items/brick",
  bowl: "items/bowl", map: "items/map_empty", empty_map: "items/map_empty", compass: "items/compass_item",
  clock: "items/clock_item", glass_bottle: "items/potion_bottle_empty", snowball: "items/snowball",
  lava_bucket: "items/bucket_lava", milk_bucket: "items/bucket_milk", ladder: "blocks/ladder",
  beef: "items/beef_raw", porkchop: "items/porkchop_raw", chicken: "items/chicken_raw",
  mutton: "items/mutton_raw", cod: "items/fish_raw", salmon: "items/fish_salmon_raw",
  red_bed: "items/bed_red", white_bed: "items/bed_white", web: "blocks/web",
  melon_block: "blocks/melon_side", wooden_hoe: "items/wood_hoe", stone_hoe: "items/stone_hoe",
  iron_hoe: "items/iron_hoe", golden_hoe: "items/gold_hoe", diamond_hoe: "items/diamond_hoe",
  netherite_hoe: "items/netherite_hoe", shield: "items/shield", boat: "items/boat_oak", oak_boat: "items/boat_oak",
};
for (const [m, t] of [["wooden", "wood"], ["golden", "gold"]])
  for (const tool of ["sword", "pickaxe", "axe", "shovel"]) EXTRA[`${m}_${tool}`] = `items/${t}_${tool}`;
for (const [m, t] of [["leather", "leather"], ["chainmail", "chainmail"]])
  for (const a of ["helmet", "chestplate", "leggings", "boots"]) EXTRA[`${m}_${a}`] = `items/${t}_${a}`;

for (const [k, v] of Object.entries(VANILLA_ICONS)) MAP.set("minecraft:" + k, v);
for (const [k, v] of Object.entries(EXTRA)) MAP.set("minecraft:" + k, T(v));
for (const c of CATEGORIES) for (const [id, icon] of c.items) MAP.set(id, icon);

export const UNKNOWN_ICON = T("blocks/barrier");
export function getIcon(typeId) {
  return MAP.get(typeId);
}
