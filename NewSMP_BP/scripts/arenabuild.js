import { system, BlockPermutation } from "@minecraft/server";
import { notify } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  ARENA BUILDS — the same light bowl for the 3 arenas, each in its theme.
//    • the FIGHT FLOOR: a circle 37 wide (radius 18) on the ground, a low wall
//      around it and an invisible barrier wall + ceiling (13 high): nobody
//      jumps, pearls or flies out (or in)
//    • the STANDS: 3 rows of seats around the floor
//    • the CONCOURSE: a walkway around everything, 4 blocks up, with a rail,
//      pillars with lights, and 4 ramps down to the ground (no jumping)
//    • decorations outside in the theme (giant flowers / crystals / rainbow)
//  ~64 x 64 blocks, about 12,000 blocks, normal blocks only (no water, no
//  entities, no redstone): it never lags. Built once by an admin, a little
//  every tick (runJob).
// ======================================================================
export const RF = 18; // fight floor radius
export const CONCOURSE_Y = 4; // walkway height
export const OUTER_R = 34; // the whole build fits in this radius (+ ramps)
export const FIGHT_H = 13; // barrier ceiling height

export const THEMES = {
  jungle: {
    floor: ["minecraft:moss_block", "minecraft:mud_bricks", "minecraft:packed_mud", "minecraft:mossy_cobblestone"],
    ring: "minecraft:lime_glazed_terracotta", center: "minecraft:emerald_block",
    wall: "minecraft:mud_brick_wall", stone: ["minecraft:mud_bricks", "minecraft:packed_mud", "minecraft:mossy_stone_bricks"],
    seat: "minecraft:mud_brick_slab", path: ["minecraft:moss_block", "minecraft:mud_bricks"], rail: "minecraft:mossy_cobblestone_wall",
    pillar: "minecraft:stripped_jungle_log", light: "minecraft:ochre_froglight", lamp: "minecraft:lantern",
    deco: "flowers",
  },
  sky: {
    floor: ["minecraft:quartz_block", "minecraft:smooth_quartz", "minecraft:calcite", "minecraft:white_concrete"],
    ring: "minecraft:pink_glazed_terracotta", center: "minecraft:pink_concrete",
    wall: "minecraft:quartz_pillar", stone: ["minecraft:quartz_bricks", "minecraft:calcite", "minecraft:smooth_quartz"],
    seat: "minecraft:smooth_quartz_slab", path: ["minecraft:smooth_quartz", "minecraft:moss_block"], rail: "minecraft:diorite_wall",
    pillar: "minecraft:quartz_pillar", light: "minecraft:sea_lantern", lamp: "minecraft:soul_lantern",
    deco: "crystals",
  },
  chaos: {
    floor: ["minecraft:red_concrete", "minecraft:orange_concrete", "minecraft:yellow_concrete", "minecraft:lime_concrete",
      "minecraft:light_blue_concrete", "minecraft:blue_concrete", "minecraft:purple_concrete", "minecraft:magenta_concrete"],
    ring: "minecraft:white_concrete", center: "minecraft:gold_block",
    wall: "minecraft:polished_blackstone_wall", stone: ["minecraft:black_concrete", "minecraft:gray_concrete", "minecraft:polished_blackstone_bricks"],
    seat: "minecraft:polished_blackstone_slab", path: ["minecraft:black_concrete", "minecraft:white_concrete"], rail: "minecraft:polished_blackstone_wall",
    pillar: "minecraft:polished_blackstone_bricks", light: "minecraft:pearlescent_froglight", lamp: "minecraft:lantern",
    deco: "rainbow",
  },
};

