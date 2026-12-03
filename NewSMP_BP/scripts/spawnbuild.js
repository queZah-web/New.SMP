import { system, world, BlockPermutation } from "@minecraft/server";
import { notify } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  THE SPAWN BUILD — "the Watcher": a dark creature with twelve black-and-white
//  striped tentacles, and a giant green eye in the middle you stand on.
//    • the plaza (the eye) is 14 blocks above the ground, 31 blocks wide
//    • 4 ways down (north, east, south, west): half-block steps, no jumping
//    • places for: the Revive Beacon (north), the two roulettes (east and
//      west), 4 leaderboards (corners) — spawnsetup.js puts them there
//    • about 88 x 88 blocks, ~22,000 blocks. Only normal blocks: no entities,
//      no redstone, no water — it never lags once it is built.
//  Built ONCE by an admin (/opr → Spawn → Build the Spawn), a little every
//  tick (runJob) so the server never freezes, around where the admin stands.
// ======================================================================
export const PLAZA_H = 14; // plaza floor, blocks above the ground
export const PLAZA_R = 15;
const BLACK = ["minecraft:black_concrete", "minecraft:blackstone", "minecraft:polished_blackstone", "minecraft:deepslate_tiles", "minecraft:black_concrete", "minecraft:polished_deepslate"];
const WHITE = ["minecraft:white_concrete", "minecraft:calcite", "minecraft:quartz_block", "minecraft:smooth_quartz", "minecraft:polished_diorite"];
const GRAY = ["minecraft:light_gray_concrete", "minecraft:polished_andesite", "minecraft:smooth_stone"];

