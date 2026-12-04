import { actionBar } from "./regen.js";
import { system, world } from "@minecraft/server";
import { setting } from "./settings.js";
import { registry, parseKey, hologramText } from "./generators.js";

// ======================================================================
//  HOLOGRAMS + VILLAGER RESTOCK
//  * Spawners / farms: a floating text (invisible entity) shows type,
//    level, storage, XP — only while a player is within 5 blocks, then
//    it is removed. One small check per second, so no lag.
//  * Villagers restock their trades every 20 minutes (admin can change).
//    A countdown shows above a villager when a player is within 4 blocks.
// ======================================================================
const HOLO = "smp:hologram";
const HOLO_RANGE = 5;
const VILLAGER_RANGE = 4;
const VILLAGERS = ["minecraft:villager_v2", "minecraft:villager"];
const DIMS = ["overworld", "nether", "the_end"];

// ---------------------------------------------------------------- generator holograms
const shown = new Map(); // key -> entity

function clearAllHolograms() {
  for (const d of DIMS) {
    try {
      for (const e of world.getDimension(d).getEntities({ type: HOLO })) e.remove();
    } catch {}
  }
  shown.clear();
}
world.afterEvents.worldLoad.subscribe(() => system.runTimeout(clearAllHolograms, 20));

function updateHolograms() {
  const players = world.getAllPlayers();
  const near = new Set();
  if (players.length) {
    const reg = registry();
    for (const key of Object.keys(reg)) {
      const at = parseKey(key);
      const close = players.some((p) => p.dimension.id === at.dim &&
        Math.abs(p.location.x - (at.x + 0.5)) <= HOLO_RANGE && Math.abs(p.location.y - at.y) <= HOLO_RANGE + 1 &&
        Math.abs(p.location.z - (at.z + 0.5)) <= HOLO_RANGE);
      if (!close) continue;
      const text = hologramText(key);
      if (!text) continue; // turned off: removed below
      near.add(key);
      let e = shown.get(key);
      try {
        if (!e || !e.isValid) {
          e = world.getDimension(at.dim).spawnEntity(HOLO, { x: at.x + 0.5, y: at.y + 1.15, z: at.z + 0.5 });
          shown.set(key, e);
        }
        if (e.nameTag !== text) e.nameTag = text;
      } catch {}
    }
  }
  for (const [key, e] of shown) {
    if (near.has(key)) continue;
    try {
      if (e.isValid) e.remove();
    } catch {}
    shown.delete(key);
  }
}

// ---------------------------------------------------------------- villagers
const named = new Map(); // villager id -> entity (countdown currently shown)
const restockMs = () => Math.max(1, setting("villagerRestockMin") ?? 20) * 60000;

function nextRestock() {
  let t = world.getDynamicProperty("smp:restock");
  if (typeof t !== "number" || t > Date.now() + restockMs() * 2) {
    t = Date.now() + restockMs();
    world.setDynamicProperty("smp:restock", t);
  }
  return t;
}

function restockAll() {
  let n = 0;
  for (const d of DIMS) {
    for (const type of VILLAGERS) {
      let list = [];
      try {
        list = world.getDimension(d).getEntities({ type });
      } catch {}
      for (const v of list) {
        try {
          // the resupply group must be removed before it can be added again
          v.triggerEvent("minecraft:schedule_wander_villager");
          system.runTimeout(() => {
            try {
              if (v.isValid) v.triggerEvent("minecraft:resupply_trades");
            } catch {}
          }, 2);
          n++;
        } catch {}
      }
    }
  }
  return n;
}

function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function updateVillagers() {
  let t = nextRestock();
  if (Date.now() >= t) {
    restockAll();
    t = Date.now() + restockMs();
    world.setDynamicProperty("smp:restock", t);
    for (const p of world.getAllPlayers()) {
      // only tell players who are near a villager
      try {
        if (p.dimension.getEntities({ type: VILLAGERS[0], location: p.location, maxDistance: 16 }).length)
          actionBar(p, "§a✔ Villagers restocked their trades!");
      } catch {}
    }
  }
  const left = t - Date.now();
  const seen = new Set();
  for (const p of world.getAllPlayers()) {
    for (const type of VILLAGERS) {
      let list = [];
      try {
        list = p.dimension.getEntities({ type, location: p.location, maxDistance: VILLAGER_RANGE });
      } catch {}
      for (const v of list) {
        seen.add(v.id);
        try {
          if (!named.has(v.id)) {
            // remember a real name tag so we can put it back
            if (v.getDynamicProperty("smp:name") === undefined) v.setDynamicProperty("smp:name", v.nameTag ?? "");
            named.set(v.id, v);
          }
          const own = v.getDynamicProperty("smp:name") || "";
          v.nameTag = `${own ? own + "\n" : ""}§eRestock in §f${clock(left)}`;
        } catch {}
      }
    }
  }
  for (const [id, v] of named) {
    if (seen.has(id)) continue;
    try {
      if (v.isValid) {
        v.nameTag = v.getDynamicProperty("smp:name") || "";
        v.setDynamicProperty("smp:name", undefined);
      }
    } catch {}
    named.delete(id);
  }
}

system.runInterval(() => {
  try {
    updateHolograms();
  } catch {}
  try {
    updateVillagers();
  } catch {}
}, 20);

/** admin: restock every loaded villager now */
export function restockNow() {
  const n = restockAll();
  world.setDynamicProperty("smp:restock", Date.now() + restockMs());
  return n;
}
