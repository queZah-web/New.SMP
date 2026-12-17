import { system, world, BlockTypes } from "@minecraft/server";
import { notify } from "./notify.js";
import { Grid, M, HALF, Y0, YTOP, MAT_NAMES } from "./village/generator.js";
import { generate } from "./village/village.js";
import { boxes } from "./village/boxes.js";

// ======================================================================
//  🏘 THE VILLAGE SPAWN (v3.43) — a 200 x 200 medieval village with the
//  spawn square, the arena, houses, a river, mountains with waterfalls.
//  /opr → Spawn → Build the Spawn. It is built where the old spawn was
//  (that one is replaced completely) or around the admin.
//  How: the village is designed in memory (a voxel grid), then placed with
//  as few /fill commands as possible, ~38 ms of work per tick, with 4
//  ticking areas so the whole place is loaded. Only while building.
//  Everything is relative: world = grid + offset (ox, oy, oz).
// ======================================================================
const BUDGET_MS = 38;
const TA = ["smp_vq1", "smp_vq2", "smp_vq3", "smp_vq4"];
const QUADS = [[-HALF, -HALF, -1, -1], [0, -HALF, HALF - 1, -1], [-HALF, 0, -1, HALF - 1], [0, 0, HALF - 1, HALF - 1]];

// material -> candidate Bedrock block ids (first one that exists wins)
const BLOCKS = {
  air: ["minecraft:air"], stone: ["minecraft:stone"], deepslate: ["minecraft:deepslate"],
  dirt: ["minecraft:dirt"], grass: ["minecraft:grass_block", "minecraft:grass"],
  moss: ["minecraft:moss_block"], mossy_cobble: ["minecraft:mossy_cobblestone"],
  cobble: ["minecraft:cobblestone"], andesite: ["minecraft:andesite", "minecraft:stone"],
  tuff: ["minecraft:tuff", "minecraft:stone"], gravel: ["minecraft:gravel"], sand: ["minecraft:sand"],
  clay: ["minecraft:clay"], water: ["minecraft:water"],
  stone_bricks: ["minecraft:stone_bricks", "minecraft:stonebrick"],
  mossy_stone_bricks: ["minecraft:mossy_stone_bricks", "minecraft:stone_bricks", "minecraft:stonebrick"],
  cracked_stone_bricks: ["minecraft:cracked_stone_bricks", "minecraft:stone_bricks", "minecraft:stonebrick"],
  lily: ["minecraft:waterlily", "minecraft:lily_pad"], coarse_dirt: ["minecraft:coarse_dirt", "minecraft:dirt"],
  smooth_stone: ["minecraft:smooth_stone"], podzol: ["minecraft:podzol"], calcite: ["minecraft:calcite"],
  // phase 2+
  quartz: ["minecraft:quartz_block"],
  smooth_quartz: ["minecraft:smooth_quartz", "minecraft:quartz_block"],
  quartz_pillar: ["minecraft:quartz_pillar", 'minecraft:quartz_block ["chisel_type"="lines","pillar_axis"="y"]', "minecraft:quartz_block"],
  quartz_bricks: ["minecraft:quartz_bricks", "minecraft:quartz_block"],
  chiseled_quartz: ["minecraft:chiseled_quartz_block", "minecraft:quartz_block"],
  white_concrete: ["minecraft:white_concrete", 'minecraft:concrete ["color"="white"]'],
  purple_concrete: ["minecraft:purple_concrete", 'minecraft:concrete ["color"="purple"]'],
  cyan_concrete: ["minecraft:cyan_concrete", 'minecraft:concrete ["color"="cyan"]'],
  light_gray_concrete: ["minecraft:light_gray_concrete", 'minecraft:concrete ["color"="silver"]'],
  amethyst: ["minecraft:amethyst_block"],
  amethyst_cluster: ['minecraft:amethyst_cluster ["minecraft:block_face"="up"]', "minecraft:amethyst_cluster"],
  purpur: ["minecraft:purpur_block"],
  stripped_birch: ["minecraft:stripped_birch_log", "minecraft:birch_log"],
  leaves_oak: ['minecraft:oak_leaves ["persistent_bit"=true]', 'minecraft:leaves ["old_leaf_type"="oak","persistent_bit"=true]'],
  leaves_azalea: ['minecraft:azalea_leaves ["persistent_bit"=true]'],
  leaves_dark: ['minecraft:dark_oak_leaves ["persistent_bit"=true]', 'minecraft:leaves2 ["new_leaf_type"="dark_oak","persistent_bit"=true]'],
  leaves_flower: ['minecraft:azalea_leaves_flowered ["persistent_bit"=true]'],
  stairs_n: ['minecraft:quartz_stairs ["weirdo_direction"=3]'],
  stairs_s: ['minecraft:quartz_stairs ["weirdo_direction"=2]'],
  stairs_e: ['minecraft:quartz_stairs ["weirdo_direction"=0]'],
  stairs_w: ['minecraft:quartz_stairs ["weirdo_direction"=1]'],
  purple_glass: ["minecraft:purple_stained_glass", 'minecraft:stained_glass ["color"="purple"]'],
  cyan_glass: ["minecraft:cyan_stained_glass", 'minecraft:stained_glass ["color"="cyan"]'],
  sea_lantern: ["minecraft:sea_lantern", "minecraft:sealantern"],
  crying_obsidian: ["minecraft:crying_obsidian"],
  iron_block: ["minecraft:iron_block"], beacon: ["minecraft:beacon"],
  spruce_planks: ["minecraft:spruce_planks", 'minecraft:planks ["wood_type"="spruce"]'],
  dark_oak_planks: ["minecraft:dark_oak_planks", 'minecraft:planks ["wood_type"="dark_oak"]'],
  spruce_log: ["minecraft:spruce_log"],
  spruce_fence: ["minecraft:spruce_fence", 'minecraft:fence ["wood_type"="spruce"]'],
  white_wool: ["minecraft:white_wool", 'minecraft:wool ["color"="white"]'],
  purple_wool: ["minecraft:purple_wool", 'minecraft:wool ["color"="purple"]'],
  blue_wool: ["minecraft:blue_wool", 'minecraft:wool ["color"="blue"]'],
  deepslate_tiles: ["minecraft:deepslate_tiles"], deepslate_bricks: ["minecraft:deepslate_bricks"],
  polished_deepslate: ["minecraft:polished_deepslate"],
  polished_andesite: ["minecraft:polished_andesite", "minecraft:andesite"],
  red_terracotta: ["minecraft:red_terracotta", 'minecraft:stained_hardened_clay ["color"="red"]'],
  gold_block: ["minecraft:gold_block"], iron_bars: ["minecraft:iron_bars"], barrel: ["minecraft:barrel"],
  // phase 3
  end_rod: ["minecraft:end_rod"], lantern: ["minecraft:lantern"],
  oak_log: ["minecraft:oak_log"], dark_oak_log: ["minecraft:dark_oak_log"],
  cherry_leaves: ['minecraft:cherry_leaves ["persistent_bit"=true]'],
  magenta_wool: ["minecraft:magenta_wool", 'minecraft:wool ["color"="magenta"]'],
  flower_red: ["minecraft:poppy"], flower_yellow: ["minecraft:dandelion", "minecraft:yellow_flower"],
  flower_allium: ["minecraft:allium"], flower_blue: ["minecraft:cornflower"],
  flower_white: ["minecraft:oxeye_daisy"], flower_bluet: ["minecraft:azure_bluet"],
  flower_lily: ["minecraft:lily_of_the_valley"],
  short_grass: ["minecraft:short_grass", "minecraft:tallgrass"], fern: ["minecraft:fern", "minecraft:short_grass"],
  bush: ["minecraft:azalea"], bush_flower: ["minecraft:flowering_azalea"], hay_block: ["minecraft:hay_block"],
  // floating lobby
  end_stone: ["minecraft:end_stone"], end_bricks: ["minecraft:end_bricks"],
  end_stairs_n: ['minecraft:end_brick_stairs ["weirdo_direction"=3]'],
  end_stairs_s: ['minecraft:end_brick_stairs ["weirdo_direction"=2]'],
  end_stairs_e: ['minecraft:end_brick_stairs ["weirdo_direction"=0]'],
  end_stairs_w: ['minecraft:end_brick_stairs ["weirdo_direction"=1]'],
  purpur_pillar: ['minecraft:purpur_pillar ["pillar_axis"="y"]', "minecraft:purpur_block"],
  blackstone: ["minecraft:blackstone"], polished_blackstone: ["minecraft:polished_blackstone"],
  blackstone_bricks: ["minecraft:polished_blackstone_bricks"],
  chiseled_blackstone: ["minecraft:chiseled_polished_blackstone", "minecraft:polished_blackstone"],
  gilded_blackstone: ["minecraft:gilded_blackstone", "minecraft:gold_block"],
  obsidian: ["minecraft:obsidian"], glowstone: ["minecraft:glowstone"], shroomlight: ["minecraft:shroomlight", "minecraft:glowstone"],
  ochre_froglight: ["minecraft:ochre_froglight", "minecraft:glowstone"],
  pearl_froglight: ["minecraft:pearlescent_froglight", "minecraft:sea_lantern"],
  magenta_glass: ["minecraft:magenta_stained_glass", 'minecraft:stained_glass ["color"="magenta"]'],
  iron_chain: ['minecraft:iron_chain ["pillar_axis"="y"]', "minecraft:chain", "minecraft:iron_bars"],
  dark_oak_fence: ["minecraft:dark_oak_fence", 'minecraft:fence ["wood_type"="dark_oak"]'],
  smooth_sandstone: ["minecraft:smooth_sandstone"], cut_sandstone: ["minecraft:cut_sandstone"],
  moss_carpet: ["minecraft:moss_carpet"], purple_terracotta: ["minecraft:purple_terracotta"],
  cluster_down: ['minecraft:amethyst_cluster ["minecraft:block_face"="down"]'],
  cherry_log: ['minecraft:cherry_log ["pillar_axis"="y"]', "minecraft:dark_oak_log"],
  tinted_glass: ["minecraft:tinted_glass"], budding_amethyst: ["minecraft:budding_amethyst", "minecraft:amethyst_block"],
  // medieval village
  spruce_leaves: ['minecraft:spruce_leaves ["persistent_bit"=true]', 'minecraft:leaves ["old_leaf_type"="spruce","persistent_bit"=true]'],
  birch_log: ["minecraft:birch_log"], birch_leaves: ['minecraft:birch_leaves ["persistent_bit"=true]'],
  glass_pane: ["minecraft:glass_pane"], mangrove_planks: ["minecraft:mangrove_planks", "minecraft:red_terracotta"],
  roof_n: ['minecraft:mangrove_stairs ["weirdo_direction"=3]'], roof_s: ['minecraft:mangrove_stairs ["weirdo_direction"=2]'],
  roof_e: ['minecraft:mangrove_stairs ["weirdo_direction"=0]'], roof_w: ['minecraft:mangrove_stairs ["weirdo_direction"=1]'],
  sb_stairs_n: ['minecraft:stone_brick_stairs ["weirdo_direction"=3]'], sb_stairs_s: ['minecraft:stone_brick_stairs ["weirdo_direction"=2]'],
  sb_stairs_e: ['minecraft:stone_brick_stairs ["weirdo_direction"=0]'], sb_stairs_w: ['minecraft:stone_brick_stairs ["weirdo_direction"=1]'],
  ws_n: ['minecraft:spruce_stairs ["weirdo_direction"=3]'], ws_s: ['minecraft:spruce_stairs ["weirdo_direction"=2]'],
  ws_e: ['minecraft:spruce_stairs ["weirdo_direction"=0]'], ws_w: ['minecraft:spruce_stairs ["weirdo_direction"=1]'],
  ladder_n: ['minecraft:ladder ["facing_direction"=2]'], ladder_s: ['minecraft:ladder ["facing_direction"=3]'],
  ladder_w: ['minecraft:ladder ["facing_direction"=4]'], ladder_e: ['minecraft:ladder ["facing_direction"=5]'],
  furnace_n: ['minecraft:furnace ["minecraft:cardinal_direction"="north"]', "minecraft:furnace"],
  furnace_s: ['minecraft:furnace ["minecraft:cardinal_direction"="south"]', "minecraft:furnace"],
  furnace_e: ['minecraft:furnace ["minecraft:cardinal_direction"="east"]', "minecraft:furnace"],
  furnace_w: ['minecraft:furnace ["minecraft:cardinal_direction"="west"]', "minecraft:furnace"],
  campfire: ["minecraft:campfire"], wheat: ['minecraft:wheat ["growth"=7]'],
  farmland: ['minecraft:farmland ["moisturized_amount"=7]'], snow: ["minecraft:snow"], oak_planks: ["minecraft:oak_planks"],
  red_wool: ["minecraft:red_wool"], yellow_wool: ["minecraft:yellow_wool"], lime_wool: ["minecraft:lime_wool"], orange_wool: ["minecraft:orange_wool"],
  blue_glass: ["minecraft:blue_stained_glass"], lime_glass: ["minecraft:lime_stained_glass"],
  red_glass: ["minecraft:red_stained_glass"], orange_glass: ["minecraft:orange_stained_glass"],
  chiseled_stone_bricks: ["minecraft:chiseled_stone_bricks", "minecraft:stone_bricks"],
  fall_water: ["minecraft:air"], lantern_hang: ['minecraft:lantern ["hanging"=true]', "minecraft:lantern"],
  pumpkin: ["minecraft:pumpkin"], melon: ["minecraft:melon_block"], grass_path: ["minecraft:grass_path", "minecraft:coarse_dirt"],
  bookshelf: ["minecraft:bookshelf"], crafting_table: ["minecraft:crafting_table"], chest: ["minecraft:chest"],
  cauldron: ["minecraft:cauldron"], enchanting_table: ["minecraft:enchanting_table"], brewing_stand: ["minecraft:brewing_stand"],
  composter: ["minecraft:composter"], cartography_table: ["minecraft:cartography_table"],
  red_carpet: ["minecraft:red_carpet"], brown_carpet: ["minecraft:brown_carpet"],
  pressure_plate: ["minecraft:spruce_pressure_plate"],
  leaf_litter: ['minecraft:leaf_litter ["growth"=3]', "minecraft:short_grass"],
  wildflowers: ['minecraft:wildflowers ["growth"=3]', "minecraft:dandelion"],
  pink_petals: ['minecraft:pink_petals ["growth"=3]', "minecraft:allium"],
  firefly_bush: ["minecraft:firefly_bush", "minecraft:fern"], leafy_bush: ["minecraft:bush", "minecraft:azalea"],
  mushroom_brown: ["minecraft:brown_mushroom"], mushroom_red: ["minecraft:red_mushroom"],
  log_x: ['minecraft:oak_log ["pillar_axis"="x"]'], log_z: ['minecraft:oak_log ["pillar_axis"="z"]'],
  reeds: ["minecraft:reeds", "minecraft:sugar_cane"], carved_pumpkin: ["minecraft:carved_pumpkin", "minecraft:pumpkin"],
  // invisible light (no monsters spawn): the new id, the old one with a state, or nothing
  light: ["minecraft:light_block_14", 'minecraft:light_block ["block_light_level"=14]', "minecraft:air"],
};


