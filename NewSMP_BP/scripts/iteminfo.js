import { system, world } from "@minecraft/server";
import { shopItem } from "./shop.js";
import { INFO_MARK, isInfoLine, isPlainItem, sameKind, fmt, fmtSell, getContainer } from "./utils.js";
import { isContainer } from "./chests.js";

// ======================================================================
//  ITEM INFO in the normal inventory: under the item name you see
//      Buy  $588 each      (green)
//      Sell $200 each      (red)
//  * the lines are the SAME for every item of a kind (no amount in them),
//    so stacks still join together normally
//  * items on the ground and in chests you open get the same lines, so
//    picking up / moving items stacks like normal — even with a full
//    inventory (a dirt on the ground joins the dirt stack in your bag)
//  * items that arrive without the lines (crafting, furnace, /give...)
//    are joined into the stacks you already have, like Minecraft does
//  * selling, auto sell, the AH and every other check ignore these lines
// ======================================================================
let cache = new Map();
let cacheAt = 0;
/** our lines for an item kind ([] = nothing to show) */
export function infoLines(id) {
  if (Date.now() - cacheAt > 30000) {
    cache = new Map(); // prices can change (admin, crowns...)
    cacheAt = Date.now();
  }
  if (cache.has(id)) return cache.get(id);
  const out = [];
  try {
    const def = shopItem(id);
    if (def && !def.gen) {
      out.push(`${INFO_MARK}§a§lBuy §r${fmt(def.buy)} §7each`);
      if (def.sell > 0) out.push(`${INFO_MARK}§c§lSell §r${fmtSell(def.sell)} §7each`);
    }
  } catch {}
  cache.set(id, out);
  return out;
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** put our lines on every item of a container; items that came without them join existing stacks */
function tag(c, size = c.size) {
  for (let i = 0; i < size; i++) {
    let it;
    try {
      it = c.getItem(i);
    } catch {
      continue;
    }
    if (!it) continue;
    let lore;
    try {
      lore = it.getLore();
    } catch {
      continue;
    }
    const own = lore.filter(isInfoLine), other = lore.filter((l) => !isInfoLine(l));
    const want = other.length || !isPlainItem(it) ? [] : infoLines(it.typeId);
    if (same(own, want)) continue;
    // arrived without our lines: join a stack you already have (like Minecraft would)
    if (!own.length && want.length && it.maxAmount > 1) {
      for (let j = 0; j < size && it.amount > 0; j++) {
        if (j === i) continue;
        const o = c.getItem(j);
        if (!o || o.typeId !== it.typeId || o.amount >= o.maxAmount || !o.getLore().some(isInfoLine) || !sameKind(o, it)) continue;
        const move = Math.min(it.amount, o.maxAmount - o.amount);
        o.amount += move;
        c.setItem(j, o);
        it.amount -= move;
      }
      if (it.amount <= 0) {
        c.setItem(i, undefined);
        continue;
      }
    }
    try {
      it.setLore([...other, ...want]);
      c.setItem(i, it);
    } catch {}
  }
}

// players' inventories (hotbar + backpack)
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    try {
      const c = getContainer(p);
      if (c) tag(c, Math.min(36, c.size));
    } catch {}
  }
}, 8);

// chests / barrels / shulkers... a player opened recently
const opened = new Map(); // key -> { block, until }
world.beforeEvents.playerInteractWithBlock.subscribe(({ block }) => {
  if (!isContainer(block.typeId)) return;
  const k = `${block.dimension.id}|${block.location.x}|${block.location.y}|${block.location.z}`;
  const b = block;
  system.run(() => {
    opened.set(k, { block: b, until: Date.now() + 120000 });
    try {
      const c = b.getComponent("minecraft:inventory")?.container;
      if (c) tag(c);
    } catch {}
  });
});
system.runInterval(() => {
  const now = Date.now();
  for (const [k, o] of opened) {
    if (o.until < now) {
      opened.delete(k);
      continue;
    }
    try {
      const c = o.block.getComponent("minecraft:inventory")?.container;
      if (c) tag(c);
      else opened.delete(k);
    } catch {
      opened.delete(k);
    }
  }
}, 20);

// items on the ground get the lines too, so they stack into your bag even when it's full
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (entity.typeId !== "minecraft:item") return;
    const it = entity.getComponent("minecraft:item")?.itemStack;
    if (!it || it.getLore().length || !isPlainItem(it)) return;
    const want = infoLines(it.typeId);
    if (!want.length) return;
    const dim = entity.dimension, loc = entity.location;
    const copy = it.clone();
    copy.setLore(want);
    entity.remove();
    dim.spawnItem(copy, loc);
  } catch {}
});
