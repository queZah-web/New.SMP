import { ownName } from "./utils.js";
import { pref } from "./prefs.js";
import { actionBar } from "./regen.js";
import { notify } from "./notify.js";
import { system, world, Player, ItemStack } from "@minecraft/server";
import { getSettings } from "./settings.js";
import { log } from "./logs.js";
import { keepOnGround, clKeep } from "./clearitems.js";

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
  clOn: false, clMinutes: 10, clArrows: true, clXp: false, clWarn: true, clItems: true, clMobs: false, clAnimals: false,
  mlOn: true, mlRadius: 50, mlPerType: 50, mlTotal: 0,
  javaRegen: true,
  noCanePiston: false,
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
/** a player's death loot (Clear Lag and the Lag Guard never remove it) */
export const isDeathLoot = (e) => protectedItems.has(e.id);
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

/** clear lag messages: only to players who want them (/settings → Clear Lag Messages) */
// v3.55: Clear Lag talks on the notification line above the hotbar (like a
// server plugin), not in the chat. Players can switch it off (/settings).
function clearLagSay(msg, kind, again = false) {
  const send = () => {
    for (const p of world.getAllPlayers()) {
      try {
        if (pref(p, "clMsg") !== false) notify(p, msg, kind);
      } catch {}
    }
  };
  send();
  if (again) system.runTimeout(send, 50); // the result stays ~5 s
}
const num = (n) => (n >= 100000 ? `${Math.round(n / 1000)}K` : n >= 10000 ? `${(n / 1000).toFixed(1)}K` : n.toLocaleString("en-US"));
// v3.54: Clear Lag can also remove monsters and/or animals. Never removed:
// named, tamed, leashed or ridden ones, villagers, golems, bosses, and the
// server's own entities (holograms, roulettes... they all carry tags).
const CL_ANIMALS = new Set(
  "cow mooshroom pig sheep chicken rabbit goat horse donkey mule llama trader_llama camel armadillo frog tadpole turtle fox panda polar_bear ocelot cat wolf parrot bee axolotl cod salmon tropicalfish pufferfish squid glow_squid dolphin bat strider sniffer"
    .split(" ")
    .map((t) => "minecraft:" + t)
);
const CL_NEVER = new Set(["minecraft:wither", "minecraft:ender_dragon", "minecraft:elder_guardian", "minecraft:warden", "minecraft:villager_v2", "minecraft:villager", "minecraft:wandering_trader", "minecraft:iron_golem", "minecraft:snow_golem", "minecraft:shulker", "minecraft:creaking"]);
function clSafe(e) {
  try {
    if (CL_NEVER.has(e.typeId) || e.nameTag || e.getTags().length) return false;
    if (e.getComponent("minecraft:is_tamed")) return false;
    if (e.getComponent("minecraft:leashable")?.isLeashed) return false;
    if (e.getComponent("minecraft:riding") || e.getComponent("minecraft:rideable")?.getRiders?.().length) return false;
    return true;
  } catch {
    return false;
  }
}
export function clearLagNow() {
  const c = wcfg();
  const keep = clKeep(), ids = getSettings().clKeepIds ?? [];
  let items = 0, mobs = 0, animals = 0;
  for (const d of ["overworld", "nether", "the_end"]) {
    let dim;
    try {
      dim = world.getDimension(d);
    } catch {
      continue;
    }
    let list = [];
    try {
      if (c.clItems !== false) list = dim.getEntities({ type: "minecraft:item" });
      if (c.clArrows) list = list.concat(dim.getEntities({ type: "minecraft:arrow" }));
      if (c.clXp) list = list.concat(dim.getEntities({ type: "minecraft:xp_orb" }));
    } catch {}
    for (const e of list) {
      try {
        if (protectedItems.has(e.id)) continue;
        // ores, tools, armor, valuables... stay (the admin chooses: What to Clear)
        if (e.typeId === "minecraft:item" && keepOnGround(e.getComponent("minecraft:item")?.itemStack, keep, ids)) continue;
        e.remove();
        items++;
      } catch {}
    }
    if (c.clMobs)
      try {
        for (const e of dim.getEntities({ families: ["monster"] }))
          if (clSafe(e))
            try {
              e.remove();
              mobs++;
            } catch {}
      } catch {}
    if (c.clAnimals)
      try {
        for (const e of dim.getEntities({ excludeTypes: ["minecraft:player", "minecraft:item"], excludeFamilies: ["monster"] }))
          if (CL_ANIMALS.has(e.typeId) && clSafe(e))
            try {
              e.remove();
              animals++;
            } catch {}
      } catch {}
  }
  const parts = [];
  if (c.clItems !== false || c.clArrows || c.clXp) parts.push(`${num(items)} items`);
  if (c.clMobs) parts.push(`${num(mobs)} mobs`);
  if (c.clAnimals) parts.push(`${num(animals)} animals`);
  const line = parts.join(" | ") || "nothing (all off)";
  clearLagSay(`§a${`Cleared ${line}`.length <= 40 ? "Cleared " : ""}${line}`, "g", true);
  return items + mobs + animals;
}
export const clearLagWhat = () => {
  const c = wcfg(), w = [];
  if (c.clItems !== false) w.push("items");
  if (c.clMobs) w.push("monsters");
  if (c.clAnimals) w.push("animals");
  return w.length ? w.join(", ") : "items";
};

