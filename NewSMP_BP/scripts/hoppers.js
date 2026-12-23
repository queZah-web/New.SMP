import { system, world } from "@minecraft/server";
import { getOwners, getChests } from "./chests.js";
import { setting } from "./settings.js";

// ======================================================================
//  FAST HOPPERS — every hopper placed by a player moves items N times
//  faster than vanilla (default 10x: 25 items/second instead of 2.5).
//  Follows vanilla rules: locked by redstone, furnaces (top = input,
//  side = fuel, output pulled from below), no shulker inside shulker.
//  Only hoppers near players are handled, so there is no lag.
// ======================================================================
const TICKS = 8; // v3.62: half as often, twice the items each time (same speed, less work)
const NEAR = 64;
const FURNACES = /^minecraft:(furnace|blast_furnace|smoker|lit_furnace|lit_blast_furnace|lit_smoker)$/;
const SKIP = /^minecraft:(brewing_stand|jukebox|composter|chiseled_bookshelf|crafter|decorated_pot|lectern|beehive|bee_nest|campfire|soul_campfire)$/;
const DIR = { 0: [0, -1, 0], 2: [0, 0, -1], 3: [0, 0, 1], 4: [-1, 0, 0], 5: [1, 0, 0] };

let hoppers = [];
let refresh = 0;
function loadHoppers() {
  const out = [];
  for (const id of Object.keys(getOwners())) {
    for (const [x, y, z, dim, type] of getChests(id)) if (type === "hopper") out.push({ x, y, z, dim });
  }
  hoppers = out;
}

const containerAt = (dim, pos) => {
  const b = dim.getBlock(pos);
  if (!b || SKIP.test(b.typeId)) return undefined;
  const c = b.getComponent("minecraft:inventory")?.container;
  return c ? { block: b, c } : undefined;
};

/** move up to n items from one slot of `from` into `to` (optionally into one slot only) */
function moveItems(from, slot, to, n, toSlot, toType) {
  const it = from.getItem(slot);
  if (!it) return 0;
  if (toType?.endsWith("shulker_box") && it.typeId.endsWith("shulker_box")) return 0;
  const take = Math.min(n, it.amount);
  const part = it.clone();
  part.amount = take;
  let moved = 0;
  if (toSlot !== undefined) {
    const cur = to.getItem(toSlot);
    if (!cur) {
      to.setItem(toSlot, part);
      moved = take;
    } else if (cur.isStackableWith(part) && cur.amount < cur.maxAmount) {
      moved = Math.min(take, cur.maxAmount - cur.amount);
      cur.amount += moved;
      to.setItem(toSlot, cur);
    }
  } else {
    const rest = to.addItem(part);
    moved = take - (rest?.amount ?? 0);
  }
  if (moved > 0) {
    if (moved >= it.amount) from.setItem(slot, undefined);
    else {
      it.amount -= moved;
      from.setItem(slot, it);
    }
  }
  return moved;
}

function firstSlot(c, from = 0) {
  for (let i = from; i < c.size; i++) if (c.getItem(i)) return i;
  return -1;
}

system.runInterval(() => {
  const speed = setting("hopperSpeed") ?? 10;
  if (speed <= 1) return; // 1 = vanilla only
  if (refresh-- <= 0) {
    loadHoppers();
    refresh = 25; // reload the list every ~5 s
  }
  if (!hoppers.length) return;
  const per = Math.max(1, Math.round((2.5 * speed * TICKS) / 20)) - 0; // items per run (vanilla already moves some)
  const players = world.getAllPlayers().map((p) => ({ d: p.dimension.id, ...p.location }));
  for (const h of hoppers) {
    if (!players.some((p) => p.d === h.dim && Math.abs(p.x - h.x) < NEAR && Math.abs(p.z - h.z) < NEAR)) continue;
    try {
      const dim = world.getDimension(h.dim);
      const block = dim.getBlock(h);
      if (!block || block.typeId !== "minecraft:hopper") continue;
      if (block.permutation.getState("toggle_bit")) continue; // locked by redstone
      const hc = block.getComponent("minecraft:inventory")?.container;
      if (!hc) continue;

      // 1) pull from the container above (furnace: only its output)
      const above = containerAt(dim, { x: h.x, y: h.y + 1, z: h.z });
      if (above) {
        const s = FURNACES.test(above.block.typeId) ? (above.c.getItem(2) ? 2 : -1) : firstSlot(above.c);
        if (s >= 0) moveItems(above.c, s, hc, per);
      } else {
        // pick up dropped items lying on top
        const items = dim.getEntities({ type: "minecraft:item", location: { x: h.x + 0.5, y: h.y + 1, z: h.z + 0.5 }, maxDistance: 1 });
        for (const e of items) {
          const st = e.getComponent("minecraft:item")?.itemStack;
          if (!st) continue;
          const rest = hc.addItem(st);
          if (rest?.amount === st.amount) break; // hopper full
          e.remove();
          if (rest) dim.spawnItem(rest, e.location);
        }
      }

      // 2) push into the container it points at
      const d = DIR[block.permutation.getState("facing_direction")];
      if (!d) continue;
      const target = containerAt(dim, { x: h.x + d[0], y: h.y + d[1], z: h.z + d[2] });
      if (!target) continue;
      const s = firstSlot(hc);
      if (s < 0) continue;
      if (FURNACES.test(target.block.typeId)) moveItems(hc, s, target.c, per, d[1] === -1 ? 0 : 1, target.block.typeId);
      else moveItems(hc, s, target.c, per, undefined, target.block.typeId);
    } catch {} // area not loaded
  }
}, TICKS);
