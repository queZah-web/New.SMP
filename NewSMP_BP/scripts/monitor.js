import { system, world, Player } from "@minecraft/server";
import { ChestForm, PAGE_SLOTS, showForced } from "./chestui.js";
import { ModalFormData } from "./i18n.js";
import { ICON, fail, fmt, ok, headIcon } from "./utils.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { getMoney } from "./economy.js";
import { getSettings, saveSettings } from "./settings.js";
import { setLogHook, timeAgo, log } from "./logs.js";
import { isStaff, isOwner } from "./ranks.js";
import { knownPlayers } from "./knownplayers.js";
import { watch } from "./staffcmds.js";
import { openDeathLog } from "./deathlog.js";
import { placedByOwner, openGenerator, generatorDefs, parseKey } from "./generators.js";

// ======================================================================
//  👁 MONITORING (v3.27) — /opr → Monitoring
//  Every money deal is kept by category (buy, sell, auction, payments,
//  spawners, other money), plus big money, staff actions, deaths and
//  join / leave (with the last place of every player).
//  The system marks what looks wrong (⚠ Suspicious) and tells the
//  online staff at once (live alerts, each staff can turn them off):
//   • too many deals per minute (auto clicker / macro)
//   • a lot of money from sales in a short time
//   • bought AND sold the same item (price loop)
//   • a lot of money sent quickly / many payments to one player
//   • money received and sent on right away (forwarding)
//   • the balance went up very fast (whatever the reason: dupes...)
//  Nothing here ever blocks or punishes anybody. Light: memory first,
//  saved at most every 5 s, only the lists that changed.
// ======================================================================
export const CATS = {
  sus: { name: "§c§l⚠ Suspicious", icon: "minecraft:redstone_torch", cap: 150 },
  big: { name: "§6§l💰 Big Money", icon: "minecraft:gold_block", cap: 150 },
  buy: { name: "§a§lBuys", icon: "minecraft:emerald", cap: 200 },
  sell: { name: "§6§lSales", icon: "minecraft:gold_ingot", cap: 200 },
  ah: { name: "§e§lAuction House", icon: "minecraft:gold_nugget", cap: 150 },
  pay: { name: "§b§lPayments", icon: "minecraft:paper", cap: 150 },
  spawner: { name: "§5§lSpawners", icon: "minecraft:trial_spawner", cap: 150 },
  money: { name: "§d§lOther Money", icon: "minecraft:sunflower", cap: 150 },
  staff: { name: "§c§lStaff Actions", icon: "minecraft:command_block", cap: 200 },
  death: { name: "§4§l☠ Deaths & Lost Items", icon: "minecraft:skeleton_skull", cap: 150 },
  join: { name: "§a§lJoin / Leave", icon: "minecraft:oak_door", cap: 200 },
  sign: { name: "§e§l🪧 Signs", icon: "minecraft:oak_sign", cap: 150 },
  hopper: { name: "§7§lHoppers", icon: "minecraft:hopper", cap: 200 },
};
const MAXLEN = 28000;
export const monDefaults = {
  monBig: 100000, // one deal of at least this = Big Money
  monEarn: 1000000, // money from sales in 10 minutes
  monRapid: 30, // deals in one minute
  monPayBurst: 1000000, // money sent in 10 minutes
  monPayRepeat: 5, // payments to the same player in 10 minutes
  monJump: 2000000, // balance went up by this in 5 minutes
  monStaff: false, // check the staff too
};
const mcfg = () => ({ ...monDefaults, ...getSettings() });

// ---------------------------------------------------------------- storage: one list per category, newest first
// entry: { t, n: player name, i: player id, a: amount, d: text, w: [dim, x, y, z], r: rule }
const lists = {};
const dirty = new Set();
let saveT = null;
function list(cat) {
  if (!lists[cat]) {
    try {
      const a = JSON.parse(world.getDynamicProperty(`smp:mon:${cat}`) ?? "[]");
      lists[cat] = Array.isArray(a) ? a : [];
    } catch {
      lists[cat] = [];
    }
  }
  return lists[cat];
}
function flush() {
  saveT = null;
  for (const c of dirty) {
    try {
      const a = list(c);
      let json = JSON.stringify(a);
      while (json.length > MAXLEN && a.length) {
        a.splice(Math.floor(a.length * 0.9)); // drop the oldest 10%
        json = JSON.stringify(a);
      }
      world.setDynamicProperty(`smp:mon:${c}`, json);
    } catch (e) {
      console.warn(`[monitor] save ${c}: ${e}`);
    }
  }
  dirty.clear();
}
function push(cat, e) {
  const a = list(cat);
  a.unshift(e);
  if (a.length > CATS[cat].cap) a.length = CATS[cat].cap;
  dirty.add(cat);
  if (!saveT) saveT = system.runTimeout(flush, 100);
}
world.afterEvents.playerLeave.subscribe(() => {
  if (dirty.size) flush();
});
export const entries = (cat) => list(cat);
export function clearMonitor() {
  for (const c of Object.keys(CATS)) {
    lists[c] = [];
    world.setDynamicProperty(`smp:mon:${c}`, undefined);
  }
}

