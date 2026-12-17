// =============================================================
//  v3.46 PRIZE TERRACE: a "second floor" on the south half of the
//  spawn square (in front of the spawn point). A half ring, 4 blocks
//  up, on wooden pillars (you can walk under it), with a stone rail,
//  lanterns and one wide staircase in the middle (right in front of
//  the spawn). On it: the 5 crates in an arc, a roulette at each end,
//  the 4 leaderboards floating over the back rail.
//  Built with /fill (grid coordinates; spawn.js adds the offset), so it
//  can also be added to a village that is already built.
// =============================================================
const rad = (a) => (a * Math.PI) / 180;
export const T_FLOOR = 70; // floor blocks (you walk at 71)
const R_IN = 10, R_OUT = 16.5;
const inT = (x, z) => {
  const r = Math.hypot(x, z);
  return z >= 2 && r >= R_IN && r <= R_OUT;
};
const PILLARS = [];
for (const a of [12, 40, 66, 114, 140, 168])
  for (const r of [10.6, 15.9]) PILLARS.push([Math.round(Math.cos(rad(a)) * r), Math.round(Math.sin(rad(a)) * r)]);
const isPillar = (x, z) => PILLARS.some(([px, pz]) => px === x && pz === z);
const STAIR = 2; // the stairs: x -2..2

// v3.58: no second floor any more — the crates, the 2 roulettes and the
// leaderboards stand ON THE GROUND of the spawn square (village.js draws the
// prize arc under them). Coordinates: grid, y 67 = standing on the square.
const G_Y = 67;
export const TERRACE = {
  crates: [["common", 45], ["rare", 67], ["mythic", 90], ["epic", 113], ["legendary", 135]].map(([k, a]) => ({ k, x: Math.round(11 * Math.cos(rad(a))), y: G_Y, z: Math.round(11 * Math.sin(rad(a))) })),
  tools: { x: 12.5, y: G_Y, z: 2.5, yaw: 100 },
  armor: { x: -11.5, y: G_Y, z: 2.5, yaw: -100 },
  boards: [["money", 124], ["kills", 104], ["xp", 76], ["hearts", 56]].map(([kind, a]) => ({ kind, x: Math.round(15.5 * Math.cos(rad(a))) + 0.5, y: G_Y + 4.8, z: Math.round(15.5 * Math.sin(rad(a))) + 0.5 })),
};

/** the /fill jobs, in order: [x1, y1, z1, x2, y2, z2, material] (grid coordinates).
 *  Materials: names from the palette below (spawn.js picks the block that works). */
export function terraceOps() {
  const ops = [];
  // rows along x, merged into runs
  const runs = (y1, y2, test, matOf) => {
    for (let z = 0; z <= 17; z++) {
      let start = null, cur = null;
      for (let x = -18; x <= 18; x++) {
        const m = x <= 17 && test(x, z) ? matOf(x, z) : null;
        if (m !== cur) {
          if (cur) ops.push([start, y1, z, x - 1, y2, z, cur]);
          start = x;
          cur = m;
        }
      }
    }
  };
  const r = (x, z) => Math.hypot(x, z);
  // 1. clear the space (also the old crates / lantern posts there) — under and above
  runs(T_FLOOR - 3, T_FLOOR + 6, inT, () => "air");
  // 2. pillars under the floor
  for (const [x, z] of PILLARS) {
    ops.push([x, T_FLOOR - 3, z, x, T_FLOOR - 3, z, "chiseled"]);
    ops.push([x, T_FLOOR - 2, z, x, T_FLOOR - 1, z, "log"]);
  }
  // 3. the floor
  runs(T_FLOOR, T_FLOOR, inT, (x, z) => (r(x, z) > 15.5 ? "bricks" : r(x, z) < 11 ? "chiseled" : Math.floor(r(x, z)) % 2 ? "andesite" : "smooth"));
  // 4. rails: stone wall outside, spruce fence inside (open for the stairs), side ends closed
  runs(T_FLOOR + 1, T_FLOOR + 1, (x, z) => inT(x, z) && (r(x, z) > 15.5 || (r(x, z) < 11 && Math.abs(x) > STAIR) || z === 2), (x, z) => (r(x, z) > 15.5 || z === 2 ? "wall" : "fence"));
  // 5. lanterns on the back rail
  for (const a of [20, 45, 70, 110, 135, 160]) {
    const x = Math.round(Math.cos(rad(a)) * 16), z = Math.round(Math.sin(rad(a)) * 16);
    ops.push([x, T_FLOOR + 1, z, x, T_FLOOR + 1, z, "chiseled"]);
    ops.push([x, T_FLOOR + 2, z, x, T_FLOOR + 2, z, "lantern"]);
  }
  // 6. the staircase (x -2..2) from the dais up to the floor
  ops.push([-STAIR, T_FLOOR - 3, 8, STAIR, T_FLOOR - 3, 8, "bricks"]);
  ops.push([-STAIR, T_FLOOR - 2, 8, STAIR, T_FLOOR - 2, 8, "stairs"]);
  ops.push([-STAIR, T_FLOOR - 3, 9, STAIR, T_FLOOR - 2, 9, "bricks"]);
  ops.push([-STAIR, T_FLOOR - 1, 9, STAIR, T_FLOOR - 1, 9, "stairs"]);
  ops.push([-STAIR - 1, T_FLOOR - 3, 8, -STAIR - 1, T_FLOOR - 1, 9, "bricks"]); // side walls of the stairs
  ops.push([STAIR + 1, T_FLOOR - 3, 8, STAIR + 1, T_FLOOR - 1, 9, "bricks"]);
  // 7. hidden light: under the floor and on it (no dark spots, no mobs)
  for (let x = -16; x <= 16; x += 4)
    for (let z = 2; z <= 17; z += 4) {
      if (!inT(x, z) || isPillar(x, z) || (Math.abs(x) <= STAIR + 1 && z <= 9)) continue;
      ops.push([x, T_FLOOR - 2, z, x, T_FLOOR - 2, z, "light"]);
      if (z > 2 && r(x, z) >= 11 && r(x, z) <= 15.4) ops.push([x, T_FLOOR + 1, z, x, T_FLOOR + 1, z, "light"]);
    }
  return ops;
}

/** block names to try for each material (the first one that works is used) */
export const TERRACE_PALETTE = {
  air: ["minecraft:air"],
  chiseled: ["minecraft:chiseled_stone_bricks"],
  log: ["minecraft:spruce_log"],
  bricks: ["minecraft:stone_bricks"],
  andesite: ["minecraft:polished_andesite"],
  smooth: ["minecraft:smooth_stone"],
  wall: ["minecraft:stone_brick_wall", 'minecraft:cobblestone_wall ["wall_block_type"="stone_brick"]', "minecraft:stone_bricks"],
  fence: ["minecraft:spruce_fence", 'minecraft:fence ["wood_type"="spruce"]', "minecraft:oak_fence"],
  lantern: ["minecraft:lantern"],
  stairs: ['minecraft:stone_brick_stairs ["weirdo_direction"=2]'],
  light: ["minecraft:light_block_14", 'minecraft:light_block ["block_light_level"=14]', "minecraft:air"],
};