function hash(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const pick = (list, x, y, z) => list[Math.floor(hash(x, y, z) * list.length)];
const EXITS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const inExitBand = (x, z) => EXITS.some(([dx, dz]) => (dx ? Math.abs(z) <= 2 && Math.sign(x) === dx : Math.abs(x) <= 2 && Math.sign(z) === dz));

/** every block of an arena: Map "x|y|z" (relative to the floor centre, floor = y 0) -> block id */
export function design(themeKey) {
  const T = THEMES[themeKey];
  const B = new Map();
  const put = (x, y, z, id) => B.set(`${x}|${y}|${z}`, id);
  const R2 = OUTER_R + 1;
  for (let x = -R2; x <= R2; x++) {
    for (let z = -R2; z <= R2; z++) {
      const r = Math.hypot(x, z);
      const ang = Math.atan2(z, x);
      // the fight floor
      if (r <= RF + 0.5) {
        let id;
        if (r < 2.5) id = T.center;
        else if (Math.abs(r - 7) < 0.6 || Math.abs(r - 13) < 0.6) id = T.ring;
        else if (themeKey === "chaos") id = T.floor[Math.floor(((ang + Math.PI) / (2 * Math.PI)) * 16) % T.floor.length]; // rainbow slices
        else if (themeKey === "sky" && r < 6 && Math.abs(Math.sin(ang * 2)) * r > 2.8) id = "minecraft:light_blue_concrete"; // a butterfly
        else id = pick(T.floor, x, 0, z);
        put(x, -1, z, id);
        put(x, -2, z, pick(T.stone, x, -2, z));
        for (let y = 0; y < FIGHT_H; y++) put(x, y, z, "minecraft:air"); // room to fight (up to the ceiling)
        put(x, FIGHT_H, z, "minecraft:barrier"); // the invisible ceiling
        continue;
      }
      // the low wall + the invisible barrier wall above it
      if (r <= RF + 1.5) {
        for (let y = -2; y <= 2; y++) put(x, y, z, y === 2 ? T.wall : pick(T.stone, x, y, z));
        for (let y = 3; y <= FIGHT_H; y++) put(x, y, z, "minecraft:barrier");
        continue;
      }
      // the stands: 3 rows of seats going up
      if (r < RF + 7.5) {
        const row = Math.min(2, Math.floor((r - (RF + 1.5)) / 2)); // 0, 1, 2
        const top = 1 + row;
        for (let y = -2; y < top; y++) put(x, y, z, pick(T.stone, x, y, z));
        put(x, top, z, (r - (RF + 1.5)) % 2 < 1 ? T.seat : pick(T.stone, x, top, z));
        for (let y = top + 1; y <= CONCOURSE_Y + 3; y++) put(x, y, z, "minecraft:air");
        continue;
      }
      // the concourse (walkway) — open air above, a solid ring under it
      if (r < RF + 11.5) {
        for (let y = -2; y < CONCOURSE_Y; y++) put(x, y, z, pick(T.stone, x, y, z));
        put(x, CONCOURSE_Y, z, Math.abs(r - (RF + 9.5)) < 0.5 ? T.ring : pick(T.path, x, CONCOURSE_Y, z));
        for (let y = CONCOURSE_Y + 1; y <= CONCOURSE_Y + 4; y++) put(x, y, z, "minecraft:air");
        continue;
      }
      // the outer rail with pillars (not on the 4 ways out)
      if (r < RF + 12.5) {
        for (let y = -2; y <= CONCOURSE_Y; y++) put(x, y, z, pick(T.stone, x, y, z));
        if (inExitBand(x, z)) continue;
        const pillar = Math.abs(((ang * 180) / Math.PI + 360 + 15) % 30 - 15) < 1.6;
        if (pillar) {
          for (let y = CONCOURSE_Y + 1; y <= CONCOURSE_Y + 6; y++) put(x, y, z, T.pillar);
          put(x, CONCOURSE_Y + 7, z, T.light);
        } else put(x, CONCOURSE_Y + 1, z, T.rail);
      }
    }
  }
  // lanterns on the inner side of the concourse
  for (let a = 0; a < 360; a += 30) {
    const t = ((a + 15) * Math.PI) / 180;
    const x = Math.round((RF + 8) * Math.cos(t)), z = Math.round((RF + 8) * Math.sin(t));
    if (!inExitBand(x, z)) put(x, CONCOURSE_Y + 1, z, T.lamp);
  }
  // 4 ramps from the concourse down to the ground (half a block per step)
  EXITS.forEach(([dx, dz]) => {
    for (let d = 0; ; d++) {
      const top = CONCOURSE_Y + 1 - d * 0.5;
      if (top <= 0.5) break;
      const along = RF + 11 + d;
      for (let w = -2; w <= 2; w++) {
        const x = dx ? dx * along : w, z = dz ? dz * along : w;
        const edge = Math.abs(w) === 2;
        if (Number.isInteger(top)) put(x, top - 1, z, edge ? T.stone[0] : T.path[0]);
        else put(x, Math.floor(top), z, T.seat);
        for (let h = 0; h < 3; h++) if (!edge) put(x, Math.ceil(top) + h, z, "minecraft:air");
        if (edge) put(x, Math.ceil(top), z, T.rail);
      }
    }
  });
  decorate(T, put);
  // a closed stone room under the centre: the Chaos Arena keeps players' items there for a moment
  for (let x = -1; x <= 3; x++) for (let y = -5; y <= -3; y++) for (let z = -1; z <= 1; z++) put(x, y, z, "minecraft:stone");
  return B;
}

function sphere(put, cx, cy, cz, r, id) {
  for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
      for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++) {
        const d = Math.hypot(x - cx, y - cy, z - cz);
        if (d <= r && d > r - 1.3) put(x, y, z, typeof id === "function" ? id(x, y, z) : id);
      }
}
// the outside decorations: 8 big pieces between the ways out
function decorate(T, put) {
  for (let k = 0; k < 8; k++) {
    const a = ((22.5 + k * 45) * Math.PI) / 180;
    const cx = Math.round((OUTER_R - 2) * Math.cos(a)), cz = Math.round((OUTER_R - 2) * Math.sin(a));
    if (T.deco === "flowers") {
      // a giant flower: a stem and a big round head (red / pink / orange, like the carnivorous plants)
      const h = 9 + (k % 3) * 2;
      for (let y = 0; y < h; y++) {
        put(cx, y, cz, "minecraft:green_concrete");
        if (y % 3 === 1) put(cx + (y % 2 ? 1 : -1), y, cz, "minecraft:azalea_leaves");
      }
      const head = ["minecraft:red_concrete", "minecraft:magenta_concrete", "minecraft:orange_concrete"][k % 3];
      sphere(put, cx, h + 2, cz, 3, (x, y, z) => (hash(x, y, z) < 0.25 ? "minecraft:yellow_concrete" : head));
      put(cx, h + 2, cz, "minecraft:shroomlight");
    } else if (T.deco === "crystals") {
      // blue ice crystals and a pink tree
      if (k % 2 === 0) {
        for (let y = 0; y < 12; y++) {
          const w = Math.max(0, 2 - Math.floor(y / 4));
          for (let dx = -w; dx <= w; dx++)
            for (let dz = -w; dz <= w; dz++) if (Math.abs(dx) + Math.abs(dz) <= w) put(cx + dx, y, cz + dz, y > 8 ? "minecraft:light_blue_stained_glass" : y % 4 === 0 ? "minecraft:blue_ice" : "minecraft:packed_ice");
        }
        put(cx, 12, cz, "minecraft:sea_lantern");
      } else {
        for (let y = 0; y < 6; y++) put(cx, y, cz, "minecraft:cherry_log");
        sphere(put, cx, 7, cz, 3, (x, y, z) => (hash(x, y, z) < 0.2 ? "minecraft:pink_concrete" : "minecraft:cherry_leaves"));
      }
    } else {
      // rainbow towers with a gold top
      const C = ["red", "orange", "yellow", "lime", "light_blue", "blue", "purple", "magenta"];
      for (let y = 0; y < 12; y++) {
        const id = `minecraft:${C[(y + k) % C.length]}_concrete`;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (Math.abs(dx) + Math.abs(dz) < 2) put(cx + dx, y, cz + dz, id);
      }
      sphere(put, cx, 13, cz, 2, "minecraft:gold_block");
      put(cx, 13, cz, "minecraft:glowstone");
    }
  }
}

