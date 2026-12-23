import { isStaff, isOwner } from "./ranks.js";
import { moneyFx } from "./notify.js";
import { actionBar } from "./regen.js";
import { discounted, priceFor, was } from "./playerranks.js";
import { system, world, ItemStack, GameMode } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced, GLASS_DARK, rowCols } from "./chestui.js";
import { addMoney, addSaleMoney, balanceItem, getMoney, takeMoney } from "./economy.js";
import { shopItem, sellPriceFor } from "./shop.js";
import { getChests, getOwners } from "./chests.js";
import { getIcon } from "./icons.js";
import { ICON, fail, fmt, ok, isPlainItem } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";
import { inEvent } from "./events.js";
import { recordSale } from "./valuables.js";
import { mayBreakClaim } from "./claims.js";
import { inSpawn } from "./spawnzone.js";
import { zonesAt } from "./zones.js";

/** v3.50: the extra blocks of the 3x3 hammer, the vein miner and timber follow the same
 *  rules as a normal break (land claims + their rods, the spawn, protected zones) */
function mayBreak(player, b) {
  try {
    const d = b.dimension.id, l = b.location;
    if (!mayBreakClaim(player, d, l, b.typeId)) return false;
    if (inSpawn(d, l)) return isOwner(player); // v3.60: only the owner breaks at spawn
    if (isStaff(player)) return true;
    return !zonesAt(d, l).some((z) => z.rules?.brk);
  } catch {
    return false;
  }
}

// ======================================================================
//  MINING TOOLS (/mining)
//   rented for 1, 3, 6 or 12 hours (switch on / off any time, the time keeps running):
//   * TIMBER      sneak + axe on a log      -> the whole tree falls
//   * HAMMER      pickaxe / shovel mine 3x3 in the direction you mine
//   * CHEST SELL  hit your chest with an axe -> everything sellable inside is sold
//   * SMELTER     ores you mine drop already smelted
//   free switches:
//   * VEIN MINER  sneak + pickaxe on an ore -> the whole vein (ON at the start)
//   * MAGNET      items around you come to you (OFF at the start)
//  The tool never breaks from these: they stop when it is almost broken.
//  Admin: /opr -> Edit -> Mining Tools (prices per hour, on / off)
// ======================================================================
export const toolDefaults = {
  tTimberOn: true, tTimberPrice: 500, tHammerOn: true, tHammerPrice: 1000, tChestSellOn: true, tChestSellPrice: 750,
  tSmelterOn: true, tSmelterPrice: 1000, tVeinOn: true, tMagnetOn: true, tMax: 128,
};
export const tcfg = () => ({ ...toolDefaults, ...getSettings() });

// rented for a time (price per hour; longer = a little cheaper per hour)
export const RENT_TIMES = [[1, 1], [3, 2.75], [6, 5], [12, 9]]; // [hours, price x hourly price]
const RENTALS = {
  timber: { name: "§6§lTimber", icon: "minecraft:diamond_axe", price: "tTimberPrice", on: "tTimberOn",
    how: ["Sneak + break a log with an axe", "→ the whole tree falls."] },
  hammer: { name: "§c§lHammer 3x3", icon: "minecraft:netherite_pickaxe", price: "tHammerPrice", on: "tHammerOn",
    how: ["Pickaxe & shovel mine 3x3:", "• forward → 3 wide x 3 high", "• down / up → 3 wide x 3 deep", "• pickaxe: stone, ores, dirt, sand", "• shovel: dirt, sand, gravel, snow", "Hold Sneak = normal 1 block."] },
  chestsell: { name: "§a§lChest Sell", icon: "minecraft:golden_axe", price: "tChestSellPrice", on: "tChestSellOn",
    how: ["Hit YOUR chest / barrel with an", "axe → everything inside that", "can be sold is sold.", "The chest is NOT broken.", "Sneak + axe = break it normally."] },
  smelter: { name: "§6§lSmelter", icon: "minecraft:blast_furnace", price: "tSmelterPrice", on: "tSmelterOn",
    how: ["Ores you mine drop already", "smelted: iron, gold, copper", "ingots, netherite scrap.", "Works with Hammer & Vein Miner."] },
};
const FREE = {
  vein: { name: "§b§lVein Miner", icon: "minecraft:diamond_pickaxe", on: "tVeinOn", def: true,
    how: ["Sneak + break an ore with a", "pickaxe → the whole vein.", "Fortune & Silk Touch work."] },
  magnet: { name: "§d§lMagnet", icon: "minecraft:iron_ingot", on: "tMagnetOn", def: false,
    how: ["Items on the ground near you", "come to you. Items you throw", "away stay where they are."] },
};
export const rentPrice = (key, hours) => {
  const per = tcfg()[RENTALS[key].price];
  const mult = RENT_TIMES.find(([h]) => h === hours)?.[1] ?? hours;
  return Math.round((per * mult) / 50) * 50;
};

