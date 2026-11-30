import { system, world, ItemStack, GameMode } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced, GLASS_DARK } from "./chestui.js";
import { balanceItem, getMoney, takeMoney } from "./economy.js";
import { getIcon } from "./icons.js";
import { ICON, fail, fmt, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";
import { inEvent } from "./events.js";

// ======================================================================
//  MINING TOOLS (/tools) — bought once, then switched on / off any time
//   * TIMBER     sneak + axe on a log      → the whole tree falls
//   * VEIN MINER sneak + pickaxe on an ore → every touching ore of that kind
//                (Fortune and Silk Touch work, normal XP)
//   * HAMMER     your pickaxe mines 3x3 in the direction you mine
//   * MAGNET     FREE — items around you come to you
//  The tool never breaks from these: they stop when it is almost broken.
//  Admin: /opr → Edit → Mining Tools (prices, on / off)
// ======================================================================
export const toolDefaults = { tTimberOn: true, tTimberPrice: 750, tVeinOn: true, tVeinPrice: 1000, tHammerOn: true, tHammerPrice: 1000, tMagnetOn: true, tMax: 128 };
export const tcfg = () => ({ ...toolDefaults, ...getSettings() });

function tstate(p) {
  try {
    return { timber: 0, vein: 0, hammer: 0, magnet: 0, ...JSON.parse(p.getDynamicProperty("smp:tools") ?? "{}") };
  } catch {
    return { timber: 0, vein: 0, hammer: 0, magnet: 0 };
  }
}
const tsave = (p, s) => p.setDynamicProperty("smp:tools", JSON.stringify(s));
// 0 = not owned, 1 = owned + off, 2 = owned + on
const isOn = (p, k) => tstate(p)[k] === 2;

// ---------------------------------------------------------------- menu
const TOOLS = [
  { key: "timber", name: "§6§lTimber", icon: "minecraft:diamond_axe", price: () => tcfg().tTimberPrice, on: () => tcfg().tTimberOn,
    how: ["Sneak + break a log with an", "axe → the whole tree falls."] },
  { key: "vein", name: "§b§lVein Miner", icon: "minecraft:diamond_pickaxe", price: () => tcfg().tVeinPrice, on: () => tcfg().tVeinOn,
    how: ["Sneak + break an ore with a", "pickaxe → the whole vein is", "mined. Fortune & Silk Touch work."] },
  { key: "hammer", name: "§c§lHammer 3x3", icon: "minecraft:netherite_pickaxe", price: () => tcfg().tHammerPrice, on: () => tcfg().tHammerOn,
    how: ["Pickaxe AND shovel mine 3x3:", "• pickaxe: stone, ores, dirt, sand...", "• shovel: dirt, sand, gravel, snow...", "• forward → 3 wide x 3 high", "• down / up → 3x3 going down / up", "Hold Sneak (Shift) = normal 1 block.", "Sneak on an ore = Vein Miner."] },
  { key: "magnet", name: "§d§lMagnet", icon: "minecraft:iron_ingot", price: () => 0, on: () => tcfg().tMagnetOn,
    how: ["Items on the ground near you", "come to you. Items you throw", "away stay where they are."] },
];

export function openTools(player) {
  const f = new ChestForm("§8§l⛏ Mining Tools");
  for (let i = 0; i < 9; i++) f.set(i, { icon: "textures/smp/pane_purple", name: "" });
  for (let i = 45; i < 54; i++) f.set(i, { icon: "textures/smp/pane_purple", name: "" });
  f.set(4, { icon: getIcon("minecraft:enchanting_table"), name: "§d§lMining Tools", lore: ["Buy once, keep forever.", "Switch them on / off any time.", "", "§8They never break your tool"] });
  const s = tstate(player);
  const shown = TOOLS.filter((t) => t.on());
  const start = 22 - (shown.length - 1);
  shown.forEach((t, i) => {
    const slot = start + i * 2;
    const st = s[t.key];
    const price = t.price();
    const owned = st > 0 || price <= 0;
    const on = st === 2;
    f.set(slot, {
      icon: getIcon(t.icon),
      name: t.name,
      lore: [...t.how.map((l) => "§7" + l), "", owned ? (on ? "§a§lON" : "§c§lOFF") : `§fPrice: ${fmt(price)} §7(forever)`,
        owned ? "§eClick to switch" : getMoney(player) >= price ? "§eClick to buy" : "§cNot enough money"],
      onClick: (p) => {
        clickTool(p, t);
        openTools(p);
      },
    });
    f.set(slot + 9, {
      icon: !owned ? "textures/smp/pane_yellow" : on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
      name: !owned ? `§e§lBUY ${fmt(price)}` : on ? "§a§lON" : "§c§lOFF",
      lore: [owned ? "§eClick to switch" : "§eClick to buy"],
      onClick: (p) => {
        clickTool(p, t);
        openTools(p);
      },
    });
  });
  const o = outlinePref(player);
  f.set(40, {
    icon: o.on ? `textures/smp/pane_${["gray", "cyan", "lime", "yellow", "orange", "red", "magenta", "purple"][o.color] ?? "cyan"}` : "textures/smp/pane_black",
    name: o.on ? `§f§lOutline: ${OUTLINE_COLORS[o.color][1]}§l${OUTLINE_COLORS[o.color][0]}` : "§f§lOutline: §c§lOFF",
    lore: ["A frame around every block", "that will break (3x3, vein,", "tree) before you break it.", "", "§eClick to change the colour", "§7(after the last colour: off)"],
    onClick: (p) => {
      cycleOutline(p);
      openTools(p);
    },
  });
  f.set(45, balanceItem(player));
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function clickTool(player, t) {
  const s = tstate(player);
  const price = t.price();
  if (!s[t.key] && price > 0) {
    if (!takeMoney(player, price)) return fail(player, `You need ${fmt(price)}`);
    s[t.key] = 2;
    tsave(player, s);
    player.playSound("random.levelup");
    ok(player, `You bought ${t.name}§r for ${fmt(price)} — it's §aON§r. Sneak to use it.`);
    log("BUY", player.name, `bought ${t.key} for $${price}`);
    return;
  }
  s[t.key] = s[t.key] === 2 ? 1 : 2;
  tsave(player, s);
  ok(player, `${t.name}§r is now ${s[t.key] === 2 ? "§aON" : "§cOFF"}`);
}

/** /tools timber|vein|magnet quick toggle */
export function toolCommand(player, key) {
  const t = TOOLS.find((x) => x.key === key);
  if (!t) return openTools(player);
  const s = tstate(player);
  if (!s[t.key] && t.price() > 0) return openTools(player);
  clickTool(player, t);
}

// ---------------------------------------------------------------- tool durability
function handTool(player) {
  const eq = player.getComponent("minecraft:equippable");
  return { eq, it: eq?.getEquipment("Mainhand") };
}
function enchLevel(it, id) {
  try {
    return it.getComponent("minecraft:enchantable")?.getEnchantment(id)?.level ?? 0;
  } catch {
    return 0;
  }
}
/** uses durability for n extra blocks; returns how many blocks may be broken (stops 1 before breaking) */
function useTool(player, n) {
  if (player.getGameMode() === GameMode.Creative) return n;
  const { eq, it } = handTool(player);
  const d = it?.getComponent("minecraft:durability");
  if (!d) return n;
  const ub = enchLevel(it, "unbreaking");
  let done = 0;
  for (; done < n; done++) {
    if (d.damage >= d.maxDurability - 1) break;
    if (Math.random() < 1 / (ub + 1)) d.damage++;
  }
  try {
    eq.setEquipment("Mainhand", it);
  } catch {}
  if (done < n) player.onScreenDisplay.setActionBar("§cYour tool is almost broken — repair it!");
  return done;
}

const N26 = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) N26.push([x, y, z]);
const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

function flood(dim, start, match, max, dirs) {
  const seen = new Set([`${start.x},${start.y},${start.z}`]);
  const queue = [start], out = [];
  while (queue.length && out.length < max) {
    const c = queue.shift();
    for (const [dx, dy, dz] of dirs) {
      const p = { x: c.x + dx, y: c.y + dy, z: c.z + dz };
      const k = `${p.x},${p.y},${p.z}`;
      if (seen.has(k)) continue;
      seen.add(k);
      let b;
      try {
        b = dim.getBlock(p);
      } catch {}
      if (!b || !match(b)) continue;
      out.push(b);
      queue.push(p);
      if (out.length >= max) break;
    }
  }
  return out;
}

function dropAll(dim, loc, counts) {
  for (const [id, n0] of counts) {
    let n = n0;
    while (n > 0) {
      const k = Math.min(64, n);
      n -= k;
      try {
        dim.spawnItem(new ItemStack(id, k), loc);
      } catch {}
    }
  }
}
const add = (m, id, n) => n > 0 && m.set(id, (m.get(id) ?? 0) + n);

// ---------------------------------------------------------------- timber
const isLog = (id) => /_(log|stem)$/.test(id) && !id.includes("stripped") && !id.includes("mushroom");
const isLeaf = (id) => /_leaves$|^minecraft:(azalea_leaves|azalea_leaves_flowered|nether_wart_block|warped_wart_block|shroomlight)$/.test(id);

/** the logs of a real tree connected to `at` (not `at` itself); [] for player builds (no leaves) */
function treeLogs(dim, at, logId, max) {
  const logs = flood(dim, at, (b) => b.typeId === logId, max, N26);
  for (const b of logs)
    for (const [dx, dy, dz] of N6) {
      try {
        if (isLeaf(dim.getBlock({ x: b.location.x + dx, y: b.location.y + dy, z: b.location.z + dz })?.typeId ?? "")) return logs;
      } catch {}
    }
  return [];
}

function timber(player, block, logId) {
  const dim = block.dimension, at = block.location;
  // only real trees: there must be leaves touching the logs (player builds are left alone)
  const logs = treeLogs(dim, at, logId, tcfg().tMax);
  if (!logs.length) return;
  const n = useTool(player, logs.length);
  const counts = new Map();
  for (const b of logs.slice(0, n)) {
    try {
      b.setType("minecraft:air");
      add(counts, logId, 1);
    } catch {}
  }
  dropAll(dim, { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 }, counts);
  try {
    player.playSound("dig.wood");
  } catch {}
}

// ---------------------------------------------------------------- vein miner
// family → [drop, min, max, fortune kind ("ore" multiplies, "add" adds), xp min, xp max]
const ORES = {
  coal: ["minecraft:coal", 1, 1, "ore", 0, 2],
  iron: ["minecraft:raw_iron", 1, 1, "ore", 0, 0],
  copper: ["minecraft:raw_copper", 2, 5, "ore", 0, 0],
  gold: ["minecraft:raw_gold", 1, 1, "ore", 0, 0],
  diamond: ["minecraft:diamond", 1, 1, "ore", 3, 7],
  emerald: ["minecraft:emerald", 1, 1, "ore", 3, 7],
  lapis: ["minecraft:lapis_lazuli", 4, 9, "ore", 2, 5],
  redstone: ["minecraft:redstone", 4, 5, "add", 1, 5],
  quartz: ["minecraft:quartz", 1, 1, "ore", 2, 5],
  nether_gold: ["minecraft:gold_nugget", 2, 6, "ore", 0, 1],
  debris: ["minecraft:ancient_debris", 1, 1, "none", 0, 0],
};
function oreFamily(id) {
  const n = id.replace("minecraft:", "").replace(/^deepslate_/, "").replace(/^lit_/, "");
  if (n === "ancient_debris") return "debris";
  if (n === "nether_gold_ore") return "nether_gold";
  if (n === "quartz_ore" || n === "nether_quartz_ore") return "quartz";
  const m = n.match(/^(coal|iron|copper|gold|diamond|emerald|lapis|redstone)_ore$/);
  return m?.[1];
}
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

function vein(player, block, family, firstId) {
  const dim = block.dimension, at = block.location;
  const ores = flood(dim, at, (b) => oreFamily(b.typeId) === family, Math.min(64, tcfg().tMax), N26);
  if (!ores.length) return;
  const { it } = handTool(player);
  const silk = enchLevel(it, "silk_touch") > 0;
  const fortune = enchLevel(it, "fortune");
  const n = useTool(player, ores.length);
  const def = ORES[family];
  const counts = new Map();
  let xp = 0;
  for (const b of ores.slice(0, n)) {
    const id = b.typeId.replace("lit_", "");
    try {
      b.setType("minecraft:air");
    } catch {
      continue;
    }
    if (silk && family !== "debris") {
      add(counts, id, 1);
      continue;
    }
    let c = rnd(def[1], def[2]);
    if (fortune > 0 && def[3] === "ore") c *= Math.max(1, Math.floor(Math.random() * (fortune + 2)));
    if (fortune > 0 && def[3] === "add") c += rnd(0, fortune);
    add(counts, def[0], c);
    xp += rnd(def[4], def[5]);
  }
  dropAll(dim, { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 }, counts);
  for (let i = 0; i < Math.min(xp, 40); i++) {
    try {
      dim.spawnEntity("minecraft:xp_orb", { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 });
    } catch {}
  }
  try {
    player.playSound("random.orb");
  } catch {}
}


// ---------------------------------------------------------------- hammer (3x3 pickaxe)
// The 3x3 square is always flat against the side of the block you hit:
//   hit the TOP or BOTTOM of a block (mining down / up)  → 3 wide x 3 deep, going down / up
//   hit a SIDE (mining forward)                          → 3 wide x 3 high, in front of you
// Only blocks a pickaxe can mine (and your pickaxe is good enough for) break;
// chests, spawners, bedrock and other special blocks are never touched.
// Drops are the normal ones (Fortune / Silk Touch on ores work).
const lastFace = new Map(); // playerId -> { face, x, y, z }
const TIER = { wooden: 1, golden: 1, stone: 2, copper: 2, iron: 3, diamond: 4, netherite: 5 };
const NEED = { // the pickaxe a block needs (1 = any)
  iron: 2, copper: 2, lapis: 2, gold: 3, diamond: 3, emerald: 3, redstone: 3, debris: 4,
};
const NEVER = /bedrock|barrier|command_block|structure|jigsaw|portal|end_portal_frame|reinforced_deepslate|spawner|vault|^smp:|chest|barrel|shulker|furnace|smoker|hopper|dispenser|dropper|crafter|brewing_stand|beacon|bed$|sign|lectern|jukebox|ender_chest|respawn_anchor|light_block|budding_amethyst/;
const PICK = /stone|cobble|deepslate|_ore$|netherrack|blackstone|basalt|tuff|andesite|diorite|granite|calcite|sandstone|terracotta|concrete$|brick|end_stone|purpur|prismarine|quartz|obsidian|amethyst|dripstone|magma|ancient_debris|_block$|nylium|smooth_|polished_|cut_|chiseled_|bricks/;
const NOT_PICK = /^minecraft:(dirt|grass_block|sand|gravel|clay|mud|snow|soul_sand|soul_soil|mycelium|podzol|.*_wool|.*_log|.*_planks|.*_leaves|hay_block|honey_block|slime|sponge|melon_block|pumpkin|.*_mushroom_block|moss_block|dried_kelp_block|target|.*_wood|bone_block)$/;

// blocks a shovel digs fast (the shovel's 3x3, and the pickaxe's 3x3 breaks them too)
const SHOVEL = /^minecraft:(dirt|coarse_dirt|grass_block|podzol|mycelium|mud|muddy_mangrove_roots|sand|red_sand|gravel|clay|snow|snow_layer|soul_sand|soul_soil|farmland|grass_path|dirt_path|dirt_with_roots|rooted_dirt|.*_concrete_powder)$/;
function shovelMineable(id) {
  return SHOVEL.test(id);
}
/** can the hammer (3x3) of this tool break the block? */
function mineableBy(tool, id, tags) {
  if (tool.endsWith("_shovel")) return shovelMineable(id);
  return pickMineable(id, tags) || shovelMineable(id);
}
function pickMineable(id, tags) {
  if (NEVER.test(id) || NOT_PICK.test(id)) return false;
  if (tags.includes("minecraft:is_pickaxe_item_destructible") || tags.includes("stone") || tags.includes("metal")) return true;
  return PICK.test(id);
}
function needTier(id) {
  if (/obsidian|crying_obsidian|respawn_anchor/.test(id)) return 4;
  const fam = oreFamily(id);
  if (fam) return NEED[fam] ?? 1;
  if (/^minecraft:(iron|copper|lapis)_block|raw_iron_block|raw_copper_block/.test(id)) return 2;
  if (/^minecraft:(gold|diamond|emerald|raw_gold)_block/.test(id)) return 3;
  return 1;
}

world.beforeEvents.playerBreakBlock.subscribe((e) => {
  try {
    const hit = e.player.getBlockFromViewDirection({ maxDistance: 8 });
    const l = e.block.location;
    if (hit && hit.block.location.x === l.x && hit.block.location.y === l.y && hit.block.location.z === l.z)
      lastFace.set(e.player.id, { face: hit.face, x: l.x, y: l.y, z: l.z });
    else lastFace.delete(e.player.id);
  } catch {}
});

function faceOf(player, at) {
  const f = lastFace.get(player.id);
  if (f && f.x === at.x && f.y === at.y && f.z === at.z) return String(f.face);
  // no hit info: use where the player looks
  const v = player.getViewDirection();
  if (v.y < -0.7) return "Up";
  if (v.y > 0.7) return "Down";
  return Math.abs(v.x) > Math.abs(v.z) ? "East" : "North";
}

/**
 * the blocks (not the centre) the hammer breaks around `at`:
 *  forward (a side was hit): 3 wide x 3 high on that side
 *  down (the top was hit):   the block + one left + one right, going 3 blocks DOWN
 *  up (the bottom was hit):  the block + one left + one right, going 3 blocks UP
 * "left / right" is across the way the player looks.
 */
function hammerOffsets(face, view) {
  const out = [];
  const alongX = Math.abs(view?.x ?? 0) >= Math.abs(view?.z ?? 1); // looking east / west → width goes along z
  for (let w = -1; w <= 1; w++)
    for (let d = 0; d < 3; d++) {
      if (face === "Up" || face === "Down") {
        const dy = face === "Up" ? -d : d; // down into the floor / up into the ceiling
        out.push(alongX ? [0, dy, w] : [w, dy, 0]);
      } else if (face === "North" || face === "South") out.push([w, d - 1, 0]); // wall along x
      else out.push([0, d - 1, w]); // wall along z
    }
  return out.filter(([x, y, z]) => x || y || z);
}
function hammerTargets(dim, at, face, tool, view) {
  const tier = TIER[tool.replace("minecraft:", "").split("_")[0]] ?? 1;
  const targets = [];
  for (const [dx, dy, dz] of hammerOffsets(face, view)) {
    let b;
    try {
      b = dim.getBlock({ x: at.x + dx, y: at.y + dy, z: at.z + dz });
    } catch {}
    if (!b || b.isAir || b.isLiquid) continue;
    const id = b.typeId;
    let tags = [];
    try {
      tags = b.getTags();
    } catch {}
    if (!mineableBy(tool, id, tags) || needTier(id) > tier) continue;
    try {
      if (b.getComponent("minecraft:inventory")) continue; // never break containers
    } catch {}
    targets.push(b);
  }
  return targets;
}

// the hammer's drops come out of the block you broke (not from all 9 places)
const gather = []; // { dim, c: centre, keys: Set, until }
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (!gather.length || entity.typeId !== "minecraft:item") return;
  const now = Date.now();
  while (gather.length && gather[0].until < now) gather.shift();
  try {
    const l = entity.location, d = entity.dimension.id;
    const k = `${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)}`;
    const g = gather.find((x) => x.dim === d && x.keys.has(k));
    if (!g) return;
    entity.teleport({ x: g.c.x + (Math.random() - 0.5) * 0.4, y: g.c.y, z: g.c.z + (Math.random() - 0.5) * 0.4 });
    try {
      entity.clearVelocity();
      entity.applyImpulse({ x: (Math.random() - 0.5) * 0.16, y: 0.12, z: (Math.random() - 0.5) * 0.16 });
    } catch {}
  } catch {}
});