let next = 0;
system.runInterval(() => {
  const c = wcfg();
  if (!c.clOn) { next = 0; return; }
  const now = Date.now();
  if (!next) next = now + c.clMinutes * 60000;
  const left = Math.ceil((next - now) / 1000);
  if (c.clWarn && (left === 60 || left === 30 || left === 10 || (left <= 5 && left > 0)))
    clearLagSay(`§eClear Lag in ${left}s`, left <= 5 ? "r" : "y");
  if (now >= next) {
    clearLagNow();
    next = now + c.clMinutes * 60000;
  }
}, 20);
export const resetClearLagTimer = () => (next = 0);

// ---------------------------------------------------------------- animal limit (less lag)
// Too many of one animal around (inside mlRadius blocks, default 50 per type):
//  • a new one (born, spawn egg, natural, dispenser...) dies at once
//  • every 10 s bigger groups are brought back down to the limit
// Optional limit for all animals together too (mlTotal).
const ANIMALS = {
  "minecraft:cow": [["minecraft:beef", 1, 3], ["minecraft:leather", 0, 2]],
  "minecraft:mooshroom": [["minecraft:beef", 1, 3], ["minecraft:leather", 0, 2]],
  "minecraft:pig": [["minecraft:porkchop", 1, 3]],
  "minecraft:sheep": [["minecraft:mutton", 1, 2], ["minecraft:white_wool", 1, 1]],
  "minecraft:chicken": [["minecraft:chicken", 1, 1], ["minecraft:feather", 0, 2]],
  "minecraft:rabbit": [["minecraft:rabbit", 0, 1], ["minecraft:rabbit_hide", 0, 1]],
  "minecraft:goat": [], "minecraft:horse": [["minecraft:leather", 0, 2]], "minecraft:donkey": [["minecraft:leather", 0, 2]],
  "minecraft:mule": [["minecraft:leather", 0, 2]], "minecraft:llama": [["minecraft:leather", 0, 2]], "minecraft:camel": [],
  "minecraft:turtle": [["minecraft:seagrass", 0, 2]], "minecraft:frog": [], "minecraft:armadillo": [], "minecraft:bee": [],
  "minecraft:fox": [], "minecraft:panda": [["minecraft:bamboo", 0, 2]], "minecraft:cat": [["minecraft:string", 0, 2]],
  "minecraft:wolf": [], "minecraft:axolotl": [], "minecraft:sniffer": [], "minecraft:hoglin": [["minecraft:porkchop", 2, 4], ["minecraft:leather", 0, 1]],
  "minecraft:strider": [["minecraft:string", 2, 5]],
};
export const mlcfg = () => ({ ...wrDefaults, ...getSettings() });
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
function tooMany(c, dim, loc, type) {
  const near = { location: loc, maxDistance: c.mlRadius };
  if (c.mlPerType > 0 && dim.getEntities({ ...near, type }).length > c.mlPerType) return true;
  if (c.mlTotal > 0) {
    let all = 0;
    for (const e of dim.getEntities(near)) if (ANIMALS[e.typeId]) all++;
    if (all > c.mlTotal) return true;
  }
  return false;
}
/** an extra animal dies (its normal drops fall), with a little smoke */
function cull(e) {
  const loc = e.location, dim = e.dimension;
  try {
    dim.spawnParticle("minecraft:basic_smoke_particle", { x: loc.x, y: loc.y + 0.5, z: loc.z });
  } catch {}
  try {
    if (!e.kill()) throw 0;
  } catch {
    // could not kill (e.g. invulnerable): drop its meat and remove it
    for (const [id, lo, hi] of ANIMALS[e.typeId] ?? []) {
      const n = rnd(lo, hi);
      if (n > 0) dim.spawnItem(new ItemStack(id, n), loc);
    }
    e.remove();
  }
}
// any new animal (born, spawn egg, natural spawn, dispenser, command...): over the limit → it dies
world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  if (cause === "Loaded" || !ANIMALS[entity.typeId]) return;
  const c = mlcfg();
  if (!c.mlOn) return;
  const type = entity.typeId, dim = entity.dimension, loc = entity.location;
  system.run(() => {
    try {
      if (!entity.isValid || !tooMany(c, dim, loc, type)) return;
      cull(entity);
      const name = type.replace("minecraft:", "").replace(/_/g, " ");
      for (const p of dim.getPlayers({ location: loc, maxDistance: 16 }))
        actionBar(p, `§cToo many ${name}s here (max ${c.mlPerType})`);
    } catch {}
  });
});