function tstate(p) {
  let s = {};
  try {
    s = JSON.parse(p.getDynamicProperty("smp:tools") ?? "{}");
  } catch {}
  // old saves: 0 = not owned, 1 = owned + off, 2 = owned + on (bought "forever" before: kept forever)
  for (const k of ["timber", "hammer"]) if (typeof s[k] === "number") s[k] = s[k] > 0 ? { until: -1, off: s[k] === 1 } : { until: 0 };
  if (typeof s.vein === "number") s.vein = s.vein !== 1;
  if (typeof s.magnet === "number") s.magnet = s.magnet === 2;
  for (const k of Object.keys(RENTALS)) s[k] ??= { until: 0 };
  for (const k of Object.keys(FREE)) s[k] ??= FREE[k].def;
  return s;
}
const tsave = (p, s) => p.setDynamicProperty("smp:tools", JSON.stringify(s));
const hasTime = (r) => r.until === -1 || r.until > Date.now();
/** is this tool working for the player right now? */
const isOn = (p, k) => {
  const s = tstate(p);
  if (RENTALS[k]) return tcfg()[RENTALS[k].on] && hasTime(s[k]) && !s[k].off;
  if (FREE[k]) return tcfg()[FREE[k].on] && s[k] === true;
  return false;
};
function left(r) {
  if (r.until === -1) return "§dforever";
  const ms = r.until - Date.now();
  if (ms <= 0) return "§cno time";
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  return `§a${h > 0 ? `${h}h ` : ""}${m}m`;
}