// ---------------------------------------------------------------- who saw what + live alerts (per staff)
const seen = (p) => {
  try {
    return JSON.parse(p.getDynamicProperty("smp:mon:seen") ?? "{}");
  } catch {
    return {};
  }
};
function markSeen(p, cat) {
  const s = seen(p);
  s[cat] = Date.now();
  p.setDynamicProperty("smp:mon:seen", JSON.stringify(s));
}
export function unseen(p, cat) {
  const t = seen(p)[cat] ?? 0;
  return list(cat).filter((e) => e.t > t && e.n !== p.name).length;
}
export const liveOn = (p) => p.getDynamicProperty("smp:mon:live") !== false;
function alertStaff(text, except) {
  for (const p of world.getAllPlayers()) {
    try {
      if (p.name !== except && isStaff(p) && liveOn(p)) p.sendMessage(text);
    } catch {}
  }
}

// ---------------------------------------------------------------- recording
const online = (name) => world.getAllPlayers().find((p) => p.name === name);
const whereOf = (p) => {
  try {
    return [p.dimension.id.replace("minecraft:", ""), Math.floor(p.location.x), Math.floor(p.location.y), Math.floor(p.location.z)];
  } catch {
    return undefined;
  }
};
function record(cat, name, amount, text, extra = {}) {
  const p = online(name);
  push(cat, { t: Date.now(), n: String(name).slice(0, 24), i: p?.id, a: Math.floor(amount) || 0, d: String(text).slice(0, 140), w: p ? whereOf(p) : undefined, ...extra });
}
/** biggest $ amount in a text */
function amountIn(text) {
  let max = 0;
  for (const m of String(text).matchAll(/\$\s?([\d,]+)/g)) max = Math.max(max, Number(m[1].replace(/,/g, "")) || 0);
  return max;
}

// ---------------------------------------------------------------- detection (memory only, last 30 minutes)
const MIN = 60000;
const hist = new Map(); // name -> { tx: [{t, a, kind, item}], pay: [{t, a, to}], recv: [{t, a, from}], bal: [[t, money]], flagged: Map }
const stOf = (n) => {
  let s = hist.get(n);
  if (!s) hist.set(n, (s = { tx: [], pay: [], recv: [], bal: [], flagged: new Map() }));
  return s;
};
const adminSet = new Map(); // name -> time an admin changed their money (no "fast money" alert for that)
function flag(name, rule, level, text) {
  const now = Date.now(), s = stOf(name);
  if (now - (s.flagged.get(rule) ?? 0) < 10 * MIN) return; // same rule, same player: once per 10 minutes
  s.flagged.set(rule, now);
  record("sus", name, 0, text, { r: rule, l: level });
  alertStaff(`${level > 1 ? "§c" : "§e"}[👁 Monitor] §f${name} §7— ${text} §8(/opr → Monitoring)`, name);
}
const watched = (name) => {
  const p = online(name);
  return !p || mcfg().monStaff || !isStaff(p);
};
function checkTx(name, kind, amount, item) {
  if (!watched(name)) return;
  const c = mcfg(), now = Date.now(), s = stOf(name);
  s.tx.push({ t: now, a: amount, kind, item });
  const lastMin = s.tx.filter((x) => now - x.t < MIN).length;
  if (lastMin >= c.monRapid) flag(name, "rapid", 1, `${lastMin} deals in one minute (auto clicker / macro?)`);
  const earned = s.tx.filter((x) => x.kind === "sell" && now - x.t < 10 * MIN).reduce((a, x) => a + x.a, 0);
  if (earned >= c.monEarn) flag(name, "earn", 2, `made ${fmt(earned)} from sales in 10 minutes`);
  if (item && (kind === "buy" || kind === "sell")) {
    const other = kind === "buy" ? "sell" : "buy";
    if (s.tx.some((x) => x.kind === other && x.item === item && now - x.t < 10 * MIN)) flag(name, `loop:${item}`, 1, `bought AND sold ${item} within 10 minutes (price loop?)`);
  }
}
function checkPay(from, to, amount) {
  const c = mcfg(), now = Date.now();
  const s = stOf(from), r = stOf(to);
  s.pay.push({ t: now, a: amount, to });
  r.recv.push({ t: now, a: amount, from });
  if (!watched(from)) return;
  const sent = s.pay.filter((x) => now - x.t < 10 * MIN);
  const sum = sent.reduce((a, x) => a + x.a, 0);
  if (sum >= c.monPayBurst) flag(from, "payburst", 2, `sent ${fmt(sum)} in 10 minutes (${sent.length} payments)`);
  const same = sent.filter((x) => x.to === to).length;
  if (same >= c.monPayRepeat) flag(from, `payrepeat:${to}`, 1, `${same} payments to ${to} in 10 minutes`);
  // forwarding: got money in the last 3 minutes and sent most of it on
  const got = s.recv.filter((x) => now - x.t < 3 * MIN);
  const gotSum = got.reduce((a, x) => a + x.a, 0);
  if (gotSum >= 50000 && amount >= gotSum * 0.8) flag(from, "payfwd", 1, `got ${fmt(gotSum)} from ${[...new Set(got.map((x) => x.from))].join(", ")} and sent ${fmt(amount)} to ${to} right away`);
}
// the balance of every online player, every minute: a very fast rise is reported (any cause)
system.runInterval(() => {
  const c = mcfg(), now = Date.now();
  for (const p of world.getAllPlayers()) {
    try {
      const s = stOf(p.name);
      const m = getMoney(p);
      s.bal.push([now, m]);
      s.bal = s.bal.filter(([t]) => now - t <= 5 * MIN + 5000);
      if (!watched(p.name) || now - (adminSet.get(p.name) ?? 0) < 6 * MIN) continue;
      const low = Math.min(...s.bal.map(([, v]) => v));
      if (m - low >= c.monJump) flag(p.name, "jump", 2, `balance went up ${fmt(m - low)} in 5 minutes (${fmt(low)} → ${fmt(m)})`);
    } catch {}
  }
  // forget old data
  const cut = now - 30 * MIN;
  for (const [n, s] of hist) {
    s.tx = s.tx.filter((x) => x.t > cut);
    s.pay = s.pay.filter((x) => x.t > cut);
    s.recv = s.recv.filter((x) => x.t > cut);
    for (const [k, t] of s.flagged) if (t < cut) s.flagged.delete(k);
    if (!s.tx.length && !s.pay.length && !s.recv.length && !s.flagged.size && !online(n)) hist.delete(n);
  }
}, 1200);

