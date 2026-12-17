// =============================================================
//  Medieval village lobby, 200x200 centred on [0, 0].
//  North (-z): mountains with waterfalls and the server-portal
//  terrace. Centre: plaza with a big tree in a fountain. A river
//  runs from the mountain pool down to a lake in the south.
// =============================================================
import { M, HALF, SIZE, Y0, YTOP, hash, fbm, simplifyInterior } from "./generator.js";
import { TERRACE } from "./terrace.js";

// v3.58: the arena circle: radius 23.5 (was 19.5), the pit wall 8 high (was 4)
export const ARENA_PIT = 23.5, ARENA_WALL = 8;
export const SPAWN_POINT = { x: 0.5, y: 68, z: 4.5 };
// ---- where the SMP things go (grid coordinates; spawn.js adds the offset) ----
const rad = (a) => (a * Math.PI) / 180;
export const VILLAGE_LAYOUT = {
  spawn: { ...SPAWN_POINT, ry: 0 }, // looking south: the crates
  // v3.46: crates, roulettes and leaderboards on the PRIZE TERRACE (a second floor
  // on the south half of the square, stairs right in front of the spawn) — terrace.js
  crates: TERRACE.crates,
  tools: TERRACE.tools,
  armor: TERRACE.armor,
  boards: TERRACE.boards,
  // the spawn waystone (random teleport) on the dais, front-left of the spawn point
  waystone: { x: -3, y: 68, z: 3 },
  // the arena (south-west): the fighting circle, the gate (east side), the signs
  // v3.58: a wider circle (4 rows of the stands are gone), a higher pit wall
  arena: { x: -60, y: 64, z: 60, pit: ARENA_PIT, wall: ARENA_WALL },
  gate: { x: -24.5, y: 65, z: 60.5, ry: 90 },
  signs: [
    // v3.54: one short line, low, right over the stone (it covered the terrace)
    { x: -2.5, y: 70.2, z: 3.5, text: "§d§l🗿 Waystone §r§7· §aRTP" },
    { x: -25.5, y: 71.5, z: 60.5, text: "§c§l⚔ ARENA ⚔\n§7PvP only in the circle\n§7You keep your items\n§e/arena" },
    { x: -1.5, y: 67.8, z: 58.5, text: "§c§l⚔ ARENA\n§7this way (west)" },
  ],
};
const WL = 63; // water level of the river / lakes
const PLAT = 66; // village plateau
const TER = 72; // portal terrace

let HM, ROAD, BUSY, WATER;
const ci = (x, z) => (x + HALF) * SIZE + (z + HALF);
const inA = (x, z) => x >= -HALF && x < HALF && z >= -HALF && z < HALF;
const hm = (x, z) => HM[ci(clampX(x), clampX(z))];
const clampX = (v) => Math.max(-HALF, Math.min(HALF - 1, v));
const busy = (x, z) => !inA(x, z) || BUSY[ci(x, z)] === 1;
const mark = (x, z) => { if (inA(x, z)) BUSY[ci(x, z)] = 1; };
const pick = (list, h) => list[Math.min(list.length - 1, Math.floor(h * list.length))];
const gauss = (v, c, s) => Math.exp(-(((v - c) / s) ** 2));

// ---------- layout ----------
const RIVER = [[50, -60], [47, -32], [39, -4], [31, 22], [24, 48], [22, 70]];
const LAKES = [{ x: 50, z: -60, r: 8.5 }, { x: 22, z: 80, r: 13 }, { x: -60, z: -55, r: 6.5 }];
const FALLS = [
  { x: 50, z: -68, top: 88, w: 1 }, // into the river pool
  { x: -60, z: -62, top: 84, w: 1 }, // into the west pond
];
const GATE = { x: 0, z: -58 }; // the server portal
const ARENA = { x: -60, z: 60, y: 64, R: 32 };
const WINDMILL = { x: 70, z: -30, y: 70 };
const FARM = { x1: 48, z1: 24, x2: 84, z2: 52 };
// houses: centre, facing (0:+z 1:-x 2:-z 3:+x), width, depth, floors, ridge axis, tower
const HOUSES = [
  // around the spawn square, inside the ring road
  { x: 17, z: -17, f: 1, w: 7, d: 7, fl: 2, ridge: "z" },
  { x: -17, z: -17, f: 3, w: 7, d: 7, fl: 2, ridge: "z" },
  { x: 17, z: 17, f: 1, w: 7, d: 7, fl: 2, ridge: "x" },
  { x: -17, z: 17, f: 3, w: 7, d: 7, fl: 2, ridge: "x" },
  // the inn with its tower, north-west
  { x: -24, z: -38, f: 0, w: 11, d: 13, fl: 2, ridge: "z", tower: true },
  // west street
  { x: -54, z: -9, f: 0, w: 9, d: 9, fl: 2, ridge: "x" },
  { x: -54, z: 9, f: 2, w: 9, d: 9, fl: 2, ridge: "x" },
  { x: -70, z: -9, f: 0, w: 7, d: 9, fl: 1, ridge: "z" },
  { x: -70, z: 9, f: 2, w: 7, d: 9, fl: 1, ridge: "z" },
  { x: -86, z: -9, f: 0, w: 9, d: 9, fl: 1, ridge: "x" },
  { x: -86, z: 9, f: 2, w: 9, d: 9, fl: 1, ridge: "x" },
  // east street, across the river
  { x: 58, z: -9, f: 0, w: 9, d: 9, fl: 2, ridge: "x" },
  { x: 58, z: 9, f: 2, w: 9, d: 9, fl: 2, ridge: "x" },
  { x: 77, z: -9, f: 0, w: 7, d: 9, fl: 1, ridge: "z" },
  { x: 77, z: 9, f: 2, w: 7, d: 9, fl: 1, ridge: "z" },
  // south street, past the market
  { x: -10, z: 64, f: 3, w: 9, d: 9, fl: 2, ridge: "z" },
  { x: 10, z: 64, f: 1, w: 9, d: 9, fl: 1, ridge: "z" },
  { x: -10, z: 78, f: 3, w: 9, d: 7, fl: 1, ridge: "z" },
  { x: -10, z: 92, f: 3, w: 7, d: 7, fl: 2, ridge: "x" },
  // south-west, between the ring and the arena
  { x: -38, z: 24, f: 2, w: 9, d: 9, fl: 1, ridge: "z" },
];
const PARK = { x: 24, z: -38 }; // big tree in a fountain
const RING = 32; // ring road radius
const STALL_Z = [22, 31, 40, 49];

// distance from (x, z) to the river polyline
function riverDist(x, z) {
  let best = 1e9;
  for (let i = 0; i < RIVER.length - 1; i++) {
    const [ax, az] = RIVER[i], [bx, bz] = RIVER[i + 1];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best + fbm(x, z, 9, 5) * 0.8;
}
const inPlateau = (x, z) => Math.hypot(x, z) < 44 || (Math.abs(x) <= 40 && z >= -46 && z <= 0);
const inTerrace = (x, z) => Math.abs(x) <= 40 && z <= -47 && z >= -64;
const isMountain = (x, z) => z < -50 && !inTerrace(x, z);

// ---------- height map ----------
function heights() {
  for (let x = -HALF; x < HALF; x++)
    for (let z = -HALF; z < HALF; z++) {
      let h = 64 + fbm(x, z, 40, 1) * 1.4;
      const e = Math.max(0, (Math.max(Math.abs(x), Math.abs(z)) - 74) / 26);
      if (z > -50) h += e * e * 12 * (0.7 + 0.3 * fbm(x, z, 15, 2));
      if (z < -50) {
        const m = (-50 - z) / 50;
        const peak = Math.max(gauss(x, -45, 30), 0.9 * gauss(x, 42, 26), 0.5);
        h += Math.pow(m, 1.1) * 84 * peak + fbm(x, z, 14, 3) * 9 * m + Math.max(0, fbm(x, z, 6, 4)) * 5 * m;
      }
      if (inPlateau(x, z)) h = PLAT;
      if (inTerrace(x, z)) h = TER;
      if (Math.abs(x) <= 3 && z <= -41 && z >= -46) h = PLAT + (-40 - z); // stairs up to the portals
      const wd = Math.hypot(x - WINDMILL.x, z - WINDMILL.z);
      if (wd < 11) h = WINDMILL.y;
      if (x >= WINDMILL.x - 2 && x <= WINDMILL.x + 2 && z >= WINDMILL.z + 11 && z <= WINDMILL.z + 16) h = WINDMILL.y - (z - (WINDMILL.z + 10));
      if (Math.hypot(x - ARENA.x, z - ARENA.z) < ARENA.R + 4.5) h = ARENA.y;
      for (const f of FALLS) // rock cliff behind each waterfall
        if (Math.abs(x - f.x) <= 6 && z <= f.z) h = Math.max(h, f.top + (Math.abs(x - f.x) > 2 ? 1 + Math.floor(hash(x, 0, z, 6) * 3) : 0));
      HM[ci(x, z)] = Math.round(h);
    }
  // flat pads under the houses, market and farm
  for (const hs of HOUSES) {
    const [ex, ez] = hs.f % 2 === 0 ? [hs.w, hs.d] : [hs.d, hs.w];
    const y = HM[ci(hs.x, hs.z)];
    hs.y = y;
    for (let x = hs.x - (ex >> 1) - 3; x <= hs.x + (ex >> 1) + 3; x++)
      for (let z = hs.z - (ez >> 1) - 3; z <= hs.z + (ez >> 1) + 3; z++) if (inA(x, z)) HM[ci(x, z)] = y;
  }
  for (let x = FARM.x1 - 1; x <= FARM.x2 + 1; x++) for (let z = FARM.z1 - 1; z <= FARM.z2 + 1; z++) HM[ci(x, z)] = 64;
}

// ---------- roads ----------
function roads() {
  const set = (x, z) => { if (inA(x, z) && !WATER[ci(x, z)]) ROAD[ci(x, z)] = 1; };
  for (let z = -40; z <= -16; z++) for (let x = -1; x <= 1; x++) set(x, z); // north to the portal stairs
  for (let z = -46; z <= -41; z++) for (let x = -3; x <= 3; x++) set(x, z);
  for (let x = -HALF; x <= -16; x++) for (let z = -1; z <= 1; z++) set(x, z); // west street
  for (let x = 16; x < HALF; x++) for (let z = -1; z <= 1; z++) set(x, z); // east street
  for (let z = 16; z < HALF; z++) for (let x = -1; x <= 1; x++) set(x, z); // south street / market
  for (let x = -8; x <= 8; x++) for (let z = -53; z <= -47; z++) set(x, z); // square in front of the portal
  for (let x = ARENA.x + ARENA.R + 1; x <= -2; x++) for (let z = 58; z <= 62; z++) if (z >= 59 && z <= 61 || x > ARENA.x + ARENA.R + 4) set(x, z); // to the arena
  for (let z = -18; z <= -2; z++) for (let x = WINDMILL.x - 1; x <= WINDMILL.x + 1; x++) set(x, z); // windmill
  for (let z = 2; z <= 23; z++) for (let x = 66; x <= 68; x++) set(x, z); // to the farm
  for (let x = -RING - 2; x <= RING + 2; x++) // ring road around the centre
    for (let z = -RING - 2; z <= RING + 2; z++) {
      const r = Math.hypot(x, z);
      if (r >= RING - 1 && r <= RING + 1) set(x, z);
    }
  // footpaths from every door (and the park) to the nearest road
  const trace = (x, z, dx, dz) => {
    for (let k = 0; k < 30; k++, x += dx, z += dz) {
      if (!inA(x, z) || WATER[ci(x, z)] || ROAD[ci(x, z)] || Math.hypot(x, z) < 16) return;
      ROAD[ci(x, z)] = 2;
    }
  };
  for (const hs of HOUSES) {
    const hd = (hs.d - 1) >> 1;
    const [dx, dz] = [[0, 1], [-1, 0], [0, -1], [1, 0]][hs.f];
    trace(hs.x + dx * (hd + 1), hs.z + dz * (hd + 1), dx, dz);
  }
  trace(PARK.x, PARK.z + 8, 0, 1);
  // soften steps along the roads (never more than 1 block)
  for (let pass = 0; pass < 4; pass++)
    for (let x = -HALF; x < HALF; x++)
      for (let z = -HALF; z < HALF; z++) {
        if (!ROAD[ci(x, z)]) continue;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (!inA(x + dx, z + dz) || !ROAD[ci(x + dx, z + dz)] || WATER[ci(x + dx, z + dz)]) continue;
          const n = HM[ci(x + dx, z + dz)];
          if (HM[ci(x, z)] < n - 1) HM[ci(x, z)] = n - 1;
        }
      }
}