// ---------------------------------------------------------------- menu
export function openTools(player) {
  const c = tcfg();
  const s = tstate(player);
  const f = new ChestForm("§8§l⛏ Mining Tools");
  // rentals in the middle row, their status under them
  const rent = Object.entries(RENTALS).filter(([, t]) => c[t.on]);
  const rcols = rent.length === 4 ? [1, 3, 5, 7] : rowCols(rent.length);
  rent.forEach(([key, t], i) => {
    const r = s[key];
    const active = hasTime(r);
    f.set(9 + rcols[i], {
      icon: getIcon(t.icon),
      name: t.name,
      lore: [...t.how.map((l) => "§7" + l), "", active ? `§fTime left: ${left(r)}` : `§fFrom ${priceFor(player, rentPrice(key, 1))} §7/ hour`, "", "§eClick to rent / add time"],
      onClick: (p) => openRent(p, key),
    });
    f.set(18 + rcols[i], {
      icon: !active ? "textures/smp/pane_yellow" : r.off ? "textures/smp/pane_red" : "textures/smp/pane_lime",
      name: !active ? "§e§lRENT" : r.off ? "§c§lOFF" : "§a§lON",
      lore: active ? [`§7Time left: ${left(r)}`, "§7(the time keeps running)", "", "§eClick to switch on / off"] : ["§eClick to rent"],
      onClick: (p) => {
        if (!hasTime(tstate(p)[key])) return openRent(p, key);
        const st = tstate(p);
        st[key].off = !st[key].off;
        tsave(p, st);
        ok(p, `${t.name}§r is now ${st[key].off ? "§cOFF" : "§aON"}`);
        openTools(p);
      },
    });
  });
  // free switches
  const free = Object.entries(FREE).filter(([, t]) => c[t.on]);
  const fcols = free.length === 2 ? [3, 5] : rowCols(free.length);
  free.forEach(([key, t], i) => {
    const on = s[key] === true;
    f.set(36 + fcols[i], {
      icon: getIcon(t.icon),
      name: `${t.name} §a(free)`,
      lore: [...t.how.map((l) => "§7" + l), "", on ? "§a§lON" : "§c§lOFF", "§eClick to switch"],
      onClick: (p) => {
        toolCommand(p, key);
        openTools(p);
      },
    });
    f.set(27 + fcols[i], { icon: on ? "textures/smp/pane_lime" : "textures/smp/pane_red", name: on ? "§a§lON" : "§c§lOFF",
      onClick: (p) => { toolCommand(p, key); openTools(p); } });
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
  f.set(4, { icon: getIcon("minecraft:enchanting_table"), name: "§d§lMining Tools", lore: ["§7Rent a tool for 1, 3, 6 or 12 hours.", "§7Vein Miner and Magnet are free.", "", "§8They never break your tool"] });
  f.set(48, balanceItem(player));
  f.set(50, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function openRent(player, key) {
  const t = RENTALS[key];
  const r = tstate(player)[key];
  const f = new ChestForm(`§8§lRent » ${t.name.replace(/§./g, "")}`);
  f.set(13, { icon: getIcon(t.icon), name: t.name, lore: [...t.how.map((l) => "§7" + l), "", hasTime(r) ? `§fTime left: ${left(r)}` : "§7Not rented"] });
  const cols = [1, 3, 5, 7];
  RENT_TIMES.forEach(([h], i) => {
    const price = discounted(player, rentPrice(key, h));
    const per = Math.round(price / h);
    f.set(27 + cols[i], {
      icon: getIcon("minecraft:clock"),
      amount: h,
      name: `§e§l${h} hour${h > 1 ? "s" : ""}`,
      lore: [`§fPrice: ${was(rentPrice(key, h), price)}`, h > 1 ? `§7(${fmt(per)} §7/ hour)` : "", hasTime(r) && r.until !== -1 ? "§7Adds to the time you have" : "", "",
        getMoney(player) >= price ? "§eClick to rent" : "§cNot enough money"].filter((x) => x !== ""),
      onClick: (p) => {
        rentTool(p, key, h);
        openRent(p, key);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openTools(p) });
  f.set(49, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function rentTool(player, key, hours) {
  const t = RENTALS[key];
  const s = tstate(player);
  if (s[key].until === -1) return fail(player, `You already have ${t.name}§r forever.`);
  const price = discounted(player, rentPrice(key, hours));
  if (!takeMoney(player, price)) return fail(player, `You need ${fmt(price)}`);
  s[key] = { until: Math.max(Date.now(), s[key].until || 0) + hours * 3600000, off: false, warned: false };
  tsave(player, s);
  player.playSound("random.levelup");
  ok(player, `${t.name}§r for §e${hours}h§r — ${fmt(price)}. Time left: ${left(s[key])}`);
  log("BUY", player.name, `rented ${key} for ${hours}h ($${price})`);
}

/** is a free switch (vein / magnet) on for the player? (for /settings) */
export const freeOn = (p, k) => tstate(p)[k] === true;

/** /vein, /magnet, /timber, /hammer... quick switch */
export function toolCommand(player, key) {
  const s = tstate(player);
  if (FREE[key]) {
    s[key] = !s[key];
    tsave(player, s);
    return ok(player, `${FREE[key].name}§r is now ${s[key] ? "§aON" : "§cOFF"}`);
  }
  if (!RENTALS[key]) return openTools(player);
  if (!hasTime(s[key])) return openRent(player, key);
  s[key].off = !s[key].off;
  tsave(player, s);
  ok(player, `${RENTALS[key].name}§r is now ${s[key].off ? "§cOFF" : "§aON"}`);
}

// tell players when a rented tool runs out
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    try {
      const s = tstate(p);
      let changed = false;
      for (const key of Object.keys(RENTALS)) {
        const r = s[key];
        if (r.until > 0 && r.until <= Date.now() && !r.warned) {
          r.warned = true;
          changed = true;
          p.sendMessage(`§e⏰ Your ${RENTALS[key].name}§e ran out. §7/mining to rent it again.`);
        }
      }
      if (changed) tsave(p, s);
    } catch {}
  }
}, 200);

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
  if (done < n) actionBar(player, "§cYour tool is almost broken — repair it!");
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
  const logs = treeLogs(dim, at, logId, tcfg().tMax).filter((b) => mayBreak(player, b));
  if (!logs.length) return;
  const n = useTool(player, logs.length);
  const counts = new Map();
  for (const b of logs.slice(0, n)) {
    try {
      b.setType("minecraft:air");
      add(counts, logId, 1);
    } catch {}
  }
  dropAll(dim, { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 }, smeltCounts(player, counts));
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
  const n = id.replace("minecraft:", "").replace(/^lit_/, "").replace(/^deepslate_/, ""); // "lit_deepslate_redstone_ore" too
  if (n === "ancient_debris") return "debris";
  if (n === "nether_gold_ore") return "nether_gold";
  if (n === "quartz_ore" || n === "nether_quartz_ore") return "quartz";
  const m = n.match(/^(coal|iron|copper|gold|diamond|emerald|lapis|redstone)_ore$/);
  return m?.[1];
}
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

function vein(player, block, family, firstId) {
  const dim = block.dimension, at = block.location;
  const ores = flood(dim, at, (b) => oreFamily(b.typeId) === family, Math.min(64, tcfg().tMax), N26).filter((b) => mayBreak(player, b));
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
  dropAll(dim, { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 }, smeltCounts(player, counts));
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
  const targets = hammerTargets(dim, at, face, tool, player.getViewDirection()).filter((b) => mayBreak(player, b));
  if (isOn(player, "smelter")) smeltZone(dim.id, targets);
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
  dropAll(dim, { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 }, smeltCounts(player, counts));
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
// v3.54: items a player THROWS (Q / drop) are left alone for 30 s, then the
// magnet picks them up like anything else. A thrown item appears at the
// player's head and flies the way they look; mined / dropped-by-mobs ones don't.
const THROW_WAIT = 30000;
const thrown = new Map(); // item entity id -> time it was thrown
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (entity.typeId !== "minecraft:item") return;
    const l = entity.location;
    for (const p of entity.dimension.getPlayers({ location: l, maxDistance: 2.5 })) {
      const h = p.getHeadLocation();
      const dx = l.x - h.x, dy = l.y - (h.y - 0.3), dz = l.z - h.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 1.6) continue;
      if (d < 0.6) {
        thrown.set(entity.id, Date.now()); // right at the head: thrown
        break;
      }
      // a bit further: thrown only if it flies the way the player looks
      const id = entity.id, view = p.getViewDirection();
      system.run(() => {
        try {
          if (!entity.isValid) return;
          const v = entity.getVelocity();
          if (v.x * view.x + v.z * view.z + v.y * view.y > 0.15) thrown.set(id, Date.now());
        } catch {}
      });
      break;
    }
    if (thrown.size > 500) {
      const old = Date.now() - THROW_WAIT;
      for (const [k, t] of thrown) if (t < old) thrown.delete(k);
    }
  } catch {}
});
const justThrown = (id) => {
  const t = thrown.get(id);
  if (t === undefined) return false;
  if (Date.now() - t < THROW_WAIT) return true;
  thrown.delete(id);
  return false;
};

system.runInterval(() => {
  if (!tcfg().tMagnetOn) return;
  for (const p of world.getAllPlayers()) {
    try {
      if (!isOn(p, "magnet") || inEvent(p) || p.getGameMode() === GameMode.Spectator) continue;
      const loc = p.location;
      for (const e of p.dimension.getEntities({ type: "minecraft:item", location: loc, maxDistance: 6 })) {
        if (justThrown(e.id)) continue;
        const l = e.location;
        const dx = loc.x - l.x, dy = loc.y + 0.3 - l.y, dz = loc.z - l.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 1) continue;
        // slide towards the player (fast but smooth)
        const step = Math.min(d, 1.8);
        e.teleport({ x: l.x + (dx / d) * step, y: l.y + (dy / d) * step, z: l.z + (dz / d) * step });
      }
    } catch {}
  }
}, 4);

// ---------------------------------------------------------------- admin
export function openToolsAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = tcfg();
  const f = new ChestForm("§8§lEdit » Mining Tools");
  Object.entries(RENTALS).forEach(([key, t], i) => {
    const col = [1, 3, 5, 7][i];
    f.set(9 + col, {
      icon: getIcon(t.icon),
      name: `${t.name} ${c[t.on] ? "§aON" : "§cOFF"}`,
      lore: [`Per hour: ${fmt(c[t.price])}`, ...RENT_TIMES.map(([h]) => `§7${h}h: ${fmt(rentPrice(key, h))}`), "", "§eClick to switch on / off"],
      onClick: (p) => {
        saveSettings({ ...getSettings(), [t.on]: !c[t.on] });
        log("ADMIN", p.name, `${key} ${!c[t.on] ? "on" : "off"}`);
        openToolsAdmin(p, goBack);
      },
    });
    f.set(18 + col, {
      icon: getIcon("minecraft:gold_ingot"),
      name: "§6§lPrice per hour",
      lore: [`Now: ${fmt(c[t.price])}`, "§7(3h = x2.75, 6h = x5, 12h = x9)", "", "§eClick to change"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title(t.name.replace(/§./g, "")).textField("Price for 1 hour ($)", String(c[t.price]), { defaultValue: String(c[t.price]) }));
        const v = Math.floor(Number(res?.formValues?.[0]));
        if (res && !res.canceled && v >= 0) {
          saveSettings({ ...getSettings(), [t.price]: v });
          log("ADMIN", p.name, `${key} price $${v}/h`);
        }
        openToolsAdmin(p, goBack);
      },
    });
  });
  Object.entries(FREE).forEach(([key, t], i) => {
    f.set(36 + [3, 5][i], {
      icon: getIcon(t.icon),
      name: `${t.name} §7(free) ${c[t.on] ? "§aON" : "§cOFF"}`,
      lore: ["§eClick to switch on / off for everyone"],
      onClick: (p) => {
        saveSettings({ ...getSettings(), [t.on]: !c[t.on] });
        log("ADMIN", p.name, `${key} ${!c[t.on] ? "on" : "off"}`);
        openToolsAdmin(p, goBack);
      },
    });
  });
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
  f.show(admin);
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
  // cheapest checks first: most players hold no tool at all
  const tool = handTool(p).it?.typeId ?? "";
  const pick = tool.endsWith("_pickaxe"), axe = tool.endsWith("_axe");
  const shovel = tool.endsWith("_shovel");
  if (!pick && !axe && !shovel) return null;
  const pref = outlinePref(p);
  if (!pref.on || inEvent(p) || p.getGameMode() === GameMode.Spectator) return null;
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
}, 2);