// a fixed "random" per block, so the same block always gets the same look
function hash(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const pick = (list, x, y, z) => list[Math.floor(hash(x, y, z) * list.length)];

/** every block of the build: Map "x|y|z" (relative to the centre on the ground) -> block id */
export function design() {
  const B = new Map();
  const put = (x, y, z, id) => B.set(`${x}|${y}|${z}`, id);
  const H = PLAZA_H, R = PLAZA_R;
  const EXITS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const inExit = (x, z, r) => r > R - 1.5 && EXITS.some(([dx, dz]) => (dx ? Math.abs(z) <= 2 && Math.sign(x) === dx : Math.abs(x) <= 2 && Math.sign(z) === dz));

  // 1) the body: a big dark shell under the plaza, its rim a little higher than the floor
  for (let x = -21; x <= 21; x++) {
    for (let z = -21; z <= 21; z++) {
      const r = Math.hypot(x, z);
      for (let y = H - 12; y <= H + 2; y++) {
        const e = (r / 20) ** 2 + ((y - (H - 3)) / 10) ** 2; // ellipsoid
        if (e > 1 || e < 0.78) continue; // only the shell
        if (y > H && r < R + 0.6) continue; // the plaza stays open
        if (y >= H && inExit(x, z, r)) continue; // the 4 ways out
        const white = hash(x, y, z) < 0.08 || (Math.sin(r * 0.9 + y * 0.4) > 0.86);
        put(x, y, z, white ? pick(WHITE, x, y, z) : pick(BLACK, x, y, z));
      }
    }
  }
  // 2) the neck down to the ground (a hollow cone)
  for (let y = 0; y < H - 8; y++) {
    const rad = 12 + (y / (H - 8)) * 5;
    for (let x = -18; x <= 18; x++) {
      for (let z = -18; z <= 18; z++) {
        const r = Math.hypot(x, z);
        if (r > rad || r < rad - 1.6) continue;
        put(x, y, z, hash(x, y, z) < 0.1 ? pick(WHITE, x, y, z) : pick(BLACK, x, y, z));
      }
    }
  }
  // 3) tentacles: 8 of them between the ways out, black with white stripes.
  //    Even ones are legs that reach the ground, odd ones curl up in the air.
  for (let k = 0; k < 8; k++) {
    const a0 = ((22.5 + k * 45) * Math.PI) / 180;
    const leg = k % 2 === 0;
    const len = leg ? 26 : 22 + (k % 3) * 3;
    const steps = 110;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      let r, y;
      if (leg) {
        r = 17 + len * t;
        y = (H - 4) * (1 - t) + 9 * Math.sin(Math.PI * t);
      } else {
        // out, up, then curling back like a hook
        const c = t < 0.65 ? t / 0.65 : 1;
        r = 17 + len * Math.sin((Math.PI / 2) * c) - (t > 0.65 ? 6 * Math.sin(((t - 0.65) / 0.35) * Math.PI * 0.9) : 0);
        y = H - 3 + 22 * t * t + (t > 0.65 ? 4 * ((t - 0.65) / 0.35) : 0);
      }
      const a = a0 + 0.28 * Math.sin(Math.PI * t) * (k % 2 ? -1 : 1);
      const cx = r * Math.cos(a), cz = r * Math.sin(a);
      const th = 3.4 * (1 - t) + 1.1; // thick at the body, thin at the tip
      const stripe = Math.sin(t * 34 + k) > 0.45;
      for (let x = Math.floor(cx - th - 1); x <= Math.ceil(cx + th + 1); x++) {
        for (let z = Math.floor(cz - th - 1); z <= Math.ceil(cz + th + 1); z++) {
          for (let yy = Math.floor(y - th - 1); yy <= Math.ceil(y + th + 1); yy++) {
            const d = Math.hypot(x + 0.5 - cx, yy + 0.5 - y, z + 0.5 - cz);
            if (d > th || d < th - 1.25) continue;
            if (yy < 0) continue;
            const id = stripe ? pick(WHITE, x, yy, z) : hash(x, yy, z) < 0.12 ? pick(GRAY, x, yy, z) : pick(BLACK, x, yy, z);
            put(x, yy, z, id);
          }
        }
      }
    }
  }
  // 3b) four tall tentacles rising high between the ways out, bending outwards at the top
  for (let q = 0; q < 4; q++) {
    const a0 = ((45 + q * 90) * Math.PI) / 180;
    const steps = 120;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const r = 16 + 10 * Math.sin(Math.PI * t * 0.7) + 7 * t * t;
      const y = H - 2 + 30 * t - 6 * Math.max(0, t - 0.75) * 4;
      const a = a0 + 0.35 * t * (q % 2 ? 1 : -1);
      const cx = r * Math.cos(a), cz = r * Math.sin(a);
      const th = 3.8 * (1 - t) + 1;
      const stripe = Math.sin(t * 30 + q * 2) > 0.5;
      for (let x = Math.floor(cx - th - 1); x <= Math.ceil(cx + th + 1); x++) {
        for (let z = Math.floor(cz - th - 1); z <= Math.ceil(cz + th + 1); z++) {
          for (let yy = Math.floor(y - th - 1); yy <= Math.ceil(y + th + 1); yy++) {
            const d = Math.hypot(x + 0.5 - cx, yy + 0.5 - y, z + 0.5 - cz);
            if (d > th || d < th - 1.25 || yy < 0) continue;
            put(x, yy, z, stripe ? pick(WHITE, x, yy, z) : hash(x, yy, z) < 0.12 ? pick(GRAY, x, yy, z) : pick(BLACK, x, yy, z));
          }
        }
      }
    }
  }
  // 4) the plaza: the giant eye
  for (let x = -R; x <= R; x++) {
    for (let z = -R; z <= R; z++) {
      const r = Math.hypot(x, z);
      if (r > R + 0.5) continue;
      let id;
      if (r < 1.5) id = "minecraft:black_concrete";
      else if (r < 3.2) id = "minecraft:lime_concrete";
      else if (r < 4.6) id = "minecraft:green_concrete";
      else if (r < 5.4) id = "minecraft:black_concrete";
      else if (r < 9.2) id = Math.abs(r - 7.3) < 0.5 ? "minecraft:light_gray_concrete" : pick(["minecraft:white_concrete", "minecraft:quartz_block", "minecraft:smooth_quartz"], x, 0, z);
      else if (r < 10.6) id = "minecraft:black_concrete";
      else id = Math.abs(r - 12.6) < 0.5 && hash(x, 7, z) < 0.5 ? "minecraft:sea_lantern" : pick(["minecraft:polished_blackstone", "minecraft:polished_blackstone_bricks"], x, 1, z);
      put(x, H, z, id);
      // under the eye: a second floor (no holes to fall through)
      put(x, H - 1, z, "minecraft:blackstone");
      // open air above the plaza
      for (let y = H + 1; y <= H + 9; y++) if (r < R - 0.5) put(x, y, z, "minecraft:air");
      // the rail around (not on the ways out)
      if (r >= R - 0.5 && !inExit(x, z, r)) put(x, H + 1, z, "minecraft:polished_blackstone_wall");
    }
  }
  // 5) the 4 ways down: a path 5 wide that goes down half a block each block
  EXITS.forEach(([dx, dz]) => {
    for (let d = 0; ; d++) {
      const top = H + 1 - d * 0.5; // where the feet are
      if (top <= 0.5) break;
      const along = R - 1 + d;
      for (let w = -2; w <= 2; w++) {
        const x = dx ? dx * along : w, z = dz ? dz * along : w;
        const edge = Math.abs(w) === 2;
        if (Number.isInteger(top)) put(x, top - 1, z, edge ? "minecraft:polished_blackstone_bricks" : "minecraft:polished_blackstone");
        else put(x, Math.floor(top), z, edge ? "minecraft:polished_blackstone_brick_slab" : "minecraft:polished_blackstone_slab");
        const floorTop = Math.ceil(top);
        // walls on the sides, a lantern every 5 blocks; open air over the path
        if (edge) {
          put(x, floorTop, z, "minecraft:polished_blackstone_wall");
          if (d % 5 === 2) put(x, floorTop + 1, z, "minecraft:soul_lantern");
        } else {
          for (let h = 0; h < 4; h++) put(x, floorTop + h, z, "minecraft:air");
        }
      }
    }
  });
  return B;
}

