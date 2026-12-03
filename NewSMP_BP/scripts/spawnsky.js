// ======================================================================
//  THE SKY SANCTUARY — a floating island spawn (~104 x 104 blocks)
//
//            (mini island)          N          (mini island)
//                     ↙ramp   ✦ CRYSTAL GATE ✦   ramp↘
//                          5 crates  · Revive Beacon
//      (mini)  ARMOR ROULETTE ◉ ── ✦ PLAZA ✦ ── ◉ TOOLS ROULETTE  (mini)
//                     ↖ramp     HALL OF FAME     ramp↗
//                              4 leaderboards
//                                   S
//
//  • the island floats 24 blocks over the ground: white stone plaza with a
//    big crystal star in the middle, a grass ring with cherry trees, flowers,
//    crystal spires, azalea hedges on the edge, hanging "waterfalls" of
//    glass under the edge (no real water: nothing flows, no lag)
//  • 4 spiral ramps (NE, SE, SW, NW) go round the island down to the ground:
//    half-block steps, you never have to jump (up or down)
//  • 4 small floating islands around it, only for the view
//  • only plain blocks: no water, no redstone, leaves never decay. Once
//    built it costs nothing.
// ======================================================================
export const SKY_H = 24; // the plaza floor, blocks above the ground
export const SKY_R = 34; // the island
const PLAZA = 20.5;
const RAMP_IN = 36.5, RAMP_OUT = 40.5, RAMP_MID = 38.5;
const EXITS = [45, 135, 225, 315]; // degrees (0 = east, 90 = south)
const TURN = 83; // how far a ramp goes round