// ---------- water ----------
function water() {
  for (let x = -HALF; x < HALF; x++)
    for (let z = -HALF; z < HALF; z++) {
      let bed = 99;
      const rd = z >= -62 && z <= 72 ? riverDist(x, z) : 99;
      if (rd < 3.6) bed = rd < 2.2 ? WL - 3 : WL - 2;
      for (const l of LAKES) {
        const d = Math.hypot(x - l.x, z - l.z) / (l.r * (1 + 0.1 * fbm(x, z, 6, 8)));
        if (d < 1) bed = Math.min(bed, d < 0.6 ? WL - 4 : WL - 2);
      }
      if (bed === 99) continue;
      WATER[ci(x, z)] = 1;
      HM[ci(x, z)] = bed;
    }
}

// ---------- terrain ----------
function* terrain(G) {
  const d = G.d;
  for (let x = -HALF; x < HALF; x++) {
    for (let z = -HALF; z < HALF; z++) {
      const h = HM[ci(x, z)], b = G.idx(x, Y0, z);
      let nmin = h;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) nmin = Math.min(nmin, hm(x + dx, z + dz));
      const steep = h - nmin;
      const mount = isMountain(x, z) || (Math.max(Math.abs(x), Math.abs(z)) > 80 && steep >= 3);
      for (let y = Y0; y <= h; y++) {
        let m = y < h - 3 ? M.stone : M.dirt;
        if (WATER[ci(x, z)]) m = y === h ? (hash(x, y, z, 3) < 0.5 ? M.sand : M.clay) : y >= nmin ? M.stone_bricks : M.stone;
        else if (mount) {
          if (steep >= 3 || h > 112) m = y >= h - 3 ? pick([M.stone, M.andesite, M.stone, M.tuff, M.cobble], hash(x, y, z, 4)) : M.stone;
          else if (y === h) m = h > 124 ? M.snow : hash(x, 1, z, 4) < 0.15 ? M.coarse_dirt : M.grass;
          if (y === h && h > 128) m = M.snow;
        } else if (steep >= 2 && y > nmin && y < h) {
          m = pick([M.stone_bricks, M.mossy_stone_bricks, M.cracked_stone_bricks, M.stone_bricks, M.cobble, M.mossy_cobble], hash(x, y, z, 7));
        } else if (y === h) m = M.grass;
        d[b + (y - Y0)] = m;
      }
    }
    if ((x & 7) === 0) yield;
  }
}

// ---------- surfaces ----------
function roadSurface(G) {
  for (let x = -HALF; x < HALF; x++)
    for (let z = -HALF; z < HALF; z++) {
      if (!ROAD[ci(x, z)] || WATER[ci(x, z)]) continue;
      const y = HM[ci(x, z)];
      const h = hash(x, y, z, 21);
      G.set(x, y, z, h < 0.12 ? M.cobble : h < 0.18 ? M.coarse_dirt : M.grass_path);
      mark(x, z);
    }
  // stairs up to the portal terrace
  for (let z = -46; z <= -41; z++)
    for (let x = -3; x <= 3; x++) G.set(x, HM[ci(x, z)], z, Math.abs(x) === 3 ? M.stone_bricks : M.sb_stairs_n);
  for (let z = WINDMILL.z + 11; z <= WINDMILL.z + 16; z++)
    for (let x = WINDMILL.x - 2; x <= WINDMILL.x + 2; x++)
      if (HM[ci(x, z)] > 64 || z === WINDMILL.z + 11) G.set(x, HM[ci(x, z)], z, Math.abs(x - WINDMILL.x) === 2 ? M.stone_bricks : M.sb_stairs_n);
}

function lampPost(G, x, z) {
  if (!inA(x, z) || WATER[ci(x, z)]) return;
  const y = HM[ci(x, z)];
  if (G.get(x, y + 1, z) !== M.air) return;
  G.set(x, y + 1, z, M.cobble);
  G.box(x, y + 2, z, x, y + 3, z, M.spruce_fence);
  G.set(x, y + 4, z, M.lantern);
  mark(x, z);
}

function roadLamps(G) {
  for (let x = -HALF + 6; x <= -36; x += 16) { lampPost(G, x, -3); lampPost(G, x + 8, 3); }
  for (let x = 46; x < HALF - 2; x += 16) { lampPost(G, x, 3); lampPost(G, x + 8, -3); }
  for (let z = 56; z < HALF - 2; z += 14) { lampPost(G, 3, z); lampPost(G, -3, z + 7); }
  for (const z of [-24, -36]) { lampPost(G, 3, z); lampPost(G, -3, z); }
  for (let i = 0; i < 8; i++) { const a = (i * 45 + 22.5) * Math.PI / 180; lampPost(G, Math.round(Math.cos(a) * (RING + 3)), Math.round(Math.sin(a) * (RING + 3))); }
  for (const x of [-30, -18, 18, 30]) lampPost(G, x, -52);
  for (let x = -24; x <= -8; x += 8) lampPost(G, x, 57);
}

// ---------- spawn square with the respawn pavilion ----------
function plaza(G) {
  const y = PLAT;
  for (let x = -17; x <= 17; x++)
    for (let z = -17; z <= 17; z++) {
      const r = Math.hypot(x, z);
      if (r > 16.5) continue;
      mark(x, z);
      const a = Math.atan2(z, x), spoke = Math.abs(Math.sin(a * 4)) * r < 0.8;
      let m = (Math.floor(r) % 2) ? M.stone_bricks : M.polished_andesite;
      if (r > 15.5) m = M.stone_bricks;
      else if (r > 14.5) m = M.chiseled_stone_bricks;
      else if (spoke && r > 7.5) m = M.smooth_stone;
      G.set(x, y, z, m);
      // flower beds on the diagonals
      const bx = Math.abs(x) - 9.5, bz = Math.abs(z) - 9.5;
      if (z < 0 && Math.max(Math.abs(bx), Math.abs(bz)) <= 2.5 && r < 15) { // (south: the crates)
        const rim = Math.max(Math.abs(bx), Math.abs(bz)) > 1.5;
        G.set(x, y, z, rim ? M.stone_bricks : M.grass);
        G.set(x, y + 1, z, rim ? M.air : pick([M.flower_red, M.flower_yellow, M.flower_blue, M.flower_white, M.flower_allium, M.bush_flower], hash(x, 1, z, 32)));
      }
    }
  // raised round dais with steps on four sides
  for (let x = -8; x <= 8; x++)
    for (let z = -8; z <= 8; z++) {
      const r = Math.hypot(x, z);
      if (r > 7.5) continue;
      const step = (Math.abs(x) <= 1 || Math.abs(z) <= 1) && r > 6.5;
      let m = r > 6.5 ? M.stone_bricks : r > 5.5 ? M.chiseled_stone_bricks : (Math.floor(r) % 2 ? M.polished_andesite : M.smooth_stone);
      if (r <= 2.5 && r > 1.5) m = M.gold_block;
      if (step) m = Math.abs(x) <= 1 ? (z > 0 ? M.sb_stairs_n : M.sb_stairs_s) : (x > 0 ? M.sb_stairs_w : M.sb_stairs_e);
      G.set(x, y + 1, z, m);
    }
  // beacon at the centre marks the spawn from far away
  G.box(-1, y, -1, 1, y, 1, M.iron_block);
  G.set(0, y + 1, 0, M.beacon);
  // open pavilion: 8 pillars and a tall red roof with a glass skylight
  for (let i = 0; i < 8; i++) {
    const a = (i * 45 + 22.5) * Math.PI / 180, px = Math.round(Math.cos(a) * 6), pz = Math.round(Math.sin(a) * 6);
    G.set(px, y + 2, pz, M.chiseled_stone_bricks);
    G.box(px, y + 3, pz, px, y + 6, pz, M.spruce_log);
  }
  for (let x = -8; x <= 8; x++)
    for (let z = -8; z <= 8; z++) {
      const r = Math.hypot(x, z);
      if (r <= 7.5 && r > 5.5) G.set(x, y + 7, z, M.dark_oak_planks);
    }
  for (let k = 0; k <= 9; k++) {
    const rr = 8 - k * 0.85;
    for (let x = -8; x <= 8; x++)
      for (let z = -8; z <= 8; z++) {
        const r = Math.hypot(x, z);
        if (r > rr || r < rr - 1.6) continue;
        G.set(x, y + 8 + k, z, Math.abs(x) <= 0 && Math.abs(z) <= 0 ? M.orange_glass : k % 3 === 2 ? M.dark_oak_planks : M.mangrove_planks);
      }
  }
  for (let k = 0; k <= 10; k++) if (G.get(0, y + 8 + k, 0) !== M.air) G.set(0, y + 8 + k, 0, M.orange_glass);
  for (let i = 0; i < 8; i++) {
    const a = (i * 45) * Math.PI / 180;
    G.set(Math.round(Math.cos(a) * 6), y + 6, Math.round(Math.sin(a) * 6), M.lantern_hang);
  }
  // v3.58: the PRIZE ARC on the ground (south half, in front of the spawn):
  // a band of dark tiles with a gold edge, a raised pad for each crate and a
  // round pad for each roulette (the crates / wheels are placed by spawn.js)
  for (let x = -16; x <= 16; x++)
    for (let z = 0; z <= 16; z++) {
      const r = Math.hypot(x, z), a = (Math.atan2(z, x) * 180) / Math.PI;
      if (a < 2 || a > 178) continue;
      if (r >= 9.5 && r <= 12.5) G.set(x, y, z, r > 12 || r < 10 ? M.gold_block : M.polished_deepslate);
    }
  for (const c of TERRACE.crates) {
    G.box(c.x - 1, y, c.z - 1, c.x + 1, y, c.z + 1, M.chiseled_stone_bricks);
    G.set(c.x, y, c.z, M.polished_blackstone);
  }
  for (const w of [TERRACE.tools, TERRACE.armor]) {
    const wx = Math.floor(w.x), wz = Math.floor(w.z);
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const rr = Math.hypot(dx, dz);
        if (rr > 2.3) continue;
        G.set(wx + dx, y, wz + dz, rr > 1.5 ? M.gold_block : M.deepslate_tiles);
      }
  }
  // lanterns around the square
  for (let i = 0; i < 8; i++) {
    const a = (i * 45 + 22.5) * Math.PI / 180, x = Math.round(Math.cos(a) * 14), z = Math.round(Math.sin(a) * 14);
    G.set(x, y + 1, z, M.chiseled_stone_bricks);
    G.box(x, y + 2, z, x, y + 3, z, M.spruce_fence);
    G.set(x, y + 4, z, M.lantern);
  }
}

