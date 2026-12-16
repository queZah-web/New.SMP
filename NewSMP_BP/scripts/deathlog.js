import { ItemStack, Player, system, world, EquipmentSlot } from "@minecraft/server";
import { inSpawn, entInPit } from "./spawnzone.js";
import { ChestForm, PAGE_SLOTS } from "./chestui.js";
import { ICON, fail, ok, prettyName, getContainer } from "./utils.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { log, timeAgo } from "./logs.js";
import { isStaff } from "./ranks.js";

// ======================================================================
//  ☠ DEATH LOG (v3.29) — /opr → Monitoring → ☠ Deaths
//  The last 20 deaths of players: who, when, where, how, and EXACTLY
//  what they dropped (enchantments, names, durability, shulker boxes
//  with their contents: the real items are kept, not a copy by text).
//  Staff can give everything back to the player with one click (once
//  per death, so it can't be used twice), or teleport to the place.
//  No lag:
//   • only "item" entities are looked at when something spawns, and only
//     the ones of the last 2 ticks are remembered
//   • the drops are copied ONE time, right after the death, into a saved
//     structure (2 chests under the death place for one tick, then the
//     blocks are put back exactly) — nothing runs between deaths
// ======================================================================
const KEY = "smp:deaths";
const MAX = 20;
const SID = (n) => `smpdeath:d${n}`;

function records() {
  try {
    const a = JSON.parse(world.getDynamicProperty(KEY) ?? "[]");
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}
function saveRecords(a) {
  // the oldest go (and their saved items with them)
  while (a.length > MAX) {
    const old = a.pop();
    try {
      if (old.s) world.structureManager.delete(SID(old.s));
    } catch {}
  }
  let json = JSON.stringify(a);
  while (json.length > 30000 && a.length > 1) {
    const old = a.pop();
    try {
      if (old.s) world.structureManager.delete(SID(old.s));
    } catch {}
    json = JSON.stringify(a);
  }
  world.setDynamicProperty(KEY, json);
}
export const deathRecords = () => records();

// ---------------------------------------------------------------- the drops of a death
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

const DIMN = { overworld: "Overworld", nether: "Nether", the_end: "The End" };
function cause(src) {
  const k = src?.damagingEntity;
  if (k instanceof Player) return `killed by ${k.name}`;
  if (k) return `killed by ${k.typeId.replace("minecraft:", "").replace(/_/g, " ")}`;
  return String(src?.cause ?? "died").replace(/([A-Z])/g, " $1").toLowerCase().trim();
}
const short = (st) => {
  let ench = false;
  try {
    ench = (st.getComponent("minecraft:enchantable")?.getEnchantments()?.length ?? 0) > 0;
  } catch {}
  return [st.typeId, st.amount, st.nameTag ? String(st.nameTag).slice(0, 30) : undefined, ench ? 1 : 0];
};

world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (!(deadEntity instanceof Player)) return;
  const p = deadEntity;
  // the event / arena items are not theirs (their own items are kept elsewhere)
  try {
    if (p.getDynamicProperty("smp:df_vault") || p.getDynamicProperty("smp:arena")) return;
  } catch {}
  const at = { x: p.location.x, y: p.location.y, z: p.location.z };
  const dimId = p.dimension.id;
  const name = p.name, id = p.id, why = cause(damageSource), tick = system.currentTick;
  const killer = damageSource?.damagingEntity instanceof Player ? damageSource.damagingEntity.name : undefined;
  // v3.43: died in the spawn (the arena too) = the items are kept
  if (inSpawn(dimId, at)) return keepDrops(p, id, name, why, killer, at, dimId, tick);
  system.runTimeout(() => {
    try {
      const stacks = [], ents = [];
      for (const [t, e] of recent) {
        if (t < tick - 1 || !e.isValid || e.dimension.id !== dimId) continue;
        const l = e.location;
        if (Math.abs(l.x - at.x) > 4 || Math.abs(l.y - at.y) > 4 || Math.abs(l.z - at.z) > 4) continue;
        const st = e.getComponent("minecraft:item")?.itemStack;
        if (st && st.typeId !== "smp:heart") stacks.push(st), ents.push(e); // (old lifesteal hearts are never given back)
      }
      const a = records();
      const t0 = Date.now();
      if (ents.length) {
        onGround.set(t0, { ents, tick: system.currentTick });
        if (onGround.size > MAX) onGround.delete(onGround.keys().next().value);
      }
      const n = (world.getDynamicProperty("smp:deaths_n") ?? 0) + 1;
      world.setDynamicProperty("smp:deaths_n", n);
      const dim = world.getDimension(dimId);
      const saved = stacks.length ? saveStacks(SID(n), dim, Math.floor(at.x), Math.floor(at.z), stacks) : false;
      a.unshift({
        s: saved ? n : 0, t: t0, n: name, i: id, c: why, k: killer,
        w: [dimId.replace("minecraft:", ""), Math.floor(at.x), Math.floor(at.y), Math.floor(at.z)],
        l: stacks.slice(0, 54).map(short), m: stacks.length,
      });
      saveRecords(a);
    } catch (e) {
      console.warn(`[deathlog] ${e}`);
    }
  }, 2);
}, { entityTypes: ["minecraft:player"] });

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

