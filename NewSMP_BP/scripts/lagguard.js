import { isDeathLoot } from "./worldrules.js";
import { keepOnGround } from "./clearitems.js";
import { system, world, Player } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { isStaff } from "./ranks.js";
import { log } from "./logs.js";

// ======================================================================
//  LAG GUARD — finds and stops what makes the server lag
//   • TPS: how fast the server runs (20 = perfect)
//   • LAG MACHINES: redstone clocks that move pistons very fast. Pistons are
//     counted per chunk; a chunk over the limit (default 150 moves in 10 s)
//     gets the piston that fired broken (it drops as an item), and admins
//     are told where.
//   • TNT / falling sand piles: more than the limit in one chunk are removed
//   • LAG FINDER (/opr → Lag Guard): the busiest chunks — entities (items,
//     mobs, XP, minecarts, armor stands, TNT...) and piston moves — with a
//     teleport button.
//   • NO PISTON SUGAR CANE: sugar cane broken by a piston (directly or by a
//     pushed block, slime, honey, sticky piston) drops NOTHING, so piston cane
//     farms give nothing. Players breaking it by hand get it as normal.
//  Cheap: pistons are only counted (one map entry), entities are scanned
//  once every 10 s.
// ======================================================================
export const lagDefaults = { lgOn: true, lgPistons: 150, lgTnt: 40, lgFalling: 60, lgItems: 400, lgXp: 200, lgCarts: 40, lgStands: 40, lgArrows: 150, lgSpawnRate: 500, noCanePiston: false };
const cfg = () => ({ ...lagDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const chunkKey = (dim, x, z) => `${dim}|${Math.floor(x / 16)}|${Math.floor(z / 16)}`;
const DIM = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };

// ---------------------------------------------------------------- TPS
let tps = 20;
let lastMs = Date.now();
system.runInterval(() => {
  const now = Date.now();
  const t = Math.min(20, 20 * (20 * 50) / Math.max(1, now - lastMs)); // 20 ticks should take 1000 ms
  tps = tps * 0.6 + t * 0.4;
  lastMs = now;
}, 20);
export const serverTps = () => Math.round(tps * 10) / 10;

// ---------------------------------------------------------------- pistons
let window10 = new Map(); // chunk -> moves in this 10 s window
let history = []; // last 6 windows (1 minute) for the finder
const warned = new Map(); // chunk -> time admins were told
const recent = []; // { dim, x, y, z, tick } of the last pistons (sugar cane check)
world.afterEvents.pistonActivate.subscribe((ev) => {
  try {
    const b = ev.block, dim = ev.dimension?.id ?? b.dimension.id;
    const { x, y, z } = b.location;
    const c = cfg();
    if (c.noCanePiston) {
      recent.push({ dim, x, y, z, tick: system.currentTick });
      if (recent.length > 64) recent.splice(0, recent.length - 64);
    }
    if (!c.lgOn) return;
    const k = chunkKey(dim, x, z);
    const n = (window10.get(k) ?? 0) + 1;
    window10.set(k, n);
    if (c.lgPistons > 0 && n > c.lgPistons) stopMachine(k, b, dim, x, y, z, n);
  } catch {}
});
function stopMachine(k, b, dim, x, y, z, n) {
  // break the piston that fired (drops as an item): the clock stops
  system.run(() => {
    try {
      world.getDimension(dim).runCommand(`setblock ${x} ${y} ${z} air destroy`);
    } catch {}
  });
  const now = Date.now();
  if (now - (warned.get(k) ?? 0) < 60000) return;
  warned.set(k, now);
  const where = `${DIM[dim] ?? dim} ${x} ${y} ${z}`;
  log("ADMIN", "Lag Guard", `stopped a lag machine at ${where} (${n} piston moves in 10 s)`);
  for (const p of world.getAllPlayers()) if (isStaff(p)) p.sendMessage(`§c§l⚠ Lag Guard:§r§c a lag machine was stopped at §e${where}§c (${n} piston moves in 10 s).`);
}
system.runInterval(() => {
  history.unshift(window10);
  history = history.slice(0, 6);
  window10 = new Map();
}, 200);

// ---------------------------------------------------------------- sugar cane broken by pistons gives nothing
const handBroken = []; // { dim, x, y, z, tick } cane broken by a player (keeps its drop)
world.afterEvents.playerBreakBlock.subscribe(({ block, brokenBlockPermutation }) => {
  try {
    if (brokenBlockPermutation?.type?.id !== "minecraft:reeds" && brokenBlockPermutation?.type?.id !== "minecraft:sugar_cane") return;
    const { x, y, z } = block.location;
    handBroken.push({ dim: block.dimension.id, x, y, z, tick: system.currentTick });
    if (handBroken.length > 32) handBroken.splice(0, handBroken.length - 32);
  } catch {}
});
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (entity.typeId !== "minecraft:item" || !recent.length) return;
  try {
    const st = entity.getComponent("minecraft:item")?.itemStack;
    if (st?.typeId !== "minecraft:sugar_cane") return;
    const now = system.currentTick, dim = entity.dimension.id, l = entity.location;
    // a player broke cane right here (the cane above falls too): keep the drop
    if (handBroken.some((h) => h.dim === dim && now - h.tick <= 4 && Math.abs(h.x + 0.5 - l.x) < 1.5 && Math.abs(h.z + 0.5 - l.z) < 1.5)) return;
    // a piston moved near here a moment ago (pistons push up to 12 blocks)
    const near = recent.some((r) => r.dim === dim && now - r.tick <= 6 && Math.abs(r.x - l.x) <= 14 && Math.abs(r.y - l.y) <= 14 && Math.abs(r.z - l.z) <= 14);
    if (near && cfg().noCanePiston) entity.remove();
  } catch {}
});

