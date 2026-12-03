import { system, world } from "@minecraft/server";
import { ChestForm, PAGE_SLOTS } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, ok, fail, prettyName } from "./utils.js";
import { isStaff } from "./ranks.js";
import { isMuted } from "./punish.js";
import { timeAgo } from "./logs.js";

// ======================================================================
//  STAFF LOGS (v3.9) — two small logs only the staff can see
//  (/opr → 💬 Whispers / 🎨 Creative, or /whispers, /creativelog)
//
//  WHISPERS: /whisper <player> <message> (= /dm), /r <message> answers the
//   last one. Only the two players see it; the staff can read it in the log.
//   (Minecraft's own /tell /msg /w can't be read by add-ons — so the server
//   whisper is /whisper, /dm and /r.)
//  CREATIVE: every game mode change (also OPs, /gamemode, joining in
//   creative) and, while in creative, every item that came into the
//   inventory (checked every 2 s, only for players in creative).
//
//  No lag: kept in memory, saved at most every 30 s and only when something
//  new came; at most 150 lines each.
// ======================================================================
function makeStore(key, max) {
  let list = null;
  let dirty = false;
  const load = () => {
    if (list) return list;
    try {
      list = JSON.parse(world.getDynamicProperty(key) ?? "[]");
      if (!Array.isArray(list)) list = [];
    } catch {
      list = [];
    }
    return list;
  };
  return {
    all: () => load(),
    add(e) {
      const l = load();
      l.push(e);
      if (l.length > max) l.splice(0, l.length - max);
      dirty = true;
      return e;
    },
    touch: () => (dirty = true),
    clear() {
      list = [];
      dirty = true;
    },
    flush() {
      if (!dirty) return;
      dirty = false;
      try {
        const l = load();
        let json = JSON.stringify(l);
        while (json.length > 28000 && l.length) {
          l.splice(0, Math.ceil(l.length / 10));
          json = JSON.stringify(l);
        }
        world.setDynamicProperty(key, json);
      } catch (e) {
        console.warn(`[SMP] ${key} could not be saved: ${e}`);
      }
    },
  };
}
const WHISPERS = makeStore("smp:log_whisper", 150);
const CREATIVE = makeStore("smp:log_creative", 150);
system.runInterval(() => {
  WHISPERS.flush();
  CREATIVE.flush();
}, 600);

// ---------------------------------------------------------------- whispers
const lastFrom = new Map(); // playerId -> name of the last one who whispered to them (for /r)
export function whisper(p, target, msg) {
  if (isMuted(p)) return fail(p, "§6You are muted.");
  if (!target) return fail(p, "That player is not online.");
  if (target.id === p.id) return fail(p, "You can't whisper to yourself.");
  const text = String(msg ?? "").replace(/§./g, "").trim().slice(0, 200);
  if (!text) return fail(p, "Write a message: /whisper <player> <message>");
  p.sendMessage(`§d§l✉ §r§7You → §e${target.name}§7: §f${text}`);
  target.sendMessage(`§d§l✉ §r§e${p.name}§7 → You: §f${text} §8(/r to answer)`);
  try {
    target.playSound("random.orb", { pitch: 1.6, volume: 0.5 });
  } catch {}
  lastFrom.set(target.id, p.name);
  lastFrom.set(p.id, target.name); // /r also continues your own conversation
  WHISPERS.add([Date.now(), p.name, target.name, text.slice(0, 120)]);
}
export function reply(p, msg, find) {
  const name = lastFrom.get(p.id);
  if (!name) return fail(p, "Nobody whispered to you yet.");
  const t = find(name);
  if (!t || t.name !== name) return fail(p, `§e${name}§r is not online.`);
  whisper(p, t, msg);
}
world.afterEvents.playerLeave.subscribe(({ playerId }) => lastFrom.delete(playerId));

