// Icon for any item id:
//   1. blocks → pre-rendered 3D icon (textures/smp/blocks, made by tools/gen_block_icons.py)
//   2. items  → the game's own item texture (icondata.js, made by tools/gen_icons.py)
import { VANILLA_ICONS } from "./icondata.js";
import { BLOCK_ICONS } from "./icondata3d.js";

export const UNKNOWN_ICON = "textures/blocks/barrier";
// items whose texture name doesn't follow the usual pattern
const EXTRA = {
  tropical_fish_bucket: "textures/items/bucket_tropical", golden_horse_armor: "textures/items/gold_horse_armor",
  golden_nautilus_armor: "textures/items/gold_horse_armor", banner: "textures/blocks/wool_colored_white",
  firework_star: "textures/items/fireworks_charge",
};

// the Random / Mystery Boxes (mystery.js) look like shulkers
const BOX_COLORS = { random_s: "yellow", random_m: "orange", random_l: "magenta", random_x: "black", mystery_s: "lime", mystery_m: "light_blue", mystery_l: "purple", mystery_x: "red" };
export function getIcon(typeId) {
  if (typeId?.startsWith("smp:spawner_")) return `textures/smp/spawners/${typeId.slice(12)}`;
  if (typeId?.startsWith("smp:farm_")) return `textures/smp/farms/${typeId.slice(9)}`;
  if (typeId?.startsWith("smp:sp_")) return `textures/smp/spawners/${typeId.slice(7)}`;
  if (typeId?.startsWith("smp:fm_")) return `textures/smp/farms/${typeId.slice(7)}`;
  if (typeId?.startsWith("smp:crown_")) return `textures/smp/crowns/${typeId.slice(10)}_icon`;
  if (typeId?.startsWith("smp:box_")) return `textures/smp/blocks/${BOX_COLORS[typeId.slice(8)] ?? "purple"}_shulker_box`;
  if (typeId === "wayst:warp_stone") return "textures/items/wayst_warp_stone";
  if (typeId === "claim:rod") return "textures/blocks/end_rod";
  if (typeId?.startsWith("wayst:")) return "textures/ui/wayst_waystone";
  if (!typeId || !typeId.startsWith("minecraft:")) return undefined;
  const n = typeId.slice(10);
  if (BLOCK_ICONS.has(n)) return `textures/smp/blocks/${n}`;
  return VANILLA_ICONS[n] ?? EXTRA[n];
}