// every 10 s: groups that are already too big (old farms, animals pushed together,
// any other way) go back down to the limit. The world is cut in squares as big as
// the radius; in each square only the limit of each animal stays (babies and
// animals without a name tag go first; named / tamed ones stay if possible).
system.runInterval(() => {
  const c = mlcfg();
  if (!c.mlOn || !(c.mlPerType > 0 || c.mlTotal > 0)) return;
  const size = Math.max(8, c.mlRadius);
  const dims = new Set(world.getAllPlayers().map((p) => p.dimension.id));
  for (const id of dims) {
    let list = [];
    try {
      list = world.getDimension(id).getEntities({ excludeTypes: ["minecraft:player", "minecraft:item"] });
    } catch {
      continue;
    }
    const cells = new Map(); // "x|z" -> { all: [], byType: Map }
    for (const e of list) {
      if (!ANIMALS[e.typeId]) continue;
      const l = e.location;
      const k = `${Math.floor(l.x / size)}|${Math.floor(l.z / size)}`;
      let cell = cells.get(k);
      if (!cell) cells.set(k, (cell = { all: [], byType: new Map() }));
      cell.all.push(e);
      const t = cell.byType.get(e.typeId) ?? [];
      t.push(e);
      cell.byType.set(e.typeId, t);
    }
    // who goes first: babies, then animals without a name tag / not tamed
    const keepScore = (e) => {
      let s = 0;
      try {
        if (ownName(e)) s += 4;
        if (e.getComponent("minecraft:is_tamed")) s += 4;
        if (!e.getComponent("minecraft:is_baby")) s += 1;
      } catch {}
      return s;
    };
    let culled = 0;
    for (const cell of cells.values()) {
      const gone = new Set();
      if (c.mlPerType > 0) {
        for (const group of cell.byType.values()) {
          if (group.length <= c.mlPerType) continue;
          group.sort((a, b) => keepScore(a) - keepScore(b));
          for (const e of group.slice(0, group.length - c.mlPerType)) gone.add(e);
        }
      }
      if (c.mlTotal > 0) {
        const left = cell.all.filter((e) => !gone.has(e));
        if (left.length > c.mlTotal) {
          left.sort((a, b) => keepScore(a) - keepScore(b));
          for (const e of left.slice(0, left.length - c.mlTotal)) gone.add(e);
        }
      }
      for (const e of gone) {
        if (culled >= 60) break; // at most 60 per sweep (no lag spike), the rest next time
        try {
          if (e.isValid) {
            cull(e);
            culled++;
          }
        } catch {}
      }
    }
  }
}, 200);
