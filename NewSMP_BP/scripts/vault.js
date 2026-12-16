import { system, world, EquipmentSlot } from "@minecraft/server";
import { log } from "./logs.js";
import { addMoney } from "./economy.js";
import { getSpawn } from "./spawn.js";

// ======================================================================
//  ITEM VAULT — keeps a player's items safe during an event (Sumo, Death
//  Fight): 2 chests saved as a structure (enchantments, names, shulker
//  contents: everything), and brought back to the same slots later.
//  v3.42: also gives back what players still had kept from the old arenas.
// ======================================================================
/** run fn when the block at loc can be used (chunk loaded); onFail after ~15 s */
export function whenLoaded(dimId, loc, fn, onFail, tries = 75) {
  let ok = false;
  try {
    ok = !!world.getDimension(dimId).getBlock(loc);
  } catch {}
  if (ok) return fn();
  if (tries <= 0) return onFail?.();
  system.runTimeout(() => whenLoaded(dimId, loc, fn, onFail, tries - 1), 4);
}


// the items go into 2 chests in the closed room under the event arena, saved as a structure
// (exactly as they are: enchantments, names, shulker contents, everything), then the
// chests are cleared. Coming back: the structure is placed, the items go to the same
// slots, the chests are cleared, the structure is deleted.
const vaultName = (p) => "smpvault:p" + String(p.id).replace(/[^0-9a-z]/gi, "_");
const EQ_ORDER = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];
function vaultBlocks(v) {
  const dim = world.getDimension(v.dim);
  return [0, 1, 2].map((dx) => dim.getBlock({ x: v.x + dx, y: v.y, z: v.z }));
}
function chestContainers(blocks) {
  return [blocks[0], blocks[2]].map((b) => b.getComponent("minecraft:inventory")?.container);
}
function resetVault(blocks, before) {
  for (const [i, b] of blocks.entries()) {
    try {
      b.getComponent("minecraft:inventory")?.container?.clearAll();
    } catch {}
    try {
      b.setPermutation(before[i]);
    } catch {}
  }
}
export function vaultItems(player, v) {
  const id = vaultName(player);
  let blocks, before, made = false;
  try {
    if (world.structureManager.get(id)) return false;
    blocks = vaultBlocks(v);
    if (blocks.some((b) => !b)) return false;
    before = blocks.map((b) => b.permutation);
    blocks[0].setType("minecraft:chest");
    blocks[2].setType("minecraft:chest");
    const [c1, c2] = chestContainers(blocks);
    const inv = player.getComponent("minecraft:inventory")?.container;
    const eq = player.getComponent("minecraft:equippable");
    if (!c1 || !c2 || !inv || !eq) throw new Error("no container");
    // 0-26 → chest 1, 27-35 → chest 2 (0-8), armor + offhand → chest 2 (9-13)
    for (let i = 0; i < 36; i++) {
      const st = inv.getItem(i);
      if (st) (i < 27 ? c1 : c2).setItem(i < 27 ? i : i - 27, st);
    }
    EQ_ORDER.forEach((s, k) => {
      const st = eq.getEquipment(s);
      if (st) c2.setItem(9 + k, st);
    });
    world.structureManager.createFromWorld(id, world.getDimension(v.dim), { x: v.x, y: v.y, z: v.z }, { x: v.x + 2, y: v.y, z: v.z }, { includeEntities: false, includeBlocks: true });
    made = true;
    if (!world.structureManager.get(id)) throw new Error("not saved");
    // saved: now (and only now) the player's items are taken
    inv.clearAll();
    for (const s of EQ_ORDER) eq.setEquipment(s, undefined);
    resetVault(blocks, before);
    log("ADMIN", "Vault", `${player.name}: items kept safe`);
    return true;
  } catch {
    if (blocks && before) resetVault(blocks, before);
    if (made) {
      try {
        world.structureManager.delete(id);
      } catch {}
    }
    return false;
  }
}
export function restoreItems(player, v) {
  const id = vaultName(player);
  let blocks, before;
  try {
    if (!world.structureManager.get(id)) return true; // nothing kept (already back)
    blocks = vaultBlocks(v);
    if (blocks.some((b) => !b)) return false;
    before = blocks.map((b) => b.permutation);
    world.structureManager.place(id, world.getDimension(v.dim), { x: v.x, y: v.y, z: v.z }, { includeEntities: false });
    const [c1, c2] = chestContainers(blocks);
    const inv = player.getComponent("minecraft:inventory")?.container;
    const eq = player.getComponent("minecraft:equippable");
    if (!c1 || !c2 || !inv || !eq) throw new Error("no container");
    const extra = [];
    for (let i = 0; i < 36; i++) {
      const st = i < 27 ? c1.getItem(i) : c2.getItem(i - 27);
      if (!st) continue;
      if (!inv.getItem(i)) inv.setItem(i, st);
      else extra.push(st);
    }
    EQ_ORDER.forEach((s, k) => {
      const st = c2.getItem(9 + k);
      if (!st) return;
      if (!eq.getEquipment(s)) eq.setEquipment(s, st);
      else extra.push(st);
    });
    for (const st of extra) {
      const left = inv.addItem(st);
      if (left) player.dimension.spawnItem(left, player.location);
    }
    resetVault(blocks, before);
    world.structureManager.delete(id);
    try {
      player.playSound("random.orb");
    } catch {}
    player.sendMessage("§a✔ Your own items are back, in the same slots.");
    return true;
  } catch {
    if (blocks && before) resetVault(blocks, before);
    return false;
  }
}