world.afterEvents.playerLeave.subscribe(({ playerId }) => clearFrames(playerId));
// frames are never saved: any left in the world (server stopped while showing) are removed when loaded
world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  try {
    if (entity.typeId === "smp:outline" && cause === "Loaded") entity.remove();
  } catch {}
});

// ---------------------------------------------------------------- smelter
// what the Smelter turns drops into
const SMELT = {
  "minecraft:raw_iron": "minecraft:iron_ingot", "minecraft:raw_gold": "minecraft:gold_ingot", "minecraft:raw_copper": "minecraft:copper_ingot",
  "minecraft:iron_ore": "minecraft:iron_ingot", "minecraft:deepslate_iron_ore": "minecraft:iron_ingot",
  "minecraft:gold_ore": "minecraft:gold_ingot", "minecraft:deepslate_gold_ore": "minecraft:gold_ingot",
  "minecraft:copper_ore": "minecraft:copper_ingot", "minecraft:deepslate_copper_ore": "minecraft:copper_ingot",
  "minecraft:ancient_debris": "minecraft:netherite_scrap",
};
/** the drops of the hammer / vein miner, smelted when the player has the Smelter */
function smeltCounts(player, counts) {
  if (!isOn(player, "smelter")) return counts;
  const out = new Map();
  for (const [id, n] of counts) {
    const to = SMELT[id] ?? id;
    out.set(to, (out.get(to) ?? 0) + n);
  }
  return out;
}
// normal breaks (and the hammer's other blocks): items that appear where the player broke something
const smeltZones = []; // { dim, keys: Set, until }
world.afterEvents.playerBreakBlock.subscribe(({ player, block }) => {
  try {
    if (!isOn(player, "smelter")) return;
    const l = block.location;
    smeltZones.push({ dim: block.dimension.id, keys: new Set([`${l.x},${l.y},${l.z}`]), until: Date.now() + 400 });
    if (smeltZones.length > 200) smeltZones.splice(0, 100);
  } catch {}
});
function smeltZone(dim, blocks) {
  smeltZones.push({ dim, keys: new Set(blocks.map((b) => `${b.location.x},${b.location.y},${b.location.z}`)), until: Date.now() + 400 });
}
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (!smeltZones.length || entity.typeId !== "minecraft:item") return;
  const now = Date.now();
  while (smeltZones.length && smeltZones[0].until < now) smeltZones.shift();
  try {
    const it = entity.getComponent("minecraft:item")?.itemStack;
    const to = it && SMELT[it.typeId];
    if (!to) return;
    const l = entity.location, d = entity.dimension.id;
    const k = `${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)}`;
    if (!smeltZones.some((z) => z.dim === d && z.keys.has(k))) return;
    const dim = entity.dimension;
    entity.remove();
    dim.spawnItem(new ItemStack(to, it.amount), l);
  } catch {}
});