// ---------- park: the big tree in a fountain ----------
function park(G) {
  const { x: cx, z: cz } = PARK, y = PLAT;
  for (let x = cx - 9; x <= cx + 9; x++)
    for (let z = cz - 9; z <= cz + 9; z++) {
      const r = Math.hypot(x - cx, z - cz);
      if (r > 8.5) continue;
      mark(x, z);
      if (r > 6.5) G.set(x, y, z, hash(x, 0, z, 34) < 0.7 ? M.grass_path : M.cobble);
      else if (r > 5.5) { G.set(x, y + 1, z, M.stone_bricks); G.set(x, y, z, M.stone_bricks); }
      else if (r > 2.5) { G.set(x, y - 1, z, M.stone_bricks); G.set(x, y, z, M.water); if (hash(x, 2, z, 31) < 0.1) G.set(x, y + 1, z, M.lily); }
      else { G.set(x, y, z, M.grass); G.set(x, y - 1, z, M.dirt); }
    }
  bigTree(G, cx, y, cz);
}

function bigTree(G, cx, y, cz) {
  for (let dy = 1; dy <= 9; dy++)
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]])
      if (dy <= 5 || (dx === 0 && dz === 0)) G.set(cx + dx, y + dy, cz + dz, M.oak_log);
  for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) G.set(cx + dx, y + 1, cz + dz, M.oak_log);
  const tips = [];
  for (let i = 0; i < 5; i++) {
    const a = i * 72 * Math.PI / 180 + 0.4;
    for (let k = 1; k <= 4; k++) G.set(cx + Math.round(Math.cos(a) * k), y + 7 + Math.floor(k / 2), cz + Math.round(Math.sin(a) * k), M.oak_log);
    tips.push([cx + Math.round(Math.cos(a) * 5), y + 10, cz + Math.round(Math.sin(a) * 5)]);
  }
  tips.push([cx, y + 13, cz]);
  for (const [tx, ty, tz] of tips) blob(G, tx, ty, tz, 4.2, 3.2, 41);
  blob(G, cx, y + 11, cz, 6, 3.5, 42);
}

function blob(G, cx, cy, cz, rx, ry, seed) {
  const R = Math.ceil(rx);
  for (let dx = -R; dx <= R; dx++)
    for (let dz = -R; dz <= R; dz++)
      for (let dy = -Math.ceil(ry); dy <= Math.ceil(ry); dy++) {
        const e = (dx * dx + dz * dz) / (rx * rx) + (dy * dy) / (ry * ry);
        const h = hash(cx + dx, cy + dy, cz + dz, seed);
        if (e > 1 - (h - 0.5) * 0.3) continue;
        if (G.get(cx + dx, cy + dy, cz + dz) !== M.air) continue;
        G.set(cx + dx, cy + dy, cz + dz, h < 0.75 ? M.leaves_oak : M.leaves_dark);
      }
}

// ---------- houses ----------
// local frame: x = width, z = depth, front door at +z
function frame(cx, cz, f) {
  const T = [(lx, lz) => [lx, lz], (lx, lz) => [-lz, lx], (lx, lz) => [-lx, -lz], (lx, lz) => [lz, -lx]][f];
  const dirMat = (base, ldx, ldz) => {
    const [wx, wz] = T(ldx, ldz);
    return M[base + (wz < 0 ? "_n" : wz > 0 ? "_s" : wx > 0 ? "_e" : "_w")];
  };
  return {
    p: (G, lx, y, lz, m) => { const [wx, wz] = T(lx, lz); G.set(cx + wx, y, cz + wz, m); },
    g: (G, lx, y, lz) => { const [wx, wz] = T(lx, lz); return G.get(cx + wx, y, cz + wz); },
    dir: dirMat,
  };
}

function house(G, hs) {
  const { x: cx, z: cz, f, w, d, fl, ridge } = hs, y0 = hs.y;
  const F = frame(cx, cz, f), P = (lx, y, lz, m) => F.p(G, lx, y, lz, m);
  const hw = (w - 1) >> 1, hd = (d - 1) >> 1;
  const [ex, ez] = f % 2 === 0 ? [hw, hd] : [hd, hw];
  for (let x = cx - ex - 2; x <= cx + ex + 2; x++) for (let z = cz - ez - 2; z <= cz + ez + 2; z++) mark(x, z);
  const sh = (lx, y, lz) => hash(cx * 7 + lx, y, cz * 7 + lz, 51);
  // ground floor
  const stone = (lx, y, lz) => pick([M.cobble, M.stone_bricks, M.cobble, M.mossy_cobble, M.andesite], sh(lx, y, lz));
  for (let lx = -hw; lx <= hw; lx++)
    for (let lz = -hd; lz <= hd; lz++) {
      P(lx, y0, lz, M.spruce_planks);
      const wall = Math.abs(lx) === hw || Math.abs(lz) === hd;
      for (let y = y0 + 1; y <= y0 + 4; y++) {
        if (!wall) { P(lx, y, lz, M.air); continue; }
        const corner = Math.abs(lx) === hw && Math.abs(lz) === hd;
        if (fl === 2) P(lx, y, lz, corner ? M.stone_bricks : stone(lx, y, lz));
        else P(lx, y, lz, corner ? M.spruce_log : y === y0 + 1 ? stone(lx, y, lz) : (Math.abs(lx) === hw ? lz : lx) % 3 === 0 ? M.spruce_log : M.white_concrete);
      }
    }
  let top = y0 + 4, ow = hw, od = hd;
  if (fl === 2) {
    // jettied upper floor, white plaster with timber frame
    ow = hw + 1; od = hd + 1;
    for (let lx = -ow; lx <= ow; lx++)
      for (let lz = -od; lz <= od; lz++) {
        const wall = Math.abs(lx) === ow || Math.abs(lz) === od;
        P(lx, y0 + 5, lz, wall ? M.dark_oak_planks : M.spruce_planks);
        for (let y = y0 + 6; y <= y0 + 9; y++) {
          if (!wall) { P(lx, y, lz, M.air); continue; }
          const corner = Math.abs(lx) === ow && Math.abs(lz) === od;
          const post = corner || (Math.abs(lx) === ow ? lz : lx) % 3 === 0;
          P(lx, y, lz, post ? M.spruce_log : y === y0 + 9 ? M.dark_oak_planks : M.white_concrete);
        }
      }
    top = y0 + 9;
    for (let lx = -ow; lx <= ow; lx++) for (const lz of [-od, od]) if (lx % 3 && Math.abs(lx) < ow) P(lx, y0 + 7, lz, M.glass_pane);
    for (let lz = -od; lz <= od; lz++) for (const lx of [-ow, ow]) if (lz % 3 && Math.abs(lz) < od) P(lx, y0 + 7, lz, M.glass_pane);
    P(0, y0 + 4, hd + 1, M.lantern_hang);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) P(sx * (hw + 1), y0 + 4, sz * (hd + 1), M.lantern_hang);
  }
  // ground-floor windows and door
  for (let lx = -hw + 1; lx < hw; lx++) for (const lz of [-hd, hd]) if (Math.abs(lx) >= 2 && lx % 2 === 0) P(lx, y0 + 2, lz, M.glass_pane);
  for (let lz = -hd + 1; lz < hd; lz++) for (const lx of [-hw, hw]) if (lz % 2 === 0) P(lx, y0 + 2, lz, M.glass_pane);
  P(0, y0 + 1, hd, M.air); P(0, y0 + 2, hd, M.air);
  P(0, y0, hd + 1, M.cobble);
  // steep roof (ridge along local x or z)
  const alongX = ridge === "x";
  const La = alongX ? ow : od, Ca = alongX ? od : ow;
  for (let k = 0; k <= Ca + 1; k++) {
    const c = Ca + 1 - k, y = top + k;
    for (let a = -La - 1; a <= La + 1; a++)
      for (const sgn of c === 0 ? [1] : [1, -1]) {
        const [lx, lz] = alongX ? [a, sgn * c] : [sgn * c, a];
        let m;
        if (c === 0) m = M.mangrove_planks;
        else m = alongX ? F.dir("roof", 0, -sgn) : F.dir("roof", -sgn, 0);
        P(lx, y, lz, m);
        if (c > 0 && k > 0) { // plank underlay so the roof looks solid from the side
          const [ux, uz] = alongX ? [a, sgn * (c + 1)] : [sgn * (c + 1), a];
          if (Math.abs(a) <= La + 1 && F.g(G, ux, y - 1, uz) !== M.air) P(ux, y - 1, uz, M.mangrove_planks);
        }
      }
    // gable walls
    if (k >= 1)
      for (const a of [-La, La])
        for (let cc = -c + 1; cc <= c - 1; cc++) {
          const [lx, lz] = alongX ? [a, cc] : [cc, a];
          P(lx, y, lz, cc === 0 ? M.spruce_log : k === 2 && Math.abs(cc) === 1 && c > 2 ? M.glass_pane : M.white_concrete);
        }
  }
  // chimney with smoke
  const chx = alongX ? ow - 2 : ow - 1, chz = alongX ? -od + 1 : -od + 2;
  for (let y = y0 + 1; y <= top + Ca + 2; y++) P(chx, y, chz, M.cobble);
  P(chx, top + Ca + 3, chz, M.campfire);
  // props by the door
  P(2, y0 + 1, hd + 1, sh(1, 1, 1) < 0.5 ? M.barrel : M.hay_block);
  if (fl === 1) { P(-2, y0 + 1, hd + 1, M.spruce_fence); P(-2, y0 + 2, hd + 1, M.lantern); }
  furnish(G, F, hs, { hw, hd, ow, od, y0, fl, chx, chz });
  garden(G, F, hs, hw, hd, y0);
  backyard(G, F, hs, hw, hd, y0);
  if (hs.tower) tower(G, F, -ow - 2, -od + 2, y0);
}