function keepDrops(p, id, name, why, killer, at, dimId, tick) {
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
      const a = records();
      a.unshift({ s: 0, t: Date.now(), n: name, i: id, c: `${why} §a(kept: spawn)`, k: killer, w: [dimId.replace("minecraft:", ""), Math.floor(at.x), Math.floor(at.y), Math.floor(at.z)], l: [], m: 0 });
      saveRecords(a);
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

// ---------------------------------------------------------------- picked up again?
// v3.30: the dropped item entities of each death are remembered (in memory only) so the
// give-back can't duplicate items: what still lies on the ground is removed first, and if
// some of it was picked up before it could despawn (5 min), staff must confirm.
const onGround = new Map(); // record time -> { ents, tick }
const DESPAWN = 6000;
function groundState(r) {
  const g = onGround.get(r.t);
  if (!g) return { known: false, picked: 0, lying: [] };
  const lying = g.ents.filter((e) => {
    try {
      return e.isValid;
    } catch {
      return false;
    }
  });
  const despawned = system.currentTick - g.tick >= DESPAWN;
  return { known: true, picked: despawned ? 0 : g.ents.length - lying.length, lying, despawned };
}
const confirmGive = new Map(); // admin id -> [record time, until]

// ---------------------------------------------------------------- menus
const staffOnly = (p) => (isStaff(p) ? true : (fail(p, "Only staff."), false));
const placeText = (w) => (w ? `${DIMN[w[0]] ?? w[0]} §f${w[1]} ${w[2]} ${w[3]}` : "§8?");
const nameOf = (x) => (x[2] ? `§o${x[2]}§r §8(${prettyName(x[0])})` : prettyName(x[0]));

export function openDeathLog(admin, goBack) {
  if (!staffOnly(admin)) return;
  const a = records();
  const f = new ChestForm("§8§l☠ Deaths (last 20)");
  const re = (p) => openDeathLog(p, goBack);
  a.forEach((r, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: getIcon("minecraft:skeleton_skull") ?? UNKNOWN_ICON,
      amount: Math.max(1, Math.min(64, r.m)),
      green: !!r.s && !r.g,
      name: `§e${r.n} §7· ${r.c}`,
      lore: [`§7${timeAgo(r.t)} · ${placeText(r.w)}`, r.m ? `§7Lost: §f${r.m}§7 stacks` : "§7Lost nothing (empty / kept inventory)",
        ...r.l.slice(0, 6).map((x) => `§8• §f${nameOf(x)} §7×${x[1]}${x[3] ? " §d✦" : ""}`), r.l.length > 6 ? `§8+${r.l.length - 6} more` : "",
        r.g ? `§a✔ Given back by ${r.g} (${timeAgo(r.gt)})` : r.s ? "§eItems saved — can be given back" : r.m ? "§cItems could not be saved" : "",
        "", "§eClick to open"].filter((l) => l !== ""),
      onClick: (p) => deathPage(p, i, r.t, re),
    });
  });
  if (!a.length) f.set(22, { icon: getIcon("minecraft:paper") ?? UNKNOWN_ICON, name: "§7No deaths yet", lore: ["§7Saved from now on"] });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}