// ---------------------------------------------------------------- creative
const MODE = { survival: "Survival", creative: "Creative", adventure: "Adventure", spectator: "Spectator" };
const modeName = (m) => MODE[String(m).toLowerCase()] ?? String(m);
const isCreative = (m) => String(m).toLowerCase() === "creative";
function counts(p) {
  const out = {};
  try {
    const c = p.getComponent("minecraft:inventory")?.container;
    for (let i = 0; c && i < c.size; i++) {
      const it = c.getItem(i);
      if (it) out[it.typeId] = (out[it.typeId] ?? 0) + it.amount;
    }
    const eq = p.getComponent("minecraft:equippable");
    for (const s of ["Head", "Chest", "Legs", "Feet", "Offhand"]) {
      const it = eq?.getEquipment(s);
      if (it) out[it.typeId] = (out[it.typeId] ?? 0) + it.amount;
    }
  } catch {}
  return out;
}
const sessions = new Map(); // playerId -> { entry, snap }
const lastMode = new Map(); // playerId -> mode (for the check without the event)
function startCreative(p, from) {
  const entry = CREATIVE.add({ t: Date.now(), n: p.name, from: modeName(from), to: "Creative", took: {}, open: true });
  sessions.set(p.id, { entry, snap: counts(p) });
  for (const s of world.getAllPlayers()) if (isStaff(s) && s.id !== p.id) s.sendMessage(`§8[Staff] §e${p.name}§7 is now in §dCreative§7 (/creativelog)`);
}
function scan(p, sess) {
  const now = counts(p);
  for (const [id, n] of Object.entries(now)) {
    const got = n - (sess.snap[id] ?? 0);
    if (got > 0 && (sess.entry.took[id] !== undefined || Object.keys(sess.entry.took).length < 40)) {
      sess.entry.took[id] = (sess.entry.took[id] ?? 0) + got;
      CREATIVE.touch();
    }
  }
  sess.snap = now;
}
function endCreative(p, to) {
  const sess = sessions.get(p.id);
  if (!sess) return;
  try {
    if (p.isValid) scan(p, sess);
  } catch {}
  sess.entry.open = false;
  sess.entry.end = Date.now();
  sess.entry.left = modeName(to);
  sessions.delete(p.id);
  CREATIVE.touch();
}
function modeChanged(p, from, to) {
  if (String(from) === String(to)) return;
  lastMode.set(p.id, String(to));
  if (isCreative(from)) endCreative(p, to);
  if (isCreative(to)) startCreative(p, from);
  else if (!isCreative(from)) CREATIVE.add({ t: Date.now(), n: p.name, from: modeName(from), to: modeName(to) });
}
// the event: at once (the first items taken are counted too)
try {
  world.afterEvents.playerGameModeChange.subscribe(({ player, fromGameMode, toGameMode }) => modeChanged(player, fromGameMode, toGameMode));
} catch {}
// every 2 s: the players in creative (items) + any change the event missed
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    try {
      const m = String(p.getGameMode());
      const was = lastMode.get(p.id);
      if (was === undefined) {
        lastMode.set(p.id, m);
        if (isCreative(m) && !sessions.has(p.id)) startCreative(p, "join");
      } else if (was !== m) modeChanged(p, was, m);
      const sess = sessions.get(p.id);
      if (sess) scan(p, sess);
    } catch {}
  }
}, 40);
world.beforeEvents.playerLeave.subscribe(({ player }) => {
  try {
    if (sessions.has(player.id)) {
      scan(player, sessions.get(player.id));
      const s = sessions.get(player.id);
      s.entry.open = false;
      s.entry.end = Date.now();
      s.entry.left = "left the game";
      sessions.delete(player.id);
      CREATIVE.touch();
    }
  } catch {}
  lastMode.delete(player.id);
});

