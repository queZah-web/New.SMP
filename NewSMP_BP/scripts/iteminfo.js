import { system, world, GameMode } from "@minecraft/server";
import { shopItem } from "./shop.js";
import { INFO_MARK, isInfoLine, isPlainItem, sameKind, fmt, getContainer } from "./utils.js";
import { isContainer } from "./chests.js";

// ======================================================================
//  ITEM INFO in the normal inventory: under the item name you see
//      Sell $1 each
//      Sell $64 total      (the whole stack)
//  Stacking still works like normal:
//  * stacks of the same item in your inventory join together by themselves
//    (two half stacks become one), also after picking up / crafting
//  * with a full inventory, items on the ground still join the stacks you
//    have (a dirt on the ground goes onto your dirt stack)
//  * selling, auto sell, the AH and every other check ignore these lines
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
  const out = [`${INFO_MARK}§a§lSell §r${fmt(each)} §7each`];
  if (amount > 1) out.push(`${INFO_MARK}§a§lSell §r${fmt(each * amount)} §7total`);
  return out;
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * put our lines on every item of a container.
 * compact = join every two part-stacks of the same item (players' inventories)
 */
function tag(c, size = c.size, compact = false) {
  const items = [];
  for (let i = 0; i < size; i++) {
    try {
      items[i] = c.getItem(i);
    } catch {}
  }
  const changed = new Set();
  // 1) join part-stacks of the same item (the lines differ by amount, so the game won't)
  const open = new Map(); // typeId -> slot of the first part-stack
  for (let i = 0; i < size; i++) {
    const it = items[i];
    if (!it || it.maxAmount <= 1 || it.amount >= it.maxAmount || !isPlainItem(it) || !sellEach(it.typeId)) continue;
    const fresh = !it.getLore().some(isInfoLine); // came without our lines (crafting, pick up...)
    const j = open.get(it.typeId);
    if (!compact && !fresh) {
      // chests: only items that just came in are joined onto the stacks already there
      if (j === undefined) open.set(it.typeId, i);
      continue;
    }
    if (j === undefined || !sameKind(items[j], it)) {
      open.set(it.typeId, i);
      continue;
    }
    const to = items[j];
    const move = Math.min(it.amount, to.maxAmount - to.amount);
    to.amount += move;
    it.amount -= move;
    changed.add(j);
    if (it.amount <= 0) {
      items[i] = undefined;
      changed.add(i);
    } else {
      changed.add(i);
      open.set(it.typeId, i);
    }
    if (to.amount >= to.maxAmount && open.get(it.typeId) === j) open.delete(it.typeId);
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
      if (c) tag(c, Math.min(36, c.size), true);
    } catch {}
  }
}, 6);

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