// Pass order avoids glitches: solids bottom-up, then clear air top-down
// (so old sand/gravel never falls in), then water & plants bottom-up.
const LATE = new Set(["water", "lily", "sand", "gravel", "flower_red", "flower_yellow", "flower_allium",
  "flower_blue", "flower_white", "flower_bluet", "flower_lily", "short_grass", "fern", "bush", "bush_flower",
  "lantern", "end_rod", "amethyst_cluster", "cluster_down", "moss_carpet", "lantern_hang", "red_carpet", "brown_carpet",
  "pressure_plate", "ladder_n", "ladder_s", "ladder_e", "ladder_w", "wheat", "campfire", "reeds", "leaf_litter", "wildflowers", "pink_petals", "firefly_bush",
  "leafy_bush", "mushroom_brown", "mushroom_red", "light"].map((n) => M[n]));
const PASSES = [
  { include: (m) => m !== M.air && !LATE.has(m), topDown: false },
  { include: (m) => m === M.air, topDown: true },
  { include: (m) => LATE.has(m), topDown: false },
];


function resolvePalette() {
  return MAT_NAMES.map((name) => {
    const list = BLOCKS[name] || ["minecraft:stone"];
    return list.find((id) => BlockTypes.get(id.split(" ")[0])) || "minecraft:stone";
  });
}

