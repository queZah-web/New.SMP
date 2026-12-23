import { system, world } from "@minecraft/server";
import { setting } from "./settings.js";
import { log } from "./logs.js";
import { getOwners, getChests } from "./chests.js";

// ======================================================================
//  BUNDLE BAN (on by default, admins can turn it off in /opr → Edit)
//  Bundles are removed from players, ender chests, dropped items and
//  tracked chests / hoppers. Whatever was inside a bundle is given back.
// ======================================================================
export const isBundle = (id) => id === "minecraft:bundle" || /^minecraft:[a-z_]+_bundle$/.test(id);

/** items stored inside a bundle / storage item */
function contents(item) {
  const out = [];
  try {
    const c = item.getComponent("minecraft:inventory")?.container;
    if (c) for (let i = 0; i < c.size; i++) {
      const it = c.getItem(i);
      if (it) out.push(it);
    }
  } catch {}
  return out;
}

/** remove bundles from a container; returns the items that were inside them */
function stripContainer(c) {
  let removed = 0;
  const spill = [];
  if (!c) return { removed, spill };
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    if (!it || !isBundle(it.typeId)) continue;
    spill.push(...contents(it));
    c.setItem(i, undefined);
    removed++;
  }
  return { removed, spill };
}

function giveOrDrop(player, items) {
  const c = player.getComponent("minecraft:inventory")?.container;
  for (const it of items) {
    const rest = c?.addItem(it);
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
}

// players: inventory, ender chest, offhand — only when the inventory changed
// (the ender chest and everybody once every 10 s)
const invDirty = new Set();
try {
  world.afterEvents.playerInventoryItemChange.subscribe(({ player, itemStack }) => {
    if (itemStack && isBundle(itemStack.typeId)) invDirty.add(player.id);
  });
} catch {}
let bRound = 0;
system.runInterval(() => {
  if (!setting("banBundles")) return;
  bRound++;
  const full = bRound % 10 === 0;
  if (!full && !invDirty.size) return;
  for (const p of world.getAllPlayers()) {
    if (!full && !invDirty.has(p.id)) continue;
    invDirty.delete(p.id);
    let removed = 0;
    const spill = [];
    for (const c of [p.getComponent("minecraft:inventory")?.container, full ? p.getComponent("minecraft:ender_inventory")?.container : undefined]) {
      const r = stripContainer(c);
      removed += r.removed;
      spill.push(...r.spill);
    }
    try {
      const eq = p.getComponent("minecraft:equippable");
      const off = eq?.getEquipment("Offhand");
      if (off && isBundle(off.typeId)) {
        spill.push(...contents(off));
        eq.setEquipment("Offhand", undefined);
        removed++;
      }
    } catch {}
    if (removed) {
      giveOrDrop(p, spill);
      p.sendMessage("§c✘ §rBundles are not allowed on this server." + (spill.length ? " §7(items inside were given back)" : ""));
      log("ADMIN", p.name, `bundle removed (x${removed}) by the bundle ban`);
    }
  }
}, 20);

// dropped bundles (so hoppers can't pick them up): when they appear, and a slow sweep every 30 s
function dropBundle(e) {
  const st = e.getComponent("minecraft:item")?.itemStack;
  if (!st || !isBundle(st.typeId)) return;
  for (const it of contents(st)) e.dimension.spawnItem(it, e.location);
  e.remove();
}
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (entity?.typeId !== "minecraft:item" || !setting("banBundles")) return;
  system.run(() => {
    try {
      if (entity.isValid) dropBundle(entity);
    } catch {}
  });
});
system.runInterval(() => {
  if (!setting("banBundles")) return;
  for (const dim of ["overworld", "nether", "the_end"]) {
    let items;
    try {
      items = world.getDimension(dim).getEntities({ type: "minecraft:item" });
    } catch {
      continue;
    }
    for (const e of items) {
      try {
        dropBundle(e);
      } catch {}
    }
  }
}, 600);

// bundles inside tracked chests / hoppers / barrels — every 10 seconds
system.runInterval(() => {
  if (!setting("banBundles")) return;
  for (const id of Object.keys(getOwners())) {
    for (const [x, y, z, dim] of getChests(id)) {
      try {
        const block = world.getDimension(dim).getBlock({ x, y, z });
        const c = block?.getComponent("minecraft:inventory")?.container;
        const { spill } = stripContainer(c);
        for (const it of spill) {
          const rest = c.addItem(it);
          if (rest) block.dimension.spawnItem(rest, { x: x + 0.5, y: y + 1, z: z + 0.5 });
        }
      } catch {} // area not loaded
    }
  }
}, 200);