// ---------- furniture inside the houses ----------
function furnish(G, F, hs, o) {
  const { y0, fl } = o;
  const P = (lx, y, lz, m) => F.p(G, lx, y, lz, m);
  const g = (lx, y, lz) => F.g(G, lx, y, lz);
  const S = (lx, y, lz, m) => { if (g(lx, y, lz) === M.air) P(lx, y, lz, m); };
  const h = (a, b, c) => hash(hs.x * 13 + a, b, hs.z * 13 + c, 77);
  const big = o.hw >= 5;

  // one room: interior half sizes A x B, floor at fy, ceiling block at cy
  const room = (A, B, fy, cy, upper) => {
    // wooden floor with a darker border
    for (let X = -A; X <= A; X++)
      for (let Z = -B; Z <= B; Z++)
        if (g(X, fy, Z) !== M.ladder_n && g(X, fy, Z) !== M.ladder_s && g(X, fy, Z) !== M.ladder_e && g(X, fy, Z) !== M.ladder_w)
          P(X, fy, Z, Math.abs(X) === A || Math.abs(Z) === B ? M.dark_oak_planks : (X + Z) % 4 === 0 ? M.oak_planks : M.spruce_planks);
    const y = fy + 1;
    const free = (X, Z) => g(X, y, Z) === M.air && g(X, y + 1, Z) === M.air;
    const planter = (X, Z) => { if (!free(X, Z)) return; P(X, y, Z, M.moss); P(X, y + 1, Z, h(X, 1, Z) < 0.5 ? M.bush_flower : M.bush); };
    // back wall: shelves, kitchen or library
    for (let X = -A; X <= A; X++) {
      const Z = -B;
      if (!free(X, Z)) continue;
      const k = X + A;
      if (!upper && k === 0) P(X, y, Z, F.dir("furnace", 0, 1));
      else if (!upper && k === 1) P(X, y, Z, M.crafting_table);
      else if (!upper && k === 2 && A >= 2) { P(X, y, Z, M.barrel); P(X, y + 1, Z, M.lantern); continue; }
      else P(X, y, Z, M.bookshelf);
      if (g(X, y + 1, Z - 1) !== M.glass_pane) S(X, y + 1, Z, M.bookshelf);
    }
    // left wall: bookshelves with a planter in the middle
    for (let Z = -B + 1; Z <= B - 1; Z++) {
      if (!free(-A, Z)) continue;
      if (Z === 0) { planter(-A, Z); continue; }
      P(-A, y, Z, upper ? M.bookshelf : h(1, 2, Z) < 0.5 ? M.barrel : M.chest);
      if (g(-A - 1, y + 1, Z) !== M.glass_pane) S(-A, y + 1, Z, M.bookshelf);
    }
    // right wall: storage
    for (let Z = -B + 1; Z <= B - 1; Z++) {
      if (!free(A, Z)) continue;
      if (Z === B - 1) { planter(A, Z); continue; }
      P(A, y, Z, upper ? (Z % 2 ? M.bookshelf : M.cartography_table) : Z % 2 ? M.barrel : M.composter);
      if (upper && Z % 2 === 0) S(A, y + 1, Z, M.lantern);
    }
    // front corners: planters
    planter(-A, B); planter(A, B);
    // table(s) with chairs
    const tables = big ? [[-2, -1], [-2, 1], [2, -1], [2, 1]] : [[0, upper ? -1 : 0]];
    for (const [tx, tz] of tables) {
      if (!free(tx, tz)) continue;
      if (upper && !big && A >= 2) { P(tx, y, tz, M.enchanting_table); }
      else { P(tx, y, tz, M.spruce_fence); P(tx, y + 1, tz, M.pressure_plate); }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, -1]])
        if (Math.abs(tx + dx) < A && Math.abs(tz + dz) < B && free(tx + dx, tz + dz) && !(tx + dx === 0 && tz + dz > 0))
          P(tx + dx, y, tz + dz, F.dir("ws", dx, dz));
    }
    if (upper && A >= 3) { P(0, y, -B + 1, M.brewing_stand); }
    // rug
    const RA = Math.max(1, A - 2), RB = Math.max(1, B - 2);
    for (let X = -RA; X <= RA; X++)
      for (let Z = -RB; Z <= RB; Z++) {
        const edge = Math.abs(X) === RA || Math.abs(Z) === RB;
        if (free(X, Z)) S(X, y, Z, edge ? M.brown_carpet : M.red_carpet);
      }
    // lights and hanging leaves
    for (let X = -A; X <= A; X++) if (g(X, cy, 0) === M.air) P(X, cy, 0, M.dark_oak_planks);
    P(0, cy - 1, 0, M.lantern_hang);
    for (const [X, Z] of [[-A, -B], [A, -B], [-A, B], [A, B]]) if (g(X, cy, Z) === M.air) P(X, cy, Z, h(X, 3, Z) < 0.5 ? M.leaves_flower : M.leaves_azalea);
  };

  // ladder between the floors
  let lx = 0;
  if (fl === 2) {
    const A = o.hw - 1, B = o.hd - 1;
    lx = o.chx === A || o.chx === A + 1 ? -A : A;
    for (let y = y0 + 1; y <= y0 + 5; y++) P(lx, y, -B, F.dir("ladder", 0, 1));
  }
  room(o.hw - 1, o.hd - 1, y0, y0 + 4, false);
  if (fl === 2) {
    // keep the space around the ladder open upstairs
    room(o.ow - 1, o.od - 1, y0 + 5, y0 + 9, true);
    const B = o.hd - 1;
    for (const [dx, dz] of [[0, 0], [0, 1], [Math.sign(-lx), 0]]) { P(lx + dx, y0 + 6, -B + dz, M.air); P(lx + dx, y0 + 7, -B + dz, M.air); }
    P(lx, y0 + 5, -B, F.dir("ladder", 0, 1));
  }
}

// ---------- backyards: firewood, barrels and a small vegetable patch ----------
function backyard(G, F, hs, hw, hd, y0) {
  const P = (lx, y, lz, m) => F.p(G, lx, y, lz, m);
  const g = (lx, y, lz) => F.g(G, lx, y, lz);
  const ok = (X, Z) => g(X, y0, Z) === M.grass && g(X, y0 + 1, Z) === M.air && g(X, y0 + 2, Z) === M.air;
  const Zb = -hd - 2;
  // firewood pile and storage against the back wall
  if (ok(-hw, Zb) && ok(-hw + 1, Zb)) { P(-hw, y0 + 1, Zb, M.oak_log); P(-hw + 1, y0 + 1, Zb, M.oak_log); P(-hw, y0 + 2, Zb, M.oak_log); }
  if (ok(hw, Zb)) { P(hw, y0 + 1, Zb, M.barrel); if (ok(hw - 1, Zb)) P(hw - 1, y0 + 1, Zb, M.composter); }
  // vegetable patch: 3 x 2 with water in the middle
  const cells = [];
  for (let X = -1; X <= 1; X++) for (const Z of [Zb - 1, Zb - 2]) cells.push([X, Z]);
  if (!cells.every(([X, Z]) => ok(X, Z) && ok(X, Z - 1))) return;
  for (const [X, Z] of cells) {
    if (X === 0 && Z === Zb - 1) { P(X, y0, Z, M.water); continue; }
    P(X, y0, Z, M.farmland);
    P(X, y0 + 1, Z, hash(hs.x + X, 2, hs.z + Z, 79) < 0.25 ? M.pumpkin : M.wheat);
  }
  for (let X = -2; X <= 2; X++) for (const Z of [Zb - 3]) if (ok(X, Z)) P(X, y0 + 1, Z, M.spruce_fence);
  for (const X of [-2, 2]) for (const Z of [Zb - 1, Zb - 2]) if (ok(X, Z)) P(X, y0 + 1, Z, M.spruce_fence);
}

// ---------- little front gardens ----------
function garden(G, F, hs, hw, hd, y0) {
  const P = (lx, y, lz, m) => F.p(G, lx, y, lz, m);
  const g = (lx, y, lz) => F.g(G, lx, y, lz);
  const flowers = [M.flower_red, M.flower_yellow, M.flower_blue, M.flower_white, M.flower_allium, M.flower_bluet, M.bush_flower, M.fern];
  for (let X = -hw - 1; X <= hw + 1; X++)
    for (const Z of [hd + 1, -hd - 1]) {
      if (Math.abs(X) <= 2 && Z > 0) continue;
      if (g(X, y0, Z) !== M.grass || g(X, y0 + 1, Z) !== M.air) continue;
      const k = hash(hs.x * 5 + X, 0, hs.z * 5 + Z, 78);
      P(X, y0 + 1, Z, Math.abs(X) === hw + 1 ? M.leaves_oak : k < 0.75 ? flowers[Math.floor(k * 10) % flowers.length] : M.air);
    }
  for (let Z = -hd; Z <= hd; Z++)
    for (const X of [-hw - 1, hw + 1]) {
      if (g(X, y0, Z) !== M.grass || g(X, y0 + 1, Z) !== M.air) continue;
      const k = hash(hs.x * 5 + X, 1, hs.z * 5 + Z, 78);
      if (k < 0.12) { P(X, y0 + 1, Z, M.leaves_oak); P(X, y0 + 2, Z, M.leaves_oak); if (k < 0.06) P(X, y0 + 3, Z, M.leaves_azalea); }
      else if (k < 0.5) P(X, y0 + 1, Z, flowers[Math.floor(k * 20) % flowers.length]);
    }
}

function tower(G, F, tx, tz, y0) {
  const P = (lx, y, lz, m) => F.p(G, lx, y, lz, m);
  const H = 17;
  for (let dx = -2; dx <= 2; dx++)
    for (let dz = -2; dz <= 2; dz++) {
      const wall = Math.abs(dx) === 2 || Math.abs(dz) === 2, corner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
      for (let y = y0; y <= y0 + H; y++) {
        let m = M.air;
        if (y === y0) m = M.stone_bricks;
        else if (wall) m = y <= y0 + 9 ? (corner ? M.stone_bricks : pick([M.cobble, M.stone_bricks, M.mossy_cobble], hash(tx + dx, y, tz + dz, 9))) : corner || y === y0 + H ? M.spruce_log : M.white_concrete;
        if (wall && !corner && (dx === 0 || dz === 0) && (y === y0 + 7 || y === y0 + 13)) m = M.glass_pane;
        P(tx + dx, y, tz + dz, m);
      }
    }
  // tall pointed roof
  for (let k = 0; k <= 7; k++) {
    const r = 3 - Math.floor(k / 2);
    if (r < 0) break;
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++) {
        const edge = Math.max(Math.abs(dx), Math.abs(dz)) === r;
        if (!edge && k % 2 === 0) continue;
        let m = M.mangrove_planks;
        if (edge && k % 2 === 0 && Math.abs(dx) !== Math.abs(dz)) m = Math.abs(dx) === r ? F.dir("roof", -Math.sign(dx), 0) : F.dir("roof", 0, -Math.sign(dz));
        P(tx + dx, y0 + H + 1 + k, tz + dz, m);
      }
  }
  P(tx, y0 + H + 8, tz, M.spruce_fence);
  P(tx, y0 + H + 9, tz, M.spruce_fence);
}

// ---------- market street ----------
function market(G) {
  const colors = [M.red_wool, M.yellow_wool, M.blue_wool, M.lime_wool, M.orange_wool, M.purple_wool, M.red_wool, M.yellow_wool];
  let n = 0;
  for (const z of STALL_Z)
    for (const side of [-1, 1]) {
      const cx = side * 7, y = HM[ci(cx, z)], col = colors[n++ % colors.length];
      for (let x = cx - 3; x <= cx + 3; x++) for (let zz = z - 3; zz <= z + 3; zz++) mark(x, zz);
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) G.set(cx + dx, y, z + dz, M.spruce_planks);
      for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) G.box(cx + dx, y + 1, z + dz, cx + dx, y + 3, z + dz, M.spruce_fence);
      // striped canopy sloping toward the street
      for (let dx = -3; dx <= 3; dx++)
        for (let dz = -3; dz <= 3; dz++) {
          const out = -side * dx; // distance toward the street
          G.set(cx + dx, y + 4 + (out < 0 ? 1 : 0), z + dz, (dz & 1) ? col : M.white_wool);
        }
      // counter facing the street
      const fx = cx - side * 2;
      for (let dz = -1; dz <= 1; dz++) G.set(fx, y + 1, z + dz, dz === 0 ? M.barrel : M.spruce_planks);
      const goods = [M.pumpkin, M.melon, M.hay_block, M.barrel];
      G.set(cx + side, y + 1, z - 1, goods[n % 4]);
      G.set(cx + side, y + 1, z + 1, goods[(n + 1) % 4]);
      G.set(cx + side * 2, y + 1, z, M.barrel);
      G.set(cx + side * 2, y + 2, z, M.lantern);
    }
  // well at the end of the street
  const wz = 55, wy = HM[ci(9, wz)];
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    const edge = Math.max(Math.abs(dx), Math.abs(dz)) === 2;
    G.set(9 + dx, wy + 1, wz + dz, edge ? M.cobble : M.water);
    G.set(9 + dx, wy, wz + dz, edge ? M.cobble : M.water);
    mark(9 + dx, wz + dz);
  }
  for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) G.box(9 + dx, wy + 2, wz + dz, 9 + dx, wy + 3, wz + dz, M.spruce_fence);
  for (let dx = -2; dx <= 2; dx++) for (let k = 0; k <= 1; k++) { G.set(9 + dx, wy + 4 + k, wz - 1 + k, k ? M.mangrove_planks : M.roof_n); G.set(9 + dx, wy + 4, wz + 1, M.roof_s); }
}