let busy = false;
export const villageBusy = () => busy;
const bar = (msg) => {
  for (const p of world.getAllPlayers()) {
    try {
      notify(p, msg);
    } catch {}
  }
};
const run = (dim, cmd) => {
  try {
    return dim.runCommand(cmd).successCount > 0;
  } catch {
    return false;
  }
};

// runs a generator: ~BUDGET_MS of work every tick
function pump(gen) {
  return new Promise((resolve, reject) => {
    const id = system.runInterval(() => {
      const t = Date.now();
      try {
        while (Date.now() - t < BUDGET_MS) {
          if (gen.next().done) {
            system.clearRun(id);
            resolve();
            return;
          }
        }
      } catch (e) {
        system.clearRun(id);
        reject(e);
      }
    }, 1);
  });
}

function allLoaded(dim, o) {
  for (let cx = -HALF; cx < HALF; cx += 16)
    for (let cz = -HALF; cz < HALF; cz += 16) {
      try {
        if (!dim.getBlock({ x: cx + o.x, y: 64 + o.y, z: cz + o.z })) return false;
      } catch {
        return false;
      }
    }
  try {
    return !!dim.getBlock({ x: HALF - 1 + o.x, y: 64 + o.y, z: HALF - 1 + o.z });
  } catch {
    return false;
  }
}

