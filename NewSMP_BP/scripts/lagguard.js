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
export const lagDefaults = { lgOn: true, lgPistons: 150, lgTnt: 40, lgFalling: 60, noCanePiston: false };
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

// ---------------------------------------------------------------- entities (every 10 s)
const WATCH = {
  "minecraft:item": "Items", "minecraft:xp_orb": "XP orbs", "minecraft:tnt": "Primed TNT", "minecraft:falling_block": "Falling blocks",
  "minecraft:minecart": "Minecarts", "minecraft:hopper_minecart": "Minecarts", "minecraft:chest_minecart": "Minecarts",
  "minecraft:armor_stand": "Armor stands", "minecraft:arrow": "Arrows", "minecraft:boat": "Boats", "minecraft:chest_boat": "Boats",
};
let lastScan = []; // [{ key, dim, x, z, total, kinds: {name: n}, pistons }]
system.runInterval(() => {
  const c = cfg();
  if (!c.lgOn) return;
  const chunks = new Map();
  const dims = new Set(world.getAllPlayers().map((p) => p.dimension.id));
  for (const id of dims) {
    let list = [];
    try {
      list = world.getDimension(id).getEntities({ excludeTypes: ["minecraft:player"] });
    } catch {
      continue;
    }
    const tnt = new Map(), falling = new Map();
    for (const e of list) {
      const l = e.location;
      const k = chunkKey(id, l.x, l.z);
      let ch = chunks.get(k);
      if (!ch) chunks.set(k, (ch = { key: k, dim: id, x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z), total: 0, kinds: {} }));
      const name = WATCH[e.typeId] ?? "Mobs";
      ch.kinds[name] = (ch.kinds[name] ?? 0) + 1;
      ch.total++;
      if (e.typeId === "minecraft:tnt") (tnt.get(k) ?? tnt.set(k, []).get(k)).push(e);
      if (e.typeId === "minecraft:falling_block") (falling.get(k) ?? falling.set(k, []).get(k)).push(e);
    }
    // too much primed TNT / falling sand in one chunk: the extra ones go
    for (const [map, max, what] of [[tnt, c.lgTnt, "primed TNT"], [falling, c.lgFalling, "falling blocks"]]) {
      if (!(max > 0)) continue;
      for (const [k, es] of map) {
        if (es.length <= max) continue;
        for (const e of es.slice(max)) {
          try {
            e.remove();
          } catch {}
        }
        log("ADMIN", "Lag Guard", `removed ${es.length - max} ${what} in chunk ${k}`);
      }
    }
  }
  // piston moves of the last minute
  const moves = new Map();
  for (const w of [window10, ...history]) for (const [k, n] of w) moves.set(k, (moves.get(k) ?? 0) + n);
  for (const [k, n] of moves) {
    let ch = chunks.get(k);
    if (!ch) {
      const [dim, cx, cz] = k.split("|");
      chunks.set(k, (ch = { key: k, dim, x: +cx * 16 + 8, y: 64, z: +cz * 16 + 8, total: 0, kinds: {} }));
    }
    ch.pistons = n;
  }
  const score = (ch) => ch.total + (ch.pistons ?? 0) * 0.5;
  lastScan = [...chunks.values()].sort((a, b) => score(b) - score(a)).slice(0, 21);
}, 200);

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
    const hot = ch.total >= 150 || (ch.pistons ?? 0) >= 300;
    f.set(slots[i], {
      icon: (ch.pistons ?? 0) > 60 ? icon("minecraft:piston") : hot ? icon("minecraft:tnt") : icon("minecraft:grass_block"),
      amount: Math.min(64, Math.max(1, ch.total)),
      green: !hot,
      name: `${hot ? "§c" : "§e"}§l${DIM[ch.dim] ?? ch.dim} §r§f${ch.x} ${ch.z}`,
      lore: [`§7Entities: §f${ch.total}`, ...kinds.slice(0, 6), ch.pistons ? `§7Piston moves (1 min): §c${ch.pistons}` : "", "", "§eClick to teleport there"].filter((x) => x !== ""),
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
  sw(46, "lgOn", icon("minecraft:observer"), "Lag Guard", ["Stops lag machines, too much", "TNT and falling sand,", "keeps the finder up to date"]);
  sw(47, "noCanePiston", icon("minecraft:sugar_cane"), "No Piston Sugar Cane", ["Cane broken by a piston", "(or a pushed block / slime /", "honey) drops nothing"]);
  f.set(51, {
    icon: icon("minecraft:comparator"),
    name: "§e§lLimits",
    lore: [`§7Piston moves / chunk / 10 s: §f${c.lgPistons || "no limit"}`, `§7Primed TNT / chunk: §f${c.lgTnt || "no limit"}`, `§7Falling blocks / chunk: §f${c.lgFalling || "no limit"}`, "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Lag Guard limits")
        .slider("Piston moves in one chunk per 10 s (0 = no limit)", 0, 500, { valueStep: 10, defaultValue: Math.min(500, c.lgPistons) })
        .slider("Primed TNT in one chunk (0 = no limit)", 0, 200, { valueStep: 5, defaultValue: Math.min(200, c.lgTnt) })
        .slider("Falling blocks in one chunk (0 = no limit)", 0, 300, { valueStep: 10, defaultValue: Math.min(300, c.lgFalling) }));
      if (res && !res.canceled) {
        const [a, b, d] = res.formValues.map(Number);
        saveSettings({ ...getSettings(), lgPistons: a, lgTnt: b, lgFalling: d });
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
