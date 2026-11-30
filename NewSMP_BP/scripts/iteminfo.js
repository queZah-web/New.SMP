import { system, world, GameMode } from "@minecraft/server";
import { shopItem } from "./shop.js";
import { INFO_MARK, isInfoLine, isPlainItem, sameKind, fmt, getContainer } from "./utils.js";
import { isContainer } from "./chests.js";

// ======================================================================
//  ITEM INFO in the normal inventory: under the item name you see
//      Sell $1 each      (green)
//  * the line is the same for every stack of an item, so stacks join normally
//  * items that arrive without it (pick up, crafting, chests...) get it within
//    0.1 s and are joined onto the stacks you already have
//  * with a FULL inventory, items on the ground still go onto your stacks
//    until they are full (a dirt on the ground joins your dirt stack)
//  * tools / armor show their price too; the tool in your hand is never
//    touched while you use it
//  * selling, auto sell, the AH and every other check ignore this line
// ======================================================================
let cache = new Map();
let cacheAt = 0;
/** sell price of one item (0 = can't be sold) */
function sellEach(id) {
  if (Date.now() - cacheAt > 30000) {
    cache = new Map(); // prices can change (admin)
    cacheAt = Date.now();
  }
  if (!cache.has(id)) {
    let v = 0;
    try {
      const def = shopItem(id);
      if (def && !def.gen && def.sell > 0) v = def.sell;
    } catch {}
    cache.set(id, v);
  }
  return cache.get(id);
}
/** our lines for a stack ([] = nothing to show) */
export function infoLines(id, amount) {
  const each = sellEach(id);
  if (!each) return [];
  void amount;
  // ONE line, the same for every stack of this item → stacks join like normal
  return [`${INFO_MARK}§a§lSell §r${fmt(each)} §7each`];
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * put our lines on every item of a container.
 * compact = join every two part-stacks of the same item (players' inventories)
 */
function tag(c, size = c.size, compact = false, skipSlot = -1) {
  const items = [];
  for (let i = 0; i < size; i++) {
    try {
      items[i] = c.getItem(i);
    } catch {}
  }
  const changed = new Set();
  // 1) items that came without our line (pick up, crafting, chests...) join the
  //    stacks you already have — wherever they are — like Minecraft would
  const fresh = (it) => !it.getLore().some(isInfoLine);
  for (let i = 0; i < size; i++) {
    const it = items[i];
    if (!it || it.maxAmount <= 1 || !fresh(it) || !isPlainItem(it) || !sellEach(it.typeId)) continue;
    for (let j = 0; j < size && it.amount > 0; j++) {
      const to = items[j];
      if (j === i || !to || to.typeId !== it.typeId || to.amount >= to.maxAmount || fresh(to) || !sameKind(to, it)) continue;
      const move = Math.min(it.amount, to.maxAmount - to.amount);
      to.amount += move;
      it.amount -= move;
      changed.add(j);
      changed.add(i);
    }
    if (it.amount <= 0) items[i] = undefined;
  }
  // 2) the right lines for each stack
  for (let i = 0; i < size; i++) {
    const it = items[i];
    if (!it) continue;
    let lore;
    try {
      lore = it.getLore();
    } catch {
      continue;
    }
    const own = lore.filter(isInfoLine), other = lore.filter((l) => !isInfoLine(l));
    if (i === skipSlot && it.maxAmount === 1) continue; // never swap the tool in your hand while you use it
    let want = [];
    if (!other.length) {
      if (isPlainItem(it)) want = infoLines(it.typeId, it.amount);
      else if (it.maxAmount === 1 && sellEach(it.typeId)) want = [`${INFO_MARK}§8Can't be sold §7(enchanted / damaged / renamed)`];
    }
    if (!same(own, want)) {
      try {
        const next = [...other, ...want];
        it.setLore(next.length ? next : undefined);
        changed.add(i);
      } catch {}
    }
  }
  for (const i of changed) {
    try {
      c.setItem(i, items[i]);
    } catch {}
  }
}

// players' inventories (hotbar + backpack)
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    try {
      const c = getContainer(p);
      if (c) tag(c, Math.min(36, c.size), false, p.selectedSlotIndex);
    } catch {}
  }
}, 2);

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

// ---------------------------------------------------------------- pick up with a full inventory
// The game only picks an item up onto a stack that is exactly the same. Our lines
// make stacks different, so when there is no empty slot we put items from the
// ground onto your stacks ourselves.
const born = new Map(); // item entity id -> spawn time
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (entity.typeId !== "minecraft:item") return;
  born.set(entity.id, Date.now());
  if (born.size > 3000) born.clear();
});
system.runInterval(() => {
  const now = Date.now();
  for (const p of world.getAllPlayers()) {
    try {
      const c = getContainer(p);
      if (!c || c.emptySlotsCount > 0 || p.getGameMode() === GameMode.Spectator) continue;
      const items = p.dimension.getEntities({ type: "minecraft:item", location: p.location, maxDistance: 1.8 });
      for (const e of items) {
        if (now - (born.get(e.id) ?? 0) < 1000) continue; // like the game: not right after it appeared
        const stack = e.getComponent("minecraft:item")?.itemStack;
        if (!stack || !isPlainItem(stack)) continue;
        let left = stack.amount;
        for (let i = 0; i < Math.min(36, c.size) && left > 0; i++) {
          const it = c.getItem(i);
          if (!it || it.typeId !== stack.typeId || it.amount >= it.maxAmount || !sameKind(it, stack)) continue;
          const add = Math.min(left, it.maxAmount - it.amount);
          it.amount += add;
          // (the total line is updated by the next check)
          c.setItem(i, it);
          left -= add;
        }
        if (left === stack.amount) continue;
        const loc = e.location, dim = e.dimension;
        e.remove();
        if (left > 0) {
          const rest = stack.clone();
          rest.amount = left;
          dim.spawnItem(rest, loc);
        }
        p.playSound("random.pop", { volume: 0.4 });
      }
    } catch {}
  }
}, 2);