/** the vertical offset for a place: the village ground (y 64) = the block under the feet */
export function villageOffset(dim, x, feetY, z) {
  const min = (dim.heightRange?.min ?? -64) + 2, max = (dim.heightRange?.max ?? 320) - 2;
  let oy = Math.floor(feetY) - 65;
  oy = Math.max(min - Y0, Math.min(max - YTOP - 4, oy));
  return { x: Math.floor(x), y: oy, z: Math.floor(z) };
}

/** inside the 200 x 200 village (world coordinates) */
export const inVillage = (o, x, z) => x >= o.x - HALF && x < o.x + HALF && z >= o.z - HALF && z < o.z + HALF;

/**
 * builds the village with its centre at o (world = grid + o).
 * old: the old spawn zone (removed if it is not under the village).
 * onLoaded(dim, o): runs at the end while everything is still loaded (crates, wheels...).
 */
export async function buildVillage(admin, dimId, o, old, onLoaded, lightOnly = false) {
  if (busy) return false;
  busy = true;
  const dim = world.getDimension(dimId);
  const t0 = Date.now();
  const viewY = YTOP + o.y + 3;
  const say = (m) => {
    try {
      if (admin.isValid) admin.sendMessage(`§b[Spawn]§r ${m}`);
    } catch {}
  };
  const near = (p) => {
    const l = p.location;
    return p.dimension.id === dimId && Math.abs(l.x - o.x) < HALF + 8 && Math.abs(l.z - o.z) < HALF + 8;
  };
  try {
    // 1) a glass platform high above, so nobody gets stuck in blocks
    if (!lightOnly) run(dim, `fill ${o.x - 2} ${viewY} ${o.z - 2} ${o.x + 2} ${viewY} ${o.z + 2} glass`);
    for (const p of world.getAllPlayers()) {
      try {
        if (near(p) && !lightOnly) p.teleport({ x: o.x + 0.5, y: viewY + 1, z: o.z + 0.5 }, { dimension: dim });
      } catch {}
    }
    // 2) load the whole place
    say("Loading the area...");
    TA.forEach((n) => run(dim, `tickingarea remove ${n}`));
    QUADS.forEach(([x1, z1, x2, z2], i) => run(dim, `tickingarea add ${x1 + o.x} 0 ${z1 + o.z} ${x2 + o.x} 0 ${z2 + o.z} ${TA[i]}`));
    // 3) design it in memory while the chunks load
    say("Designing the village...");
    const G = new Grid();
    await pump(generate(G));
    const pal = resolvePalette();
    for (let i = 0; i < 600 && !allLoaded(dim, o); i += 10) await system.waitTicks(10);
    // the old roulette wheels / leaderboard texts in the place go
    if (!lightOnly) try {
      for (const e of dim.getEntities({ location: { x: o.x - HALF, y: Y0 + o.y - 10, z: o.z - HALF }, volume: { x: HALF * 2, y: YTOP - Y0 + 120, z: HALF * 2 } })) {
        if (e.typeId === "smp:roulette" || e.typeId === "smp:hologram" || e.typeId === "minecraft:item" || e.typeId === "minecraft:xp_orb") e.remove();
      }
    } catch {}
    // 4) place everything
    say("Building...");
    const failed = [];
    const layers = YTOP - Y0 + 2;
    let done = 0;
    await pump((function* () {
      // lightOnly (v3.44): only the hidden light, only into air (a village built before)
      for (const pass of lightOnly ? [{ include: (m) => m === M.light, topDown: false }] : PASSES) {
        for (const b of boxes(G, -HALF, -HALF, HALF - 1, HALF - 1, pass.include, pass.topDown)) {
          if (!b) {
            done++;
            if (done % 3 === 0) bar(`§aBuilding the spawn: ${Math.min(100, Math.round((done / (layers * 3)) * 100))}%`);
            yield;
            continue;
          }
          const cmd = `fill ${b.x1 + o.x} ${b.y1 + o.y} ${b.z1 + o.z} ${b.x2 + o.x} ${b.y2 + o.y} ${b.z2 + o.z} ${pal[b.m]}${lightOnly ? " replace air" : ""}`;
          if (!run(dim, cmd)) failed.push(cmd);
          yield;
        }
      }
    })());
    // 5) again what failed (a chunk that loaded late)
    if (failed.length) {
      await system.waitTicks(40);
      const again = failed.splice(0);
      await pump((function* () {
        for (const c of again) {
          if (!run(dim, c)) failed.push(c);
          yield;
        }
      })());
    }
    run(dim, `fill ${o.x - 2} ${viewY} ${o.z - 2} ${o.x + 2} ${viewY} ${o.z + 2} air`);
    // 6) the sky over the village is cleared (old floating builds)
    if (!lightOnly) bar("§aClearing the sky...");
    const top = Math.min((dim.heightRange?.max ?? 320) - 1, 250 + o.y);
    if (!lightOnly) await pump((function* () {
      for (let y = YTOP + o.y + 1; y <= top; y += 3)
        for (let tx = -HALF; tx < HALF; tx += 100)
          for (let tz = -HALF; tz < HALF; tz += 100) {
            run(dim, `fill ${tx + o.x} ${y} ${tz + o.z} ${tx + o.x + 99} ${Math.min(top, y + 2)} ${tz + o.z + 99} air`);
            yield;
          }
    })());
    // 7) everything of the SMP (spawn point, crates, wheels, boards...)
    try {
      onLoaded?.(dim, o);
    } catch (e) {
      console.warn(`[village] ${e}`);
    }
    // 8) the old spawn, if it was somewhere else: everything above its ground goes
    if (!lightOnly && old && old.dim === dimId && !inVillage(o, old.x, old.z)) await clearOld(dim, old, bar);
    const secs = Math.round((Date.now() - t0) / 1000);
    if (lightOnly) say(`§aDone!§r The hidden light is in (${secs}s).`);
    else say(`§aDone!§r The village spawn was built in ${secs}s${failed.length ? ` §c(${failed.length} parts failed: build it again)` : ""}.`);
    return true;
  } catch (e) {
    say(`§cThe build failed:§r ${e}`);
    return false;
  } finally {
    TA.forEach((n) => run(dim, `tickingarea remove ${n}`));
    run(dim, "tickingarea remove smp_vold");
    busy = false;
  }
}

