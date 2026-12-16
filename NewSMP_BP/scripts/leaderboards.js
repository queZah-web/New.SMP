import { system, world } from "@minecraft/server";
import { allStats } from "./dashboard.js";
import { topBalances } from "./economy.js";

// ======================================================================
//  LEADERBOARDS — floating text at spawn: TOP KILLS, TOP PLAYTIME, TOP XP,
//  TOP MONEY (top 10 each, offline players too).
//  Positions are saved in the world; the text entities (smp:hologram) are
//  made again by themselves when missing (e.g. after a restart). Updated
//  every 30 s — only when a player is near (no work for nobody).
//  Hearts and XP of every player are kept in a small list in the world
//  (updated when they change / every 30 s for online players).
// ======================================================================
const KEY = "smp:boards";
export const BOARDS = {
  kills: { title: "§c§l⚔ TOP KILLS ⚔", unit: "§ckills" },
  // v3.42: no lifesteal — the old hearts board (same place) shows the playtime
  hearts: { title: "§b§l⏱ TOP PLAYTIME ⏱", unit: "§bhours" },
  xp: { title: "§a§l✦ TOP XP ✦", unit: "§alevels" },
  money: { title: "§6§l$ TOP MONEY $", unit: "" },
};
function boards() {
  try {
    return JSON.parse(world.getDynamicProperty(KEY) ?? "[]");
  } catch {
    return [];
  }
}
export function setBoards(list) {
  world.setDynamicProperty(KEY, JSON.stringify(list));
  for (const b of list) removeAt(b);
  system.runTimeout(update, 5);
}
function removeAt(b) {
  try {
    for (const e of world.getDimension(b.dim).getEntities({ type: "smp:hologram", tags: ["smp_lb"], location: b, maxDistance: 2 })) e.remove();
  } catch {}
}
export function clearBoards() {
  for (const b of boards()) removeAt(b);
  live.clear();
  world.setDynamicProperty(KEY, undefined);
}

// ---- hearts / xp of everybody (also offline)
function reg() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:lbreg") ?? "{}");
  } catch {
    return {};
  }
}
function noteXp() {
  const r = reg();
  r.x ??= {};
  r.h ??= {};
  let changed = false;
  for (const p of world.getAllPlayers()) {
    try {
      const lv = p.level;
      if (r.x[p.id]?.[1] !== lv) {
        r.x[p.id] = [p.name, lv];
        changed = true;
      }
    } catch {}
  }
  if (changed) world.setDynamicProperty("smp:lbreg", JSON.stringify(r));
}

const MEDAL = ["§6§l#1", "§f§l#2", "§c§l#3"];
const short = (n) => {
  for (const [u, v] of [["B", 1e9], ["M", 1e6], ["K", 1e3]]) if (n >= v) return `${Math.floor((n / v) * 10) / 10}${u}`;
  return String(n);
};
function lines(kind) {
  let rows = [];
  if (kind === "kills") rows = Object.values(allStats()).map((s) => [s.n, s.k ?? 0]);
  else if (kind === "money") rows = topBalances(10).map((e) => [e.name, e.money]);
  else if (kind === "hearts") rows = Object.values(allStats()).map((s) => [s.n, Math.floor((s.p ?? 0) / 3600000)]);
  else rows = Object.values(reg().x ?? {});
  rows = rows.filter((r) => r[0] && r[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const B = BOARDS[kind];
  const out = [B.title, "§8━━━━━━━━━━━━━━"];
  rows.forEach(([name, v], i) => out.push(`${MEDAL[i] ?? `§7#${i + 1}`} §f${name} §8» ${kind === "money" ? `§a$${short(v)}` : `${B.unit.slice(0, 2)}${short(v)} ${B.unit.slice(2)}`}`));
  if (!rows.length) out.push("§7nobody yet");
  out.push("§8━━━━━━━━━━━━━━");
  return out.join("\n");
}

function update() {
  const list = boards();
  if (!list.length) return;
  noteXp();
  const players = world.getAllPlayers();
  for (const b of list) {
    // only when someone is near (the chunk is loaded and someone can read it)
    if (!players.some((p) => p.dimension.id === b.dim && Math.abs(p.location.x - b.x) < 64 && Math.abs(p.location.z - b.z) < 64)) continue;
    try {
      const dim = world.getDimension(b.dim);
      let e = live.get(bkey(b));
      if (!e?.isValid) e = dim.getEntities({ type: "smp:hologram", tags: ["smp_lb"], location: b, maxDistance: 2 })[0];
      if (!e) {
        e = dim.spawnEntity("smp:hologram", b);
        e.addTag("smp_lb");
      }
      live.set(bkey(b), e);
      const text = b.text ?? lines(b.kind); // (b.text: a sign, e.g. over the arena gate)
      if (e.nameTag !== text) e.nameTag = text;
    } catch {}
  }
}
system.runInterval(update, 600);
// v3.44: a text pushed away (wind charge, mace...) goes straight back to its place
const live = new Map(); // "dim|x|y|z" -> entity
const bkey = (b) => `${b.dim}|${b.x}|${b.y}|${b.z}`;
system.runInterval(() => {
  if (!live.size) return;
  const list = boards();
  for (const b of list) {
    const e = live.get(bkey(b));
    try {
      if (!e?.isValid) continue;
      const l = e.location;
      if (Math.abs(l.x - b.x) > 0.3 || Math.abs(l.y - b.y) > 0.3 || Math.abs(l.z - b.z) > 0.3) {
        e.teleport({ x: b.x, y: b.y, z: b.z }, { dimension: world.getDimension(b.dim) });
        e.clearVelocity?.();
      }
    } catch {}
  }
}, 40);
world.afterEvents.playerSpawn.subscribe(({ initialSpawn }) => initialSpawn && system.runTimeout(update, 60));
