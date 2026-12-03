import { system, world } from "@minecraft/server";
import { isStaff, isOwner } from "./ranks.js";

// ======================================================================
//  KNOWN PLAYERS (v3.14) — every player who joined at least ONCE is saved
//  here, so the admins can ban / mute them later even when they are offline
//  (/opr → Punishments → All Players).
//   • light: written once per join, nothing runs on a timer; kept in memory
//   • 8 small parts (dynamic properties) → room for thousands of players
//  entry: name(lowercase) -> [name, id, lastSeen ms, staff 0/1/2(owner)]
// ======================================================================
const PARTS = 8;
const MAX_CHARS = 30000; // one dynamic property holds 32767
let cache = null; // Map lower -> entry
const partOf = (k) => {
  let h = 0;
  for (const ch of k) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % PARTS;
};
function load() {
  if (cache) return cache;
  cache = new Map();
  for (let i = 0; i < PARTS; i++) {
    try {
      const o = JSON.parse(world.getDynamicProperty(`smp:known:${i}`) ?? "{}");
      for (const [k, v] of Object.entries(o)) if (Array.isArray(v)) cache.set(k, v);
    } catch {}
  }
  return cache;
}
function savePart(i) {
  const all = [...load().entries()].filter(([k]) => partOf(k) === i).sort((a, b) => b[1][2] - a[1][2]);
  let o = Object.fromEntries(all);
  let json = JSON.stringify(o);
  // full (very rare): forget the players not seen for the longest time
  while (json.length > MAX_CHARS && all.length) {
    const [k] = all.pop();
    cache.delete(k);
    o = Object.fromEntries(all);
    json = JSON.stringify(o);
  }
  try {
    world.setDynamicProperty(`smp:known:${i}`, json);
  } catch {}
}
export function remember(p) {
  try {
    const k = p.name.toLowerCase();
    const staff = isOwner(p) ? 2 : isStaff(p) ? 1 : 0;
    load().set(k, [p.name, p.id, Date.now(), staff]);
    savePart(partOf(k));
  } catch {}
}
/** every known player, newest first: { name, id, seen, staff } */
export function knownPlayers() {
  return [...load().values()].sort((a, b) => b[2] - a[2]).map(([name, id, seen, staff]) => ({ name, id, seen, staff: staff ?? 0 }));
}
export function knownByName(name) {
  const e = load().get(String(name).toLowerCase());
  return e ? { name: e[0], id: e[1], seen: e[2], staff: e[3] ?? 0 } : undefined;
}
export const knownCount = () => load().size;

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => player.isValid && remember(player), 40);
});
// the players already online when the add-on (re)loads
system.runTimeout(() => {
  for (const p of world.getAllPlayers()) remember(p);
}, 60);
