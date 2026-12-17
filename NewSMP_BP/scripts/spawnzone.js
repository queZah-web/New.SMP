import { system, world, BlockTypes, ItemStack } from "@minecraft/server";
import { isStaff, isOwner } from "./ranks.js";
import { notify } from "./notify.js";
import { inSumo } from "./sumo.js";

// ======================================================================
//  SPAWN PROTECTION — inside the spawn (the 200 x 200 village, or a circle):
//   • nobody takes ANY damage: hits, mace, arrows, fire, lava, poison,
//     explosions, falling... (cancelled before it happens: no knockback)
//   • players there can't hurt anybody (also not someone outside)
//   • nobody breaks, builds or uses blocks there, no water / lava / fire
//     (admins can)
//   • explosions don't break spawn blocks, monsters vanish at once
//  v3.43 — THE ARENA CIRCLE (the fighting pit of the village arena):
//   • PvP works there — only between two players who are BOTH in it
//     (nobody can shoot in from the stands)
//   • players may PLACE blocks there (no breaking, no buckets, no fire,
//     no TNT, no falling / two-block blocks); spawnarena.js clears them
//   • dying anywhere in the spawn keeps the items (spawnarena.js)
//  Every rule is checked again AFTER it happens too (a block that got
//  placed anyway is taken away, a monster that walked in is removed every
//  second) so the protection can't be skipped.
//  Nothing is written to the logs for these (no log spam). Cheap: a few
//  number checks per event, one small loop every second.
// ======================================================================
const KEY = "smp:spawnzone";
let zone = null;
let zoneAt = 0;
export function getZone() {
  if (Date.now() - zoneAt > 5000) {
    zoneAt = Date.now();
    try {
      zone = JSON.parse(world.getDynamicProperty(KEY) ?? "null");
    } catch {
      zone = null;
    }
  }
  return zone;
}
export function setZone(z) {
  world.setDynamicProperty(KEY, z ? JSON.stringify(z) : undefined);
  zone = z;
  zoneAt = Date.now();
}
/** is a place inside the protected spawn */
export function inSpawn(dimId, loc) {
  const z = getZone();
  if (!z || !z.on || dimId !== z.dim) return false;
  const dx = loc.x - z.x, dz = loc.z - z.z;
  if (z.sq) return Math.abs(dx) <= z.sq && Math.abs(dz) <= z.sq && loc.y > z.y - 45 && loc.y < z.y + 110;
  return dx * dx + dz * dz <= z.r * z.r && loc.y > z.y - 30 && loc.y < z.y + 90;
}
/** is a place inside the arena circle (PvP). pad: more blocks around */
export function inPit(dimId, loc, pad = 0) {
  const z = getZone();
  const a = z?.arena;
  if (!a || !z.on || dimId !== z.dim) return false;
  const dx = loc.x - (a.x + 0.5), dz = loc.z - (a.z + 0.5);
  const r = a.r + pad;
  return dx * dx + dz * dz <= r * r && loc.y >= a.y - 1 && loc.y <= a.y + 14;
}
/** may a player place a block at this block position (inside the circle, under the wall top) */
export function pitBuildable(dimId, b) {
  const z = getZone();
  const a = z?.arena;
  if (!a || !z.on || dimId !== z.dim) return false;
  const dx = b.x - a.x, dz = b.z - a.z;
  return dx * dx + dz * dz <= (a.r - 0.5) ** 2 && b.y >= a.y + 1 && b.y <= a.y + (a.h ?? 4);
}
const at = (e) => {
  try {
    return { d: e.dimension.id, l: e.location };
  } catch {
    return null;
  }
};
const entIn = (e) => {
  const w = at(e);
  return !!w && inSpawn(w.d, w.l);
};
export const entInPit = (e) => {
  const w = at(e);
  return !!w && inPit(w.d, w.l);
};
const isPlayer = (e) => e?.typeId === "minecraft:player";
// players in an event (Sumo, Death Fight) follow the event's own rules
function inEvent(p) {
  try {
    return inSumo(p) || !!p.getDynamicProperty("smp:df_vault");
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- damage
world.beforeEvents.entityHurt.subscribe((ev) => {
  const z = getZone();
  if (!z || !z.on) return;
  const t = ev.hurtEntity;
  const src = ev.damageSource;
  if (src?.cause === "void" || src?.cause === "selfDestruct") return; // falling out of the world / /kill
  const a = src?.damagingEntity;
  if (isPlayer(t)) {
    if (inEvent(t) || !entIn(t)) {
      // outside: a player standing in the spawn can't hurt him
      if (isPlayer(a) && !inEvent(a) && entIn(a)) ev.cancel = true;
      return;
    }
    // in the arena circle: falls etc. hurt, and players who are in the circle too
    if (entInPit(t)) {
      if (!a) return;
      if (isPlayer(a)) {
        if (!entInPit(a)) ev.cancel = true;
        return;
      }
      return; // a monster (it is removed anyway)
    }
    ev.cancel = true;
    return;
  }
  // animals, villagers... in the spawn: players there can't hurt them (monsters: yes)
  if (isPlayer(a) && !inEvent(a) && entIn(a) && !isStaff(a)) {
    try {
      if (t && !t.matches({ families: ["monster"] }) && !(entInPit(a) && entInPit(t))) ev.cancel = true;
    } catch {}
  }
});

// ---------------------------------------------------------------- blocks
// what may be placed in the arena circle: simple blocks only
const NO_PIT = /bucket|tnt|^minecraft:(sand|red_sand|gravel|suspicious_.*|anvil|chipped_anvil|damaged_anvil|scaffolding|pointed_dripstone|dragon_egg|respawn_anchor|bed|powder_snow|lava|water|fire|soul_fire|end_crystal|spawner|mob_spawner|trial_spawner|vault|barrier|bedrock|structure_block|command_block|light_block)$|concrete_powder|_bed$|door|chest|barrel|shulker|hopper|furnace|smoker|dispenser|dropper|crafter|sapling|_sign$|banner|tall|sunflower|lilac|peony|rose_bush|large_fern|campfire|torch|lantern|candle|button|pressure_plate|lever|rail/;
export function pitPlaceable(itemId) {
  if (!itemId || NO_PIT.test(itemId)) return false;
  try {
    return !!BlockTypes.get(itemId);
  } catch {
    return false;
  }
}
const FACE = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] };
const tell = (p, m) => system.run(() => notify(p, m, "r"));