// ---------- the server portal: a grand gatehouse on the terrace ----------
function pointedRoof(G, cx, y, cz, r0) {
  for (let k = 0; k <= 2 * r0 + 1; k++) {
    const r = r0 - Math.floor(k / 2);
    if (r < 0) break;
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++) {
        const edge = Math.max(Math.abs(dx), Math.abs(dz)) === r;
        if (!edge && k % 2 === 0 && r > 0) continue;
        let m = M.mangrove_planks;
        if (edge && k % 2 === 0 && Math.abs(dx) !== Math.abs(dz))
          m = Math.abs(dx) === r ? (dx > 0 ? M.roof_w : M.roof_e) : (dz > 0 ? M.roof_n : M.roof_s);
        G.set(cx + dx, y + k, cz + dz, m);
      }
  }
  const top = y + 2 * r0 + 2;
  G.box(cx, top, cz, cx, top + 1, cz, M.spruce_fence);
  G.set(cx, top + 2, cz, M.gold_block);
}

function gateTower(G, cx, y, cz) {
  const H = 15;
  for (let dx = -2; dx <= 2; dx++)
    for (let dz = -2; dz <= 2; dz++) {
      const wall = Math.abs(dx) === 2 || Math.abs(dz) === 2, corner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
      for (let yy = y + 1; yy <= y + H; yy++) {
        let m = wall ? (corner ? M.stone_bricks : pick([M.stone_bricks, M.stone_bricks, M.mossy_stone_bricks, M.cracked_stone_bricks, M.cobble], hash(cx + dx, yy, cz + dz, 63))) : M.air;
        if (wall && yy >= y + 11) m = corner || yy === y + H ? M.spruce_log : M.white_concrete;
        if (wall && !corner && (dx === 0 || dz === 0) && (yy === y + 6 || yy === y + 7 || yy === y + 13)) m = M.glass_pane;
        G.set(cx + dx, yy, cz + dz, m);
      }
      G.set(cx + dx, y + 11, cz + dz, wall ? M.dark_oak_planks : M.spruce_planks);
    }
  // jettied overhang under the roof
  for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) if (Math.max(Math.abs(dx), Math.abs(dz)) === 3) G.set(cx + dx, y + 11, cz + dz, M.dark_oak_planks);
  pointedRoof(G, cx, y + H + 1, cz, 3);
  G.set(cx, y + 10, cz + 3, M.lantern_hang);
}

function portalGate(G) {
  const { x: cx, z } = GATE, y = TER;
  for (let x = cx - 16; x <= cx + 16; x++) for (let zz = z - 5; zz <= z + 6; zz++) mark(x, zz);
  // raised stone dais with steps
  for (let x = cx - 12; x <= cx + 12; x++)
    for (let zz = z - 4; zz <= z + 4; zz++) G.set(x, y, zz, (x + zz) % 2 ? M.polished_andesite : M.stone_bricks);
  for (let x = cx - 7; x <= cx + 7; x++) {
    for (let zz = z - 3; zz <= z + 2; zz++) G.set(x, y + 1, zz, Math.abs(x - cx) <= 3 ? M.chiseled_stone_bricks : M.stone_bricks);
    G.set(x, y + 1, z + 3, M.sb_stairs_n);
  }
  // great arch between two towers
  const hw = 6, ir = 3, ih = 8, base = y + 1;
  for (let dx = -hw; dx <= hw; dx++)
    for (let dy = 1; dy <= ih + hw + 1; dy++) {
      const ad = Math.abs(dx);
      const inside = ad <= ir && (dy <= ih || Math.hypot(ad, dy - ih) <= ir + 0.4);
      const rim = !inside && (ad <= ir + 1 && (dy <= ih || Math.hypot(ad, dy - ih) <= ir + 1.4));
      const shell = dy <= ih + 1 ? true : Math.hypot(ad, dy - ih) <= hw + 0.4;
      if (!shell) continue;
      for (let t = -1; t <= 1; t++) {
        let m = pick([M.stone_bricks, M.stone_bricks, M.mossy_stone_bricks, M.cracked_stone_bricks], hash(dx, dy, t, 64));
        if (rim) m = t === 0 ? M.pearl_froglight : M.chiseled_stone_bricks;
        if (inside) m = t === 0 ? M.purple_glass : M.air;
        if (!inside && !rim && dx === 0 && dy > ih) m = M.gold_block;
        G.set(cx + dx, base + dy, z + t, m);
      }
    }
  // roof over the arch
  const ry = base + ih + hw + 1;
  for (let k = 0; k <= 3; k++)
    for (let dx = -hw - 1 + k; dx <= hw + 1 - k; dx++) {
      for (let t = -2 + k; t <= 2 - k; t++) G.set(cx + dx, ry + k, z + t, Math.abs(t) === 2 - k && k < 3 ? (t < 0 ? M.roof_s : M.roof_n) : M.mangrove_planks);
    }
  G.set(cx, ry + 4, z, M.spruce_fence);
  G.set(cx, ry + 5, z, M.lantern);
  gateTower(G, cx - 9, base, z);
  gateTower(G, cx + 9, base, z);
  // banners on the towers
  for (const sx of [-9, 9])
    for (let k = 0; k < 5; k++) G.set(cx + sx, base + 9 - k, z + 3, k === 4 ? M.yellow_wool : k % 2 ? M.purple_wool : M.red_wool);
  // fire bowls and lanterns
  for (const sx of [-5, 5]) {
    G.set(cx + sx, y + 2, z + 4, M.chiseled_stone_bricks);
    G.set(cx + sx, y + 3, z + 4, M.campfire);
  }
  for (const sx of [-12, 12]) { G.box(cx + sx, y + 1, z + 4, cx + sx, y + 3, z + 4, M.spruce_fence); G.set(cx + sx, y + 4, z + 4, M.lantern); }
  // gardens on the rest of the terrace
  for (const sx of [-1, 1])
    for (let x = 18; x <= 38; x++)
      for (let zz = -62; zz <= -54; zz++) {
        const X = sx * x;
        if ((x === 18 || x === 38 || zz === -62 || zz === -54) && (x + zz) % 4) { G.set(X, y + 1, zz, M.leaves_oak); mark(X, zz); }
      }
  for (const sx of [-28, 28]) { oak(G, sx, y, -58, 1, sx, false); mark(sx, -58); }
  for (const sx of [-1, 1]) for (let x = 20; x <= 36; x += 4) { G.set(sx * x, y + 1, -56, M.spruce_planks); G.set(sx * x, y + 1, -60, M.spruce_planks); }
}

