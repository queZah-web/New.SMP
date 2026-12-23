import { noteField, hasNote, setNoteRedraw } from "./notify.js";
import { actionBar } from "./regen.js";
import { system, world, Player } from "@minecraft/server";
import { ChestForm, PAGE_SLOTS } from "./chestui.js";
import { getMoney, topBalances } from "./economy.js";
import { getIcon } from "./icons.js";
import { headIcon, ICON, ok, ownName } from "./utils.js";
import { getSettings } from "./settings.js";
import { rankLabel } from "./ranks.js";
import { pref as prefOf } from "./prefs.js";
import { entInPit } from "./spawnzone.js";
const HIDE_HEARTS = "§u§q§u"; // = tools/gen_hud.py

// ======================================================================
//  DASHBOARD — a side panel on every player's screen (like DonutSMP).
//  Server name (gradient), money, kills, deaths, K/D, playtime, online...
//  * Players: /dashboard → on/off and position (right, left, top right, top left)
//  * Admins:  /opr → Edit → Dashboard → name, colors, lines, footer
//  Also: saved playtime / kills / deaths, leaderboards and styled death messages.
// ======================================================================
const MARK = "§s§b";
export const POSITIONS = [
  { id: "1", name: "Right", icon: "textures/smp/pane_lime" },
  { id: "2", name: "Left", icon: "textures/smp/pane_lime" },
  { id: "3", name: "Top Right", icon: "textures/smp/pane_lime" },
  { id: "4", name: "Top Left", icon: "textures/smp/pane_lime" },
];
export const PALETTES = {
  zyther: ["§5", "§u", "§d", "§b", "§s", "§3"],
  gold: ["§6", "§g", "§e", "§p", "§e", "§6"],
  fire: ["§4", "§c", "§6", "§e"],
  ocean: ["§1", "§9", "§3", "§b"],
  emerald: ["§2", "§q", "§a"],
  rainbow: ["§c", "§6", "§e", "§a", "§b", "§9", "§d"],
  white: ["§f"],
};
export const LINES = {
  arena: "Players in the arena",
  player: "Player name",
  rank: "Rank",
  money: "Money",
  kills: "Kills",
  deaths: "Deaths",
  kd: "K/D",
  streak: "Kill streak",
  mobs: "Mob kills",
  playtime: "Playtime",
  online: "Online",
  coords: "Coordinates",
};
export const dashDefaults = {
  dbName: "✦『Zyther Media』✦",
  dbPalette: "zyther",
  dbBold: true,
  dbLabel: "§7",
  dbValue: "auto",
  dbFooter: "§8/menu §7• §8/shop",
  dbLines: { arena: true, player: true, rank: true, money: true, kills: true, deaths: true, kd: true, streak: false, mobs: false, playtime: true, online: true, coords: false },
  dbDeathMsgs: true,
};
// v3.49: the server is "Zyther Media" (a world that still has the old name saved gets the new one)
// v3.54: any saved old name (with colors, ², ✦...) becomes the new one
const OLD_NAME = /zyther\s*smp/i;
const cfg = () => {
  const g = getSettings();
  const c = { ...dashDefaults, ...g, dbLines: { ...dashDefaults.dbLines, ...(g.dbLines ?? {}) } };
  if (typeof c.dbName === "string" && OLD_NAME.test(c.dbName.replace(/§./g, ""))) c.dbName = dashDefaults.dbName;
  return c;
};

