import { system, world } from "@minecraft/server";
import { getZone, inSpawn, onPitPlace, entInPit } from "./spawnzone.js";
import { getSettings, saveSettings } from "./settings.js";
import { notify } from "./notify.js";
import { addMoney } from "./economy.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";
import { afterCountdown } from "./tpwait.js";
import { fail } from "./utils.js";
import { log } from "./logs.js";
import { PIT_MID } from "./village/village.js";

// ======================================================================
//  ⚔ THE SPAWN ARENA + 💤 AFK MONEY (v3.43)
//  • /arena — teleport to the arena gate (in front of the entrance)
//  • the blocks players build in the arena circle go every 30 s (the
//    circle is saved when the village is built and put back exactly;
//    only when somebody built something)
//  • AFK money: every full minute in the spawn (the arena too) = $150,
//    with a notification above the hotbar. Admins: /opr → Spawn
// ======================================================================
export const arenaDefaults = { afkOn: true, afkMoney: 150, afkSecs: 60, pitClear: 30 };
const cfg = () => ({ ...arenaDefaults, ...getSettings() });

// ---------------------------------------------------------------- /arena
export function goArena(player) {
  const g = getZone()?.gate;
  if (!g) return fail(player, "The arena is not built yet.");
  if (blockedByCombat(player)) return;
  const go = () => {
    if (blockedByCombat(player)) return;
    const z = getZone();
    if (!z?.gate) return;
    try {
      rememberBack(player, "teleport");
      player.teleport({ x: z.gate.x, y: z.gate.y, z: z.gate.z }, { dimension: world.getDimension(z.dim), rotation: { x: 0, y: z.gate.ry ?? 90 } });
      player.playSound("mob.endermen.portal");
      notify(player, "§c⚔ The Arena: PvP in the circle", "r");
    } catch {
      fail(player, "Teleport failed.");
    }
  };
  if (cfg().spawnInstant ?? true) return go();
  afterCountdown(player, "§c§l⚔ Arena", go);
}

// ---------------------------------------------------------------- the circle is cleared
// v3.49: the saved circle has the floor too (grass that turned to dirt under a block comes back)
// v3.58: the circle is wider (its size comes from the zone)
const SID = "smpspawn:pit3";
const box = (a) => {
  const R = Math.ceil(a.r ?? 19.5) + 1;
  return { from: { x: a.x - R, y: a.y, z: a.z - R }, to: { x: a.x + R, y: a.y + (a.h ?? 4) + 3, z: a.z + R } };
};
/** saves the empty circle (called by spawn.js right after the village is built) */
export function saveArenaFloor() {
  const z = getZone();
  const a = z?.arena;
  if (!a) return false;
  try {
    const { from, to } = box(a);
    try {
      world.structureManager.delete(SID);
    } catch {}
    world.structureManager.createFromWorld(SID, world.getDimension(z.dim), from, to, { includeEntities: false, includeBlocks: true });
    return true;
  } catch (e) {
    console.warn(`[arena] save: ${e}`);
    return false;
  }
}
// placed blocks (also a backup if the saved circle is missing)
let placed = [];
try {
  placed = JSON.parse(world.getDynamicProperty("smp:pit_blocks") ?? "[]");
} catch {}
let changed = false;
onPitPlace((block) => {
  changed = true;
  if (placed.length < 3000) placed.push([block.location.x, block.location.y, block.location.z]);
});
// one clock for everybody: every 30 s (admins can change it), if somebody built
let since = Date.now();
let warned = false;
system.runInterval(() => {
  const sec = Math.max(10, cfg().pitClear);
  const left = sec * 1000 - (Date.now() - since);
  if (changed) {
    changed = false;
    try {
      world.setDynamicProperty("smp:pit_blocks", JSON.stringify(placed));
    } catch {}
  }
  if (left > 0) {
    if (left <= 5000 && !warned && placed.length) {
      warned = true;
      for (const p of world.getAllPlayers()) if (entInPit(p)) notify(p, "§eArena blocks clear in 5 s", "y");
    }
    return;
  }
  since = Date.now();
  warned = false;
  if (!placed.length) return;
  const z = getZone();
  const a = z?.arena;
  if (!a) return void (placed = []);
  const dim = world.getDimension(z.dim);
  try {
    if (!dim.getBlock({ x: a.x, y: a.y, z: a.z })) return; // not loaded: next time
  } catch {
    return;
  }
  let done = false;
  try {
    if (world.structureManager.get(SID)) {
      world.structureManager.place(SID, dim, box(a).from, { includeEntities: false });
      done = true;
    }
  } catch {}
  if (!done) {
    for (const [x, y, zz] of placed) {
      try {
        const b = dim.getBlock({ x, y, z: zz });
        if (b && !b.isAir) b.setType("minecraft:air");
      } catch {}
    }
  }
  placed = [];
  world.setDynamicProperty("smp:pit_blocks", undefined);
  for (const p of world.getAllPlayers()) if (entInPit(p)) notify(p, "§7The arena blocks were cleared", "w");
}, 20);