// ---------------------------------------------------------------- chest sell
// hit your own chest / barrel with an axe: everything sellable inside is sold, the chest stays
const SELLABLE_BOX = /^minecraft:(chest|trapped_chest|barrel|[a-z_]*copper_chest)$/;
function ownsChest(player, block) {
  const { x, y, z } = block.location, dim = block.dimension.id;
  const at = (c) => c[0] === x && c[1] === y && c[2] === z && c[3] === dim;
  if (getChests(player.id).some(at)) return true;
  // a chest nobody placed (found in the world) is fine; somebody else's is not
  for (const id of Object.keys(getOwners())) if (id !== player.id && getChests(id).some(at)) return false;
  return true;
}
world.beforeEvents.playerBreakBlock.subscribe((e) => {
  const tool = e.itemStack?.typeId ?? "";
  if (!tool.endsWith("_axe") || !SELLABLE_BOX.test(e.block.typeId) || e.player.isSneaking) return;
  if (!isOn(e.player, "chestsell") || inEvent(e.player)) return;
  e.cancel = true; // never break the chest
  const player = e.player, block = e.block;
  system.run(() => sellChest(player, block));
});
const lastSell = new Map();
function sellChest(player, block) {
  if (Date.now() - (lastSell.get(player.id) ?? 0) < 500) return; // one hit = one sale
  lastSell.set(player.id, Date.now());
  if (!ownsChest(player, block)) return fail(player, "You can only sell from §eyour own§r chests.");
  const c = block.getComponent("minecraft:inventory")?.container;
  if (!c) return;
  let money = 0, count = 0;
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    if (!it || !isPlainItem(it)) continue;
    const def = shopItem(it.typeId);
    if (!def || def.sell <= 0 || def.gen) continue;
    money += sellPriceFor(player, def) * it.amount;
    count += it.amount;
    recordSale(player, it.typeId, it.amount, Math.floor(sellPriceFor(player, def) * it.amount), "chest sell");
    c.setItem(i, undefined);
  }
  if (!count) return actionBar(player, "§7Chest Sell » nothing to sell in this chest");
  money = addSaleMoney(player, money); // cents kept for the next sale
  moneyFx(player, money);
  player.playSound("random.orb");
  actionBar(player, `§aChest Sell §7» §e${count.toLocaleString()} items §7→ ${fmt(money)}`);
  log("SELL", player.name, `chest sell: ${count} items for $${money}`);
}