/** every log line of the server comes here first (logs.js) — sorted into the categories */
function onLog(type, name, text) {
  try {
    const a = amountIn(text);
    const big = a >= mcfg().monBig;
    let cat, kind, item;
    if (type === "ADMIN") {
      cat = "staff";
      const m = /set (.+?)'s money/.exec(text);
      if (m) adminSet.set(m[1], Date.now());
    } else if (type === "SPAWNER") cat = "spawner";
    else if (type === "BUY") {
      cat = /spawner|farm|generator/i.test(text) ? "spawner" : "buy";
      kind = "buy";
      item = /bought \d+x (.+?) for \$/.exec(text)?.[1];
    } else if (type === "SELL" || type === "AUTOSELL") {
      cat = /spawner|farm/i.test(text) ? "spawner" : "sell";
      kind = "sell";
      item = /sold \d+x (.+?) for \$/.exec(text)?.[1];
    } else if (type === "AH") cat = "ah";
    else if (type === "PAY") {
      const m = /^paid \$([\d,]+) to (.+)$/.exec(text);
      if (m) {
        cat = "pay";
        checkPay(name, m[2], Number(m[1].replace(/,/g, "")));
      } else cat = "money";
    } else return;
    record(cat, name, a, text);
    if (big && cat !== "staff") {
      record("big", name, a, `[${cat}] ${text}`);
      alertStaff(`§6[💰 Monitor] §f${name} §7— ${text}`, name);
    }
    if (kind) checkTx(name, kind, a, item);
    else if (cat === "ah" && /^bought /.test(text)) checkTx(name, "ah", a);
  } catch (e) {
    console.warn(`[monitor] ${e}`);
  }
}
setLogHook(onLog);

// ---------------------------------------------------------------- deaths, join / leave, last place
function cause(src) {
  const k = src?.damagingEntity;
  if (k instanceof Player) return `killed by §c${k.name}`;
  if (k) return `killed by ${k.typeId.replace("minecraft:", "").replace(/_/g, " ")}`;
  return `died (${String(src?.cause ?? "unknown").replace(/([A-Z])/g, " $1").toLowerCase()})`;
}
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (!(deadEntity instanceof Player)) return;
  try {
    const k = damageSource?.damagingEntity;
    record("death", deadEntity.name, 0, cause(damageSource), k instanceof Player ? { k: k.name } : {});
  } catch {}
}, { entityTypes: ["minecraft:player"] });
const lastPlaces = () => {
  try {
    return JSON.parse(world.getDynamicProperty("smp:mon:last") ?? "{}");
  } catch {
    return {};
  }
};
world.beforeEvents.playerLeave.subscribe(({ player }) => {
  try {
    const w = whereOf(player);
    const name = player.name;
    const money = getMoney(player);
    system.run(() => {
      push("join", { t: Date.now(), n: name, a: money, d: `left at ${w ? `${w[0]} ${w[1]} ${w[2]} ${w[3]}` : "?"}`, w });
      const m = lastPlaces();
      m[name] = [Date.now(), ...(w ?? [])];
      const names = Object.keys(m);
      if (names.length > 300) for (const n of names.sort((a, b) => m[a][0] - m[b][0]).slice(0, names.length - 300)) delete m[n];
      world.setDynamicProperty("smp:mon:last", JSON.stringify(m));
    });
  } catch {}
});
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    const w = whereOf(player);
    push("join", { t: Date.now(), n: player.name, i: player.id, a: getMoney(player), d: `joined at ${w ? `${w[0]} ${w[1]} ${w[2]} ${w[3]}` : "?"}`, w });
    // staff: how many alerts came while they were away
    if (isStaff(player)) {
      const n = unseen(player, "sus");
      if (n > 0) player.sendMessage(`§c[👁 Monitor] §f${n}§7 new suspicious report${n > 1 ? "s" : ""} — §e/opr → Monitoring`);
    }
  }, 40);
});