// ---------------------------------------------------------------- the Chaos kits
export function clearBag(player) {
  try {
    player.getComponent("minecraft:inventory")?.container?.clearAll();
    const eq = player.getComponent("minecraft:equippable");
    for (const s of EQ_ORDER) eq?.setEquipment(s, undefined);
  } catch {}
}

// ---------------------------------------------------------------- v3.42: the old arenas are gone
// players who were inside one (or still had items kept there) get everything back
// on their next join: the entry money, their own items, and a trip to the spawn.
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    const read = (k) => {
      try {
        return JSON.parse(player.getDynamicProperty(k) ?? "null");
      } catch {
        return null;
      }
    };
    const s = read("smp:arena"), lost = read("smp:arena_vault"), dead = read("smp:arena_respawn");
    if (!s && !lost && !dead) return;
    for (const k of ["smp:arena", "smp:arena_vault", "smp:arena_respawn"]) player.setDynamicProperty(k, undefined);
    const sess = s ?? dead;
    if (sess?.a === "money" && sess.paid > 0 && s) {
      addMoney(player, sess.paid);
      player.sendMessage(`§a✔ The arenas were removed: your entry money §6$${sess.paid.toLocaleString("en-US")}§a is back.`);
    }
    if (sess) {
      try {
        const sp = getSpawn();
        if (sp) player.teleport({ x: sp.x, y: sp.y, z: sp.z }, { dimension: world.getDimension(sp.dim) });
        else player.teleport(world.getDefaultSpawnLocation(), { dimension: world.getDimension("minecraft:overworld") });
      } catch {}
    }
    const v = sess?.a === "chaos" ? sess.v : lost;
    if (!v) return;
    if (sess?.a === "chaos") clearBag(player); // the Chaos kit goes
    whenLoaded(v.dim, v, () => {
      if (player.isValid && !restoreItems(player, v)) player.sendMessage("§cYour items could not come back right now — they are safe. Rejoin or ask an admin.");
    }, () => {
      try {
        if (player.isValid) player.setDynamicProperty("smp:arena_vault", JSON.stringify(v)); // try again next join
      } catch {}
    });
    log("ADMIN", "Vault", `${player.name}: old arena session closed`);
  }, 12);
});
system.runTimeout(() => {
  try {
    for (const k of ["smp:arenas", "smp:arena_quit"]) world.setDynamicProperty(k, undefined);
  } catch {}
}, 60);