function deathPage(admin, idx, t, goBack) {
  if (!staffOnly(admin)) return;
  const r = records()[idx];
  if (!r || r.t !== t) return fail(admin, "This death is no longer in the log."), goBack(admin);
  const f = new ChestForm(`§8§l☠ ${r.n} §r§8· ${r.c}`);
  const re = (p) => deathPage(p, idx, t, goBack);
  r.l.slice(0, 45).forEach((x, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: getIcon(x[0]) ?? UNKNOWN_ICON,
      amount: x[1],
      name: `§f${nameOf(x)}`,
      lore: [x[3] ? "§d✦ Enchanted" : "", `§7Amount: §f${x[1]}`].filter((l) => l !== ""),
    });
  });
  if (!r.l.length) f.set(22, { icon: getIcon("minecraft:barrier") ?? UNKNOWN_ICON, name: "§7Lost nothing" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(47, {
    icon: getIcon("minecraft:ender_pearl") ?? UNKNOWN_ICON,
    name: "§b§lTeleport to the death place",
    lore: [`§7${placeText(r.w)}`, `§7${timeAgo(r.t)}`],
    onClick: (p) => {
      try {
        p.teleport({ x: r.w[1] + 0.5, y: r.w[2], z: r.w[3] + 0.5 }, { dimension: world.getDimension(`minecraft:${r.w[0]}`) });
        log("ADMIN", p.name, `death log: teleported to ${r.n}'s death place`);
      } catch {
        fail(p, "Could not teleport there.");
      }
    },
  });
  const online = world.getAllPlayers().find((x) => x.id === r.i || x.name === r.n);
  const gs = groundState(r);
  const groundLore = !gs.known ? ["§8(can't check if they picked", "§8their items up: server restarted)"]
    : gs.picked ? [`§c⚠ ${gs.picked} dropped stack(s) were picked up`, "§cfrom the ground (by them or someone)", "§cGiving back may duplicate items!"]
    : gs.lying.length ? [`§7${gs.lying.length} stack(s) still on the ground:`, "§7they are removed when you give back"] : [];
  f.set(49, {
    icon: getIcon(r.g ? "minecraft:barrier" : "minecraft:totem_of_undying") ?? UNKNOWN_ICON,
    green: !!r.s && !r.g && !!online,
    name: r.g ? "§7§lAlready given back" : `§a§lGive everything back to ${r.n}`,
    lore: r.g ? [`§7By ${r.g}, ${timeAgo(r.gt)}`, "§7(only once per death)"]
      : !r.s ? ["§cThe items of this death", "§cwere not saved"]
      : !online ? ["§c" + r.n + " is offline", "§7Do it when they are online"]
      : ["§7The exact items (enchants,", "§7names, shulker contents)", "§7go to their inventory", "§7(what doesn't fit drops", "§7at their feet)", "", ...groundLore, ...(groundLore.length ? [""] : []), "§c⚠ Only once per death", "", gs.picked ? "§eClick twice to give back anyway" : "§eClick to give back"],
    onClick: (p) => {
      if (!staffOnly(p)) return;
      const a = records();
      const rr = a[idx];
      if (!rr || rr.t !== t) return fail(p, "This death is no longer in the log."), goBack(p);
      if (rr.g) return fail(p, `Already given back by ${rr.g}.`), re(p);
      const target = world.getAllPlayers().find((x) => x.id === rr.i || x.name === rr.n);
      if (!rr.s) return fail(p, "The items of this death were not saved."), re(p);
      if (!target) return fail(p, `${rr.n} is offline.`), re(p);
      // picked up from the ground already? ask again (a second click within 15 s)
      const g = groundState(rr);
      if (g.picked) {
        const c0 = confirmGive.get(p.id);
        if (!c0 || c0[0] !== rr.t || c0[1] < Date.now()) {
          confirmGive.set(p.id, [rr.t, Date.now() + 15000]);
          return fail(p, `§e${g.picked}§r of the dropped stacks were already picked up. Click again within 15 s to give everything back anyway.`), re(p);
        }
      }
      confirmGive.delete(p.id);
      // marked FIRST: a second click can never give it twice
      rr.g = p.name;
      rr.gt = Date.now();
      saveRecords(a);
      const stacks = loadStacks(SID(rr.s), target);
      if (!stacks) {
        delete rr.g;
        delete rr.gt;
        saveRecords(a);
        return fail(p, "Could not read the saved items here. Try again in a moment."), re(p);
      }
      // what still lies on the ground goes away first (no double items)
      for (const e of g.lying) {
        try {
          e.remove();
        } catch {}
      }
      onGround.delete(rr.t);
      const c = getContainer(target);
      let n = 0;
      for (const st of stacks) {
        const left = c?.addItem(st);
        if (left) target.dimension.spawnItem(left, target.location);
        n += st.amount;
      }
      try {
        world.structureManager.delete(SID(rr.s));
      } catch {}
      target.sendMessage(`§a✔ §7An admin gave you back the §e${n}§7 items you lost (${rr.c}).`);
      try {
        target.playSound("random.levelup");
      } catch {}
      ok(p, `Gave back §e${n}§r items to §e${rr.n}`);
      log("ADMIN", p.name, `gave back ${n} items to ${rr.n} (death: ${rr.c})`);
      re(p);
    },
  });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}
