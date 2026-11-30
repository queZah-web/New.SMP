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
};

export function getIcon(typeId) {
  if (typeId?.startsWith("smp:spawner_")) return `textures/smp/spawners/${typeId.slice(12)}`;
  if (typeId?.startsWith("smp:farm_")) return `textures/smp/farms/${typeId.slice(9)}`;
  if (typeId?.startsWith("smp:crown_")) return `textures/smp/crowns/${typeId.slice(10)}_icon`;
  if (!typeId || !typeId.startsWith("minecraft:")) return undefined;
  const n = typeId.slice(10);
  if (BLOCK_ICONS.has(n)) return `textures/smp/blocks/${n}`;
  return VANILLA_ICONS[n] ?? EXTRA[n];
}