// ---------------------------------------------------------------- signs: who wrote what (v3.28)
// A sign a player places / opens is watched for 60 s (one check every 2 s,
// only while something is watched): every change is saved with their name.
const SIDES = ["Front", "Back"];
const signWatch = new Map(); // place key -> { dim, at, name, id, until, txt: [front, back] }
const isSign = (id) => typeof id === "string" && id.includes("sign");
const signText = (b, side) => {
  try {
    return String(b.getComponent("minecraft:sign")?.getText(side) ?? "").replace(/§./g, "").replace(/\s+/g, " ").trim().slice(0, 90);
  } catch {
    return "";
  }
};
function watchSign(p, b) {
  const k = `${b.dimension.id}|${b.location.x}|${b.location.y}|${b.location.z}`;
  const old = signWatch.get(k);
  signWatch.set(k, { dim: b.dimension.id, at: { ...b.location }, name: p.name, id: p.id, until: Date.now() + 60000, txt: old?.txt ?? SIDES.map((s) => signText(b, s)) });
}
const whereAt = (dim, l) => [dim.replace("minecraft:", ""), Math.floor(l.x), Math.floor(l.y), Math.floor(l.z)];
system.runInterval(() => {
  if (!signWatch.size) return;
  const now = Date.now();
  for (const [k, w] of signWatch) {
    let b;
    try {
      b = world.getDimension(w.dim).getBlock(w.at);
    } catch {}
    if (!b || !isSign(b.typeId)) {
      signWatch.delete(k);
      continue;
    }
    SIDES.forEach((side, i) => {
      const t = signText(b, side);
      if (t === w.txt[i]) return;
      w.txt[i] = t;
      if (t) push("sign", { t: now, n: w.name, i: w.id, a: 0, d: `wrote (${side.toLowerCase()}): "${t}"`, w: whereAt(w.dim, w.at) });
    });
    if (now > w.until) signWatch.delete(k);
  }
}, 40);
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  try {
    const t = block.typeId;
    if (isSign(t)) watchSign(player, block);
    else if (t === "minecraft:hopper") push("hopper", { t: Date.now(), n: player.name, i: player.id, a: 0, d: "placed a hopper", w: whereAt(block.dimension.id, block.location) });
  } catch {}
});
world.afterEvents.playerInteractWithBlock.subscribe(({ block, player }) => {
  try {
    if (isSign(block?.typeId)) watchSign(player, block);
  } catch {}
});
world.afterEvents.playerBreakBlock.subscribe(({ block, player, brokenBlockPermutation }) => {
  try {
    const t = brokenBlockPermutation?.type?.id;
    if (t === "minecraft:hopper") push("hopper", { t: Date.now(), n: player.name, i: player.id, a: 0, d: "broke a hopper", w: whereAt(block.dimension.id, block.location) });
    else if (isSign(t)) push("sign", { t: Date.now(), n: player.name, i: player.id, a: 0, d: "broke a sign", w: whereAt(block.dimension.id, block.location) });
  } catch {}
});

// ======================================================================
//  MENUS
// ======================================================================
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const DIMN = { overworld: "Overworld", nether: "Nether", the_end: "The End" };
const placeText = (w) => (w ? `${DIMN[w[0]] ?? w[0]} §f${w[1]} ${w[2]} ${w[3]}` : "§8place unknown");
function wrap(text, width = 32) {
  const out = [];
  let line = "";
  for (const word of String(text).split(" ")) {
    if ((line + " " + word).trim().replace(/§./g, "").length > width) {
      if (line) out.push(line);
      line = word;
    } else line = (line + " " + word).trim();
  }
  if (line) out.push(line);
  return out;
}
function tpTo(p, w) {
  if (!w) return fail(p, "No place saved for this.");
  try {
    p.teleport({ x: w[1] + 0.5, y: w[2], z: w[3] + 0.5 }, { dimension: world.getDimension(`minecraft:${w[0]}`) });
    log("ADMIN", p.name, `monitor: teleported to ${w.join(" ")}`);
  } catch {
    fail(p, "Could not teleport there.");
  }
}
const staffOnly = (p) => (isStaff(p) ? true : (fail(p, "Only staff."), false));

/**
 * The hub. `links` = the other staff pages (from admin.js):
 * { back, logs, whispers, creative, chests, inventory, punish, valuables, reports }
 */
