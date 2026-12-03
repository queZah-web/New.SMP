import { ownName } from "./utils.js";
import { system, world } from "@minecraft/server";
import { getSettings } from "./settings.js";

// ======================================================================
//  MONSTER LIMIT — around every player at most mcCap monsters (default 40)
//  inside mcRadius blocks (default 48). Normal play is not touched (the game
//  rarely has that many); big mob farms, spawner piles and mob stacks are.
//   • every 5 s: if a player has too many monsters around, the ones farthest
//     away disappear quietly (no drops, no XP)
//   • a new monster that spawns next to a player who is already full
//     disappears at once
//  Never touched: monsters with a name tag, bosses (wither, dragon, warden,
//  elder guardian), and raids. Cheap: one search per player every 5 s.
// ======================================================================
export const mobcapDefaults = { mcOn: true, mcCap: 40, mcRadius: 48 };
const cfg = () => ({ ...mobcapDefaults, ...getSettings() });
const KEEP = new Set(["minecraft:wither", "minecraft:ender_dragon", "minecraft:warden", "minecraft:elder_guardian", "minecraft:evocation_illager", "minecraft:ravager"]);
const full = new Map(); // playerId -> { dim, x, z } of players whose area is full (last check)

const keep = (e) => {
  try {
    return KEEP.has(e.typeId) || !!ownName(e); // (not the health bar line)
  } catch {
    return true;
  }
};

system.runInterval(() => {
  const c = cfg();
  full.clear();
  if (!c.mcOn) return;
  for (const p of world.getAllPlayers()) {
    try {
      const l = p.location;
      const list = p.dimension.getEntities({ families: ["monster"], location: l, maxDistance: c.mcRadius }).filter((e) => !keep(e));
      if (list.length >= c.mcCap) full.set(p.id, { dim: p.dimension.id, x: l.x, z: l.z });
      if (list.length <= c.mcCap) continue;
      // too many: the farthest ones go
      const d2 = (e) => (e.location.x - l.x) ** 2 + (e.location.z - l.z) ** 2;
      list.sort((a, b) => d2(b) - d2(a));
      for (const e of list.slice(0, list.length - c.mcCap)) {
        try {
          e.remove();
        } catch {}
      }
    } catch {}
  }
}, 100);

world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  if (!full.size || cause === "Loaded") return;
  try {
    if (!entity.matches({ families: ["monster"] }) || keep(entity)) return;
    const c = cfg();
    const l = entity.location, dim = entity.dimension.id;
    const r2 = c.mcRadius * c.mcRadius;
    for (const f of full.values()) {
      if (f.dim === dim && (f.x - l.x) ** 2 + (f.z - l.z) ** 2 <= r2) {
        entity.remove();
        return;
      }
    }
  } catch {}
});