// ---------------------------------------------------------------- stats (saved)
// world "smp:stats#n/#i" = { playerId: { n: name, k: kills, d: deaths, m: mob kills, p: playtime ms, s: streak } }
function loadBig(key, def) {
  try {
    const n = world.getDynamicProperty(`${key}#n`) ?? 0;
    if (!n) return def;
    let s = "";
    for (let i = 0; i < n; i++) s += world.getDynamicProperty(`${key}#${i}`) ?? "";
    return JSON.parse(s);
  } catch {
    return def;
  }
}
function saveBig(key, value) {
  const s = JSON.stringify(value);
  const parts = Math.max(1, Math.ceil(s.length / 30000));
  const old = world.getDynamicProperty(`${key}#n`) ?? 0;
  for (let i = 0; i < parts; i++) world.setDynamicProperty(`${key}#${i}`, s.slice(i * 30000, (i + 1) * 30000));
  for (let i = parts; i < old; i++) world.setDynamicProperty(`${key}#${i}`, undefined);
  world.setDynamicProperty(`${key}#n`, parts);
}
let STATS = null;
const stats = () => (STATS ??= loadBig("smp:stats", {}));
let statsDirty = false;
function rec(player) {
  const s = stats();
  const r = (s[player.id] ??= { n: player.name, k: 0, d: 0, m: 0, p: 0, s: 0 });
  r.n = player.name;
  return r;
}
export const playerStats = (player) => rec(player);
/** punishment: kills, deaths, mob kills, streak and playtime back to 0 */
export function resetStats(player) {
  stats()[player.id] = { n: player.name, k: 0, d: 0, m: 0, p: 0, s: 0 };
  statsDirty = true;
}
export const allStats = () => stats();