// ---------------------------------------------------------------- lag machines: too many things spawning
// Dispensers / droppers on a clock, item dupers, sand dupers, arrow spam,
// over-built farms... all make a LOT of entities in one chunk. More than
// lgSpawnRate new ones in 10 s in one chunk = a lag machine: new items / XP /
// arrows / falling blocks / TNT there disappear for the rest of the 10 s,
// and admins are told where (once a minute).
const SPAWNY = new Set(["minecraft:item", "minecraft:xp_orb", "minecraft:arrow", "minecraft:snowball", "minecraft:egg", "minecraft:falling_block",
  "minecraft:tnt", "minecraft:fireball", "minecraft:small_fireball", "minecraft:splash_potion", "minecraft:thrown_trident", "minecraft:wind_charge_projectile"]);
let spawns10 = new Map(); // chunk -> spawns in this 10 s window
let spawnHistory = []; // last 6 windows
const throttled = new Set();
world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
  if (cause === "Loaded" || !SPAWNY.has(entity.typeId)) return;
  const c = cfg();
  if (!c.lgOn || !(c.lgSpawnRate > 0)) return;
  try {
    const l = entity.location, dim = entity.dimension.id;
    const k = chunkKey(dim, l.x, l.z);
    if (throttled.has(k)) {
      entity.remove();
      return;
    }
    const n = (spawns10.get(k) ?? 0) + 1;
    spawns10.set(k, n);
    if (n > c.lgSpawnRate) {
      throttled.add(k);
      warnAdmins(k, `${DIM[dim] ?? dim} ${Math.floor(l.x)} ${Math.floor(l.y)} ${Math.floor(l.z)}`, `${n} things spawned in 10 s (dispensers / dupers / a farm on a clock?) — paused for 10 s`);
    }
  } catch {}
});
system.runInterval(() => {
  spawnHistory.unshift(spawns10);
  spawnHistory = spawnHistory.slice(0, 6);
  spawns10 = new Map();
  throttled.clear();
}, 200);
function warnAdmins(k, where, what) {
  const now = Date.now();
  if (now - (warned.get(k) ?? 0) < 60000) return;
  warned.set(k, now);
  log("ADMIN", "Lag Guard", `${where}: ${what}`);
  for (const p of world.getAllPlayers()) if (isStaff(p)) p.sendMessage(`§c§l⚠ Lag Guard:§r§c ${what} at §e${where}`);
}

