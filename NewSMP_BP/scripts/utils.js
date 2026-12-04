import { ItemStack, ItemTypes } from "@minecraft/server";
import { T } from "./i18n.js";

export const ICON = {
  back: "textures/items/arrow",
  close: "textures/blocks/barrier",
  money: "textures/items/gold_nugget",
  prev: "textures/items/arrow",
  next: "textures/items/arrow",
};

/** money you RECEIVE when selling — red (buy prices use fmt, green) */
export function fmtSell(n) {
  return fmt(n).replace("§a", "§c");
}

// ---- our price lines in item lore (iteminfo.js). They start with INFO_MARK so
// every check can ignore them: an item with only these lines is a normal item.
export const INFO_MARK = "§k§r";
export const isInfoLine = (l) => typeof l === "string" && l.startsWith(INFO_MARK);
// the health bar line in a mob's name tag (hpbar.js) starts with this
export const HP_MARK = "§j§r";
/** a mob's own name, without the health bar line ("" = no real name) */
export const ownName = (e) => String(e?.nameTag ?? "").split("\n").filter((l) => !l.startsWith(HP_MARK)).join("\n");
// To compare items we never clear their lore to "nothing" (that can fail in the game
// and made items flip between "info" and "no info"): both sides get the SAME marker
// line instead, so only their real differences count.
const CMP = "§0§r";
function forCompare(item) {
  const c = item.clone();
  let other = [];
  try {
    other = item.getLore().filter((l) => !isInfoLine(l));
  } catch {}
  c.setLore([...other, CMP]);
  return c;
}
/** the item's own lore (without our price lines) */
export function ownLore(item) {
  try {
    return item.getLore().filter((l) => !isInfoLine(l));
  } catch {
    return [];
  }
}
/** a copy of the item without our price lines (for saving / showing) */
export function stripInfo(item) {
  try {
    const lore = item.getLore();
    if (!lore.some(isInfoLine)) return item;
    const c = item.clone();
    const rest = lore.filter((l) => !isInfoLine(l));
    c.setLore(rest.length ? rest : undefined);
    return c;
  } catch {
    return item;
  }
}
/** same kind of item (ignoring our price lines) → they would stack */
export function sameKind(a, b) {
  try {
    if (a.typeId !== b.typeId) return false;
    return forCompare(a).isStackableWith(forCompare(b));
  } catch {
    return false;
  }
}

/** a 3D head for a player (real skins can't be read: Steve or Alex, always the same for a name) */
export function headIcon(name) {
  let h = 0;
  for (const ch of String(name ?? "")) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `textures/smp/heads/${Math.abs(h) % 2 ? "alex" : "steve"}`;
}