// ---------------------------------------------------------------- the pages
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const dur = (ms) => {
  const m = Math.floor(ms / 60000);
  return m < 1 ? `${Math.max(1, Math.round(ms / 1000))}s` : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
function wrap(text, width = 30) {
  const out = [];
  let line = "";
  for (const w of String(text).split(" ")) {
    if ((line + " " + w).trim().length > width) {
      if (line) out.push(line);
      line = w.slice(0, width);
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}
function pager(f, page, pages, open, goBack) {
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  if (page > 0) f.set(48, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => open(p, page - 1) });
  if (page < pages - 1) f.set(50, { icon: ICON.next, name: "§eNext Page", onClick: (p) => open(p, page + 1) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
}

export function openWhisperLog(admin, page = 0, goBack, who) {
  if (!isStaff(admin)) return fail(admin, "Only staff.");
  let list = WHISPERS.all().slice().reverse();
  if (who) list = list.filter((e) => e[1] === who || e[2] === who);
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(0, page), pages - 1);
  const f = new ChestForm(`§8§l✉ Whispers${who ? " » " + who : ""} §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach(([t, from, to, text], i) => {
    f.set(PAGE_SLOTS[i], {
      icon: icon("minecraft:paper"),
      name: `§e${from} §7→ §e${to}`,
      lore: [...wrap(text).map((l) => "§f" + l), "", `§7${timeAgo(t)}`, "", who ? "§eClick: all whispers" : `§eClick: only ${from}`],
      onClick: (p) => openWhisperLog(p, 0, goBack, who ? undefined : from),
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:paper"), name: "§7No whispers yet", lore: ["§7Players whisper with", "§7/whisper, /dm and /r"] });
  f.set(49, { icon: icon("minecraft:lava_bucket"), name: "§cClear this log", lore: ["§eClick to clear"], onClick: (p) => (WHISPERS.clear(), ok(p, "Whisper log cleared."), openWhisperLog(p, 0, goBack)) });
  pager(f, page, pages, (p, pg) => openWhisperLog(p, pg, goBack, who), goBack);
  f.fillGlass();
  f.show(admin);
}

export function openCreativeLog(admin, page = 0, goBack) {
  if (!isStaff(admin)) return fail(admin, "Only staff.");
  const list = CREATIVE.all().slice().reverse();
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(0, page), pages - 1);
  const f = new ChestForm(`§8§l🎨 Game Mode Log §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach((e, i) => {
    const took = Object.entries(e.took ?? {}).sort((a, b) => b[1] - a[1]);
    const creative = e.to === "Creative";
    f.set(PAGE_SLOTS[i], {
      icon: creative ? icon("minecraft:command_block") : icon("minecraft:grass_block"),
      amount: creative ? Math.max(1, Math.min(64, took.length)) : 1,
      green: creative && e.open,
      name: `§e${e.n} §7${e.from} → ${creative ? "§d" : "§f"}${e.to}`,
      lore: [
        `§7${timeAgo(e.t)}`,
        ...(creative
          ? [
              e.open ? "§aStill in creative" : `§7Creative for §f${dur((e.end ?? e.t) - e.t)}§7, then ${e.left ?? "?"}`,
              "",
              took.length ? "§fTook:" : "§7Took nothing",
              ...took.slice(0, 14).map(([id, n]) => `§7 ${n}× §f${prettyName(id.replace(/^\w+:/, ""))}`),
              took.length > 14 ? `§7 ...+${took.length - 14} more` : "",
            ]
          : []),
      ].filter((l) => l !== ""),
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:grass_block"), name: "§7Nobody changed game mode yet" });
  f.set(49, { icon: icon("minecraft:lava_bucket"), name: "§cClear this log", lore: ["§eClick to clear"], onClick: (p) => (CREATIVE.clear(), ok(p, "Game mode log cleared."), openCreativeLog(p, 0, goBack)) });
  pager(f, page, pages, (p, pg) => openCreativeLog(p, pg, goBack), goBack);
  f.fillGlass();
  f.show(admin);
}