function hammer(player, block, tool) {
  const dim = block.dimension, at = block.location;
  const face = faceOf(player, at);
  const { it } = handTool(player);
  const silk = enchLevel(it, "silk_touch") > 0;
  const fortune = enchLevel(it, "fortune");
  const targets = hammerTargets(dim, at, face, tool, player.getViewDirection());
  gather.push({ dim: dim.id, c: { x: at.x + 0.5, y: at.y + 0.4, z: at.z + 0.5 }, until: Date.now() + 300,
    keys: new Set(targets.map((b) => `${b.location.x},${b.location.y},${b.location.z}`)) });
  if (!targets.length) return;
  const n = useTool(player, targets.length);
  const counts = new Map();
  let xp = 0;
  for (const b of targets.slice(0, n)) {
    const id = b.typeId, l = b.location;
    const fam = oreFamily(id);
    try {
      if (fam) {
        // ores: our drops so Fortune and Silk Touch work
        b.setType("minecraft:air");
        if (silk && fam !== "debris") add(counts, id.replace("lit_", ""), 1);
        else {
          const d = ORES[fam];
          let c = rnd(d[1], d[2]);
          if (fortune > 0 && d[3] === "ore") c *= Math.max(1, Math.floor(Math.random() * (fortune + 2)));
          if (fortune > 0 && d[3] === "add") c += rnd(0, fortune);
          add(counts, d[0], c);
          xp += rnd(d[4], d[5]);
        }
      } else if (silk) {
        b.setType("minecraft:air");
        add(counts, id, 1);
      } else {
        // the game's own drop (stone → cobblestone, glowstone → dust...)
        dim.runCommand(`setblock ${l.x} ${l.y} ${l.z} air destroy`);
      }
    } catch {}
  }
  dropAll(dim, { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 }, counts);
  for (let i = 0; i < Math.min(xp, 30); i++) {
    try {
      dim.spawnEntity("minecraft:xp_orb", { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 });
    } catch {}
  }
}

