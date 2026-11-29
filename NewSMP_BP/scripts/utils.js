import { ItemStack, ItemTypes } from "@minecraft/server";

export const ICON = {
  back: "textures/items/arrow",
  close: "textures/blocks/barrier",
  money: "textures/items/gold_nugget",
  prev: "textures/items/arrow",
  next: "textures/items/arrow",
};

export function fmt(n) {
  return "§a$" + String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function prettyName(id) {
  return id
    .replace(/^minecraft:/, "")
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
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

// Only plain items count (renamed / enchanted items are never sold by accident)
function isPlain(item, id) {
  return item && item.typeId === id && item.isStackableWith(new ItemStack(id, 1));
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
    else if (it.isStackableWith(proto)) space += Math.max(0, max - it.amount);
  }
  return space;
}

export function giveItem(player, id, amount) {
  const c = getContainer(player);
  const max = new ItemStack(id, 1).maxAmount;
  let left = amount;
  while (left > 0) {
    const n = Math.min(left, max);
    left -= n;
    const rest = c?.addItem(new ItemStack(id, n));
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
}

export function ok(player, msg) {
  player.sendMessage("§a✔ §r" + msg);
  player.playSound("random.orb");
}

export function fail(player, msg) {
  player.sendMessage("§c✘ §r" + msg);
  player.playSound("note.bass");
}