// ---------------------------------------------------------------- formatting
function compact(n) {
  const a = Math.abs(n);
  const f = (v, u) => `${(Math.floor(v * 100) / 100).toString()}${u}`;
  if (a >= 1e9) return f(n / 1e9, "B");
  if (a >= 1e6) return f(n / 1e6, "M");
  if (a >= 1e4) return f(n / 1e3, "K");
  return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
export function playtime(ms, noSeconds = false) {
  const sec = Math.floor(ms / 1000);
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  // v3.62 dashboard: minutes only (the screen then changes once a minute, not every second)
  if (noSeconds) return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m` : "<1m";
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// ---- text width (Minecraft font, in UI pixels) so the panel fits the text
const NARROW = { "i": 2, "!": 2, ".": 2, ",": 2, ":": 2, ";": 2, "|": 2, "'": 2, "l": 3, "`": 3, "I": 4, "t": 4, "[": 4, "]": 4, " ": 4, "(": 4, ")": 4, "{": 4, "}": 4, "f": 5, "k": 5, "<": 5, ">": 5, "*": 4, "\"": 4, "@": 7, "~": 7 };
function textWidth(line) {
  let w = 0, bold = false;
  const ch = [...line];
  for (let i = 0; i < ch.length; i++) {
    if (ch[i] === "§") {
      const code = (ch[++i] ?? "").toLowerCase();
      if (code === "l") bold = true;
      else if (code === "r") bold = false;
      continue;
    }
    const c = ch[i];
    w += (c.charCodeAt(0) > 127 ? 9 : NARROW[c] ?? 6) + (bold ? 1 : 0);
  }
  return w;
}
const W_CODES = "ghijklmnopqrstuv"; // 50, 63, ... 245 px (see tools/gen_hud.py)
function widthCode(title, bodyText) {
  // the panel keeps its size from before (measured with the old text sizes 110% / 97%);
  // the text inside is a bit smaller now and the server name never goes on 2 lines (tools/gen_hud.py)
  // (the real font is narrower than this measure: x0.72 keeps the panel tight around the text)
  const need = Math.max(textWidth(title) * 1.1, ...bodyText.split("\n").map((l) => textWidth(l) * 0.97)) * 0.72 + 2;
  const i = Math.min(W_CODES.length - 1, Math.max(0, Math.ceil((need - 50) / 13)));
  return W_CODES[i];
}
export function gradient(text, palette, bold) {
  const p = PALETTES[palette] ?? PALETTES.zyther;
  const chars = [...text];
  const letters = chars.filter((c) => c.trim()).length || 1;
  let i = 0;
  return chars
    .map((c) => {
      if (!c.trim()) return c;
      const col = p[Math.min(p.length - 1, Math.floor((i++ / letters) * p.length))];
      return col + (bold ? "§l" : "") + c;
    })
    .join("") + "§r";
}

// ---------------------------------------------------------------- per player settings
function prefs(player) {
  try {
    return { on: true, pos: "1", ...JSON.parse(player.getDynamicProperty("smp:dash") ?? "{}") };
  } catch {
    return { on: true, pos: "1" };
  }
}
function savePrefs(player, p) {
  player.setDynamicProperty("smp:dash", JSON.stringify(p));
  draw(player);
}

// ---------------------------------------------------------------- drawing
const session = new Map(); // playerId -> ms already added this session
function body(player, c) {
  const L = c.dbLines;
  const r = rec(player);
  const lab = c.dbLabel || "§7";
  const val = (auto) => (c.dbValue && c.dbValue !== "auto" ? c.dbValue : auto);
  const out = [];
  if (L.arena) out.push(`§c⚔ ${val("§f")}${inArena} ${lab}${inArena === 1 ? "Player" : "Players"} in arena`);
  if (L.player) out.push(`§8» §f${player.name}`);
  if (L.rank) out.push(`${lab}Rank: ${rankLabel(player)}`);
  // (no empty lines: the panel stays compact)
  if (L.money) out.push(`${lab}Money: ${val("§a")}$${compact(getMoney(player))}`);
  if (L.kills) out.push(`${lab}Kills: ${val("§c")}${r.k}`);
  if (L.deaths) out.push(`${lab}Deaths: ${val("§c")}${r.d}`);
  if (L.kd) out.push(`${lab}K/D: ${val("§e")}${(r.k / Math.max(1, r.d)).toFixed(2)}`);
  if (L.streak) out.push(`${lab}Streak: ${val("§6")}${r.s ?? 0}`);
  if (L.mobs) out.push(`${lab}Mob Kills: ${val("§2")}${r.m}`);
  if (L.playtime) out.push(`${lab}Playtime: ${val("§b")}${playtime(r.p, true)}`);
  if (L.online) out.push(`${lab}Online: ${val("§f")}${world.getAllPlayers().length}`);
  if (L.coords) {
    const l = player.location;
    out.push(`${lab}XYZ: ${val("§f")}${Math.floor(l.x)} ${Math.floor(l.y)} ${Math.floor(l.z)}`);
  }
  if (c.dbFooter) out.push(c.dbFooter);
  return out.join("\n");
}

// the title carries the notification field first (notify.js), then the dashboard
const lastBody = new Map(); // playerId -> { title part, body } (notifications redraw often: no new stats needed)
function draw(player, c = cfg(), fast = false) {
  const p = prefs(player);
  try {
    // /settings → Extra Hearts OFF: a code the HUD reads (only 10 hearts drawn)
    const hh = "";
    const note = noteField(player);
    if (!p.on) {
      // no dashboard: only the notification (or nothing, gone in 2 ticks)
      player.onScreenDisplay.setTitle(note + MARK + "§0" + hh, { fadeInDuration: 0, stayDuration: hasNote(player) || hh ? 60 : 2, fadeOutDuration: 0, subtitle: " " });
      return;
    }
    let part = fast ? lastBody.get(player.id) : undefined;
    if (!part) {
      const name = gradient(c.dbName, c.dbPalette, c.dbBold);
      const text = body(player, c);
      part = { head: MARK + "§" + p.pos + "§" + widthCode(name, text) + name, text };
      lastBody.set(player.id, part);
    }
    // v3.62: the same screen as last time, sent less than 2 s ago: nothing to send
    const all = note + part.head + hh + "\u0000" + part.text, now = system.currentTick;
    const ls = lastSent.get(player.id);
    if (!fast && ls && ls.s === all && now - ls.t < 40) return;
    lastSent.set(player.id, { s: all, t: now });
    player.onScreenDisplay.setTitle(note + part.head + hh, { fadeInDuration: 0, stayDuration: 60, fadeOutDuration: 0, subtitle: part.text });
  } catch {}
}
const lastSent = new Map();
world.afterEvents.playerSpawn.subscribe(({ player }) => lastSent.delete(player.id)); // (respawn: draw again at once)
setNoteRedraw((player) => draw(player, cfg(), true));
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  lastBody.delete(playerId);
  lastSent.delete(playerId);
});