// ---------- arena ----------
export const PIT_MID = 5.5; // the arena middle (kept), grass outside it
function arena(G) {
  const { x: cx, z: cz, y, R } = ARENA;
  // v3.58: 4 rows of the stands are gone, the circle is that much wider.
  // The pit wall is 8 high (a real colosseum), the 4 rows left climb from
  // its top (y+9) to the walkway (y+13).
  const PIT = ARENA_PIT, STAND = 28.5, WALL = 29.5, PW = ARENA_WALL;
  const stone = (x, yy, z) => pick([M.stone_bricks, M.stone_bricks, M.mossy_stone_bricks, M.cracked_stone_bricks], hash(x, yy, z, 67));
  for (let x = cx - R - 5; x <= cx + R + 5; x++) for (let z = cz - R - 5; z <= cz + R + 5; z++) if (Math.hypot(x - cx, z - cz) <= R + 4) mark(x, z);
  for (let x = cx - R - 1; x <= cx + R + 1; x++)
    for (let z = cz - R - 1; z <= cz + R + 1; z++) {
      const r = Math.hypot(x - cx, z - cz);
      if (r > R + 0.5) continue;
      const h = hash(x, 0, z, 65);
      if (r <= PIT) { // fighting pit
        // grass everywhere, only the middle (gold + ring) stays; a stone ring along the wall
        let m = r > PIT_MID ? M.grass : r < 1.5 ? M.gold_block : r < 3.5 ? M.chiseled_stone_bricks : r > 4.5 ? M.stone_bricks : h < 0.6 ? M.sand : M.coarse_dirt;
        if (r > PIT - 1) m = M.stone_bricks;
        G.set(x, y, z, m);
        G.set(x, y - 1, z, M.stone);
        for (let yy = y + 1; yy <= y + PW + 4; yy++) G.set(x, yy, z, M.air);
      } else if (r <= PIT + 1) { // the high pit wall: fighters can't climb out
        for (let yy = y; yy <= y + PW; yy++) G.set(x, yy, z, yy === y + PW ? M.chiseled_stone_bricks : yy === y + 4 ? M.polished_andesite : stone(x, yy, z));
        G.set(x, y + PW + 1, z, M.spruce_fence);
      } else if (r <= STAND) { // 4 rows for the spectators
        const t = Math.floor(r - (PIT + 1));
        const top = y + PW + 1 + t;
        for (let yy = y; yy < top; yy++) G.set(x, yy, z, M.stone_bricks);
        G.set(x, top, z, t % 2 ? M.spruce_planks : M.stone_bricks);
        for (let yy = top + 1; yy <= y + 16; yy++) G.set(x, yy, z, M.air);
      } else if (r <= WALL) { // walkway on top
        for (let yy = y; yy <= y + 13; yy++) G.set(x, yy, z, M.stone_bricks);
        G.set(x, y + 13, z, M.polished_andesite);
      } else { // outer wall with two rows of arches and battlements
        const a = Math.atan2(z - cz, x - cx), u = ((a + Math.PI) * R / 5) % 1;
        for (let yy = y; yy <= y + 16; yy++) {
          let m = stone(x, yy, z);
          const outer = r > R - 0.5;
          if (outer && u > 0.25 && u < 0.75 && ((yy >= y + 2 && yy <= y + 5) || (yy >= y + 9 && yy <= y + 11))) m = M.air;
          if (outer && (yy === y + 7 || yy === y + 13)) m = M.chiseled_stone_bricks;
          G.set(x, yy, z, m);
        }
        if (r > R - 0.5 && Math.floor((a + Math.PI) * R / 2) % 2 === 0) G.set(x, y + 17, z, stone(x, 99, z));
      }
    }
  // lanterns on the pit wall (a ring of light over the fight) and on the walkway
  for (let i = 0; i < 32; i++) {
    const a = i * 11.25 * Math.PI / 180;
    G.set(cx + Math.round(Math.cos(a) * (PIT + 0.5)), y + PW + 1, cz + Math.round(Math.sin(a) * (PIT + 0.5)), i % 2 ? M.spruce_fence : M.lantern);
  }
  for (let i = 0; i < 24; i++) {
    const a = i * 15 * Math.PI / 180;
    G.set(cx + Math.round(Math.cos(a) * WALL), y + 14, cz + Math.round(Math.sin(a) * WALL), M.lantern);
  }
  // fighters' tunnels: east (open) and west (barred)
  for (let x = cx - R - 1; x <= cx + R + 1; x++)
    for (let z = cz - 2; z <= cz + 2; z++) {
      const d = Math.abs(x - cx);
      if (d < PIT || d > R + 0.5) continue;
      for (let yy = y + 1; yy <= y + 5; yy++) G.set(x, yy, z, Math.abs(z - cz) === 2 && yy <= y + 4 ? M.stone_bricks : yy === y + 5 && Math.abs(z - cz) >= 1 ? M.stone_bricks : M.air);
      G.set(x, y, z, M.cobble);
      if (d < PIT + 1.5 && x < cx) for (let yy = y + 1; yy <= y + 4; yy++) G.set(x, yy, z, Math.abs(z - cz) < 2 ? M.iron_bars : M.stone_bricks);
    }
  // gold frames over both gates
  for (const sx of [-1, 1]) for (let z = cz - 2; z <= cz + 2; z++) G.set(cx + sx * Math.ceil(PIT), y + 6, z, M.gold_block);
  // spectator staircases (north and south): from outside up to the front row (y+9)
  for (const sg of [-1, 1]) {
    for (let d = R + 1; d >= Math.ceil(PIT + 1.5); d--) {
      const z = cz + sg * d, f = y + 1 + (R - d);
      for (let x = cx - 1; x <= cx + 1; x++) {
        if (d === R + 1) { G.set(x, y, z, M.cobble); continue; }
        G.set(x, f, z, sg < 0 ? M.sb_stairs_s : M.sb_stairs_n);
        for (let yy = f + 1; yy <= f + 3; yy++) G.set(x, yy, z, M.air);
        G.set(x, f - 1, z, M.stone_bricks);
      }
      if (d === R + 1) for (const sx of [-2, 2]) { G.box(cx + sx, y + 1, z, cx + sx, y + 2, z, M.spruce_fence); G.set(cx + sx, y + 3, z, M.lantern); }
    }
  }
  // royal box on the west stands, over the barred gate
  for (let d = Math.ceil(PIT + 1.5); d <= 28; d++)
    for (let z = cz - 4; z <= cz + 4; z++) {
      const x = cx - d, edge = Math.abs(z - cz) === 4;
      const top = y + PW + 1 + Math.floor(d - (PIT + 1));
      G.set(x, top, z, edge ? M.stone_bricks : M.red_wool);
      if (edge && (d === Math.ceil(PIT + 1.5) || d === 28)) G.box(x, top + 1, z, x, y + 17, z, M.spruce_log);
      G.set(x, y + 18, z, (d + z) % 2 ? M.red_wool : M.yellow_wool);
    }
  for (let z = cz - 4; z <= cz + 4; z++) G.set(cx - Math.ceil(PIT), y + PW, z, M.gold_block);
  // obstacles in the pit: 4 pillars to hide behind + 4 low walls
  for (const [dx, dz] of [[11, 11], [-12, 11], [11, -12], [-12, -12]]) {
    G.box(cx + dx, y + 1, cz + dz, cx + dx + 1, y + 3, cz + dz + 1, M.mossy_stone_bricks);
    G.box(cx + dx, y + 4, cz + dz, cx + dx + 1, y + 4, cz + dz + 1, M.chiseled_stone_bricks);
  }
  for (const [dx, dz, ax] of [[0, 15, 1], [0, -15, 1], [15, 0, 0], [-15, 0, 0]]) {
    if (!ax) continue; // (east / west: the gates' way stays free)
    G.box(cx + dx - 2, y + 1, cz + dz, cx + dx + 2, y + 1, cz + dz, M.stone_bricks);
    G.box(cx + dx - 2, y + 2, cz + dz, cx + dx + 2, y + 2, cz + dz, M.spruce_fence);
  }
  // four big towers with pointed roofs and banners
  for (const a of [45, 135, 225, 315]) {
    const ar = a * Math.PI / 180, tx = cx + Math.round(Math.cos(ar) * (R - 1)), tz = cz + Math.round(Math.sin(ar) * (R - 1));
    for (let dx = -3; dx <= 3; dx++)
      for (let dz = -3; dz <= 3; dz++)
        for (let yy = y; yy <= y + 22; yy++) {
          const wall = Math.abs(dx) === 3 || Math.abs(dz) === 3;
          let m = wall ? stone(tx + dx, yy, tz + dz) : yy === y ? M.stone_bricks : M.air;
          if (wall && (dx === 0 || dz === 0) && (yy - y) % 6 === 4) m = M.glass_pane;
          if (wall && yy === y + 22) m = M.chiseled_stone_bricks;
          G.set(tx + dx, yy, tz + dz, m);
        }
    pointedRoof(G, tx, y + 23, tz, 4);
    const ox = Math.sign(Math.cos(ar)) * 4, oz = Math.sign(Math.sin(ar)) * 4;
    for (let k = 0; k < 6; k++) { G.set(tx + ox, y + 19 - k, tz, k === 5 ? M.yellow_wool : M.red_wool); G.set(tx, y + 19 - k, tz + oz, k === 5 ? M.yellow_wool : M.blue_wool); }
  }
  // grand entrance on the east side
  for (let k = 0; k < 7; k++) { G.set(cx + R + 1, y + 15 - k, cz - 4, k === 6 ? M.yellow_wool : M.red_wool); G.set(cx + R + 1, y + 15 - k, cz + 4, k === 6 ? M.yellow_wool : M.blue_wool); }
  for (const sz of [-4, 4]) { G.set(cx + R + 2, y + 1, cz + sz, M.chiseled_stone_bricks); G.set(cx + R + 2, y + 2, cz + sz, M.campfire); }
}

// ---------- windmill ----------
function windmill(G) {
  const { x: cx, z: cz, y } = WINDMILL;
  for (let x = cx - 11; x <= cx + 11; x++) for (let z = cz - 11; z <= cz + 11; z++) if (Math.hypot(x - cx, z - cz) < 10.5) mark(x, z);
  for (let x = cx - 5; x <= cx + 5; x++)
    for (let z = cz - 5; z <= cz + 5; z++) {
      const r = Math.hypot(x - cx, z - cz);
      for (let yy = y + 1; yy <= y + 16; yy++) {
        const rr = yy <= y + 8 ? 4.6 : 4.1;
        if (r > rr) continue;
        let m = M.air;
        if (r > rr - 1) m = yy <= y + 8 ? pick([M.cobble, M.stone_bricks, M.mossy_cobble], hash(x, yy, z, 71))
          : (Math.abs(x - cx) <= 0.5 || Math.abs(z - cz) <= 0.5 || yy === y + 9 || yy === y + 16) ? M.spruce_log : M.white_concrete;
        G.set(x, yy, z, m);
      }
      if (r <= 4.6) G.set(x, y, z, M.spruce_planks);
    }
  G.set(cx, y + 6, cz + 4, M.glass_pane); G.set(cx - 4, y + 12, cz, M.glass_pane); G.set(cx + 4, y + 12, cz, M.glass_pane);
  G.box(cx, y + 1, cz + 4, cx, y + 2, cz + 4, M.air);
  G.box(cx, y + 1, cz + 5, cx, y + 1, cz + 5, M.air);
  for (let k = 0; k <= 8; k++) {
    const rr = 5 - k * 0.6;
    for (let x = cx - 5; x <= cx + 5; x++)
      for (let z = cz - 5; z <= cz + 5; z++)
        if (Math.hypot(x - cx, z - cz) <= rr) G.set(x, y + 17 + k, z, k % 3 === 2 ? M.red_terracotta : M.mangrove_planks);
  }
  // sails in an X, facing the village (+z)
  const hy = y + 13, hz = cz + 5;
  G.set(cx, hy, cz + 4, M.spruce_log); G.set(cx, hy, hz, M.spruce_log);
  for (let u = -11; u <= 11; u++)
    for (let v = -11; v <= 11; v++)
      for (let i = 0; i < 4; i++) {
        const a = (45 + i * 90) * Math.PI / 180, al = u * Math.cos(a) + v * Math.sin(a), p = -u * Math.sin(a) + v * Math.cos(a);
        if (al < 0.8 || al > 11) continue;
        if (Math.abs(p) < 0.55) G.set(cx + u, hy + v, hz + 1, M.spruce_planks);
        else if (p > 0.55 && p < 2.9 && al > 2.5) G.set(cx + u, hy + v, hz + 1, Math.round(al) % 3 === 0 ? M.spruce_fence : M.white_wool);
      }
}

// ---------- farm ----------
function farm(G) {
  const { x1, z1, x2, z2 } = FARM, y = 64;
  for (let x = x1; x <= x2; x++)
    for (let z = z1; z <= z2; z++) {
      mark(x, z);
      if (ROAD[ci(x, z)]) continue;
      const edge = x === x1 || x === x2 || z === z1 || z === z2;
      if (edge) { G.set(x, y, z, M.grass); if ((x + z) % 9 && !(x >= 60 && x <= 62)) G.set(x, y + 1, z, M.spruce_fence); continue; }
      if ((z - z1) % 5 === 0) { G.set(x, y, z, M.water); continue; }
      G.set(x, y, z, M.farmland);
      G.set(x, y + 1, z, x > 73 && (z - z1) % 10 > 5 ? M.pumpkin : M.wheat);
    }
  for (const [x, z] of [[x2 - 3, z2 + 3], [x2 - 2, z2 + 3], [x2 - 3, z2 + 4]]) G.set(x, y + 1, z, M.hay_block);
}

// ---------- bridges ----------
function bridges(G) {
  // stone arch bridge for the east road
  for (let x = 30; x <= 48; x++)
    for (let z = -3; z <= 3; z++) {
      if (!WATER[ci(x, z)] && !WATER[ci(x - 1, z)] && !WATER[ci(x + 1, z)]) continue;
      const deck = Math.max(HM[ci(x, -4)], HM[ci(x, 4)], PLAT) ;
      const y = deck;
      mark(x, z);
      if (Math.abs(z) === 3) { G.box(x, WL - 2, z, x, y + 1, z, M.stone_bricks); if (x % 4 === 0) G.set(x, y + 2, z, M.lantern); continue; }
      G.set(x, y, z, Math.abs(z) <= 1 ? M.spruce_planks : M.stone_bricks);
      G.set(x, y - 1, z, M.stone_bricks);
      ROAD[ci(x, z)] = 0;
    }
  // wooden footbridge toward the farm
  for (let z = 36; z <= 46; z++)
    for (let x = 25; x <= 38; x++) {
      const rd = riverDist(x, z);
      if (Math.abs(z - 41) > 1 || rd > 5) continue;
      G.set(x, 65, z, M.spruce_planks);
      if (Math.abs(z - 41) === 1) G.set(x, 66, z, M.spruce_fence);
      mark(x, z);
    }
}

