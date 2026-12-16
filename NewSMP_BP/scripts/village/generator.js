// =============================================================
//  Spawn generator — pure JavaScript (no Minecraft imports).
//  Fills a voxel Grid with material ids. The same file is used
//  in-game (by main.js) and by tools/preview.mjs for previews.
//
// =============================================================

export const HALF = 100; // x,z in [-100, 99]
export const SIZE = 200;
export const Y0 = 40; // bottom of the build volume
export const H = 111; // volume height -> top y = Y0 + H - 1 = 150
export const YTOP = Y0 + H - 1;
export const BASE = 64; // main ground level (top block)
export const SEA = 62; // harbor / pool water level

// ---------- materials ----------
export const MAT_NAMES = [
  "air", "stone", "deepslate", "dirt", "grass", "moss", "mossy_cobble", "cobble",
  "andesite", "tuff", "gravel", "sand", "clay", "water", "stone_bricks",
  "mossy_stone_bricks", "cracked_stone_bricks", "lily", "coarse_dirt", "smooth_stone",
  "podzol", "calcite",
  // phase 2+
  "quartz", "smooth_quartz", "quartz_pillar", "quartz_bricks", "chiseled_quartz", "white_concrete",
  "purple_concrete", "cyan_concrete", "light_gray_concrete", "amethyst", "amethyst_cluster", "purpur",
  "stripped_birch", "leaves_oak", "leaves_azalea", "leaves_dark", "leaves_flower",
  "stairs_n", "stairs_s", "stairs_e", "stairs_w", "purple_glass", "cyan_glass", "sea_lantern",
  "crying_obsidian", "iron_block", "beacon", "spruce_planks", "dark_oak_planks", "spruce_log",
  "spruce_fence", "white_wool", "purple_wool", "blue_wool", "deepslate_tiles", "deepslate_bricks",
  "polished_deepslate", "polished_andesite", "red_terracotta", "gold_block", "iron_bars", "barrel",
  // phase 3
  "end_rod", "lantern", "oak_log", "dark_oak_log", "cherry_leaves", "magenta_wool", "flower_red",
  "flower_yellow", "flower_allium", "flower_blue", "flower_white", "flower_bluet", "flower_lily",
  "short_grass", "fern", "bush", "bush_flower", "hay_block",
  // floating lobby
  "end_stone", "end_bricks", "end_stairs_n", "end_stairs_s", "end_stairs_e", "end_stairs_w", "purpur_pillar",
  "blackstone", "polished_blackstone", "blackstone_bricks", "chiseled_blackstone", "gilded_blackstone",
  "obsidian", "glowstone", "shroomlight", "ochre_froglight", "pearl_froglight", "magenta_glass", "iron_chain",
  "dark_oak_fence", "smooth_sandstone", "cut_sandstone", "moss_carpet", "purple_terracotta", "cluster_down",
  "cherry_log", "tinted_glass", "budding_amethyst",
  // medieval village
  "spruce_leaves", "birch_log", "birch_leaves", "glass_pane", "mangrove_planks",
  "roof_n", "roof_s", "roof_e", "roof_w", "sb_stairs_n", "sb_stairs_s", "sb_stairs_e", "sb_stairs_w",
  "campfire", "wheat", "farmland", "snow", "oak_planks", "red_wool", "yellow_wool", "lime_wool", "orange_wool",
  "blue_glass", "lime_glass", "red_glass", "orange_glass", "chiseled_stone_bricks", "fall_water", "lantern_hang",
  "pumpkin", "melon", "grass_path",
  "bookshelf", "crafting_table", "chest", "cauldron", "enchanting_table", "brewing_stand", "composter", "cartography_table",
  "ws_n", "ws_s", "ws_e", "ws_w", "ladder_n", "ladder_s", "ladder_e", "ladder_w", "furnace_n", "furnace_s", "furnace_e", "furnace_w",
  "red_carpet", "brown_carpet", "pressure_plate", "reeds", "carved_pumpkin",
  "leaf_litter", "wildflowers", "pink_petals", "firefly_bush", "leafy_bush", "mushroom_brown", "mushroom_red", "log_x", "log_z",
  "light",
];
export const M = Object.fromEntries(MAT_NAMES.map((n, i) => [n, i]));

// ---------- zones (per column) ----------

// ---------- grid ----------
export class Grid {
  constructor() {
    this.d = new Uint8Array(SIZE * SIZE * H);
  }
  inside(x, y, z) {
    return x >= -HALF && x < HALF && z >= -HALF && z < HALF && y >= Y0 && y <= YTOP;
  }
  idx(x, y, z) {
    return ((x + HALF) * SIZE + (z + HALF)) * H + (y - Y0);
  }
  get(x, y, z) {
    return this.inside(x, y, z) ? this.d[this.idx(x, y, z)] : M.air;
  }
  set(x, y, z, m) {
    if (this.inside(x, y, z)) this.d[this.idx(x, y, z)] = m;
  }
  box(x1, y1, z1, x2, y2, z2, m) {
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++)
      for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++)
        for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) this.set(x, y, z, m);
  }
}

// ---------- deterministic noise ----------
export function hash(x, y, z, s) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const smooth = (t) => t * t * (3 - 2 * t);
export function vnoise(x, z, scale, s) {
  const fx = x / scale, fz = z / scale;
  const x0 = Math.floor(fx), z0 = Math.floor(fz);
  const tx = smooth(fx - x0), tz = smooth(fz - z0);
  const a = hash(x0, 0, z0, s), b = hash(x0 + 1, 0, z0, s);
  const c = hash(x0, 0, z0 + 1, s), d = hash(x0 + 1, 0, z0 + 1, s);
  return (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * tz;
}
// fractal noise in [-1, 1]
export function fbm(x, z, scale, s) {
  return (vnoise(x, z, scale, s) * 0.6 + vnoise(x, z, scale / 2, s + 7) * 0.3 +
    vnoise(x, z, scale / 4, s + 13) * 0.1) * 2 - 1;
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Hidden blocks don't need variety: make fully enclosed blocks plain
// stone/deepslate so the in-game build needs far fewer /fill commands.
const SEE_THROUGH = new Set([M.air, M.water, M.lily, M.light]);
export function* simplifyInterior(G) {
  const d = G.d;
  for (let x = -HALF; x < HALF; x++) {
    for (let z = -HALF; z < HALF; z++) {
      const base = G.idx(x, Y0, z);
      for (let y = Y0; y < YTOP; y++) {
        const i = base + (y - Y0);
        const m = d[i];
        if (SEE_THROUGH.has(m) || m === M.sand || m === M.gravel) continue;
        if (SEE_THROUGH.has(d[i + 1]) || (y > Y0 && SEE_THROUGH.has(d[i - 1]))) continue;
        let hidden = true;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, nz = z + dz;
          if (nx < -HALF || nx >= HALF || nz < -HALF || nz >= HALF || SEE_THROUGH.has(d[G.idx(nx, y, nz)])) { hidden = false; break; }
        }
        if (hidden) d[i] = y < 36 ? M.deepslate : M.stone;
      }
    }
    if ((x & 7) === 0) yield;
  }
}
