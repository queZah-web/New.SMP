// Icon for any item id:
//   1. blocks → pre-rendered 3D icon (textures/smp/blocks, made by tools/gen_block_icons.py)
//   2. items  → the game's own item texture (icondata.js, made by tools/gen_icons.py)
import { VANILLA_ICONS } from "./icondata.js";
import { BLOCK_ICONS } from "./icondata3d.js";

export const UNKNOWN_ICON = "textures/blocks/barrier";

export function getIcon(typeId) {
  if (typeId?.startsWith("smp:spawner_")) return `textures/smp/spawners/${typeId.slice(12)}`;
  if (!typeId || !typeId.startsWith("minecraft:")) return undefined;
  const n = typeId.slice(10);
  if (BLOCK_ICONS.has(n)) return `textures/smp/blocks/${n}`;
  return VANILLA_ICONS[n];
}
