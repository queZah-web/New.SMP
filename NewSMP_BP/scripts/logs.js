import { system, world } from "@minecraft/server";
import { getSettings } from "./settings.js";

// ======================================================================
//  LOGS (v3.4) — small and light: ONLY what matters
//   • kept: diamonds, netherite and other valuable items, big money
//     (at least logMin $, admin can change it: /opr → Logs), everything
//     the admins do, spawners, reports
//   • NOT kept: cheap sales / buys (sugar cane, cobblestone...), chest
//     place / break, small payments — they used to make huge logs
//   • at most 250 lines, each one short; kept in memory and saved only
//     when something new came (once every 30 s): no lag
//  entry: [time(ms), type, playerName, text]
// ======================================================================
const KEY = "smp:logs";
const MAX_LINES = 250;
const MAX_TEXT = 110;
const MAX_CHARS = 24000; // dynamic property limit is 32767
export const LOG_TYPES = {
  BUY: { icon: "textures/items/emerald", color: "§a" },
  SELL: { icon: "textures/items/gold_ingot", color: "§6" },
  AUTOSELL: { icon: "textures/items/hopper", color: "§d" },
  PAY: { icon: "textures/items/paper", color: "§b" },
  ADMIN: { icon: "textures/items/book_writable", color: "§c" },
  SPAWNER: { icon: "textures/smp/spawners/zombie", color: "§5" },
  AH: { icon: "textures/items/gold_nugget", color: "§6" },
};
export const LOG_MINS = [5000, 10000, 25000, 50000, 100000, 1000000];
export const logMin = () => getSettings().logMin ?? 25000;

const ALWAYS = new Set(["ADMIN", "SPAWNER"]);
const VALUABLE = /diamond|netherite|ancient.?debris|elytra|totem|beacon|nether.?star|\bmace\b|heavy.?core|enchanted.?golden|god apple|shulker|trident|heart of the sea|dragon|spawner|smithing|mystery|random box/i;
/** the biggest $ amount in the text */
function amount(text) {
  let max = 0;
  for (const m of text.matchAll(/\$\s?([\d,]+)/g)) max = Math.max(max, Number(m[1].replace(/,/g, "")) || 0);
  return max;
}
/** is this worth keeping? */
export function worthLogging(type, text) {
  if (ALWAYS.has(type)) return true;
  if (type === "CHEST") return false;
  return VALUABLE.test(text) || amount(text) >= logMin();
}

let all = null; // in memory, oldest first
let dirty = false;
function load() {
  if (all) return all;
  try {
    all = JSON.parse(world.getDynamicProperty(KEY) ?? "[]");
    if (!Array.isArray(all)) all = [];
  } catch {
    all = [];
  }
  // the old big logs: only the lines that matter stay
  const before = all.length;
  all = all.filter((e) => Array.isArray(e) && worthLogging(e[1], String(e[3]))).map((e) => [e[0], e[1], e[2], String(e[3]).slice(0, MAX_TEXT)]).slice(-MAX_LINES);
  if (all.length !== before) dirty = true;
  return all;
}

// v3.27: the monitoring (monitor.js) sees EVERY line first, also the small ones
let hook = null;
export const setLogHook = (fn) => (hook = fn);
export function log(type, playerName, text) {
  try {
    const t = String(text);
    if (hook) hook(type, String(playerName), t);
    if (!worthLogging(type, t)) return;
    const a = load();
    a.push([Date.now(), type, String(playerName).slice(0, 24), t.slice(0, MAX_TEXT)]);
    if (a.length > MAX_LINES) a.splice(0, a.length - MAX_LINES);
    dirty = true;
  } catch {}
}

function flush() {
  if (!dirty) return;
  dirty = false;
  try {
    let a = load();
    let json = JSON.stringify(a);
    while (json.length > MAX_CHARS && a.length) {
      a.splice(0, Math.ceil(a.length / 10)); // drop the oldest 10%
      json = JSON.stringify(a);
    }
    world.setDynamicProperty(KEY, json);
  } catch (e) {
    console.warn(`[SMP] logs could not be saved: ${e}`);
  }
}
system.runInterval(flush, 600); // save every 30 seconds (only when something new came)
system.runTimeout(() => {
  load();
  flush();
}, 40); // shrink an old big log once at start

/** newest first */
export function getLogs() {
  return load().slice().reverse();
}
export function clearLogs() {
  all = [];
  dirty = false;
  world.setDynamicProperty(KEY, "[]");
}

export function timeAgo(ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