let building = false;
// "minecraft:azalea_leaves@persistent_bit=true" -> a permutation with states
const FALLBACK = { "minecraft:smooth_quartz_slab": "minecraft:polished_tuff_slab", "minecraft:short_grass": "minecraft:tallgrass", "minecraft:azalea_leaves_flowered": "minecraft:azalea_leaves", "minecraft:chiseled_quartz_block": "minecraft:quartz_block" };
function resolve(spec) {
  const [id, st] = spec.split("@");
  const states = {};
  if (st) for (const kv of st.split(",")) {
    const [k, v] = kv.split("=");
    states[k] = v === "true" ? true : v === "false" ? false : isNaN(Number(v)) ? v : Number(v);
  }
  for (const x of [id, FALLBACK[id]]) {
    if (!x) continue;
    try {
      return BlockPermutation.resolve(x, states);
    } catch {}
    try {
      return BlockPermutation.resolve(x);
    } catch {}
  }
  return null;
}
/** build at the admin's feet (centre on the ground). onDone(origin) when finished.
 *  map: the design (default: the Watcher). Bottom to top, so flowers / lanterns
 *  always have their block under them; air only where something is in the way. */
export function buildSpawn(admin, onDone, map = design(), label = "the spawn") {
  if (building) return notify(admin, "§cThe spawn is being built already");
  building = true;
  const dim = admin.dimension;
  const o = { x: Math.floor(admin.location.x), y: Math.floor(admin.location.y), z: Math.floor(admin.location.z) };
  const blocks = [...map].map(([k, id]) => {
    const [x, y, z] = k.split("|").map(Number);
    return [x, y, z, id];
  }).sort((a, b) => a[1] - b[1] || a[0] - b[0] || a[2] - b[2]);
  // keep the area loaded while building (4 chunks around: ~64 blocks)
  try {
    dim.runCommand(`tickingarea add circle ${o.x} ${o.y} ${o.z} 4 smp_spawn_build true`);
  } catch {}
  admin.sendMessage(`§d🏰 Building ${label}: §f${blocks.length.toLocaleString("en-US")}§d blocks. Stay close — it takes a few minutes, the server keeps running normally.`);
  log("ADMIN", admin.name, `started building ${label} at ${o.x} ${o.y} ${o.z}`);
  let done = 0;
  const perms = new Map();
  const perm = (id) => {
    if (!perms.has(id)) perms.set(id, resolve(id));
    return perms.get(id);
  };
  const place = (x, y, z, id) => {
    try {
      const b = dim.getBlock({ x: o.x + x, y: o.y + y, z: o.z + z });
      if (!b) return false;
      if (id === "minecraft:air") {
        if (!b.isAir) b.setType("minecraft:air");
        return true;
      }
      const p = perm(id);
      if (p) b.setPermutation(p);
      return true;
    } catch {
      return false;
    }
  };
  function* job() {
    let failed = [];
    for (const [x, y, z, id] of blocks) {
      if (!place(x, y, z, id)) failed.push([x, y, z, id]);
      if (++done % 2000 === 0) {
        try {
          if (admin.isValid) notify(admin, `§dBuilding ${label.replace(/§./g, "")}: ${Math.floor((done / blocks.length) * 100)}%`);
        } catch {}
      }
      if (done % 3 === 0) yield;
    }
    // a second try for blocks whose chunk was not loaded yet
    for (let t = 0; t < 2 && failed.length; t++) {
      for (let w = 0; w < 100; w++) yield;
      const again = failed;
      failed = [];
      for (const b of again) {
        if (!place(...b)) failed.push(b);
        yield;
      }
    }
    building = false;
    try {
      dim.runCommand("tickingarea remove smp_spawn_build");
    } catch {}
    log("ADMIN", admin.name ?? "?", `built ${label} (${blocks.length - failed.length} blocks${failed.length ? `, ${failed.length} not placed` : ""})`);
    try {
      if (admin.isValid) admin.sendMessage(`§a§l🏰 ${label} is built!${failed.length ? ` §r§7(${failed.length} blocks were in unloaded chunks — build again closer)` : ""}`);
    } catch {}
    onDone?.({ dim: dim.id, ...o });
  }
  // a moment for the area to load first
  system.runTimeout(() => system.runJob(job()), 60);
}
export const isBuilding = () => building;
