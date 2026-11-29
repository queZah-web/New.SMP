import { system, world } from "@minecraft/server";

// ======================================================================
//  LOGS — everything players and admins do with money / items.
//  Kept in the world (newest last), capped so it never gets too big.
//  entry: [time(ms), type, playerName, text]
// ======================================================================
const KEY = "smp:logs";
const MAX_CHARS = 30000; // dynamic property limit is 32767
export const LOG_TYPES = {
  BUY: { icon: "textures/items/emerald", color: "§a" },
  SELL: { icon: "textures/items/gold_ingot", color: "§6" },
  AUTOSELL: { icon: "textures/items/hopper", color: "§d" },
  PAY: { icon: "textures/items/paper", color: "§b" },
  ADMIN: { icon: "textures/items/book_writable", color: "§c" },
  CHEST: { icon: "textures/blocks/chest_front", color: "§e" },
  SPAWNER: { icon: "textures/smp/spawners/zombie", color: "§5" },
  AH: { icon: "textures/items/gold_nugget", color: "§6" },
};

let pending = [];
export function log(type, playerName, text) {
  pending.push([Date.now(), type, String(playerName), String(text)]);
}

function read() {
  try {
    return JSON.parse(world.getDynamicProperty(KEY) ?? "[]");
  } catch {
    return [];
  }
}

function flush() {
  if (!pending.length) return;
  let all = read().concat(pending);
  pending = [];
  let json = JSON.stringify(all);
  while (json.length > MAX_CHARS && all.length) {
    all = all.slice(Math.ceil(all.length / 10)); // drop the oldest 10%
    json = JSON.stringify(all);
  }
  world.setDynamicProperty(KEY, json);
}
system.runInterval(flush, 100); // save every 5 seconds

/** newest first */
export function getLogs() {
  flush();
  return read().reverse();
}
export function clearLogs() {
  pending = [];
  world.setDynamicProperty(KEY, "[]");
}

export function timeAgo(ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
