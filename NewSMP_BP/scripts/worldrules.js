import { system, world, Player, ItemStack } from "@minecraft/server";
import { getSettings } from "./settings.js";
import { log } from "./logs.js";

// ======================================================================
//  WORLD RULES (admin: /opr → Edit → World Rules & Clear Lag)
//  * No gold farms: zombified piglins that spawn out of nether portals in
//    the Overworld are removed right away.
//  * No powder snow in dispensers: powder snow buckets are taken out of
//    dispensers (so they can't place powder snow).
//  * Clear Lag: every X minutes, items lying on the ground are removed
//    (with warnings). Loot dropped when a player DIES is never removed by
//    Clear Lag — Minecraft despawns it normally after 5 minutes.
// ======================================================================
export const wrDefaults = {
  noGoldFarms: false, noPowderSnow: false,
  clOn: false, clMinutes: 10, clArrows: true, clXp: false, clWarn: true,
};
export const wcfg = () => ({ ...wrDefaults, ...getSettings() });

// ---------------------------------------------------------------- gold farms
const PIGMEN = new Set(["minecraft:zombie_pigman", "minecraft:zombified_piglin"]);
function nearPortal(entity) {
  const l = entity.location;
  for (let dx = -2; dx <= 2; dx++)
    for (let dy = -2; dy <= 3; dy++)
      for (let dz = -2; dz <= 2; dz++) {
        try {
          if (entity.dimension.getBlock({ x: Math.floor(l.x) + dx, y: Math.floor(l.y) + dy, z: Math.floor(l.z) + dz })?.typeId === "minecraft:portal") return true;
        } catch {}
      }
  return false;
}
world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  try {
    if (!PIGMEN.has(entity.typeId)) return;
    if (!wcfg().noGoldFarms) return;
    if (entity.dimension.id !== "minecraft:overworld" || cause === "Loaded") return;
    // only the ones that come out of a nether portal
    if (nearPortal(entity)) entity.remove();
  } catch {}
});

// ---------------------------------------------------------------- powder snow in dispensers
// dispensers placed by players are tracked; old ones are tracked when someone opens them
const disp = new Set();
function dkey(dim, l) {
  return `${dim}|${l.x}|${l.y}|${l.z}`;
}
function loadDisp() {
  try {
    for (const k of JSON.parse(world.getDynamicProperty("smp:dispensers") ?? "[]")) disp.add(k);
  } catch {}
}
let dispLoaded = false;
function remember(block) {
  if (!dispLoaded) { loadDisp(); dispLoaded = true; }
  const k = dkey(block.dimension.id, block.location);
  if (disp.has(k)) return;
  disp.add(k);
  world.setDynamicProperty("smp:dispensers", JSON.stringify([...disp].slice(-2000)));
}
world.afterEvents.playerPlaceBlock.subscribe(({ block }) => {
  if (block.typeId === "minecraft:dispenser") remember(block);
});
world.beforeEvents.playerInteractWithBlock.subscribe(({ block }) => {
  if (block.typeId !== "minecraft:dispenser") return;
  const b = block;
  system.run(() => { try { remember(b); } catch {} });
});
system.runInterval(() => {
  if (!wcfg().noPowderSnow) return;
  if (!dispLoaded) { loadDisp(); dispLoaded = true; }
  const players = world.getAllPlayers().map((p) => ({ d: p.dimension.id, ...p.location }));
  for (const k of disp) {
    const [dim, x, y, z] = k.split("|");
    if (!players.some((p) => p.d === dim && Math.abs(p.x - x) < 96 && Math.abs(p.z - z) < 96)) continue;
    try {
      const b = world.getDimension(dim).getBlock({ x: +x, y: +y, z: +z });
      if (!b) continue;
      if (b.typeId !== "minecraft:dispenser") { disp.delete(k); continue; }
      const c = b.getComponent("minecraft:inventory")?.container;
      for (let i = 0; c && i < c.size; i++) {
        const it = c.getItem(i);
        if (it?.typeId === "minecraft:powder_snow_bucket") {
          c.setItem(i, undefined);
          b.dimension.spawnItem(new ItemStack("minecraft:bucket", it.amount), { x: +x + 0.5, y: +y + 1.2, z: +z + 0.5 });
        }
      }
    } catch {}
  }
}, 10);

// ---------------------------------------------------------------- clear lag
const deathSpots = []; // { dim, x, y, z, t }
const protectedItems = new Set();
world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  if (!(deadEntity instanceof Player)) return;
  const l = deadEntity.location;
  deathSpots.push({ dim: deadEntity.dimension.id, x: l.x, y: l.y, z: l.z, t: Date.now() });
  while (deathSpots.length > 50) deathSpots.shift();
});
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (entity.typeId !== "minecraft:item") return;
    const now = Date.now(), l = entity.location, d = entity.dimension.id;
    if (deathSpots.some((s) => s.dim === d && now - s.t < 3000 && Math.abs(s.x - l.x) < 3 && Math.abs(s.y - l.y) < 3 && Math.abs(s.z - l.z) < 3)) {
      protectedItems.add(entity.id); // a player's death loot: never cleared by Clear Lag
      if (protectedItems.size > 5000) protectedItems.clear();
    }
  } catch {}
});

export function clearLagNow() {
  const c = wcfg();
  let n = 0;
  for (const d of ["overworld", "nether", "the_end"]) {
    let list = [];
    try {
      list = world.getDimension(d).getEntities({ type: "minecraft:item" });
      if (c.clArrows) list = list.concat(world.getDimension(d).getEntities({ type: "minecraft:arrow" }));
      if (c.clXp) list = list.concat(world.getDimension(d).getEntities({ type: "minecraft:xp_orb" }));
    } catch {}
    for (const e of list) {
      try {
        if (protectedItems.has(e.id)) continue;
        e.remove();
        n++;
      } catch {}
    }
  }
  world.sendMessage(`§e🧹 Clear Lag: §fremoved §e${n}§f items from the ground.`);
  log("ADMIN", "clear lag", `removed ${n} entities`);
  return n;
}

let next = 0;
system.runInterval(() => {
  const c = wcfg();
  if (!c.clOn) { next = 0; return; }
  const now = Date.now();
  if (!next) next = now + c.clMinutes * 60000;
  const left = Math.ceil((next - now) / 1000);
  if (c.clWarn && (left === 60 || left === 30 || left === 10 || (left <= 5 && left > 0)))
    world.sendMessage(`§e🧹 Clear Lag in §c${left}s§e — items on the ground will be removed.`);
  if (now >= next) {
    clearLagNow();
    next = now + c.clMinutes * 60000;
  }
}, 20);
export const resetClearLagTimer = () => (next = 0);