function hash(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const pick = (list, x, y, z) => list[Math.floor(hash(x, y, z) * list.length)];
const rad = (d) => (d * Math.PI) / 180;
const angOf = (x, z) => ((Math.atan2(z, x) * 180) / Math.PI + 360) % 360;
const angDiff = (a, b) => ((a - b + 540) % 360) - 180;
const LEAF = "minecraft:azalea_leaves@persistent_bit=true";
const FLEAF = "minecraft:azalea_leaves_flowered@persistent_bit=true";
const PINK = "minecraft:cherry_leaves@persistent_bit=true";
const STONE = ["minecraft:stone", "minecraft:andesite", "minecraft:tuff", "minecraft:calcite", "minecraft:stone", "minecraft:diorite", "minecraft:smooth_stone"];
const WHITE = ["minecraft:smooth_quartz", "minecraft:calcite", "minecraft:white_concrete", "minecraft:quartz_block"];
const GLASS = ["minecraft:light_blue_stained_glass", "minecraft:light_blue_stained_glass", "minecraft:cyan_stained_glass", "minecraft:white_stained_glass", "minecraft:blue_stained_glass"];
const FLOWERS = ["minecraft:short_grass", "minecraft:short_grass", "minecraft:short_grass", "minecraft:allium", "minecraft:cornflower", "minecraft:azure_bluet", "minecraft:pink_tulip", "minecraft:lily_of_the_valley", "minecraft:oxeye_daisy"];

/** where things go (relative to the centre on the ground), for spawn.js */
export const SKY_LAYOUT = {
  spawn: { x: 0.5, y: SKY_H + 1, z: 7.5, ry: 180 }, // looking north at the gate
  beacon: { x: 0, y: SKY_H, z: -21 },
  tools: { x: 27.5, y: SKY_H + 1, z: 0.5, yaw: 90 },
  armor: { x: -26.5, y: SKY_H + 1, z: 0.5, yaw: -90 },
  // the 5 crates in an arc in front of the gate: left → right seen from the plaza
  crates: [["common", 234], ["rare", 252], ["mythic", 270], ["epic", 288], ["legendary", 306]].map(([k, a]) => ({ k, x: Math.round(15 * Math.cos(rad(a))), y: SKY_H + 1, z: Math.round(15 * Math.sin(rad(a))) })),
  boards: [["kills", 66], ["hearts", 82], ["xp", 98], ["money", 114]].map(([kind, a]) => ({ kind, x: Math.round(27 * Math.cos(rad(a))) + 0.5, y: SKY_H + 4.2, z: Math.round(27 * Math.sin(rad(a))) + 0.5 })),
  zone: 60,
};

export function designSky() {
  const B = new Map();
  const H = SKY_H, R = SKY_R;
  const put = (x, y, z, id) => B.set(`${x}|${y}|${z}`, id);
  const has = (x, y, z) => B.has(`${x}|${y}|${z}`);
  const edge = (x, z) => R - 1.2 + 2.2 * Math.sin(angOf(x, z) * 0.105) * Math.cos(angOf(x, z) * 0.05 + 1); // a slightly wavy edge
  const nearExit = (x, z, w = 2.6) => EXITS.find((a) => {
    const d = angDiff(angOf(x, z), a);
    return Math.abs(Math.hypot(x, z) * Math.sin(rad(d))) <= w && Math.abs(d) < 60;
  });

  // ---------------------------------------------------------------- 0) room above the island
  for (let x = -R - 1; x <= R + 1; x++)
    for (let z = -R - 1; z <= R + 1; z++) {
      if (Math.hypot(x, z) > edge(x, z) + 0.5) continue;
      for (let y = H + 1; y <= H + 8; y++) put(x, y, z, "minecraft:air");
    }

  // ---------------------------------------------------------------- 1) the island: top, edge and the rock below
  for (let x = -R - 3; x <= R + 3; x++) {
    for (let z = -R - 3; z <= R + 3; z++) {
      const r = Math.hypot(x, z), e = edge(x, z);
      if (r > e) continue;
      // the rock under it: deep in the middle, with points hanging down
      const spike = hash(x >> 1, 0, z >> 1) < 0.16 ? 2 + hash(x, 1, z) * 5 : 0;
      const bottom = Math.max(3, Math.round(H - 3 - (e - r) * 0.62 - spike - hash(x, 2, z) * 1.5));
      for (let y = bottom; y <= H - 1; y++) {
        const skin = y <= bottom + 1 || r > e - 2.2 || y >= H - 2;
        if (!skin) continue;
        const id = y >= H - 2 && r < e - 2.2 ? "minecraft:dirt" : y >= H - 3 && r > e - 1.6 ? (hash(x, y, z) < 0.55 ? "minecraft:moss_block" : "minecraft:grass_block") : pick(STONE, x, y, z);
        put(x, y, z, id);
      }
      // the top
      if (r <= PLAZA) continue; // the plaza is done below
      put(x, H, z, hash(x, 3, z) < 0.12 ? "minecraft:moss_block" : "minecraft:grass_block");
      if (r > e - 1.1 && !nearExit(x, z)) put(x, H + 1, z, hash(x, 4, z) < 0.3 ? FLEAF : LEAF); // a hedge on the edge
      else if (r < e - 1.2) {
        const h = hash(x, 5, z);
        if (h < 0.22) put(x, H + 1, z, pick(FLOWERS, x, 6, z));
      }
    }
  }

  // ---------------------------------------------------------------- 2) the plaza with the crystal star
  for (let x = -21; x <= 21; x++) {
    for (let z = -21; z <= 21; z++) {
      const r = Math.hypot(x, z);
      if (r > PLAZA) continue;
      const a = angOf(x, z);
      const star = 5 + 8.5 * Math.abs(Math.cos(rad(a) * 4)) ** 1.3 * (Math.round(a / 45) % 2 === 0 ? 1 : 0.78); // 8 points, the 4 main ones longer
      const main = Math.round(a / 45) % 2 === 0; // E S W N points: blue, the others: purple
      let id;
      if (r < 1.6) id = "minecraft:sea_lantern";
      else if (r < 2.6) id = "minecraft:diamond_block";
      else if (r < star - 1.1) id = r < 4.2 ? "minecraft:white_concrete" : main ? "minecraft:light_blue_concrete" : "minecraft:purple_concrete";
      else if (r < star) id = main ? "minecraft:blue_concrete" : "minecraft:magenta_concrete";
      else if (Math.abs(r - 16) < 0.5) id = Math.round(a) % 30 < 4 ? "minecraft:sea_lantern" : "minecraft:chiseled_quartz_block";
      else if (r > PLAZA - 1.1) id = "minecraft:quartz_bricks";
      else if (Math.abs(angDiff(a, Math.round(a / 22.5) * 22.5)) * r * 0.0175 < 0.5 && r > 13) id = "minecraft:light_gray_concrete";
      else id = pick(WHITE, x, 7, z);
      put(x, H, z, id);
      put(x, H - 1, z, "minecraft:smooth_stone");
    }
  }

  // ---------------------------------------------------------------- 3) paths through the grass
  const path = (a, from, to, w) => {
    for (let s = from; s <= to; s += 0.5)
      for (let t = -w; t <= w; t += 0.5) {
        const x = Math.round(s * Math.cos(rad(a)) - t * Math.sin(rad(a))), z = Math.round(s * Math.sin(rad(a)) + t * Math.cos(rad(a)));
        put(x, H, z, Math.abs(t) > w - 0.6 ? "minecraft:quartz_bricks" : pick(["minecraft:smooth_quartz", "minecraft:calcite", "minecraft:white_concrete"], x, 8, z));
        put(x, H + 1, z, "minecraft:air");
      }
  };
  for (const a of EXITS) path(a, PLAZA - 1, RAMP_IN + 1, 2);
  path(0, PLAZA - 1, 23, 2);
  path(180, PLAZA - 1, 23, 2);

  // ---------------------------------------------------------------- 4) the north: the Crystal Gate
  // a quartz terrace from the plaza to the gate
  for (let x = -13; x <= 13; x++)
    for (let z = -31; z <= -19; z++) {
      const r = Math.hypot(x, z);
      if (r <= PLAZA || Math.abs(x) > 13 - Math.max(0, -z - 27) * 2) continue;
      put(x, H, z, Math.abs(x) === 13 - Math.max(0, -z - 27) * 2 || z === -31 ? "minecraft:quartz_bricks" : pick(WHITE, x, 9, z));
      put(x, H + 1, z, "minecraft:air");
    }
  const GZ = -26;
  // two towers
  for (const sx of [-1, 1]) {
    const cx = sx * 6;
    for (let y = H + 1; y <= H + 16; y++)
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++) {
          const corner = dx && dz;
          if (corner && y > H + 12) continue;
          put(cx + dx, y, GZ + dz, y % 4 === 0 && !corner ? "minecraft:sea_lantern" : corner ? "minecraft:quartz_pillar" : "minecraft:quartz_bricks");
        }
    // a crystal top
    for (let y = 0; y < 6; y++) {
      const w = y < 2 ? 1 : 0;
      for (let dx = -w; dx <= w; dx++) for (let dz = -w; dz <= w; dz++) put(cx + dx, H + 17 + y, GZ + dz, y === 5 ? "minecraft:sea_lantern" : pick(GLASS, cx + dx, y, dz));
    }
    // the wing beside the tower
    for (let u = 0; u <= 13; u++)
      for (let v = 0; v <= 20; v++) {
        const lo = 3 + u * 0.55, hi = 9 + u * 1.05 - (u > 9 ? (u - 9) * 2.8 : 0);
        if (v < lo || v > hi) continue;
        const rim = v < lo + 1 || v > hi - 1 || u === 13;
        const x = cx + sx * (2 + u);
        put(x, H + v, GZ - 1, rim ? "minecraft:quartz_block" : (u + v) % 5 === 0 ? "minecraft:white_stained_glass" : (u * 2 + v) % 7 < 3 ? "minecraft:blue_stained_glass" : "minecraft:light_blue_stained_glass");
      }
  }
  // the arch between the towers, and a curtain of crystal inside it
  for (let x = -5; x <= 5; x++) {
    const top = H + 13 + Math.round(3 * Math.cos((x / 5) * (Math.PI / 2)));
    put(x, top, GZ, "minecraft:quartz_bricks");
    put(x, top + 1, GZ, x === 0 ? "minecraft:sea_lantern" : "minecraft:chiseled_quartz_block");
    for (let y = top - 1; y >= H + 9; y--) if ((x + y) % 3 !== 0) put(x, y, GZ, hash(x, y, 1) < 0.6 ? "minecraft:light_blue_stained_glass" : "minecraft:cyan_stained_glass");
  }
  // the crystal tower behind the gate
  for (let y = H + 1; y <= H + 26; y++) {
    const w = y < H + 18 ? 2 : y < H + 23 ? 1 : 0;
    for (let dx = -w; dx <= w; dx++)
      for (let dz = -w; dz <= w; dz++) {
        if (w === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
        const inside = Math.abs(dx) < w && Math.abs(dz) < w;
        put(dx, y, -30 + dz, inside ? "minecraft:sea_lantern" : y % 5 === 0 ? "minecraft:quartz_bricks" : pick(GLASS, dx, y, dz));
      }
  }
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) put(dx, H, -30 + dz, "minecraft:quartz_bricks");

  // ---------------------------------------------------------------- 5) roulette daises (east / west)
  for (const sx of [1, -1]) {
    const cx = sx * 27;
    for (let dx = -5; dx <= 5; dx++)
      for (let dz = -5; dz <= 5; dz++) {
        const r = Math.hypot(dx, dz);
        if (r > 5.4) continue;
        put(cx + dx, H, dz, r < 1.5 ? "minecraft:sea_lantern" : r > 4.5 ? "minecraft:quartz_bricks" : Math.abs(r - 3.2) < 0.5 ? (sx > 0 ? "minecraft:light_blue_concrete" : "minecraft:purple_concrete") : pick(WHITE, dx, 10, dz));
        for (let y = H + 1; y <= H + 6; y++) put(cx + dx, y, dz, "minecraft:air");
      }
    // 4 crystal posts with lanterns
    for (const [px, pz] of [[3, 3], [3, -3], [-3, 3], [-3, -3]]) {
      put(cx + px, H + 1, pz, "minecraft:quartz_pillar");
      put(cx + px, H + 2, pz, "minecraft:quartz_pillar");
      put(cx + px, H + 3, pz, sx > 0 ? "minecraft:light_blue_stained_glass" : "minecraft:purple_stained_glass");
      put(cx + px, H + 4, pz, "minecraft:lantern");
    }
  }

  // ---------------------------------------------------------------- 6) the south: Hall of Fame (leaderboards)
  for (let x = -16; x <= 16; x++)
    for (let z = 19; z <= 31; z++) {
      const r = Math.hypot(x, z), a = angOf(x, z);
      if (r <= PLAZA || r > 30.5 || a < 58 || a > 122) continue;
      put(x, H, z, r > 29.5 ? "minecraft:quartz_bricks" : pick(WHITE, x, 11, z));
      put(x, H + 1, z, "minecraft:air");
    }
  for (const b of SKY_LAYOUT.boards) {
    const bx = Math.floor(b.x), bz = Math.floor(b.z);
    put(bx, H + 1, bz, "minecraft:chiseled_quartz_block");
    put(bx, H + 2, bz, "minecraft:sea_lantern");
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(bx + dx, H + 1, bz + dz, "minecraft:smooth_quartz_slab");
  }

  // ---------------------------------------------------------------- 7) crystal spires by the ways down
  const spire = (cx, cz, tall) => {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let y = H + 1; y <= H + 3; y++) put(cx + dx, y, cz + dz, dx && dz ? "minecraft:quartz_pillar" : "minecraft:quartz_bricks");
    for (let y = 0; y < tall; y++) {
      const w = y < tall - 3 ? 1 : 0;
      for (let dx = -w; dx <= w; dx++) for (let dz = -w; dz <= w; dz++) {
        if (w && dx && dz && y > 1) continue;
        put(cx + dx, H + 4 + y, cz + dz, !dx && !dz && y < tall - 1 ? "minecraft:sea_lantern" : pick(GLASS, cx + dx, y, cz + dz));
      }
    }
  };
  for (const a of EXITS) for (const s of [-1, 1]) {
    const aa = rad(a + s * 12);
    spire(Math.round(24 * Math.cos(aa)), Math.round(24 * Math.sin(aa)), 6);
  }

  // ---------------------------------------------------------------- 8) cherry trees
  const tree = (cx, by, cz, size) => {
    const th = 4 + size;
    for (let y = 1; y <= th; y++) put(cx, by + y, cz, "minecraft:cherry_log");
    put(cx + 1, by + th - 1, cz, "minecraft:cherry_log");
    put(cx - 1, by + th, cz, "minecraft:cherry_log");
    const rr = 2.6 + size;
    for (let dx = -4; dx <= 4; dx++)
      for (let dz = -4; dz <= 4; dz++)
        for (let dy = -1; dy <= 3; dy++) {
          const d = Math.hypot(dx, dz * 1.05, dy * 1.5);
          if (d > rr || hash(cx + dx, by + dy, cz + dz) < 0.1) continue;
          const k = `${cx + dx}|${by + th + dy}|${cz + dz}`;
          if (B.get(k) === "minecraft:cherry_log") continue;
          put(cx + dx, by + th + dy, cz + dz, PINK);
        }
  };
  for (const [a, rr, s] of [[18, 29, 1], [162, 29, 1], [205, 28, 0], [335, 28, 0], [112, 31, 0], [68, 31, 0], [250, 30, 0], [290, 30, 0]]) {
    const x = Math.round(rr * Math.cos(rad(a))), z = Math.round(rr * Math.sin(rad(a)));
    if (nearExit(x, z, 5)) continue;
    tree(x, H, z, s);
  }
  // little crystal ponds
  for (const [a, rr] of [[30, 25], [150, 25], [210, 25], [330, 25]]) {
    const cx = Math.round(rr * Math.cos(rad(a))), cz = Math.round(rr * Math.sin(rad(a)));
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        if (Math.hypot(dx, dz) > 2.3) continue;
        put(cx + dx, H, cz + dz, "minecraft:light_blue_stained_glass");
        put(cx + dx, H - 1, cz + dz, "minecraft:sea_lantern");
        put(cx + dx, H + 1, cz + dz, "minecraft:air");
      }
  }

  // ---------------------------------------------------------------- 9) glass waterfalls under the edge
  for (let i = 0; i < 30; i++) {
    const a = i * 12 + hash(i, 1, 1) * 6;
    if (EXITS.some((e) => Math.abs(angDiff(a, e)) < 9 || (angDiff(a, e) > 0 && angDiff(a, e) < TURN + 4))) continue; // not on the ramps
    const r = R - 2.5;
    const cx = Math.round(r * Math.cos(rad(a))), cz = Math.round(r * Math.sin(rad(a)));
    const len = 8 + Math.floor(hash(i, 2, 2) * 14);
    for (let w = -1; w <= 1; w++) {
      const x = cx + Math.round(-w * Math.sin(rad(a))), z = cz + Math.round(w * Math.cos(rad(a)));
      const l = len - Math.abs(w) * (3 + Math.floor(hash(i, w, 3) * 4));
      for (let y = H - 1; y >= H - l; y--) {
        if (y < 2) break;
        if (has(x, y, z) && !String(B.get(x + "|" + y + "|" + z)).includes("glass")) continue;
        put(x, y, z, hash(x, y, z) < 0.15 ? "minecraft:white_stained_glass" : pick(GLASS, x, y, z));
      }
    }
  }

  // ---------------------------------------------------------------- 10) the 4 spiral ramps down
  for (const a0 of EXITS) {
    for (let x = -46; x <= 46; x++)
      for (let z = -46; z <= 46; z++) {
        const r = Math.hypot(x, z);
        if (r < RAMP_IN - 0.5 || r > RAMP_OUT + 0.5) continue;
        const d = angDiff(angOf(x, z), a0); // > 0: further round (down)
        const land = Math.abs(r * Math.sin(rad(d))) <= 2.6 && Math.abs(d) < 30; // the landing at the top
        if (!(d >= 0 && d <= TURN + 2) && !land) continue;
        const L = Math.round(35.5 * rad(Math.max(0, d - 3))); // 35.5 < the inner radius: two blocks side by side never differ by more than half a block
        const top = H + 1 - L * 0.5; // where the feet are
        if (top < 0.5) continue;
        const side = r < RAMP_IN + 0.5 || r > RAMP_OUT - 0.5 || (d < 0 && Math.abs(r * Math.sin(rad(d))) > 2);
        const ft = Math.ceil(top);
        if (Number.isInteger(top)) put(x, top - 1, z, side ? "minecraft:quartz_bricks" : pick(["minecraft:smooth_quartz", "minecraft:calcite"], x, 12, z));
        else put(x, Math.floor(top), z, side ? "minecraft:quartz_bricks" : "minecraft:smooth_quartz_slab");
        // a hedge on the sides (the inner one only where it doesn't touch the island)
        if (side && !(land && d < 3 && r < RAMP_IN + 0.5)) {
          put(x, ft, z, L % 7 === 3 ? "minecraft:quartz_pillar" : hash(x, 13, z) < 0.3 ? FLEAF : LEAF);
          if (L % 7 === 3) put(x, ft + 1, z, "minecraft:lantern");
        } else for (let h = 0; h < 3; h++) put(x, ft + h, z, "minecraft:air");
      }
  }

  // ---------------------------------------------------------------- 11) 4 small floating islands (view only)
  for (const a of [0, 90, 180, 270]) {
    const cx = Math.round(47 * Math.cos(rad(a + 8))), cz = Math.round(47 * Math.sin(rad(a + 8)));
    const top = H + 6 + Math.round(hash(a, 4, 4) * 5);
    for (let dx = -7; dx <= 7; dx++)
      for (let dz = -7; dz <= 7; dz++) {
        const r = Math.hypot(dx, dz);
        if (r > 6.3) continue;
        const bottom = Math.round(top - 2 - (6.3 - r) * 1.3 - hash(cx + dx, 0, cz + dz) * 2);
        for (let y = bottom; y <= top; y++) put(cx + dx, y, cz + dz, y === top ? "minecraft:grass_block" : y >= top - 1 ? "minecraft:dirt" : pick(STONE, cx + dx, y, cz + dz));
        if (r > 5.4 && hash(dx, 9, dz) < 0.5) for (let y = top - 1; y > top - 7 - hash(dx, 8, dz) * 8; y--) put(cx + dx, y, cz + dz, pick(GLASS, dx, y, dz)); // its own falls
        else if (r < 5 && hash(dx, 7, dz) < 0.3) put(cx + dx, top + 1, cz + dz, pick(FLOWERS, dx, 1, dz));
      }
    tree(cx, top, cz, 0);
  }
  return B;
}