// ---------- waterfalls ----------
// The real fall is made by a few water sources at the top: the water
// then flows down the cliff by itself. "fall_water" only shows it in
// the preview images; in game it is placed as air.
function falls(G) {
  for (const f of FALLS) {
    for (let x = f.x - f.w; x <= f.x + f.w; x++) {
      for (let z = f.z - 4; z <= f.z; z++) { G.set(x, f.top, z, M.water); G.set(x, f.top + 1, z, M.air); }
      for (let y = WL + 1; y < f.top; y++) G.set(x, y, f.z + 1, M.fall_water);
    }
  }
}

// ---------- extra details around the village ----------
function bench(G, x, z, dx, dz) {
  // three seats in a row along (dx, dz) rotated 90 degrees, backs facing away from (dx, dz)
  const y = HM[ci(x, z)];
  const tx = -dz, tz = dx;
  const seat = dz > 0 ? M.ws_n : dz < 0 ? M.ws_s : dx > 0 ? M.ws_w : M.ws_e;
  for (let k = -1; k <= 1; k++) {
    const bx = x + tx * k, bz = z + tz * k;
    if (!inA(bx, bz) || G.get(bx, y + 1, bz) !== M.air || ROAD[ci(bx, bz)] || WATER[ci(bx, bz)] || HM[ci(bx, bz)] !== y) return;
  }
  for (let k = -1; k <= 1; k++) { G.set(x + tx * k, y + 1, z + tz * k, seat); mark(x + tx * k, z + tz * k); }
  for (const k of [-2, 2]) if (G.get(x + tx * k, y + 1, z + tz * k) === M.air && !ROAD[ci(x + tx * k, z + tz * k)]) G.set(x + tx * k, y + 1, z + tz * k, M.leaves_oak);
}

function wagon(G, x, z, alongX) {
  const y = HM[ci(x, z)];
  const L = alongX ? [1, 0] : [0, 1], Wd = alongX ? [0, 1] : [1, 0];
  for (let a = -2; a <= 1; a++)
    for (let w = 0; w <= 1; w++) {
      const bx = x + L[0] * a + Wd[0] * w, bz = z + L[1] * a + Wd[1] * w;
      G.set(bx, y + 2, bz, M.spruce_planks);
      mark(bx, bz);
    }
  for (const a of [-2, 1]) for (const w of [-1, 2]) G.set(x + L[0] * a + Wd[0] * w, y + 1, z + L[1] * a + Wd[1] * w, M.dark_oak_log);
  G.set(x - L[0] * 2, y + 3, z - L[1] * 2, M.hay_block);
  G.set(x - L[0] * 1, y + 3, z - L[1] * 1, M.barrel);
  G.set(x + Wd[0], y + 3, z + Wd[1], M.pumpkin);
  G.set(x + L[0] * 2, y + 2, z + L[1] * 2, M.spruce_fence);
  G.set(x + L[0] * 3, y + 1, z + L[1] * 3, M.spruce_fence);
}

function scarecrow(G, x, z) {
  const y = HM[ci(x, z)];
  G.set(x, y, z, M.grass);
  G.set(x, y + 1, z, M.spruce_fence);
  G.set(x, y + 2, z, M.hay_block);
  G.set(x, y + 3, z, M.carved_pumpkin);
  G.set(x - 1, y + 2, z, M.spruce_fence); G.set(x + 1, y + 2, z, M.spruce_fence);
}

function camp(G, x, z) {
  if (!treeOk(x, z, 3)) return;
  const y = HM[ci(x, z)];
  for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
    if (HM[ci(x + dx, z + dz)] !== y) return;
    if (Math.hypot(dx, dz) <= 3.2) { G.set(x + dx, y, z + dz, Math.hypot(dx, dz) < 1.5 ? M.cobble : M.coarse_dirt); mark(x + dx, z + dz); }
  }
  G.set(x, y + 1, z, M.campfire);
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) G.set(x + dx, y + 1, z + dz, M.oak_log);
  // small canvas tent
  for (let k = -1; k <= 1; k++) { G.set(x + 3, y + 1, z + k, M.white_wool); G.set(x + 3, y + 2, z + k, M.white_wool); G.set(x + 2, y + 2, z + k + 0, M.air); }
}

function pier(G) {
  const y = WL + 1, z0 = 80;
  for (let x = 4; x <= 20; x++)
    for (let z = z0 - 1; z <= z0 + 1; z++) {
      if (!WATER[ci(x, z)] && x > 12) continue;
      G.set(x, y, z, M.spruce_planks);
      if (WATER[ci(x, z)]) G.set(x, y - 1, z, (x % 4 === 0 && z !== z0) ? M.spruce_log : G.get(x, y - 1, z));
      mark(x, z);
    }
  for (let x = 6; x <= 20; x++) for (const z of [z0 - 2, z0 + 2]) if (WATER[ci(x, z)]) { G.set(x, y, z, M.spruce_planks); G.set(x, y + 1, z, x % 5 === 0 ? M.spruce_log : M.spruce_fence); if (x % 5 === 0) G.set(x, y + 2, z, M.lantern); }
  G.set(19, y + 1, z0 - 1, M.barrel); G.set(19, y + 1, z0 + 1, M.barrel); G.set(20, y + 1, z0, M.barrel); G.set(20, y + 2, z0, M.lantern);
}

function reeds(G) {
  for (let x = -HALF + 1; x < HALF - 1; x++)
    for (let z = -HALF + 1; z < HALF - 1; z++) {
      if (WATER[ci(x, z)] || BUSY[ci(x, z)] || ROAD[ci(x, z)]) continue;
      const y = HM[ci(x, z)];
      if (y !== WL + 1 || G.get(x, y + 1, z) !== M.air) continue;
      let wet = false;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (WATER[ci(x + dx, z + dz)] && G.get(x + dx, WL, z + dz) === M.water) wet = true;
      if (!wet || hash(x, 5, z, 94) > 0.22) continue;
      const n = 1 + Math.floor(hash(x, 6, z, 94) * 3);
      for (let k = 1; k <= n; k++) G.set(x, y + k, z, M.reeds);
    }
}

function details(G) {
  // benches by the lamps on the ring road and around the spawn square
  for (let i = 0; i < 8; i++) {
    const a = (i * 45 + 22.5) * Math.PI / 180, r = RING + 3;
    const x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
    const [dx, dz] = Math.abs(Math.cos(a)) > Math.abs(Math.sin(a)) ? [Math.sign(Math.cos(a)), 0] : [0, Math.sign(Math.sin(a))];
    bench(G, x + dz * 3, z - dx * 3, dx, dz);
  }
  for (const [x, z, dx, dz] of [[4, 18, 1, 0], [-4, -18, -1, 0], [18, -4, 0, -1], [-18, 4, 0, 1]]) bench(G, x, z, dx, dz);
  wagon(G, 14, 42, false);
  wagon(G, 62, 19, true);
  scarecrow(G, 60, 37); scarecrow(G, 76, 44);
  for (const [x, z] of [[WINDMILL.x - 4, WINDMILL.z + 7], [WINDMILL.x + 5, WINDMILL.z + 6]]) { G.set(x, WINDMILL.y + 1, z, M.hay_block); G.set(x + 1, WINDMILL.y + 1, z, M.barrel); G.set(x, WINDMILL.y + 2, z, M.hay_block); }
  pier(G);
  camp(G, -78, -40);
  camp(G, 84, -62);
  camp(G, -88, 34);
  reeds(G);
}

// ---------- trees ----------
function spruce(G, x, y, z, h, seed) {
  for (let i = 1; i <= h; i++) G.set(x, y + i, z, M.spruce_log);
  let r = 0;
  for (let i = h + 1; i >= 3; i--) {
    const k = h + 1 - i; // from the top
    r = k === 0 ? 0 : Math.min(4, Math.floor(k / 2.2) + (k % 3 === 0 ? 0 : 1));
    for (let dx = -r; dx <= r; dx++)
      for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) + Math.abs(dz) > r + (r > 2 ? 1 : 0)) continue;
        if (G.get(x + dx, y + i, z + dz) !== M.air) continue;
        if (r > 1 && Math.abs(dx) + Math.abs(dz) === r + 1 && hash(x + dx, y + i, z + dz, seed) < 0.4) continue;
        G.set(x + dx, y + i, z + dz, M.spruce_leaves);
      }
  }
  G.set(x, y + h + 1, z, M.spruce_leaves);
  G.set(x, y + h + 2, z, M.spruce_leaves);
}

function oak(G, x, y, z, s, seed, birch) {
  const h = 4 + Math.round(s * 2);
  for (let i = 1; i <= h; i++) G.set(x, y + i, z, birch ? M.birch_log : M.oak_log);
  const rx = 2.4 + s, ry = 2 + s * 0.6, cy = y + h;
  const R = Math.ceil(rx);
  for (let dx = -R; dx <= R; dx++)
    for (let dz = -R; dz <= R; dz++)
      for (let dy = -2; dy <= Math.ceil(ry); dy++) {
        const e = (dx * dx + dz * dz) / (rx * rx) + (dy * dy) / (ry * ry);
        if (e > 1 - (hash(x + dx, cy + dy, z + dz, seed) - 0.5) * 0.35) continue;
        if (G.get(x + dx, cy + dy, z + dz) === M.air) G.set(x + dx, cy + dy, z + dz, birch ? M.birch_leaves : M.leaves_oak);
      }
}

function treeOk(x, z, rad) {
  for (let dx = -rad; dx <= rad; dx++)
    for (let dz = -rad; dz <= rad; dz++) {
      const xx = x + dx, zz = z + dz;
      if (!inA(xx, zz) || BUSY[ci(xx, zz)] || ROAD[ci(xx, zz)] || WATER[ci(xx, zz)]) return false;
    }
  return true;
}

function forest(G) {
  for (let gx = -HALF + 2; gx < HALF - 2; gx += 4)
    for (let gz = -HALF + 2; gz < HALF - 2; gz += 4) {
      const x = gx + Math.floor(hash(gx, 1, gz, 81) * 3) - 1, z = gz + Math.floor(hash(gx, 2, gz, 81) * 3) - 1;
      const y = HM[ci(x, z)], edge = Math.max(Math.abs(x), Math.abs(z));
      if (y > 118 || (z < -48 && y > 96)) continue;
      const village = inPlateau(x, z) || inTerrace(x, z);
      let p = village ? 0.05 : edge > 70 ? 0.7 : z < -48 ? 0.4 : Math.hypot(x, z) > 60 ? 0.3 : 0.12;
      if (hash(gx, 3, gz, 81) > p || !treeOk(x, z, village ? 3 : 2)) continue;
      if (G.get(x, y, z) !== M.grass && G.get(x, y, z) !== M.coarse_dirt) continue;
      const kind = hash(gx, 4, gz, 81);
      if (z < -48 || edge > 74 || kind < 0.55) spruce(G, x, y, z, 7 + Math.floor(hash(gx, 5, gz, 81) * 8), gx + gz);
      else oak(G, x, y, z, 0.5 + hash(gx, 6, gz, 81), gx * 3 + gz, kind > 0.85);
    }
}

const village = (x, z) => inPlateau(x, z) || inTerrace(x, z);
const wild = (x, z) => !village(x, z) && (Math.max(Math.abs(x), Math.abs(z)) > 66 || z < -48 || Math.hypot(x, z) > 58);

