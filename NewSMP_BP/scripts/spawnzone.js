import { system, world } from "@minecraft/server";
import { isStaff } from "./ranks.js";
import { notify } from "./notify.js";

// ======================================================================
//  SPAWN PROTECTION — inside the spawn area (a circle, default 50 blocks):
//   • nobody takes ANY damage: hits, mace, arrows, fire aspect, fire, lava,
//     poison, wither, explosions, falling... (the damage is cancelled before
//     it happens, so there is also no knockback)
//   • players there can't hurt anybody (also not someone outside)
//   • nobody builds, breaks or uses blocks there (admins can)
//   • explosions don't break spawn blocks, monsters don't spawn there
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
  return dx * dx + dz * dz <= z.r * z.r && loc.y > z.y - 30 && loc.y < z.y + 90;
}
const entIn = (e) => {
  try {
    return inSpawn(e.dimension.id, e.location);
  } catch {
    return false;
  }
};

// no damage at all for players in spawn, and players in spawn hurt nobody
world.beforeEvents.entityHurt.subscribe((ev) => {
  const z = getZone();
  if (!z || !z.on) return;
  const t = ev.hurtEntity;
  const src = ev.damageSource;
  if (src?.cause === "void" || src?.cause === "selfDestruct") return; // falling out of the world / /kill
  if (t?.typeId === "minecraft:player" && entIn(t)) {
    ev.cancel = true;
    return;
  }
  const a = src?.damagingEntity;
  if (a?.typeId === "minecraft:player" && t?.typeId === "minecraft:player" && entIn(a)) ev.cancel = true;
});

// no building, breaking or using blocks (admins can)
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  if (!inSpawn(ev.block.dimension.id, ev.block.location) || isStaff(ev.player)) return;
  ev.cancel = true;
  system.run(() => notify(ev.player, "§cYou can't break blocks at spawn"));
});
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  if (!inSpawn(ev.block.dimension.id, ev.block.location) || isStaff(ev.player)) return;
  if (ev.block.typeId === "minecraft:beacon") return; // the Revive Beacon opens its own menu
  ev.cancel = true;
  if (ev.isFirstEvent) system.run(() => notify(ev.player, "§cYou can't build at spawn"));
});
// explosions never break the spawn
world.beforeEvents.explosion.subscribe((ev) => {
  const z = getZone();
  if (!z || !z.on || ev.dimension.id !== z.dim) return;
  try {
    const keep = ev.getImpactedBlocks().filter((b) => !inSpawn(z.dim, b.location));
    ev.setImpactedBlocks(keep);
  } catch {}
});
// no monsters at spawn
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  const z = getZone();
  if (!z || !z.on) return;
  try {
    if (entity.typeId === "minecraft:player" || !entity.matches({ families: ["monster"] })) return;
    if (entIn(entity)) entity.remove();
  } catch {}
});
// once a second: put out fire and take away bad effects of players at spawn
const BAD = ["poison", "wither", "fatal_poison", "instant_damage", "hunger", "nausea", "blindness", "darkness", "levitation", "slowness", "mining_fatigue", "weakness"];
system.runInterval(() => {
  const z = getZone();
  if (!z || !z.on) return;
  for (const p of world.getAllPlayers()) {
    if (!entIn(p)) continue;
    try {
      p.extinguishFire();
      for (const e of BAD) if (p.getEffect(e)) p.removeEffect(e);
    } catch {}
  }
}, 20);