world.afterEvents.playerBreakBlock.subscribe(({ player, block, brokenBlockPermutation, itemStackBeforeBreak }) => {
  try {
    if (inEvent(player)) return;
    const id = brokenBlockPermutation.type.id;
    const tool = itemStackBeforeBreak?.typeId ?? "";
    if (player.isSneaking) {
      if (tool.endsWith("_axe") && isLog(id) && tcfg().tTimberOn && isOn(player, "timber")) return timber(player, block, id);
      if (tool.endsWith("_pickaxe") && tcfg().tVeinOn && isOn(player, "vein")) {
        const fam = oreFamily(id);
        if (fam) return vein(player, block, fam, id);
      }
    }
    // hammer: every pickaxe break while NOT sneaking (sneak = one block, or vein miner on ores)
    if (!player.isSneaking && (tool.endsWith("_pickaxe") || tool.endsWith("_shovel")) && tcfg().tHammerOn && isOn(player, "hammer")) {
      let tags = [];
      try {
        tags = brokenBlockPermutation.getTags();
      } catch {}
      if (mineableBy(tool, id, tags)) hammer(player, block, tool);
    }
  } catch {}
});

// ---------------------------------------------------------------- magnet
const thrown = new Map(); // item entity id -> time (items a player threw away are not pulled back)
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (entity.typeId !== "minecraft:item") return;
    const l = entity.location;
    for (const p of entity.dimension.getPlayers({ location: l, maxDistance: 2.5 })) {
      const h = p.getHeadLocation();
      if (Math.abs(h.x - l.x) < 1.2 && Math.abs(h.y - 0.3 - l.y) < 0.9 && Math.abs(h.z - l.z) < 1.2) {
        thrown.set(entity.id, Date.now());
        break;
      }
    }
    if (thrown.size > 2000) thrown.clear();
  } catch {}
});