export function openMonitor(admin, links = {}) {
  if (!staffOnly(admin)) return;
  const re = (p) => openMonitor(p, links);
  const f = new ChestForm("§8§l👁 Monitoring");
  const sus = unseen(admin, "sus");
  f.set(4, {
    icon: icon("minecraft:ender_eye"),
    green: sus > 0,
    name: "§b§l👁 Monitoring",
    lore: [`§7New suspicious: ${sus ? "§c" + sus : "§a0"}`, `§7Online: §f${world.getAllPlayers().length}`, "", "§7Every deal by category, deaths,", "§7join / leave, what looks wrong."],
  });
  const slots = { sus: 10, big: 11, buy: 12, sell: 13, ah: 14, pay: 15, spawner: 16, money: 19, staff: 20, death: 21, join: 22 };
  for (const [cat, slot] of Object.entries(slots)) {
    const c = CATS[cat], n = unseen(admin, cat), all = list(cat).length;
    f.set(slot, {
      icon: icon(`${c.icon}`),
      amount: Math.max(1, Math.min(64, n)),
      green: n > 0,
      name: c.name,
      lore: [n ? `§a${n} new` : "§7nothing new", `§7Kept: §f${all}`, "", "§eClick to open"],
      onClick: (p) => (cat === "death" ? (markSeen(p, "death"), openDeathLog(p, re)) : catPage(p, cat, 0, null, re)),
    });
  }
  f.set(23, {
    icon: icon("minecraft:player_head"),
    name: "§e§l🔎 By Player",
    lore: ["§7Everything about one player:", "§7deals, payments, alerts,", "§7deaths, join / leave", "", "§eClick to choose"],
    onClick: (p) => pickPlayer(p, re),
  });
  f.set(24, {
    icon: icon("minecraft:spyglass"),
    name: "§b§l🟢 Online Now",
    lore: ["§7Every online player: money,", "§7place, game mode, health.", "§7Teleport, watch, inventory", "", "§eClick to open"],
    onClick: (p) => onlinePage(p, links, re),
  });
  f.set(25, {
    icon: icon("minecraft:compass"),
    name: "§d§l📍 Last Places",
    lore: ["§7Where every player was", "§7when they left the server", "", "§eClick to open"],
    onClick: (p) => lastPage(p, 0, re),
  });
  // the other staff pages
  const link = (slot, ic, name, lore, fn) => fn && f.set(slot, { icon: icon(ic), name, lore: [...lore, "", "§eClick to open"], onClick: fn });
  link(28, "minecraft:writable_book", "§b§l📜 Logs", ["§7Valuable items, big money,", "§7admin actions (the old log)"], links.logs);
  link(29, "minecraft:diamond", "§b§l💎 Valuable Sales", ["§7Who sold valuable items"], links.valuables);
  link(30, "minecraft:paper", "§d§l✉ Whispers", ["§7Who whispered to who"], links.whispers);
  link(31, "minecraft:command_block", "§5§l🎨 Creative Log", ["§7Game mode changes and", "§7what was taken in creative"], links.creative);
  link(32, "minecraft:chest", "§a§lInventory & Ender Chest", ["§7Of an online player"], links.inventory);
  link(33, "minecraft:barrel", "§6§lPlayer Chests", ["§7Every container a player placed"], links.chests);
  link(34, "minecraft:bell", "§4§l⚠ Reports", ["§7What players reported"], links.reports);
  link(37, "minecraft:iron_sword", "§4§l⚖ Punishments", ["§7Ban, mute, kick, warn..."], links.punish);
  const watching = !!admin.getDynamicProperty("smp:watch_back");
  f.set(38, {
    icon: icon(watching ? "minecraft:ender_pearl" : "minecraft:ender_eye"),
    green: watching,
    name: watching ? "§a§l👁 Staff Vision: ON" : "§7§l👁 Staff Vision",
    lore: watching ? ["§7You are a spectator now", "", "§eClick to come back where", "§eyou were (your game mode)"] : ["§7Spectate a player (invisible,", "§7through walls). Click again", "§7to come back where you were", "", "§eClick to choose a player"],
    onClick: (p) => {
      if (p.getDynamicProperty("smp:watch_back")) return watch(p);
      pickOnlineP(p, "§8§l👁 Watch who?", (a, t) => watch(a, t), re);
    },
  });
  for (const [cat, slot] of [["sign", 39], ["hopper", 41]]) {
    const c = CATS[cat], n = unseen(admin, cat);
    f.set(slot, {
      icon: icon(c.icon),
      amount: Math.max(1, Math.min(64, n)),
      green: n > 0,
      name: c.name,
      lore: cat === "sign" ? ["§7Who wrote what on a sign", "§7(front and back) and where", n ? `§a${n} new` : "§7nothing new", "", "§eClick to open"] : ["§7Who placed / broke a hopper", "§7and where", n ? `§a${n} new` : "§7nothing new", "", "§eClick to open"],
      onClick: (p) => catPage(p, cat, 0, null, re),
    });
  }
  const placed = placedByOwner();
  f.set(43, {
    icon: "textures/smp/spawners/zombie",
    name: "§5§l🧱 Who Placed Spawners",
    lore: [`§7Players: §f${placed.length}`, `§7Placed blocks: §f${placed.reduce((a, [, l]) => a + l.length, 0)}`, "§7Every spawner / farm, who", "§7placed it, how many inside,", "§7where (teleport, open)", "", "§eClick to open"],
    onClick: (p) => spawnerOwners(p, 0, re),
  });
  const lv = liveOn(admin);
  f.set(40, {
    icon: icon(lv ? "minecraft:bell" : "minecraft:barrier"),
    green: lv,
    name: lv ? "§a§l🔔 Live Alerts: ON" : "§c§l🔕 Live Alerts: OFF",
    lore: ["§7A chat message to you when", "§7something suspicious or big", "§7money happens (only for you)", "", "§eClick to switch"],
    onClick: (p) => {
      p.setDynamicProperty("smp:mon:live", !liveOn(p));
      re(p);
    },
  });
  f.set(42, {
    icon: icon("minecraft:comparator"),
    name: "§e§l⚙ Detection Settings",
    lore: (() => {
      const c = mcfg();
      return [`§7Big money: §f${fmt(c.monBig)}`, `§7Sales in 10 min: §f${fmt(c.monEarn)}`, `§7Deals per minute: §f${c.monRapid}`, `§7Sent in 10 min: §f${fmt(c.monPayBurst)}`,
        `§7Payments to one player: §f${c.monPayRepeat}`, `§7Balance rise in 5 min: §f${fmt(c.monJump)}`, `§7Check staff too: ${c.monStaff ? "§aYes" : "§cNo"}`, "", "§eClick to edit"];
    })(),
    onClick: (p) => editRules(p, re),
  });
  if (isOwner(admin)) {
    f.set(53, {
      icon: icon("minecraft:lava_bucket"),
      name: "§c§lClear All Monitoring",
      lore: ["§7Owner only", "", "§eClick to clear"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title("Clear All Monitoring").toggle("Yes, clear every monitoring list", { defaultValue: false }));
        if (res && !res.canceled && res.formValues[0] && isOwner(p)) {
          clearMonitor();
          log("ADMIN", p.name, "cleared the monitoring logs");
          ok(p, "Monitoring cleared.");
        }
        re(p);
      },
    });
  }
  if (links.back) f.set(45, { icon: ICON.back, name: "§eBack", onClick: links.back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(admin);
}

/** one category (or every category for one player when cat = null) */
export function catPage(admin, cat, page, who, goBack) {
  if (!staffOnly(admin)) return;
  let all;
  if (cat) all = list(cat).filter((e) => !who || e.n === who || e.k === who || (e.d ?? "").includes(` ${who}`));
  else all = Object.keys(CATS).filter((c) => c !== "big").flatMap((c) => list(c).filter((e) => e.n === who || e.k === who || (c === "pay" && (e.d ?? "").endsWith(` ${who}`))).map((e) => ({ ...e, c }))).sort((a, b) => b.t - a.t);
  const pages = Math.max(1, Math.ceil(all.length / 45));
  page = Math.min(Math.max(0, page), pages - 1);
  if (cat && page === 0 && !who) markSeen(admin, cat);
  const title = cat ? CATS[cat].name.replace(/§l/g, "") : `§e${who}`;
  const f = new ChestForm(`§8§l${title.replace(/§./g, "")}${who && cat ? ` » ${who}` : ""} §r§8(${page + 1}/${pages})`);
  const re = (p, pg = page) => catPage(p, cat, pg, who, goBack);
  all.slice(page * 45, page * 45 + 45).forEach((e, i) => {
    const c = cat ?? e.c;
    f.set(PAGE_SLOTS[i], {
      icon: c === "sus" ? icon(e.l > 1 ? "minecraft:redstone_block" : "minecraft:redstone_torch") : icon(CATS[c].icon),
      name: `§e${e.n}${e.a ? ` §7· §a${fmt(e.a)}` : ""}`,
      lore: [...(cat ? [] : [CATS[c].name.replace(/§l/g, "")]), ...wrap(e.d).map((l) => "§f" + l), "", `§7${timeAgo(e.t)}`, `§7${placeText(e.w)}`, "", e.w ? "§eClick: teleport there" : "", who ? "" : "§eSneak + click: only this player"].filter((l) => l !== ""),
      onClick: (p) => {
        if (!who && p.isSneaking) return catPage(p, cat, 0, e.n, (q) => re(q));
        if (e.w) tpTo(p, e.w);
        else re(p);
      },
    });
  });
  if (!all.length) f.set(22, { icon: icon("minecraft:paper"), name: "§7Nothing here yet" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => re(p, page - 1) });
  if (who) f.set(49, { icon: icon("minecraft:player_head"), name: `§e${who}`, lore: ["§7Click: everything about", `§7${who}`], onClick: (p) => catPage(p, null, 0, who, (q) => re(q)) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => re(p, page + 1) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}

function pickOnlineP(admin, title, onPick, goBack) {
  const f = new ChestForm(title);
  world.getAllPlayers().filter((t) => t.id !== admin.id).slice(0, 45).forEach((t, i) => {
    f.set(PAGE_SLOTS[i], { icon: headIcon(t.name), name: `§e${t.name}`, lore: [placeText(whereOf(t)), "", "§eClick to select"], onClick: (p) => onPick(p, t) });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}

/** online + known players, then "everything about X" */
function pickPlayer(admin, goBack, page = 0) {
  const on = world.getAllPlayers().map((p) => p.name);
  const names = [...new Set([...on, ...knownPlayers().map((k) => k.name)])];
  const pages = Math.max(1, Math.ceil(names.length / 45));
  page = Math.min(Math.max(0, page), pages - 1);
  const f = new ChestForm(`§8§l🔎 By Player §r§8(${page + 1}/${pages})`);
  const re = (p) => pickPlayer(p, goBack, page);
  names.slice(page * 45, page * 45 + 45).forEach((n, i) => {
    const s = hist.get(n);
    const flags = list("sus").filter((e) => e.n === n).length;
    f.set(PAGE_SLOTS[i], {
      icon: headIcon(n),
      green: on.includes(n),
      name: `${on.includes(n) ? "§a" : "§7"}${n}`,
      lore: [on.includes(n) ? "§aOnline" : "§7Offline", flags ? `§c⚠ ${flags} suspicious` : "§7No alerts", s?.tx.length ? `§7Deals (30 min): §f${s.tx.length}` : "", "", "§eClick to see everything"].filter((l) => l !== ""),
      onClick: (p) => catPage(p, null, 0, n, re),
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => pickPlayer(p, goBack, page - 1) });
  f.set(49, {
    icon: icon("minecraft:name_tag"),
    name: "§e§lSearch a Name",
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Search a Name").textField("Player name (or a part of it)", "name"));
      const q = String(res?.formValues?.[0] ?? "").trim().toLowerCase();
      if (!q) return re(p);
      const hit = names.find((n) => n.toLowerCase() === q) ?? names.find((n) => n.toLowerCase().includes(q));
      if (!hit) return fail(p, "No player with that name."), re(p);
      catPage(p, null, 0, hit, re);
    },
  });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => pickPlayer(p, goBack, page + 1) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- who placed the spawners
const defName = (t) => generatorDefs().find((d) => d.id === t)?.name ?? t.replace(/^smp:/, "");
const defIcon = (t) => generatorDefs().find((d) => d.id === t || d.old === t)?.icon ?? UNKNOWN_ICON;
function spawnerOwners(admin, page, goBack) {
  if (!staffOnly(admin)) return;
  const rows = placedByOwner();
  const pages = Math.max(1, Math.ceil(rows.length / 45));
  page = Math.min(Math.max(0, page), pages - 1);
  const f = new ChestForm(`§8§l🧱 Who Placed Spawners §r§8(${page + 1}/${pages})`);
  const re = (p) => spawnerOwners(p, page, goBack);
  rows.slice(page * 45, page * 45 + 45).forEach(([owner, list], i) => {
    const inside = list.reduce((a, [, e]) => a + (e.n ?? 1), 0);
    const kinds = new Map();
    for (const [, e] of list) kinds.set(e.t, (kinds.get(e.t) ?? 0) + (e.n ?? 1));
    f.set(PAGE_SLOTS[i], {
      icon: headIcon(owner),
      amount: Math.max(1, Math.min(64, list.length)),
      name: `§e${owner}`,
      lore: [`§7Blocks: §f${list.length} §7· spawners inside: §f${inside}`, ...[...kinds].slice(0, 6).map(([t, n]) => `§8• §f${defName(t)} §7×${n}`), kinds.size > 6 ? `§8+${kinds.size - 6} more kinds` : "", "", "§eClick to see them"].filter((l) => l !== ""),
      onClick: (p) => ownerSpawners(p, owner, 0, re),
    });
  });
  if (!rows.length) f.set(22, { icon: icon("minecraft:paper"), name: "§7No spawners placed" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => spawnerOwners(p, page - 1, goBack) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => spawnerOwners(p, page + 1, goBack) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}
function ownerSpawners(admin, owner, page, goBack) {
  if (!staffOnly(admin)) return;
  const list = placedByOwner().find(([o]) => o === owner)?.[1] ?? [];
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(0, page), pages - 1);
  const f = new ChestForm(`§8§l${owner} §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach(([key, e], i) => {
    const at = parseKey(key);
    const w = [at.dim.replace("minecraft:", ""), at.x, at.y, at.z];
    f.set(PAGE_SLOTS[i], {
      icon: defIcon(e.t),
      amount: Math.max(1, Math.min(64, e.n ?? 1)),
      name: `§f${defName(e.t)}${e.old ? " §8(old, replaced when a player is near)" : ""}`,
      lore: [`§7Placed by: §e${owner}`, `§7Inside: §f${e.n ?? 1}`, `§7${placeText(w)}`, "", "§eClick: teleport there", e.old ? "" : "§eSneak + click: open it"].filter((l) => l !== ""),
      onClick: (p) => {
        if (p.isSneaking && !e.old) return openGenerator(p, key);
        tpTo(p, w);
      },
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:paper"), name: "§7None" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => ownerSpawners(p, owner, page - 1, goBack) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => ownerSpawners(p, owner, page + 1, goBack) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}

function onlinePage(admin, links, goBack) {
  if (!staffOnly(admin)) return;
  const f = new ChestForm("§8§l🟢 Online Now");
  const re = (p) => onlinePage(p, links, goBack);
  world.getAllPlayers().slice(0, 45).forEach((t, i) => {
    let hp = "?", gm = "?";
    try {
      hp = Math.ceil(t.getComponent("minecraft:health").currentValue);
      gm = t.getGameMode();
    } catch {}
    const flags = list("sus").filter((e) => e.n === t.name && Date.now() - e.t < 24 * 3600000).length;
    f.set(PAGE_SLOTS[i], {
      icon: headIcon(t.name),
      green: flags > 0,
      name: `§e${t.name}${isStaff(t) ? " §c[Staff]" : ""}`,
      lore: [`§7Money: ${fmt(getMoney(t))}`, `§7${placeText(whereOf(t))}`, `§7Mode: §f${gm} §7· Health: §c${hp}`, flags ? `§c⚠ ${flags} alerts today` : "§7No alerts today", "", "§eClick for options"],
      onClick: (p) => playerOptions(p, t, links, re),
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: re });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}

function playerOptions(admin, t, links, goBack) {
  if (!t.isValid) return fail(admin, "That player left."), goBack(admin);
  const f = new ChestForm(`§8§l${t.name}`);
  const re = (p) => playerOptions(p, t, links, goBack);
  f.set(4, { icon: headIcon(t.name), name: `§e${t.name}`, lore: [`§7Money: ${fmt(getMoney(t))}`, `§7${placeText(whereOf(t))}`] });
  f.set(20, { icon: icon("minecraft:ender_pearl"), name: "§b§lTeleport to them", onClick: (p) => tpTo(p, whereOf(t)) });
  f.set(21, { icon: icon("minecraft:ender_eye"), name: "§d§l👁 Watch (spectator)", lore: ["§7Invisible, through walls.", "§7Click Staff Vision again", "§7(or /watch) to come back"], onClick: (p) => watch(p, t) });
  if (links.inventoryOf) f.set(22, { icon: icon("minecraft:chest"), name: "§a§lInventory & Ender Chest", onClick: (p) => links.inventoryOf(p, t) });
  f.set(23, { icon: icon("minecraft:writable_book"), name: "§e§lEverything about them", lore: ["§7Deals, payments, alerts,", "§7deaths, join / leave"], onClick: (p) => catPage(p, null, 0, t.name, re) });
  if (links.punishFor) f.set(24, { icon: icon("minecraft:iron_sword"), name: "§4§l⚖ Punish", onClick: (p) => links.punishFor(p, t.name, t.id) });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(admin);
}

function lastPage(admin, page, goBack) {
  const m = lastPlaces();
  const on = new Set(world.getAllPlayers().map((p) => p.name));
  const rows = Object.entries(m).sort((a, b) => b[1][0] - a[1][0]);
  const pages = Math.max(1, Math.ceil(rows.length / 45));
  page = Math.min(Math.max(0, page), pages - 1);
  const f = new ChestForm(`§8§l📍 Last Places §r§8(${page + 1}/${pages})`);
  rows.slice(page * 45, page * 45 + 45).forEach(([n, [t, ...w]], i) => {
    f.set(PAGE_SLOTS[i], {
      icon: headIcon(n),
      green: on.has(n),
      name: `${on.has(n) ? "§a" : "§e"}${n}`,
      lore: [on.has(n) ? "§aOnline now" : `§7Left ${timeAgo(t)}`, `§7${placeText(w.length ? w : undefined)}`, "", "§eClick: teleport there"],
      onClick: (p) => tpTo(p, w.length ? w : undefined),
    });
  });
  if (!rows.length) f.set(22, { icon: icon("minecraft:compass"), name: "§7Nobody left yet", lore: ["§7Saved from now on"] });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => lastPage(p, page - 1, goBack) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => lastPage(p, page + 1, goBack) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(admin);
}

async function editRules(admin, goBack) {
  const c = mcfg();
  const res = await showForced(admin, new ModalFormData().title("Detection Settings")
    .textField("Big money: one deal of at least ($)", "100000", { defaultValue: String(c.monBig) })
    .textField("Suspicious: money from sales in 10 minutes ($)", "1000000", { defaultValue: String(c.monEarn) })
    .slider("Suspicious: deals in one minute", 5, 120, { valueStep: 5, defaultValue: c.monRapid })
    .textField("Suspicious: money sent in 10 minutes ($)", "1000000", { defaultValue: String(c.monPayBurst) })
    .slider("Suspicious: payments to the same player in 10 minutes", 2, 20, { valueStep: 1, defaultValue: c.monPayRepeat })
    .textField("Suspicious: balance went up in 5 minutes by ($)", "2000000", { defaultValue: String(c.monJump) })
    .toggle("Check the staff too", { defaultValue: c.monStaff }));
  if (res && !res.canceled) {
    const [big, earn, rapid, burst, rep, jump, staff] = res.formValues;
    const num = (v, d) => (Math.floor(Number(v)) >= 1 ? Math.floor(Number(v)) : d);
    saveSettings({ ...getSettings(), monBig: num(big, c.monBig), monEarn: num(earn, c.monEarn), monRapid: Number(rapid), monPayBurst: num(burst, c.monPayBurst),
      monPayRepeat: Number(rep), monJump: num(jump, c.monJump), monStaff: !!staff });
    ok(admin, "Detection settings saved.");
    log("ADMIN", admin.name, "changed the monitoring detection settings");
  }
  goBack(admin);
}