let ticks = 0;
let inArena = 0;
system.runInterval(() => {
  const c = cfg();
  ticks++;
  const all = world.getAllPlayers();
  // ⚔ how many players stand in the arena circle right now (counted once a second, for everybody)
  inArena = c.dbLines.arena ? all.filter((p) => entInPit(p)).length : 0;
  for (const player of all) {
    const r = rec(player);
    r.p = (r.p ?? 0) + 1000; // +1 second of playtime
    statsDirty = true;
    draw(player, c);
  }
  if (ticks % 30 === 0 && statsDirty) {
    statsDirty = false;
    saveBig("smp:stats", stats());
  }
}, 20);

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) system.runTimeout(() => draw(player), 10);
});
world.afterEvents.playerLeave.subscribe(() => {
  if (statsDirty) {
    statsDirty = false;
    saveBig("smp:stats", stats());
  }
});

// ---------------------------------------------------------------- kills, deaths, messages
const CAUSE = {
  entityAttack: "was slain by", projectile: "was shot by", entityExplosion: "was blown up by",
  blockExplosion: "blew up", fall: "fell from a high place", lava: "tried to swim in lava", fire: "went up in flames",
  fireTick: "burned to death", drowning: "drowned", void: "fell out of the world", starve: "starved to death",
  suffocation: "suffocated in a wall", magic: "was killed by magic", wither: "withered away", freezing: "froze to death",
  lightning: "was struck by lightning", contact: "was pricked to death", anvil: "was squashed by an anvil",
  fallingBlock: "was squashed by a falling block", flyIntoWall: "hit a wall too fast", sonicBoom: "was obliterated by a sonic boom",
  thorns: "was killed trying to hurt", stalactite: "was skewered by a stalactite", stalagmite: "was impaled on a stalagmite",
  campfire: "burned on a campfire", fireworks: "went off with a bang", maceSmash: "was smashed by", temperature: "froze to death",
};
function nameOf(e) {
  if (!e) return "";
  if (e instanceof Player) return e.name;
  return ownName(e) || e.typeId.replace(/^minecraft:/, "").split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  const killer = damageSource?.damagingEntity;
  try {
    if (deadEntity instanceof Player) {
      const r = rec(deadEntity);
      r.d++;
      const lost = r.s ?? 0;
      r.s = 0;
      statsDirty = true;
      if (killer instanceof Player && killer.id !== deadEntity.id) {
        const k = rec(killer);
        k.k++;
        k.s = (k.s ?? 0) + 1;
        let hp = "";
        try {
          hp = ` §8(§c❤ ${Math.round((killer.getComponent("minecraft:health")?.currentValue ?? 0) * 5) / 10}§8)`;
        } catch {}
        actionBar(killer, `§a+1 Kill §8» §f${deadEntity.name}${k.s > 1 ? ` §6(${k.s} streak)` : ""}`);
        if (k.s === 5 || k.s === 10 || k.s === 25 || (k.s > 25 && k.s % 25 === 0))
          world.sendMessage(`§6§l⚔ ${killer.name}§r§6 is on a §l${k.s} kill streak§r§6!`);
        if (lost >= 5) world.sendMessage(`§e${killer.name}§7 ended §e${deadEntity.name}§7's §6${lost} kill streak§7!`);
        if (cfg().dbDeathMsgs) world.sendMessage(`§c☠ §f${deadEntity.name} §7was killed by §f${killer.name}${hp}`);
      } else if (cfg().dbDeathMsgs) {
        const why = CAUSE[damageSource?.cause] ?? "died";
        const by = killer && /by$|hurt$/.test(why) ? ` §f${nameOf(killer)}` : "";
        world.sendMessage(`§c☠ §f${deadEntity.name} §7${why}${by}`);
      }
    } else if (killer instanceof Player) {
      rec(killer).m++;
      statsDirty = true;
    }
  } catch {}
});

// our death messages replace the vanilla ones (admin can switch back)
export function applyDeathMessageRule() {
  try {
    world.gameRules.showDeathMessages = !cfg().dbDeathMsgs;
  } catch {}
}
world.afterEvents.worldLoad.subscribe(() => system.runTimeout(applyDeathMessageRule, 20));

