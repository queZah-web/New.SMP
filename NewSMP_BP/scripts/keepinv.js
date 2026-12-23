import { system, world, EquipmentSlot } from "@minecraft/server";
import { inSpawn, entInPit } from "./spawnzone.js";

// ======================================================================
//  KEEP INVENTORY AT SPAWN (v3.63: what was left of the old death log)
//  Who dies in the spawn / the arena gets the items back when they respawn.
//  Deaths anywhere else are normal (nothing is recorded any more).
// ======================================================================
const recent = []; // [tick, entity] — item entities of the last 2 ticks only
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (entity.typeId !== "minecraft:item") return;
    const now = system.currentTick;
    recent.push([now, entity]);
    while (recent.length && recent[0][0] < now - 2) recent.shift();
    if (recent.length > 400) recent.splice(0, recent.length - 400);
  } catch {}
});

/** 3 blocks in a row under the place (no block with an inventory), in the same loaded chunk */
function vaultSpot(dim, x, z) {
  const min = dim.heightRange?.min ?? -64;
  for (let y = min + 1; y < min + 12; y++) {
    for (const dz of [0, 1, -1]) {
      try {
        const bs = [0, 1, 2].map((dx) => dim.getBlock({ x: x + dx, y, z: z + dz }));
        if (bs.some((b) => !b || b.getComponent("minecraft:inventory"))) continue;
        return { x, y, z: z + dz, blocks: bs };
      } catch {}
    }
  }
  return undefined;
}
/** puts the stacks in 2 chests, saves them as a structure, puts the blocks back. true = saved */
function saveStacks(id, dim, x, z, stacks) {
  const v = vaultSpot(dim, x, z);
  if (!v) return false;
  const before = v.blocks.map((b) => b.permutation);
  let ok2 = false;
  try {
    v.blocks[0].setType("minecraft:chest");
    v.blocks[2].setType("minecraft:chest");
    const cs = [v.blocks[0], v.blocks[2]].map((b) => b.getComponent("minecraft:inventory")?.container);
    if (!cs[0] || !cs[1]) throw new Error("no chest");
    stacks.slice(0, 54).forEach((st, i) => (i < 27 ? cs[0] : cs[1]).setItem(i % 27, st));
    try {
      world.structureManager.delete(id);
    } catch {}
    world.structureManager.createFromWorld(id, dim, { x: v.x, y: v.y, z: v.z }, { x: v.x + 2, y: v.y, z: v.z }, { includeEntities: false, includeBlocks: true });
    ok2 = !!world.structureManager.get(id);
  } catch {}
  for (const [i, b] of v.blocks.entries()) {
    try {
      b.getComponent("minecraft:inventory")?.container?.clearAll();
    } catch {}
    try {
      b.setPermutation(before[i]);
    } catch {}
  }
  return ok2;
}
/** the saved stacks back (places the structure for one moment under `p`) */
function loadStacks(id, p) {
  const dim = world.getDimension(p.dimension.id);
  const v = vaultSpot(dim, Math.floor(p.location.x), Math.floor(p.location.z));
  if (!v) return undefined;
  const before = v.blocks.map((b) => b.permutation);
  const out = [];
  try {
    world.structureManager.place(id, dim, { x: v.x, y: v.y, z: v.z }, { includeEntities: false });
    for (const b of [v.blocks[0], v.blocks[2]]) {
      const c = dim.getBlock(b.location)?.getComponent("minecraft:inventory")?.container;
      for (let i = 0; c && i < c.size; i++) {
        const st = c.getItem(i);
        if (st) out.push(st);
      }
    }
  } catch {}
  for (const [i, loc] of v.blocks.map((b) => b.location).entries()) {
    try {
      const b = dim.getBlock(loc);
      b?.getComponent("minecraft:inventory")?.container?.clearAll();
      b?.setPermutation(before[i]);
    } catch {}
  }
  return out;
}

// ---------------------------------------------------------------- keep inventory at spawn
// v3.43: who dies in the spawn (in the arena circle, by accident...) gets everything back
// when he respawns: the dropped items are taken off the ground at once (nobody can pick
// them up), saved like the death log does (a structure: enchantments, names, shulker
// contents), and given back in the same slots (a list of what was where is kept every
// 2 seconds for players in the arena circle, and when somebody is hurt at spawn).
// The XP levels come back too. Works after a restart / when he leaves and comes back.
const snaps = new Map(); // player id -> { inv: [typeId], eq: {slot: typeId}, lv }
const EQ = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];
function snapshot(p) {
  try {
    const inv = p.getComponent("minecraft:inventory")?.container;
    const eqc = p.getComponent("minecraft:equippable");
    if (!inv) return;
    const s = { inv: [], eq: {}, lv: p.level };
    for (let i = 0; i < inv.size; i++) s.inv.push(inv.getItem(i)?.typeId ?? null);
    for (const k of EQ) s.eq[k] = eqc?.getEquipment(k)?.typeId ?? null;
    snaps.set(p.id, s);
  } catch {}
}
system.runInterval(() => {
  for (const p of world.getAllPlayers()) if (entInPit(p)) snapshot(p);
}, 40); // (and right when hurt, below)
world.afterEvents.entityHurt.subscribe(({ hurtEntity }) => {
  try {
    if (hurtEntity.isValid && inSpawn(hurtEntity.dimension.id, hurtEntity.location)) snapshot(hurtEntity);
  } catch {}
}, { entityTypes: ["minecraft:player"] });
world.afterEvents.playerLeave.subscribe(({ playerId }) => snaps.delete(playerId));
const KEEP = (id) => `smp:keep_${id}`;