let building = false;
export const arenaBuilding = () => building;
/** build an arena at the admin's feet. onDone(origin) */
export function buildArena(admin, themeKey, label, onDone) {
  return buildFrom(admin, design(themeKey), label, onDone);
}
/** build any design (Map "x|y|z" -> id) at the admin's feet, a little every tick */
export function buildFrom(admin, map, label, onDone) {
  if (building) return notify(admin, "§cSomething is being built already");
  building = true;
  const dim = admin.dimension;
  const o = { x: Math.floor(admin.location.x), y: Math.floor(admin.location.y), z: Math.floor(admin.location.z) };
  const blocks = [...map];
  try {
    dim.runCommand(`tickingarea add circle ${o.x} ${o.y} ${o.z} 4 smp_arena_build true`);
  } catch {}
  admin.sendMessage(`§d⚔ Building ${label}§d: §f${blocks.length.toLocaleString("en-US")}§d blocks. Stay close.`);
  const perms = new Map();
  const perm = (id) => {
    if (!perms.has(id)) {
      try {
        perms.set(id, BlockPermutation.resolve(id));
      } catch {
        perms.set(id, null);
      }
    }
    return perms.get(id);
  };
  let done = 0, failed = 0;
  function* job() {
    for (const [key, id] of blocks) {
      const [x, y, z] = key.split("|").map(Number);
      try {
        const b = dim.getBlock({ x: o.x + x, y: o.y + y, z: o.z + z });
        const p = perm(id);
        if (b && p) b.setPermutation(p);
        else failed++;
      } catch {
        failed++;
      }
      if (++done % 1500 === 0) {
        try {
          if (admin.isValid) notify(admin, `§dBuilding: ${Math.floor((done / blocks.length) * 100)}%`);
        } catch {}
      }
      yield;
    }
    building = false;
    try {
      dim.runCommand("tickingarea remove smp_arena_build");
    } catch {}
    log("ADMIN", admin.name ?? "?", `built ${label.replace(/§./g, "")} (${done - failed} blocks)`);
    onDone?.({ dim: dim.id, ...o });
  }
  system.runJob(job());
}