// ---------------------------------------------------------------- player menu
export function openDashboard(player) {
  const p = prefs(player);
  const r = rec(player);
  const c = cfg();
  const f = new ChestForm("§8§lDashboard");
  f.set(4, {
    icon: headIcon(player.name),
    name: `§e§l${player.name}`,
    lore: [
      `§7Money: §a$${compact(getMoney(player))}`,
      `§7Kills: §c${r.k}  §7Deaths: §c${r.d}`,
      `§7K/D: §e${(r.k / Math.max(1, r.d)).toFixed(2)}`,
      `§7Mob kills: §2${r.m}`,
      `§7Playtime: §b${playtime(r.p)}`,
    ],
  });
  f.set(20, {
    icon: p.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: p.on ? "§a§lDASHBOARD: ON" : "§c§lDASHBOARD: OFF",
    lore: ["Show or hide the side panel", "", p.on ? "§eClick to hide" : "§eClick to show"],
    onClick: (pl) => {
      savePrefs(pl, { ...prefs(pl), on: !prefs(pl).on });
      openDashboard(pl);
    },
  });
  POSITIONS.forEach((pos, i) => {
    const cur = p.pos === pos.id;
    f.set(22 + i, {
      icon: cur ? "textures/smp/pane_lime" : "textures/smp/pane_gray",
      name: `${cur ? "§a✔ " : "§f"}${pos.name}`,
      lore: [cur ? "§aCurrent position" : "§eClick to move it here"],
      onClick: (pl) => {
        savePrefs(pl, { ...prefs(pl), on: true, pos: pos.id });
        ok(pl, `Dashboard moved: §e${pos.name}`);
        openDashboard(pl);
      },
    });
  });
  f.set(38, { icon: getIcon("minecraft:diamond_sword"), name: "§c§lTop Kills", onClick: (pl) => leaderboard(pl, "k") });
  f.set(39, { icon: getIcon("minecraft:skeleton_skull") ?? "textures/items/bone", name: "§4§lTop K/D", onClick: (pl) => leaderboard(pl, "kd") });
  f.set(40, { icon: getIcon("minecraft:clock"), name: "§b§lTop Playtime", onClick: (pl) => leaderboard(pl, "p") });
  f.set(41, { icon: getIcon("minecraft:gold_ingot"), name: "§6§lTop Money", onClick: (pl) => leaderboard(pl, "money") });
  f.set(42, { icon: getIcon("minecraft:zombie_head") ?? "textures/items/rotten_flesh", name: "§2§lTop Mob Kills", onClick: (pl) => leaderboard(pl, "m") });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

const MEDAL = ["textures/items/diamond", "textures/items/gold_ingot", "textures/items/iron_ingot"];
function leaderboard(player, key) {
  const titles = { k: "Top Kills", kd: "Top K/D", p: "Top Playtime", money: "Top Money", m: "Top Mob Kills" };
  let rows;
  if (key === "money") rows = topBalances(45).map((e) => ({ n: e.name, v: `§a$${compact(e.money)}` }));
  else {
    const all = Object.values(stats());
    const score = (r) => (key === "kd" ? r.k / Math.max(1, r.d) : r[key] ?? 0);
    rows = all
      .filter((r) => (key === "kd" ? r.k >= 5 : score(r) > 0))
      .sort((a, b) => score(b) - score(a))
      .slice(0, 45)
      .map((r) => ({ n: r.n, v: key === "p" ? `§b${playtime(r.p)}` : key === "kd" ? `§e${score(r).toFixed(2)} §8(${r.k}/${r.d})` : `§c${score(r)}` }));
  }
  const f = new ChestForm(`§8§l${titles[key]}`);
  rows.forEach((r, i) => {
    f.set(PAGE_SLOTS[i], { icon: MEDAL[i] ?? "textures/items/paper", amount: i + 1, name: `§e#${i + 1} §f${r.n}`, lore: [r.v] });
  });
  if (!rows.length) f.set(22, { icon: "textures/items/paper", name: "§7Nobody yet" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (pl) => openDashboard(pl) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(player);
}

/** redraw everyone (after an admin change) */
export function redrawAll() {
  const c = cfg();
  for (const p of world.getAllPlayers()) draw(p, c);
}