// ---------------------------------------------------------------- entity piles (every 10 s)
// Monsters are NOT counted here: they have their own limit around every
// player (mobcap.js). Here: things that pile up and freeze the world.
const WATCH = {
  "minecraft:item": ["Items", "lgItems"], "minecraft:xp_orb": ["XP orbs", "lgXp"], "minecraft:tnt": ["Primed TNT", "lgTnt"],
  "minecraft:falling_block": ["Falling blocks", "lgFalling"], "minecraft:minecart": ["Minecarts & boats", "lgCarts"],
  "minecraft:hopper_minecart": ["Minecarts & boats", "lgCarts"], "minecraft:chest_minecart": ["Minecarts & boats", "lgCarts"],
  "minecraft:tnt_minecart": ["Minecarts & boats", "lgCarts"], "minecraft:command_block_minecart": ["Minecarts & boats", "lgCarts"],
  "minecraft:boat": ["Minecarts & boats", "lgCarts"], "minecraft:chest_boat": ["Minecarts & boats", "lgCarts"],
  "minecraft:armor_stand": ["Armor stands", "lgStands"], "minecraft:arrow": ["Arrows", "lgArrows"],
};
let lastScan = []; // [{ key, dim, x, z, total, kinds: {name: n}, pistons, spawns }]
system.runInterval(() => {
  const c = cfg();
  if (!c.lgOn) return;
  const chunks = new Map();
  const dims = new Set(world.getAllPlayers().map((p) => p.dimension.id));
  for (const id of dims) {
    let list = [];
    try {
      list = world.getDimension(id).getEntities({ excludeTypes: ["minecraft:player"], excludeFamilies: ["monster"] });
    } catch {
      continue;
    }
    const piles = new Map(); // "chunk|limitKey" -> [entities]
    for (const e of list) {
      const w = WATCH[e.typeId];
      if (!w) continue;
      const l = e.location;
      const k = chunkKey(id, l.x, l.z);
      let ch = chunks.get(k);
      if (!ch) chunks.set(k, (ch = { key: k, dim: id, x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z), total: 0, kinds: {} }));
      ch.kinds[w[0]] = (ch.kinds[w[0]] ?? 0) + 1;
      ch.total++;
      const pk = `${k}#${w[1]}`;
      (piles.get(pk) ?? piles.set(pk, []).get(pk)).push(e);
    }
    // too many of one thing in one chunk: the extra ones go (the newest stay out: the oldest go first)
    for (const [pk, es] of piles) {
      const [k, limKey] = pk.split("#");
      const max = c[limKey];
      if (!(max > 0) || es.length <= max) continue;
      for (const e of es.slice(0, es.length - max)) {
        try {
          if (!protectedItem(e)) e.remove();
        } catch {}
      }
      const ch = chunks.get(k);
      if (es.length - max >= 50) warnAdmins(k, `${DIM[ch.dim] ?? ch.dim} ${ch.x} ${ch.y} ${ch.z}`, `removed ${es.length - max} ${WATCH[es[0].typeId]?.[0] ?? "things"} (pile)`);
    }
  }
  // piston moves and spawns of the last minute
  const add = (maps, field) => {
    const sum = new Map();
    for (const w of maps) for (const [k, n] of w) sum.set(k, (sum.get(k) ?? 0) + n);
    for (const [k, n] of sum) {
      let ch = chunks.get(k);
      if (!ch) {
        const [dim, cx, cz] = k.split("|");
        chunks.set(k, (ch = { key: k, dim, x: +cx * 16 + 8, y: 64, z: +cz * 16 + 8, total: 0, kinds: {} }));
      }
      ch[field] = n;
    }
  };
  add([window10, ...history], "pistons");
  add([spawns10, ...spawnHistory], "spawns");
  const score = (ch) => ch.total + (ch.pistons ?? 0) * 0.5 + (ch.spawns ?? 0) * 0.3;
  lastScan = [...chunks.values()].filter((ch) => score(ch) >= 10).sort((a, b) => score(b) - score(a)).slice(0, 21);
}, 200);
// death loot stays (clear lag keeps it too)
const protectedItem = (e) => {
  try {
    // death loot, and what the admin keeps (ores, tools, armor, valuables... — Clear Lag » What to Clear)
    return e.typeId === "minecraft:item" && (isDeathLoot(e) || keepOnGround(e.getComponent("minecraft:item")?.itemStack));
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------- the page
export function openLagGuard(admin, goBack) {
  if (!isStaff(admin)) return fail(admin, "Only admins can do this.");
  const c = cfg();
  const t = serverTps();
  const tc = t >= 18 ? "§a" : t >= 14 ? "§e" : "§c";
  const f = new ChestForm("§8§l⚙ Lag Guard");
  const reopen = (p) => openLagGuard(p, goBack);
  f.set(4, {
    icon: icon("minecraft:redstone"),
    name: `§f§lServer TPS: ${tc}${t}§7 / 20`,
    lore: [t >= 18 ? "§aRunning smooth" : t >= 14 ? "§eA little slow" : "§cLagging!", "", "§7Below: the busiest chunks", "§7(last scan, every 10 s)"],
  });
  const slots = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34];
  lastScan.forEach((ch, i) => {
    const kinds = Object.entries(ch.kinds).sort((a, b) => b[1] - a[1]).map(([n, v]) => `§7${n}: §f${v}`);
    const hot = ch.total >= 150 || (ch.pistons ?? 0) >= 300 || (ch.spawns ?? 0) >= 600;
    f.set(slots[i], {
      icon: (ch.pistons ?? 0) > 60 ? icon("minecraft:piston") : hot ? icon("minecraft:tnt") : icon("minecraft:grass_block"),
      amount: Math.min(64, Math.max(1, ch.total)),
      green: !hot,
      name: `${hot ? "§c" : "§e"}§l${DIM[ch.dim] ?? ch.dim} §r§f${ch.x} ${ch.z}`,
      lore: [`§7Things here: §f${ch.total}`, ...kinds.slice(0, 6), ch.pistons ? `§7Piston moves (1 min): §c${ch.pistons}` : "", ch.spawns ? `§7Spawned (1 min): §c${ch.spawns}` : "", "", "§eClick to teleport there"].filter((x) => x !== ""),
      onClick: (p) => {
        try {
          p.teleport({ x: ch.x + 0.5, y: Math.max(ch.y, -60) + 1, z: ch.z + 0.5 }, { dimension: world.getDimension(ch.dim) });
        } catch {}
      },
    });
  });
  if (!lastScan.length) f.set(22, { icon: "textures/smp/pane_lime", name: "§aNothing busy found yet", lore: ["§7The first scan comes", "§7within 10 seconds."] });
  const sw = (slot, key, iconId, name, lore) =>
    f.set(slot, {
      icon: iconId,
      name: `${c[key] ? "§a" : "§c"}§l${name}: ${c[key] ? "ON" : "OFF"}`,
      lore: [...lore, "", "§eClick to switch"],
      onClick: (p) => {
        saveSettings({ ...getSettings(), [key]: !c[key] });
        log("ADMIN", p.name, `${name} ${!c[key] ? "on" : "off"}`);
        reopen(p);
      },
    });
  sw(46, "lgOn", icon("minecraft:observer"), "Lag Guard", ["Stops lag machines (piston", "clocks, dispenser / duper /", "farm spam), item / XP / cart /", "TNT / sand piles. Monsters", "have their own limit (World Rules)."]);
  sw(47, "noCanePiston", icon("minecraft:sugar_cane"), "No Piston Sugar Cane", ["Cane broken by a piston", "(or a pushed block / slime /", "honey) drops nothing"]);
  f.set(51, {
    icon: icon("minecraft:comparator"),
    name: "§e§lLimits",
    lore: [`§7Piston moves / chunk / 10 s: §f${c.lgPistons || "no limit"}`, `§7Things spawned / chunk / 10 s: §f${c.lgSpawnRate || "no limit"}`,
      `§7Items: §f${c.lgItems || "-"} §7· XP orbs: §f${c.lgXp || "-"} §7· arrows: §f${c.lgArrows || "-"}`, `§7Minecarts & boats: §f${c.lgCarts || "-"} §7· armor stands: §f${c.lgStands || "-"}`,
      `§7Primed TNT: §f${c.lgTnt || "-"} §7· falling blocks: §f${c.lgFalling || "-"}`, "§8(per chunk, 0 = no limit)", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Lag Guard limits")
        .slider("Piston moves in one chunk per 10 s (0 = no limit)", 0, 500, { valueStep: 10, defaultValue: Math.min(500, c.lgPistons) })
        .slider("Primed TNT in one chunk (0 = no limit)", 0, 200, { valueStep: 5, defaultValue: Math.min(200, c.lgTnt) })
        .slider("Falling blocks in one chunk (0 = no limit)", 0, 300, { valueStep: 10, defaultValue: Math.min(300, c.lgFalling) })
        .slider("Things spawned in one chunk per 10 s (0 = no limit)", 0, 2000, { valueStep: 50, defaultValue: Math.min(2000, c.lgSpawnRate) })
        .slider("Items on the ground in one chunk", 0, 2000, { valueStep: 50, defaultValue: Math.min(2000, c.lgItems) })
        .slider("XP orbs in one chunk", 0, 1000, { valueStep: 25, defaultValue: Math.min(1000, c.lgXp) })
        .slider("Minecarts & boats in one chunk", 0, 200, { valueStep: 5, defaultValue: Math.min(200, c.lgCarts) })
        .slider("Armor stands in one chunk", 0, 200, { valueStep: 5, defaultValue: Math.min(200, c.lgStands) })
        .slider("Arrows in one chunk", 0, 1000, { valueStep: 25, defaultValue: Math.min(1000, c.lgArrows) }));
      if (res && !res.canceled) {
        const [a, b, d, sr, it, xp, ca, st, ar] = res.formValues.map(Number);
        saveSettings({ ...getSettings(), lgPistons: a, lgTnt: b, lgFalling: d, lgSpawnRate: sr, lgItems: it, lgXp: xp, lgCarts: ca, lgStands: st, lgArrows: ar });
        ok(p, "Lag Guard limits saved.");
        log("ADMIN", p.name, `lag guard limits: pistons ${a}, tnt ${b}, falling ${d}`);
      }
      reopen(p);
    },
  });
  f.set(52, { icon: icon("minecraft:clock"), name: "§b§lRefresh", onClick: reopen });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
void Player;