system.runInterval(() => {
  if (!tcfg().tMagnetOn) return;
  for (const p of world.getAllPlayers()) {
    try {
      if (!isOn(p, "magnet") || inEvent(p) || p.getGameMode() === GameMode.Spectator) continue;
      const loc = p.location;
      for (const e of p.dimension.getEntities({ type: "minecraft:item", location: loc, maxDistance: 6 })) {
        if (thrown.has(e.id)) continue;
        const l = e.location;
        const dx = loc.x - l.x, dy = loc.y + 0.3 - l.y, dz = loc.z - l.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 1) continue;
        // slide towards the player (fast but smooth)
        const step = Math.min(d, 1.4);
        e.teleport({ x: l.x + (dx / d) * step, y: l.y + (dy / d) * step, z: l.z + (dz / d) * step });
      }
    } catch {}
  }
}, 3);

// ---------------------------------------------------------------- admin
export function openToolsAdmin(admin, goBack) {
  const c = tcfg();
  const f = new ChestForm("§8§lEdit » Mining Tools");
  const row = (slot, t, onKey, priceKey) => {
    f.set(slot, {
      icon: getIcon(t.icon),
      name: `${t.name} ${c[onKey] ? "§aON" : "§cOFF"}`,
      lore: [priceKey ? `Price: ${fmt(c[priceKey])}` : "§aFree", "", "§eClick to switch on / off"],
      onClick: (p) => {
        saveSettings({ ...getSettings(), [onKey]: !c[onKey] });
        log("ADMIN", p.name, `${t.key} ${!c[onKey] ? "on" : "off"}`);
        openToolsAdmin(p, goBack);
      },
    });
    if (priceKey)
      f.set(slot + 9, {
        icon: getIcon("minecraft:gold_ingot"),
        name: "§6§lChange Price",
        lore: [`Now: ${fmt(c[priceKey])}`],
        onClick: async (p) => {
          const res = await showForced(p, new ModalFormData().title(t.name.replace(/§./g, "")).textField("Price ($)", String(c[priceKey]), { defaultValue: String(c[priceKey]) }));
          const v = Math.floor(Number(res?.formValues?.[0]));
          if (res && !res.canceled && v >= 0) {
            saveSettings({ ...getSettings(), [priceKey]: v });
            log("ADMIN", p.name, `${t.key} price $${v}`);
          }
          openToolsAdmin(p, goBack);
        },
      });
  };
  row(19, TOOLS[0], "tTimberOn", "tTimberPrice");
  row(21, TOOLS[1], "tVeinOn", "tVeinPrice");
  row(23, TOOLS[2], "tHammerOn", "tHammerPrice");
  row(25, TOOLS[3], "tMagnetOn");
  f.set(4, {
    icon: getIcon("minecraft:oak_log"),
    name: `§e§lMax blocks: ${c.tMax}`,
    lore: ["Most logs / ores broken at", "once (vein miner max 64)", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Max blocks").slider("Blocks", 16, 256, { valueStep: 16, defaultValue: c.tMax }));
      if (res && !res.canceled) saveSettings({ ...getSettings(), tMax: Number(res.formValues[0]) });
      openToolsAdmin(p, goBack);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border(GLASS_DARK).show(admin);
}

// ---------------------------------------------------------------- block outline (preview)
// Before you break anything you see a coloured frame around every block that
// will break: the Hammer's 3x3 (flat against the side you look at), the whole
// ore vein (sneak + pickaxe) or the whole tree (sneak + axe). It follows what
// you look at and disappears when you look away or change tool.
// Each player picks the colour (or turns it off) in /mining.
export const OUTLINE_COLORS = [["White", "§f"], ["Aqua", "§b"], ["Lime", "§a"], ["Yellow", "§e"], ["Orange", "§6"], ["Red", "§c"], ["Pink", "§d"], ["Purple", "§5"]];
export function outlinePref(p) {
  try {
    return { on: true, color: 1, ...JSON.parse(p.getDynamicProperty("smp:outline") ?? "{}") };
  } catch {
    return { on: true, color: 1 };
  }
}
/** next colour → ... → off → first colour */
export function cycleOutline(p) {
  const o = outlinePref(p);
  if (!o.on) Object.assign(o, { on: true, color: 0 });
  else if (o.color >= OUTLINE_COLORS.length - 1) o.on = false;
  else o.color++;
  p.setDynamicProperty("smp:outline", JSON.stringify(o));
  ok(p, o.on ? `Outline colour: ${OUTLINE_COLORS[o.color][1]}§l${OUTLINE_COLORS[o.color][0]}` : "Outline: §cOFF");
}

const frames = new Map(); // playerId -> { byPos: Map(posKey -> Entity), key, t }
function clearFrames(id) {
  const f = frames.get(id);
  if (!f) return;
  for (const e of f.byPos.values()) {
    try {
      e.remove();
    } catch {}
  }
  frames.delete(id);
}
function showFrames(p, blocks, color, key) {
  let f = frames.get(p.id);
  if (!f) frames.set(p.id, (f = { byPos: new Map(), key: "", t: 0 }));
  f.key = key;
  f.t = Date.now();
  const dim = p.dimension;
  const want = new Map(blocks.map((b) => [`${dim.id}|${b.location.x},${b.location.y},${b.location.z}`, b]));
  // frames that stay where they are are kept (no flicker); the rest go away at once
  for (const [k, e] of f.byPos) {
    if (want.has(k) && e.isValid && e.c === color) continue;
    try {
      e.remove();
    } catch {}
    f.byPos.delete(k);
  }
  // new blocks get a new frame exactly on them (never sliding from the old place)
  for (const [k, b] of want) {
    if (f.byPos.has(k)) continue;
    try {
      const e = dim.spawnEntity("smp:outline", { x: b.location.x + 0.5, y: b.location.y, z: b.location.z + 0.5 });
      e.setProperty("smp:color", color);
      e.c = color;
      f.byPos.set(k, e);
    } catch {}
  }
}

const MAX_PREVIEW = 48;
function previewFor(p) {
  const pref = outlinePref(p);
  if (!pref.on || inEvent(p) || p.getGameMode() === GameMode.Spectator) return null;
  const tool = handTool(p).it?.typeId ?? "";
  const pick = tool.endsWith("_pickaxe"), axe = tool.endsWith("_axe");
  const shovel = tool.endsWith("_shovel");
  if (!pick && !axe && !shovel) return null;
  const c = tcfg();
  const hit = p.getBlockFromViewDirection({ maxDistance: 6 });
  if (!hit?.block) return null;
  const b = hit.block, id = b.typeId, at = b.location, dim = b.dimension;
  const where = `${dim.id}|${at.x},${at.y},${at.z}`;
  if (pick && p.isSneaking && c.tVeinOn && isOn(p, "vein") && oreFamily(id)) {
    const fam = oreFamily(id);
    return { key: `v|${where}`, blocks: () => [b, ...flood(dim, at, (x) => oreFamily(x.typeId) === fam, Math.min(MAX_PREVIEW - 1, 63), N26)] };
  }
  if (axe && p.isSneaking && c.tTimberOn && isOn(p, "timber") && isLog(id)) {
    return { key: `t|${where}`, blocks: () => {
      const logs = treeLogs(dim, at, id, MAX_PREVIEW - 1);
      return logs.length ? [b, ...logs] : [];
    } };
  }
  if ((pick || shovel) && !p.isSneaking && c.tHammerOn && isOn(p, "hammer")) {
    let tags = [];
    try {
      tags = b.getTags();
    } catch {}
    if (!mineableBy(tool, id, tags)) return null;
    const face = String(hit.face);
    const v = p.getViewDirection();
    const axis = Math.abs(v.x) >= Math.abs(v.z) ? "x" : "z";
    return { key: `h|${where}|${face}|${axis}`, blocks: () => [b, ...hammerTargets(dim, at, face, tool, v)] };
  }
  return null;
}

system.runInterval(() => {
  const now = Date.now();
  for (const p of world.getAllPlayers()) {
    try {
      const pv = previewFor(p);
      if (!pv) {
        clearFrames(p.id);
        continue;
      }
      const f = frames.get(p.id);
      // same target: only refresh now and then (a block next to it may have changed)
      if (f && f.key === pv.key && now - f.t < 500) continue;
      const blocks = pv.blocks();
      if (!blocks.length) {
        clearFrames(p.id);
        continue;
      }
      showFrames(p, blocks.slice(0, MAX_PREVIEW), outlinePref(p).color, pv.key);
    } catch {
      clearFrames(p.id);
    }
  }
}, 1);

world.afterEvents.playerLeave.subscribe(({ playerId }) => clearFrames(playerId));
// frames are never saved: any left in the world (server stopped while showing) are removed when loaded
world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  try {
    if (entity.typeId === "smp:outline" && cause === "Loaded") entity.remove();
  } catch {}
});