/** the old spawn somewhere else: air over its ground, in its square */
async function clearOld(dim, z, bar) {
  const r = Math.min(110, (z.sq ?? z.r ?? 60) + 6);
  bar("§aRemoving the old spawn...");
  run(dim, `tickingarea add ${z.x - r} 0 ${z.z - r} ${z.x + r} 0 ${z.z + r} smp_vold`);
  for (let i = 0; i < 300; i += 10) {
    let ok = true;
    try {
      ok = !!dim.getBlock({ x: z.x - r, y: z.y, z: z.z - r }) && !!dim.getBlock({ x: z.x + r, y: z.y, z: z.z + r });
    } catch {
      ok = false;
    }
    if (ok) break;
    await system.waitTicks(10);
  }
  try {
    for (const e of dim.getEntities({ location: { x: z.x - r, y: z.y - 5, z: z.z - r }, volume: { x: r * 2, y: 90, z: r * 2 } }))
      if (e.typeId === "smp:roulette" || e.typeId === "smp:hologram") e.remove();
  } catch {}
  const top = Math.min((dim.heightRange?.max ?? 320) - 1, z.y + 80);
  await pump((function* () {
    for (let y = z.y; y <= top; y += 2)
      for (let x = z.x - r; x <= z.x + r; x += 70) {
        run(dim, `fill ${x} ${y} ${z.z - r} ${Math.min(z.x + r, x + 69)} ${Math.min(top, y + 1)} ${z.z + r} air`);
        yield;
      }
  })());
  run(dim, "tickingarea remove smp_vold");
}

