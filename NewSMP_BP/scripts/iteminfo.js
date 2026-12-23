import { system, world, GameMode } from "@minecraft/server";
import { shopItem, gearValue, sellPriceFor } from "./shop.js";
import { INFO_MARK, isInfoLine, isPlainItem, sameKind, fmt, getContainer, ownLore } from "./utils.js";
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
// v3.18: in a PLAYER's inventory the line shows THEIR price (rank / crown bonus).
// Cached per player for 3 s, so the 0.1 s check stays light. Chests show the base price.
const mine = new Map(); // playerId -> { at, m: Map(id -> price) }
function sellEachFor(player, id) {
  const base = sellEach(id);
  if (!base || !player) return base;
  let c = mine.get(player.id);
  if (!c || Date.now() - c.at > 3000) mine.set(player.id, (c = { at: Date.now(), m: new Map() }));
  if (!c.m.has(id)) {
    let v = base;
    try {
      const def = shopItem(id);
      if (def && !def.isHeart) v = Math.max(base, sellPriceFor(player, def));
    } catch {}
    c.m.set(id, v);
  }
  return c.m.get(id);
}
world.afterEvents.playerLeave?.subscribe?.(({ playerId }) => mine.delete(playerId));
/** our lines for a stack ([] = nothing to show) */
export function infoLines(id, amount, player) {
  const each = sellEachFor(player, id);
  if (!each) return [];
  void amount;
  // ONE line, the same for every stack of this item → stacks join like normal
  return [`${INFO_MARK}§a§lSell §r${fmt(each)} §7each`];
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** the line(s) a stack should have ([] = none) */
function wantFor(it, player) {
  const other = ownLore(it);
  const stars = other.length > 0 && other.every((l) => l.startsWith("§6Speed ")); // upgraded tools keep their stars line
  if (other.length && !stars) return null; // someone else's lore: leave the item alone
  if (!stars && isPlainItem(it) && it.typeId !== "minecraft:enchanted_book") return infoLines(it.typeId, it.amount, player);
  if (it.maxAmount === 1) {
    // tools / armor / books with enchantments or stars: their price at full durability
    // (so the line never changes while you use the tool)
    const v = gearValue(null, it);
    if (v) return [...other, `${INFO_MARK}§a§lSell §r${fmt(v)} §8(in /sell)`];
    if (sellEach(it.typeId)) return [...other, `${INFO_MARK}§8Can't be sold`];
  }
  return other.length ? null : [];
}
/** puts `it` onto other stacks that are exactly the same (same line now); returns what is left */
function mergeInto(c, size, slot, it) {
  let left = it.amount;
  for (let i = 0; i < size && left > 0; i++) {
    if (i === slot) continue;
    const o = c.getItem(i);
    if (!o || o.typeId !== it.typeId || o.amount >= o.maxAmount || !o.isStackableWith(it)) continue;
    const n = Math.min(o.maxAmount - o.amount, left);
    o.amount += n;
    c.setItem(i, o);
    left -= n;
  }
  return left;
}
/** one slot: right line, and a stack that just got its line joins the same stacks (like the owner's other add-on) */
function tidySlot(c, size, i, skipSlot, player) {
  const it = c.getItem(i);
  if (!it) return;
  const want = wantFor(it, player);
  if (want === null) return;
  const lore = it.getLore();
  if (same(lore, want)) return;
  if (i === skipSlot && it.maxAmount === 1) return; // never swap the tool in your hand while you use it
  it.setLore(want.length ? want : undefined);
  const left = want.length && it.maxAmount > 1 ? mergeInto(c, size, i, it) : it.amount;
  if (left <= 0) return c.setItem(i, undefined);
  it.amount = left;
  c.setItem(i, it);
}
/** every slot on its own: one bad slot never stops the others */
function tag(c, size = c.size, skipSlot = -1, player) {
  for (let i = 0; i < size; i++) {
    try {
      tidySlot(c, size, i, skipSlot, player);
    } catch {}
  }
}

// players' inventories (hotbar + backpack): only when something in them changed
// (+ one slow round now and then, e.g. after a rank change made the prices different)
const dirty = new Set();
try {
  world.afterEvents.playerInventoryItemChange.subscribe(({ player }) => dirty.add(player.id));
} catch {}
world.afterEvents.playerSpawn.subscribe(({ player }) => dirty.add(player.id));
let round = 0;
system.runInterval(() => {
  round++;
  const slow = round % 25 === 0; // ~ every 5 s: everybody, just in case
  if (!slow && !dirty.size) return;
  for (const p of world.getAllPlayers()) {
    if (!slow && !dirty.has(p.id)) continue;
    dirty.delete(p.id);
    try {
      const c = getContainer(p);
      if (c) tag(c, c.size, p.selectedSlotIndex, p);
    } catch {}
  }
}, 4);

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
  if (!born.size) return; // no item on the ground since the start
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
}, 4);