// ---------------------------------------------------------------- 🌱 grass floor (v3.49)
// a village built before v3.49: its circle floor turns to grass once, by
// itself (only the middle stays), then the circle is saved again
let grassBusy = false;
export function grassArenaFloor(done) {
  const z = getZone();
  const a = z?.arena;
  if (!a || grassBusy) return false;
  const dim = world.getDimension(z.dim);
  try {
    if (!dim.getBlock({ x: a.x, y: a.y, z: a.z })) return false; // not loaded yet
  } catch {
    return false;
  }
  grassBusy = true;
  const R = Math.floor(a.r);
  function* job() {
    let n = 0;
    for (let x = a.x - R; x <= a.x + R; x++)
      for (let zz = a.z - R; zz <= a.z + R; zz++) {
        const r = Math.hypot(x - a.x, zz - a.z);
        if (r <= PIT_MID || r > a.r) continue;
        try {
          const b = dim.getBlock({ x, y: a.y, z: zz });
          if (b && b.typeId !== "minecraft:grass_block") b.setType("minecraft:grass_block");
        } catch {}
        if (++n % 60 === 0) yield;
      }
    world.setDynamicProperty("smp:pitgrass", true);
    saveArenaFloor();
    grassBusy = false;
    done?.();
  }
  system.runJob(job());
  return true;
}
system.runInterval(() => {
  if (world.getDynamicProperty("smp:pitgrass") || !getZone()?.arena) return;
  if (world.getAllPlayers().length) grassArenaFloor(() => log("SYSTEM", "server", "the arena floor is grass now"));
}, 200);

// ---------------------------------------------------------------- 🐄 no animals in the circle (v3.58)
// The grass is lit (no monsters), but animals could still appear on it:
// a new one in the circle is removed at once, and a sweep every 10 s takes
// out any that walked in (not named / tamed / leashed ones).
const PASSIVE = new Set(
  "cow mooshroom pig sheep chicken rabbit goat horse donkey mule llama camel armadillo frog fox panda polar_bear ocelot cat wolf parrot bee turtle sniffer"
    .split(" ")
    .map((t) => "minecraft:" + t)
);
const keepIt = (e) => {
  try {
    return !!e.nameTag || !!e.getComponent("minecraft:is_tamed") || !!e.getComponent("minecraft:leashable")?.isLeashed;
  } catch {
    return true;
  }
};
world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  try {
    if (!PASSIVE.has(entity.typeId) || cause === "Loaded" || !getZone()?.arena) return;
    if (entInPit(entity) && !keepIt(entity)) entity.remove();
  } catch {}
});
system.runInterval(() => {
  const z = getZone();
  const a = z?.arena;
  if (!a || !world.getAllPlayers().length) return;
  try {
    const dim = world.getDimension(z.dim);
    if (!dim.getBlock({ x: a.x, y: a.y, z: a.z })) return;
    for (const e of dim.getEntities({ location: { x: a.x + 0.5, y: a.y + 2, z: a.z + 0.5 }, maxDistance: (a.r ?? 20) + 1, excludeTypes: ["minecraft:player", "minecraft:item"] }))
      if (PASSIVE.has(e.typeId) && entInPit(e) && !keepIt(e)) e.remove();
  } catch {}
}, 200);

// ---------------------------------------------------------------- AFK money at spawn
const afk = new Map(); // player id -> seconds in the spawn
system.runInterval(() => {
  const c = cfg();
  if (!c.afkOn || !(c.afkMoney > 0) || !getZone()?.on) return afk.clear();
  const need = Math.max(10, c.afkSecs);
  for (const p of world.getAllPlayers()) {
    let inside = false;
    try {
      inside = inSpawn(p.dimension.id, p.location);
    } catch {}
    if (!inside) {
      afk.delete(p.id);
      continue;
    }
    const s = (afk.get(p.id) ?? 0) + 1;
    if (s >= need) {
      afk.set(p.id, 0);
      try {
        addMoney(p, c.afkMoney);
        notify(p, `+$${c.afkMoney.toLocaleString("en-US")} AFK reward (spawn)`, "g");
        p.playSound("random.orb", { volume: 0.4 });
      } catch {}
    } else afk.set(p.id, s);
  }
}, 20);
world.afterEvents.playerLeave.subscribe(({ playerId }) => afk.delete(playerId));

/** admin: AFK money settings (form answers) */
export function setAfk(admin, on, money, secs) {
  saveSettings({ ...getSettings(), afkOn: !!on, afkMoney: Math.max(0, Math.floor(money)), afkSecs: Math.max(10, Math.floor(secs)) });
  log("ADMIN", admin.name, `AFK money ${on ? "on" : "off"}: $${money} every ${secs}s`);
}
export const afkCfg = () => cfg();