/**
 * v3.58: rebuilds only some parts of a village that is built already (the
 * same design, so everything else stays as it is). regions: grid boxes
 * [x1, z1, x2, z2] (full height). A ticking area keeps each part loaded.
 */
export async function rebuildRegions(dimId, o, regions, onDone) {
  if (busy) return false;
  busy = true;
  const dim = world.getDimension(dimId);
  const names = regions.map((_, i) => `smp_vr${i}`);
  try {
    regions.forEach(([x1, z1, x2, z2], i) => {
      run(dim, `tickingarea remove ${names[i]}`);
      run(dim, `tickingarea add ${x1 + o.x} 0 ${z1 + o.z} ${x2 + o.x} 0 ${z2 + o.z} ${names[i]}`);
    });
    const G = new Grid();
    await pump(generate(G));
    const pal = resolvePalette();
    const loaded = () =>
      regions.every(([x1, z1, x2, z2]) => {
        try {
          return !!dim.getBlock({ x: x1 + o.x, y: 64 + o.y, z: z1 + o.z }) && !!dim.getBlock({ x: x2 + o.x, y: 64 + o.y, z: z2 + o.z });
        } catch {
          return false;
        }
      });
    for (let i = 0; i < 600 && !loaded(); i += 10) await system.waitTicks(10);
    if (!loaded()) return false;
    await pump((function* () {
      for (const [x1, z1, x2, z2] of regions)
        for (const pass of PASSES)
          for (const b of boxes(G, x1, z1, x2, z2, pass.include, pass.topDown)) {
            if (b) run(dim, `fill ${b.x1 + o.x} ${b.y1 + o.y} ${b.z1 + o.z} ${b.x2 + o.x} ${b.y2 + o.y} ${b.z2 + o.z} ${pal[b.m]}`);
            yield;
          }
    })());
    try {
      onDone?.(dim, o);
    } catch (e) {
      console.warn(`[village] ${e}`);
    }
    return true;
  } catch (e) {
    console.warn(`[village] rebuild: ${e}`);
    return false;
  } finally {
    names.forEach((n) => run(dim, `tickingarea remove ${n}`));
    busy = false;
  }
}