function keepDrops(p, id, at, dimId, tick) {
  const snap = snaps.get(id) ?? { inv: [], eq: {}, lv: 0 };
  let lv = snap.lv ?? 0;
  try {
    lv = Math.max(lv, p.level);
  } catch {}
  system.runTimeout(() => {
    try {
      const stacks = [];
      for (const [t, e] of recent) {
        if (t < tick - 1 || !e.isValid || e.dimension.id !== dimId) continue;
        const l = e.location;
        if (Math.abs(l.x - at.x) > 4 || Math.abs(l.y - at.y) > 4 || Math.abs(l.z - at.z) > 4) continue;
        const st = e.getComponent("minecraft:item")?.itemStack;
        if (st) stacks.push(st);
        e.remove(); // nobody picks it up
      }
      const dim = world.getDimension(dimId);
      try {
        for (const o of dim.getEntities({ type: "minecraft:xp_orb", location: at, maxDistance: 5 })) o.remove();
      } catch {}
      const n = (world.getDynamicProperty("smp:deaths_n") ?? 0) + 1;
      world.setDynamicProperty("smp:deaths_n", n);
      const sid = `smpkeep:k${n}`;
      const saved = stacks.length ? saveStacks(sid, dim, Math.floor(at.x), Math.floor(at.z), stacks) : false;
      if (stacks.length && !saved) {
        // could not be saved: put them back on the ground, like a normal death
        for (const st of stacks) dim.spawnItem(st, at);
      }
      world.setDynamicProperty(KEEP(id), JSON.stringify({ s: saved ? sid : "", lv, inv: snap.inv, eq: snap.eq }));
      const pl = world.getEntity(id);
      if (pl?.isValid) {
        try {
          if (pl.getComponent("minecraft:health")?.currentValue > 0) system.runTimeout(() => giveKept(pl), 5); // already back
        } catch {}
      }
    } catch (e) {
      console.warn(`[keep] ${e}`);
    }
  }, 2);
}
function giveKept(p, tries = 0) {
  if (!p.isValid) return;
  let k;
  try {
    k = JSON.parse(world.getDynamicProperty(KEEP(p.id)) ?? "null");
  } catch {}
  if (!k) return;
  let stacks = [];
  if (k.s) {
    stacks = loadStacks(k.s, p);
    if (!stacks) {
      if (tries < 10) system.runTimeout(() => giveKept(p, tries + 1), 40);
      return;
    }
  }
  world.setDynamicProperty(KEEP(p.id), undefined);
  try {
    if (k.s) world.structureManager.delete(k.s);
  } catch {}
  try {
    const inv = p.getComponent("minecraft:inventory")?.container;
    const eqc = p.getComponent("minecraft:equippable");
    const take = (typeId) => {
      if (!typeId) return undefined;
      const i = stacks.findIndex((st) => st.typeId === typeId);
      return i < 0 ? undefined : stacks.splice(i, 1)[0];
    };
    for (const slot of EQ) {
      if (eqc?.getEquipment(slot)) continue;
      const st = take(k.eq?.[slot]);
      if (st) eqc.setEquipment(slot, st);
    }
    (k.inv ?? []).forEach((typeId, i) => {
      if (!inv || i >= inv.size || inv.getItem(i)) return;
      const st = take(typeId);
      if (st) inv.setItem(i, st);
    });
    for (const st of stacks) {
      const left = inv?.addItem(st);
      if (left) p.dimension.spawnItem(left, p.location);
    }
    if (k.lv > p.level) p.addLevels(k.lv - p.level);
    if (k.s || k.lv) notify2(p);
  } catch (e) {
    console.warn(`[keep] give: ${e}`);
  }
}
function notify2(p) {
  try {
    p.sendMessage("§a✔ You died at spawn: §fyou keep your items.");
    p.playSound("random.orb");
  } catch {}
}
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  system.runTimeout(() => {
    try {
      if (player.isValid && world.getDynamicProperty(KEEP(player.id))) giveKept(player);
    } catch {}
  }, 5);
});


world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  const p = deadEntity;
  try {
    if (p.getDynamicProperty("smp:df_vault") || p.getDynamicProperty("smp:arena")) return; // event items are kept elsewhere
  } catch {}
  const at = { x: p.location.x, y: p.location.y, z: p.location.z };
  const dimId = p.dimension.id;
  if (inSpawn(dimId, at)) keepDrops(p, p.id, at, dimId, system.currentTick);
}, { entityTypes: ["minecraft:player"] });

// ---------------------------------------------------------------- one-time: the old monitoring data goes
system.runTimeout(() => {
  try {
    if (world.getDynamicProperty("smp:nomon63")) return;
    let old = [];
    try {
      old = JSON.parse(world.getDynamicProperty("smp:deaths") ?? "[]");
    } catch {}
    for (const r of Array.isArray(old) ? old : []) {
      try {
        if (r.s) world.structureManager.delete(`smpdeath:d${r.s}`);
      } catch {}
    }
    for (const k of world.getDynamicPropertyIds()) {
      if (k === "smp:deaths" || k.startsWith("smp:mon:") || k.startsWith("smp:valuable") || k === "smp:log_whisper" || k === "smp:log_creative") world.setDynamicProperty(k, undefined);
    }
    world.setDynamicProperty("smp:nomon63", true);
  } catch {}
}, 100);