world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  if (!inSpawn(ev.block.dimension.id, ev.block.location) || isOwner(ev.player)) return; // v3.60: only the OWNER builds at spawn
  ev.cancel = true;
  tell(ev.player, "§cYou can't break blocks at spawn");
});
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const b = ev.block;
  if (!inSpawn(b.dimension.id, b.location) || isOwner(ev.player)) return;
  if (b.typeId.startsWith("wayst:ws_") && !ev.player.isSneaking) return; // the spawn waystone opens its menu
  // the arena circle: placing simple blocks is fine
  const f = FACE[ev.blockFace];
  if (f && pitPlaceable(ev.itemStack?.typeId) && !b.getComponent?.("minecraft:inventory")) {
    const to = { x: b.location.x + f[0], y: b.location.y + f[1], z: b.location.z + f[2] };
    if (pitBuildable(b.dimension.id, to)) return;
  }
  ev.cancel = true;
  if (ev.isFirstEvent) tell(ev.player, inPit(b.dimension.id, b.location, 1) ? "§cOnly simple blocks, under the wall top" : "§cYou can't build at spawn");
});
// buckets, fire, TNT minecarts, wind charges... used in the air
const NO_USE = /bucket$|flint_and_steel|fire_charge|_spawn_egg$|tnt_minecart|end_crystal|wind_charge|bone_meal/;
world.beforeEvents.itemUse.subscribe((ev) => {
  const id = ev.itemStack?.typeId;
  if (!id || !NO_USE.test(id) || id === "minecraft:milk_bucket") return;
  const p = ev.source;
  if (!isPlayer(p) || isOwner(p) || inEvent(p) || !entIn(p)) return;
  if (id === "minecraft:wind_charge" && entInPit(p)) return; // in the circle: ok
  ev.cancel = true;
  tell(p, "§cNot at spawn");
});
// AFTER: a block that got placed anyway (any way at all) is taken away and given back
world.afterEvents.playerPlaceBlock.subscribe(({ player, block }) => {
  try {
    if (!inSpawn(block.dimension.id, block.location) || isOwner(player)) return;
    if (pitBuildable(block.dimension.id, block.location)) return pitPlaced(block);
    const id = block.typeId;
    block.setType("minecraft:air");
    try {
      player.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(id, 1));
    } catch {}
  } catch {}
});
let pitHook = () => {};
/** spawnarena.js: a block was placed in the arena circle */
export const onPitPlace = (fn) => (pitHook = fn);
function pitPlaced(block) {
  try {
    pitHook(block);
  } catch {}
}
// explosions never break the spawn
world.beforeEvents.explosion.subscribe((ev) => {
  const z = getZone();
  if (!z || !z.on || ev.dimension.id !== z.dim) return;
  try {
    const keep = ev.getImpactedBlocks().filter((b) => !inSpawn(z.dim, b.location));
    ev.setImpactedBlocks(keep);
  } catch {}
});

// ---------------------------------------------------------------- monsters
const isMonster = (e) => {
  try {
    return !e.typeId.startsWith("smp:") && e.typeId !== "minecraft:player" && e.matches({ families: ["monster"] });
  } catch {
    return false;
  }
};
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  const z = getZone();
  if (!z || !z.on) return;
  try {
    if (isMonster(entity) && entIn(entity)) entity.remove();
  } catch {}
});
// v3.44 — light on the server: the village has hidden light everywhere, so the game spawns
// no monsters there at all; new ones are removed the moment they spawn (above). Only as a
// backup, every 5 s: monsters that WALKED in vanish. Every 2 s: fire out, bad effects off.
const BAD = new Set(["poison", "wither", "fatal_poison", "instant_damage", "hunger", "nausea", "blindness", "darkness", "levitation", "slowness", "mining_fatigue", "weakness"]);
let beat = 0;
system.runInterval(() => {
  const z = getZone();
  if (!z || !z.on) return;
  beat++;
  const players = world.getAllPlayers();
  // monsters: only when somebody is there (the chunks are loaded)
  const h = z.sq ?? z.r;
  if (beat % 5 === 0 && players.some((p) => p.dimension.id === z.dim && Math.abs(p.location.x - z.x) < h + 64 && Math.abs(p.location.z - z.z) < h + 64)) {
    try {
      const dim = world.getDimension(z.dim);
      for (const e of dim.getEntities({ families: ["monster"], location: { x: z.x - h, y: z.y - 45, z: z.z - h }, volume: { x: h * 2, y: 155, z: h * 2 } })) {
        if (isMonster(e) && entIn(e)) e.remove();
      }
    } catch {}
  }
  if (beat % 2) return;
  for (const p of players) {
    if (!entIn(p) || inEvent(p) || entInPit(p)) continue;
    try {
      p.extinguishFire();
      for (const e of p.getEffects()) if (BAD.has(e.typeId.replace("minecraft:", ""))) p.removeEffect(e.typeId);
    } catch {}
  }
}, 20);