function cover(G) {
  for (let x = -HALF; x < HALF; x++)
    for (let z = -HALF; z < HALF; z++) {
      const y = HM[ci(x, z)];
      if (BUSY[ci(x, z)] || ROAD[ci(x, z)] || WATER[ci(x, z)]) continue;
      if (G.get(x, y, z) !== M.grass || G.get(x, y + 1, z) !== M.air) continue;
      const h = hash(x, y, z, 91);
      let wet = false;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inA(x + dx, z + dz) && WATER[ci(x + dx, z + dz)]) wet = true;
      if (wet) { if (h < 0.3) G.set(x, y + 1, z, h < 0.06 ? M.firefly_bush : M.fern); continue; }
      // forest floor: podzol, leaf litter, mushrooms, ferns and glowing firefly bushes
      if (wild(x, z) && fbm(x, z, 10, 95) > -0.1 && y < 100) {
        if (fbm(x, z, 6, 96) > 0.15) G.set(x, y, z, M.podzol);
        else if (hash(x, 1, z, 96) < 0.2) G.set(x, y, z, M.coarse_dirt);
        const m = h < 0.18 ? M.leaf_litter : h < 0.3 ? M.fern : h < 0.36 ? M.short_grass : h < 0.375 ? M.mushroom_brown
          : h < 0.383 ? M.mushroom_red : h < 0.395 ? M.firefly_bush : h < 0.42 ? M.moss_carpet : h < 0.44 ? M.leafy_bush : 0;
        if (m) G.set(x, y + 1, z, m);
        continue;
      }
      // meadows: patches of wildflowers and colourful flower fields
      if (fbm(x, z, 12, 93) > 0.4 && h < 0.45) { G.set(x, y + 1, z, pick([M.flower_allium, M.flower_blue, M.flower_white, M.flower_bluet, M.flower_yellow, M.short_grass], h / 0.45)); continue; }
      if (fbm(x, z, 8, 97) > 0.35 && h < 0.5) { G.set(x, y + 1, z, h < 0.3 ? M.wildflowers : M.pink_petals); continue; }
      const m = h < 0.16 ? M.short_grass : h < 0.2 ? M.fern : h < 0.207 ? M.flower_red : h < 0.214 ? M.flower_yellow
        : h < 0.219 ? M.flower_blue : h < 0.224 ? M.flower_white : h < 0.227 ? M.flower_bluet : h < 0.24 ? M.leafy_bush
        : h < 0.245 ? M.leaf_litter : 0;
      if (m) G.set(x, y + 1, z, m);
    }
}

// ---------- ground details: boulders, fallen logs, ruins, fences, stepping stones ----------
function freeArea(x, z, r) {
  for (let dx = -r; dx <= r; dx++)
    for (let dz = -r; dz <= r; dz++) {
      const xx = x + dx, zz = z + dz;
      if (!inA(xx, zz) || BUSY[ci(xx, zz)] || ROAD[ci(xx, zz)] || WATER[ci(xx, zz)]) return false;
    }
  return true;
}

function boulder(G, x, z, r, seed) {
  const y = HM[ci(x, z)];
  for (let dx = -r - 1; dx <= r + 1; dx++)
    for (let dz = -r - 1; dz <= r + 1; dz++)
      for (let dy = -1; dy <= r; dy++) {
        const e = Math.hypot(dx, dz * 1.1, dy * 1.3) + (hash(x + dx, y + dy, z + dz, seed) - 0.5) * 0.9;
        if (e > r + 0.3) continue;
        const top = dy >= r - 1 && hash(x + dx, 9, z + dz, seed) < 0.6;
        G.set(x + dx, y + dy, z + dz, top ? M.mossy_cobble : pick([M.cobble, M.andesite, M.stone, M.mossy_cobble, M.tuff], hash(x + dx, y + dy, z + dz, seed + 1)));
      }
  for (let dx = -r - 1; dx <= r + 1; dx++) for (let dz = -r - 1; dz <= r + 1; dz++) mark(x + dx, z + dz);
}

function fallenLog(G, x, z, len, alongX, seed) {
  const y = HM[ci(x, z)];
  for (let k = 0; k < len; k++) {
    const bx = alongX ? x + k : x, bz = alongX ? z : z + k;
    if (!inA(bx, bz) || HM[ci(bx, bz)] !== y || BUSY[ci(bx, bz)] || ROAD[ci(bx, bz)] || WATER[ci(bx, bz)]) return;
  }
  for (let k = 0; k < len; k++) {
    const bx = alongX ? x + k : x, bz = alongX ? z : z + k;
    G.set(bx, y + 1, bz, alongX ? M.log_x : M.log_z);
    const h = hash(bx, 2, bz, seed);
    if (h < 0.45) G.set(bx, y + 2, bz, h < 0.15 ? M.mushroom_brown : h < 0.22 ? M.mushroom_red : M.moss_carpet);
    mark(bx, bz);
  }
}

function ruin(G, x, z, seed) {
  if (!freeArea(x, z, 5)) return;
  const y = HM[ci(x, z)];
  const wall = (x1, z1, x2, z2) => {
    for (let bx = Math.min(x1, x2); bx <= Math.max(x1, x2); bx++)
      for (let bz = Math.min(z1, z2); bz <= Math.max(z1, z2); bz++) {
        const h = 1 + Math.floor(hash(bx, 0, bz, seed) * 4) - (Math.abs(bx - x) + Math.abs(bz - z) > 6 ? 1 : 0);
        for (let k = 0; k <= h; k++) G.set(bx, y + k, bz, pick([M.mossy_stone_bricks, M.cracked_stone_bricks, M.stone_bricks, M.mossy_cobble], hash(bx, k, bz, seed + 1)));
        if (hash(bx, 5, bz, seed) < 0.4) G.set(bx, y + h + 1, bz, M.leaves_oak);
      }
  };
  wall(x - 4, z - 4, x + 4, z - 4);
  wall(x - 4, z - 4, x - 4, z + 3);
  G.box(x + 3, y + 1, z + 1, x + 3, y + 3, z + 1, M.mossy_stone_bricks); // lone pillar
  G.set(x + 3, y + 4, z + 1, M.chiseled_stone_bricks);
  for (let dx = -3; dx <= 2; dx++) for (let dz = -3; dz <= 3; dz++) if (hash(x + dx, 7, z + dz, seed) < 0.5) G.set(x + dx, y, z + dz, pick([M.mossy_cobble, M.cobble, M.coarse_dirt, M.gravel], hash(x + dx, 8, z + dz, seed)));
  G.set(x, y + 1, z, M.lantern);
  for (let dx = -5; dx <= 5; dx++) for (let dz = -5; dz <= 5; dz++) mark(x + dx, z + dz);
}

function groundDetails(G) {
  // mossy boulders in the meadows and at the foot of the mountains
  for (let i = 0, n = 0; i < 200 && n < 26; i++) {
    const x = Math.floor((hash(i, 0, 0, 101) - 0.5) * 190), z = Math.floor((hash(i, 1, 0, 101) - 0.5) * 190);
    if (village(x, z) || HM[ci(x, z)] > 96 || !freeArea(x, z, 3)) continue;
    boulder(G, x, z, 1 + Math.floor(hash(i, 2, 0, 101) * 2), i);
    // a few small stones around it
    for (let k = 0; k < 3; k++) {
      const sx = x + Math.round((hash(i, k, 3, 101) - 0.5) * 9), sz = z + Math.round((hash(i, k, 4, 101) - 0.5) * 9);
      if (freeArea(sx, sz, 0) && HM[ci(sx, sz)] < 100) { G.set(sx, HM[ci(sx, sz)] + 1, sz, M.mossy_cobble); mark(sx, sz); }
    }
    n++;
  }
  // fallen logs in the forest
  for (let i = 0, n = 0; i < 200 && n < 16; i++) {
    const x = Math.floor((hash(i, 0, 1, 103) - 0.5) * 190), z = Math.floor((hash(i, 1, 1, 103) - 0.5) * 190);
    if (!wild(x, z) || HM[ci(x, z)] > 96) continue;
    const before = BUSY[ci(x, z)];
    fallenLog(G, x, z, 4 + Math.floor(hash(i, 2, 1, 103) * 3), hash(i, 3, 1, 103) < 0.5, i);
    if (!before && BUSY[ci(x, z)]) n++;
  }
  // old ruins hidden in the woods
  ruin(G, -84, -30, 1);
  ruin(G, 88, 70, 2);
  ruin(G, -40, -66, 3);
  // split-rail fences along the country roads
  for (let x = -HALF + 2; x < HALF - 2; x++)
    for (const z of [-3, 3]) {
      if (village(x, z) || Math.abs(x) < 46 || (x + 200) % 14 > 9) continue;
      if (!freeArea(x, z, 0) || HM[ci(x, z)] !== HM[ci(x, z - Math.sign(z))]) continue;
      G.set(x, HM[ci(x, z)] + 1, z, M.spruce_fence);
      mark(x, z);
    }
  for (let z = 50; z < HALF - 2; z++)
    for (const x of [-3, 3]) {
      if ((z + 200) % 14 > 9 || !freeArea(x, z, 0)) continue;
      G.set(x, HM[ci(x, z)] + 1, z, M.spruce_fence);
      mark(x, z);
    }
  // stepping stones across the river, south of the bridge
  for (let k = 0; k < 12; k++) {
    const t = k / 11;
    const x = Math.round(28 + t * 14), zz = Math.round(10 + t * 2);
    if (inA(x, zz) && WATER[ci(x, zz)] && k % 2 === 0) G.set(x, WL, zz, M.mossy_cobble);
  }
}

export function* generate(G) {
  HM = new Int16Array(SIZE * SIZE);
  ROAD = new Uint8Array(SIZE * SIZE);
  BUSY = new Uint8Array(SIZE * SIZE);
  WATER = new Uint8Array(SIZE * SIZE);
  heights();
  roads();
  water();
  yield;
  yield* terrain(G);
  yield* simplifyInterior(G);
  // water bodies
  for (let x = -HALF; x < HALF; x++)
    for (let z = -HALF; z < HALF; z++)
      if (WATER[ci(x, z)]) {
        for (let y = HM[ci(x, z)] + 1; y <= WL; y++) G.set(x, y, z, M.water);
        if (hash(x, 0, z, 33) < 0.03 && HM[ci(x, z)] < WL - 1) G.set(x, WL + 1, z, M.lily);
      }
  yield;
  bridges(G);
  roadSurface(G);
  plaza(G);
  park(G);
  yield;
  for (const hs of HOUSES) house(G, hs);
  yield;
  market(G);
  portalGate(G);
  arena(G);
  windmill(G);
  farm(G);
  falls(G);
  roadLamps(G);
  details(G);
  yield;
  groundDetails(G);
  forest(G);
  cover(G);
  yield;
  lights(G);
}

// ---------- hidden light (v3.44) ----------
// Invisible light blocks on every floor, every 6 blocks: no dark place is left, so the
// game itself never spawns monsters here (no script has to remove them = no lag).
function lights(G) {
  for (let x = -HALF + 3; x < HALF; x += 6)
    for (let z = -HALF + 3; z < HALF; z += 6)
      for (let y = YTOP - 1; y > Y0; y--) {
        if (G.get(x, y, z) !== M.air) continue;
        const below = G.get(x, y - 1, z);
        if (below === M.air || below === M.water || below === M.lily || below === M.light) continue;
        G.set(x, y, z, M.light);
      }
}
