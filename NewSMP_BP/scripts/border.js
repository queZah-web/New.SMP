import { system, world } from "@minecraft/server";
import { getSettings, saveSettings } from "./settings.js";

// ======================================================================
//  WORLD BORDER — a square around the center (default 0,0).
//  * Overworld & End: radius blocks from the center in every direction.
//  * Nether: radius / 8 (like Minecraft), so portals can't be used to escape.
//  * Anyone outside (walking, elytra, ender pearl, boat, horse, portal...)
//    is put back 2 blocks inside the edge.
//  * Ender pearls flying past the edge are removed.
//  * Blocks can't be broken or placed outside.
//  * A see-through striped wall (like Minecraft Java) shows when a player is close.
//  Cheap: only a few number comparisons per player every 4 ticks.
// ======================================================================
const CHECK_TICKS = 4;
const SHOW_DISTANCE = 24; // show the wall when this close to the edge

export function borderInfo() {
  const s = getSettings();
  return { on: !!s.borderOn, radius: s.borderRadius ?? 10000, cx: s.borderX ?? 0, cz: s.borderZ ?? 0 };
}
export function setBorder(changes) {
  saveSettings({ ...getSettings(), ...changes });
  refresh();
}

let B = null; // cached border for the hot loop
function refresh() {
  const b = borderInfo();
  B = b.on ? b : null;
}

function limits(dimId) {
  if (!B) return null;
  const k = dimId === "minecraft:nether" ? 1 / 8 : 1;
  const r = B.radius * k;
  const cx = B.cx * k, cz = B.cz * k;
  return { minX: cx - r, maxX: cx + r, minZ: cz - r, maxZ: cz + r };
}

/** true if the block position is inside the border */
export function insideBorder(dimId, x, z) {
  const L = limits(dimId);
  if (!L) return true;
  return x >= L.minX && x < L.maxX && z >= L.minZ && z < L.maxZ;
}

function safeY(dim, x, y, z) {
  try {
    const here = dim.getBlock({ x, y, z });
    const head = dim.getBlock({ x, y: y + 1, z });
    if (here && head && here.isAir && head.isAir) return y;
    const top = dim.getTopmostBlock({ x, z });
    if (top) return top.location.y + 1;
  } catch {}
  return y;
}

function pushBack(player, L) {
  const loc = player.location;
  const x = Math.min(Math.max(loc.x, L.minX + 2), L.maxX - 2);
  const z = Math.min(Math.max(loc.z, L.minZ + 2), L.maxZ - 2);
  const dim = player.dimension;
  const y = safeY(dim, Math.floor(x), Math.floor(loc.y), Math.floor(z));
  const target = { x, y, z };
  try {
    // riding a boat / horse: move the vehicle too
    const ride = player.getComponent("minecraft:riding")?.entityRidingOn;
    if (ride) ride.teleport(target, { dimension: dim });
  } catch {}
  try {
    player.clearVelocity?.();
  } catch {}
  player.teleport(target, { dimension: dim, keepVelocity: false });
  player.onScreenDisplay.setActionBar("§c§lYou reached the world border!");
  player.playSound("note.bass");
}

let tick = 0;
system.runInterval(() => {
  if (!B) {
    if (walls.size) syncWalls(); // border switched off: the wall goes away
    return;
  }
  tick++;
  const dims = new Set();
  for (const p of world.getAllPlayers()) {
    const L = limits(p.dimension.id);
    dims.add(p.dimension.id);
    const { x, z } = p.location;
    if (x < L.minX || x > L.maxX || z < L.minZ || z > L.maxZ) {
      pushBack(p, L);
      continue;
    }
    wallsFor(p, L);
  }
  syncWalls();
  // ender pearls past the edge disappear before they land (only where players are)
  for (const d of dims) {
    const L = limits(d);
    let pearls = [];
    try {
      pearls = world.getDimension(d).getEntities({ type: "minecraft:ender_pearl" });
    } catch {}
    for (const e of pearls) {
      const { x, z } = e.location;
      if (x < L.minX + 1 || x > L.maxX - 1 || z < L.minZ + 1 || z > L.maxZ - 1) {
        try {
          e.remove();
        } catch {}
      }
    }
  }
}, CHECK_TICKS);

// ---------------------------------------------------------------- the wall
// panels of 32 x 32 blocks (entity smp:border_wall, tools/gen_border.py) stand on the
// border line around every player who is close to it; stronger when closer.
const PANEL = 32;
const walls = new Map(); // key -> entity
let want = new Map(); // key -> { dim, loc, axis, fade }
function wallsFor(p, L) {
  const { x, y, z } = p.location;
  const dimId = p.dimension.id;
  const yb0 = Math.floor(y / PANEL) * PANEL - PANEL;
  const edges = [
    ["x", L.minX, x - L.minX, z, L.minZ, L.maxZ],
    ["x", L.maxX, L.maxX - x, z, L.minZ, L.maxZ],
    ["z", L.minZ, z - L.minZ, x, L.minX, L.maxX],
    ["z", L.maxZ, L.maxZ - z, x, L.minX, L.maxX],
  ];
  for (const [axis, line, dist, along, lo, hi] of edges) {
    if (dist > SHOW_DISTANCE) continue;
    const fade = dist < 6 ? 2 : dist < 14 ? 1 : 0;
    const base = Math.floor(along / PANEL) * PANEL;
    for (const c of [base - PANEL / 2, base + PANEL / 2, base + (PANEL * 3) / 2]) {
      if (c + PANEL / 2 <= lo || c - PANEL / 2 >= hi) continue; // past a corner
      for (let k = 0; k < 3; k++) {
        const yb = yb0 + k * PANEL;
        const key = `${dimId}|${axis}|${line}|${c}|${yb}`;
        const loc = axis === "x" ? { x: line, y: yb, z: c } : { x: c, y: yb, z: line };
        const w = want.get(key);
        if (!w || w.fade < fade) want.set(key, { dimId, loc, axis: axis === "x" ? 1 : 0, fade });
      }
    }
  }
}
function syncWalls() {
  for (const [key, e] of walls) {
    if (want.has(key) && e.isValid) continue;
    try {
      e.remove();
    } catch {}
    walls.delete(key);
  }
  for (const [key, w] of want) {
    let e = walls.get(key);
    try {
      if (!e) {
        e = world.getDimension(w.dimId).spawnEntity("smp:border_wall", w.loc);
        e.setProperty("smp:axis", w.axis);
        walls.set(key, e);
        e.f = -1;
      }
      if (e.f !== w.fade) {
        e.setProperty("smp:fade", w.fade);
        e.f = w.fade;
      }
    } catch {}
  }
  want = new Map();
}
// wall panels are never saved: leftovers (server stopped while showing) go away when loaded
world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  try {
    if (entity.typeId === "smp:border_wall" && cause === "Loaded") entity.remove();
  } catch {}
});