export function fmt(n) {
  n = Number(n) || 0;
  // a price with cents (rank / crown sell bonus on a cheap item): $1.20
  if (!Number.isInteger(n) && Math.abs(n) < 1000 && Math.abs(n - Math.round(n)) > 0.004) return "§a$" + n.toFixed(2);
  return "§a$" + String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// Bedrock ids whose English name differs from the id
const NAME_FIX = {
  hardened_clay: "Terracotta", brick_block: "Bricks", magma: "Magma Block", slime: "Slime Block", web: "Cobweb",
  noteblock: "Note Block", waterlily: "Lily Pad", deadbush: "Dead Bush", trapdoor: "Oak Trapdoor",
  wooden_door: "Oak Door", wooden_button: "Oak Button", wooden_pressure_plate: "Oak Pressure Plate",
  fence_gate: "Oak Fence Gate", melon_block: "Melon", undyed_shulker_box: "Shulker Box", snow: "Snow Block",
  hay_block: "Hay Bale", silver_glazed_terracotta: "Light Gray Glazed Terracotta", nether_brick: "Nether Bricks",
  red_nether_brick: "Red Nether Bricks", end_bricks: "End Stone Bricks", quartz_ore: "Nether Quartz Ore",
  sea_lantern: "Sea Lantern", lit_pumpkin: "Jack o'Lantern", mob_spawner: "Spawner", tnt: "TNT",
  stone_stairs: "Cobblestone Stairs", stonebrick: "Stone Bricks", azalea_leaves_flowered: "Flowering Azalea Leaves",
  turtle_scute: "Turtle Scute", experience_bottle: "Bottle o' Enchanting", small_dripleaf_block: "Small Dripleaf",
  grass_path: "Dirt Path", golden_rail: "Powered Rail", carrot_on_a_stick: "Carrot on a Stick",
  totem_of_undying: "Totem of Undying", heart_of_the_sea: "Heart of the Sea", lily_of_the_valley: "Lily of the Valley",
  oxeye_daisy: "Oxeye Daisy", glow_frame: "Glow Item Frame", frame: "Item Frame", iron_chain: "Chain",
};

// names for add-on items (filled by spawners.js)
export const CUSTOM_NAMES = {};

export function prettyName(id) {
  if (CUSTOM_NAMES[id]) return CUSTOM_NAMES[id];
  const n = id.replace(/^minecraft:/, "");
  if (NAME_FIX[n]) return NAME_FIX[n];
  return n
    .split("_")
    .map((w) => (["of", "the", "on", "a", "and"].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export function isValidItem(id) {
  try {
    return !!ItemTypes.get(id);
  } catch {
    return false;
  }
}

export function getContainer(player) {
  return player.getComponent("minecraft:inventory")?.container;
}

/**
 * Only plain items can be sold: no custom name, no enchantments, no lore, not damaged.
 * (works for tools/armor too — those can't use isStackableWith)
 */
export function isPlainItem(item) {
  if (!item) return false;
  if (ownLore(item).length) return false;
  if (item.maxAmount > 1) {
    try {
      return forCompare(item).isStackableWith(forCompare(new ItemStack(item.typeId, 1)));
    } catch {
      // could not compare: a stack with no name and no lore of its own is a normal item
      try {
        return !item.nameTag && !(item.getComponent("minecraft:enchantable")?.getEnchantments() ?? []).length;
      } catch {
        return !item.nameTag;
      }
    }
  }
  try {
    if (item.nameTag) return false;
    if ((item.getComponent("minecraft:enchantable")?.getEnchantments() ?? []).length) return false;
    if ((item.getComponent("minecraft:durability")?.damage ?? 0) > 0) return false;
    if (item.getComponent("minecraft:inventory")?.container) {
      const c = item.getComponent("minecraft:inventory").container;
      for (let i = 0; i < c.size; i++) if (c.getItem(i)) return false; // shulker with items inside
    }
  } catch {}
  return true;
}
function isPlain(item, id) {
  return item && item.typeId === id && isPlainItem(item);
}

export function countItem(player, id) {
  const c = getContainer(player);
  if (!c) return 0;
  let total = 0;
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    if (isPlain(it, id)) total += it.amount;
  }
  return total;
}

export function removeItem(player, id, amount) {
  const c = getContainer(player);
  if (!c) return 0;
  let left = amount;
  for (let i = 0; i < c.size && left > 0; i++) {
    const it = c.getItem(i);
    if (!isPlain(it, id)) continue;
    const take = Math.min(it.amount, left);
    left -= take;
    if (take >= it.amount) c.setItem(i, undefined);
    else {
      it.amount -= take;
      c.setItem(i, it);
    }
  }
  return amount - left;
}

export function spaceFor(player, id) {
  const c = getContainer(player);
  if (!c) return 0;
  const proto = new ItemStack(id, 1);
  const max = proto.maxAmount;
  let space = 0;
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    if (!it) space += max;
    else if (sameKind(it, proto)) space += Math.max(0, max - it.amount);
  }
  return space;
}

export function giveItem(player, id, amount) {
  const c = getContainer(player);
  const proto = new ItemStack(id, 1);
  const max = proto.maxAmount;
  let left = amount;
  // first top up the stacks you already have (they may carry our price lines)
  for (let i = 0; c && i < c.size && left > 0 && max > 1; i++) {
    const it = c.getItem(i);
    if (!it || it.amount >= max || !sameKind(it, proto)) continue;
    const add = Math.min(left, max - it.amount);
    it.amount += add;
    c.setItem(i, it);
    left -= add;
  }
  while (left > 0) {
    const n = Math.min(left, max);
    left -= n;
    const rest = c?.addItem(new ItemStack(id, n));
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
}

export function ok(player, msg) {
  player.sendMessage("§a✔ §r" + T(player, msg, 46));
  player.playSound("random.orb");
}

export function fail(player, msg) {
  player.sendMessage("§c✘ §r" + T(player, msg, 46));
  player.playSound("note.bass");
}
