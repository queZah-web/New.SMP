import { pref } from "./prefs.js";
import { system, world } from "@minecraft/server";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";
import { getMoney } from "./economy.js";
import { clanTagFor } from "./clans.js";
import { GLYPH, onRankChange, shownRank, shownColor, displayMode, animBadge, staffShown, canChatColor } from "./playerranks.js";

// ======================================================================
//  RANKS
//  * The FIRST player who joins the world with the add-on becomes the
//    server OWNER (saved in the world). The owner gets "OWNER" above their
//    name and the Owner Crown (only the owner can keep it).
//  * Every operator (OP) gets a red "ADMIN" above their name.
//  * Admin can change the texts in /opr → Edit → Ranks & Owner.
// ======================================================================
export const rankDefaults = { ranksOn: true, rankOwner: "§5§l♛ §dOWNER", rankAdmin: "§c§lADMIN", moneyTag: true };
// one time: the old gold OWNER becomes purple (only if the admin never changed it)
system.runTimeout(() => {
  try {
    const st = getSettings();
    if (st.rankOwner === "§6§l♛ OWNER") {
      saveSettings({ ...st, rankOwner: rankDefaults.rankOwner });
      refreshTags();
    }
  } catch {}
}, 40);
/** "$83.7k", "$19.2m", "$950" (cut, never rounded up) */
function moneyLine(n) {
  n = Math.max(0, Math.floor(Number(n) || 0));
  let txt = String(n);
  for (const [u, v] of [["b", 1e9], ["m", 1e6], ["k", 1e3]]) {
    if (n >= v) {
      const t = Math.floor((n * 10) / v);
      txt = Math.floor(t / 10) + (t % 10 ? "." + (t % 10) : "") + u;
      break;
    }
  }
  return "§a$§f" + txt;
}
const rcfg = () => ({ ...rankDefaults, ...getSettings() });

// v3.62: read once and kept in memory (it is asked on every hit / block / name tag)
let ownerCache, namesCache;
export function ownerInfo() {
  if (ownerCache !== undefined) return ownerCache;
  try {
    ownerCache = JSON.parse(world.getDynamicProperty("smp:owner") ?? "null");
  } catch {
    ownerCache = null;
  }
  return ownerCache;
}
function setOwnerProp(json) {
  world.setDynamicProperty("smp:owner", json);
  ownerCache = undefined;
}
// v3.61: more owners by NAME (ZahraaBelle always, unless the console removes
// her). The console manages them: /scriptevent zy:owner add|remove|set|list <name>
const EXTRA = "smp:owners"; // ["zahraabelle", ...] (lower case)
const key = (n) => String(n ?? "").trim().toLowerCase();
export function ownerNames() {
  if (namesCache) return namesCache;
  try {
    const v = world.getDynamicProperty(EXTRA);
    namesCache = v === undefined ? ["zahraabelle"] : JSON.parse(v);
  } catch {
    namesCache = ["zahraabelle"];
  }
  return namesCache;
}
const saveOwnerNames = (l) => {
  world.setDynamicProperty(EXTRA, JSON.stringify([...new Set(l.map(key).filter(Boolean))]));
  namesCache = undefined;
};
export const isOwner = (p) => {
  try {
    return (!!ownerInfo()?.id && ownerInfo().id === p.id) || ownerNames().includes(key(p.name));
  } catch {
    return false;
  }
};
export function isOp(p) {
  try {
    if (p.playerPermissionLevel >= 2) return true;
  } catch {}
  try {
    if (p.commandPermissionLevel >= 1) return true;
  } catch {}
  return false;
}
/** admin powers: ONLY the owner and real operators (checked live: an admin crown, an old
 *  tag or being de-opped gives nothing) */
export const isStaff = (p) => isOwner(p) || isOp(p);

export function rankOf(p) {
  if (isOwner(p)) return "owner";
  if (isOp(p) || p.hasTag("smp_admin")) return "admin";
  return "member";
}
/** staff badge ("" for members): OWNER with its crown (if the player shows crowns
 *  in that place), ADMIN (every operator) always without a crown */
function staffBadge(p, place, step) {
  const c = rcfg();
  const r = rankOf(p);
  if (!c.ranksOn || r === "member" || !staffShown(p)) return "";
  if (r === "owner") {
    if (c.rankOwner !== rankDefaults.rankOwner) return c.rankOwner;
    const crown = displayMode(p, place) === "full";
    if (step !== undefined) return animBadge(9, "§d§lOWNER", step, crown);
    return crown ? `${GLYPH.owner} §d§lOWNER` : "§d§lOWNER";
  }
  if (step !== undefined && c.rankAdmin === rankDefaults.rankAdmin) return animBadge(-1, "§c§lADMIN", step, false);
  return c.rankAdmin;
}
/** every badge of a player in a place (head / chat / dash): "OWNER • LEGEND" ("" = none);
 *  with a step the badges shine (only above the head) */
export function badges(p, place = "head", step) {
  return [staffBadge(p, place, step), shownRank(p, place, step)].filter(Boolean).join("§r §8• §r");
}
export function rankLabel(p) {
  return badges(p, "dash") || "§7Member";
}

function setOwner(player) {
  setOwnerProp(JSON.stringify({ id: player.id, name: player.name, since: Date.now(), crown: false }));
  try {
    player.addTag("smp_admin");
    player.addTag("smp_owner");
  } catch {}
  world.sendMessage(`§6§l♛ ${player.name}§r§6 is the owner of this server!`);
  log("ADMIN", player.name, "became the server owner");
}
export function transferOwner(target) {
  const old = ownerInfo();
  for (const p of world.getAllPlayers()) if (p.id === old?.id) try { p.removeTag("smp_owner"); } catch {}
  setOwner(target);
}
// ---------------------------------------------------------------- the console (v3.61)
//   scriptevent zy:owner list
//   scriptevent zy:owner add <name>      another owner (by name, also offline)
//   scriptevent zy:owner remove <name>   not an owner any more (also the first one)
//   scriptevent zy:owner set <name>      the MAIN owner (online player)
function ownerTags() {
  for (const p of world.getAllPlayers())
    try {
      if (isOwner(p)) {
        p.addTag("smp_admin");
        p.addTag("smp_owner");
      } else if (p.hasTag("smp_owner")) p.removeTag("smp_owner");
    } catch {}
  try {
    refreshTags();
  } catch {}
}
system.afterEvents.scriptEventReceive.subscribe((ev) => {
  if (ev.id !== "zy:owner") return;
  // only the server console (or a command block / the owner typing it in-game)
  const src = ev.sourceType;
  const from = ev.sourceEntity;
  if (src !== "Server" && src !== "Block" && !(from?.typeId === "minecraft:player" && isOwner(from))) {
    try {
      from?.sendMessage?.("§cOnly the server console can change the owners.");
    } catch {}
    return;
  }
  const [cmd = "list", ...rest] = String(ev.message ?? "").trim().split(/\s+/);
  const name = rest.join(" ").replace(/^"|"$/g, "");
  const say = (m) => {
    console.warn(`[owner] ${m.replace(/§./g, "")}`);
    try {
      if (from?.typeId === "minecraft:player") from.sendMessage(m);
    } catch {}
  };
  const main = ownerInfo();
  const list = () => {
    const m = ownerInfo();
    return [m?.name && m.id ? `${m.name} (main)` : null, ...ownerNames().filter((n) => n !== key(m?.id ? m.name : ""))].filter(Boolean).join(", ") || "nobody";
  };
  const c = cmd.toLowerCase();
  if (c === "list") return say(`§6Owners: §f${list()}`);
  if (!name) return say("§cUse: zy:owner add|remove|set <name>");
  if (c === "add") {
    saveOwnerNames([...ownerNames(), name]);
    log("ADMIN", "console", `owner added: ${name}`);
    ownerTags();
    return say(`§a${name} is an owner now. §7Owners: §f${list()}`);
  }
  if (c === "remove" || c === "del") {
    saveOwnerNames(ownerNames().filter((n) => n !== key(name)));
    if (main?.id && key(main.name) === key(name)) setOwnerProp(JSON.stringify({ id: null, name: "", since: Date.now(), crown: true }));
    log("ADMIN", "console", `owner removed: ${name}`);
    ownerTags();
    return say(`§e${name} is not an owner any more. §7Owners: §f${list()}`);
  }
  if (c === "set") {
    const t = world.getAllPlayers().find((p) => key(p.name) === key(name));
    if (!t) return say(`§c${name} must be online for "set" (use "add" for offline players).`);
    transferOwner(t);
    ownerTags();
    return say(`§a${t.name} is the main owner now. §7Owners: §f${list()}`);
  }
  say("§cUse: zy:owner list | add <name> | remove <name> | set <name>");
});
/** owner crown handed out once (crowns.js gives it) */
export function ownerCrownGiven() {
  const o = ownerInfo();
  if (!o || o.crown) return;
  o.crown = true;
  setOwnerProp(JSON.stringify(o));
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!ownerInfo()) setOwner(player); // the very first player is the owner
    else if (isOwner(player))
      try {
        player.addTag("smp_admin");
        player.addTag("smp_owner");
      } catch {}
    else if (player.hasTag("smp_owner"))
      try {
        player.removeTag("smp_owner"); // not an owner any more
      } catch {}
    if (ownerInfo()?.id === player.id) {
      const o = ownerInfo();
      if (o.name !== player.name) setOwnerProp(JSON.stringify({ ...o, name: player.name }));
    }
    updateTag(player);
  }, 20);
});

// the rank in chat: the add-on "Zyther SMP Chat" (other pack, needs the Beta APIs
// experiment) reads this tag and writes "OWNER name: message" in the chat
const CHAT = "smpchat:";
function chatTag(p, data) {
  // plain JSON (short: the game refuses very long tags without saying so)
  const want = CHAT + JSON.stringify(data);
  try {
    const tags = p.getTags().filter((t) => t.startsWith(CHAT));
    if (tags.length === 1 && tags[0] === want) return;
    for (const t of tags) p.removeTag(t);
    p.addTag(want);
    // refused (too long)? the same without colour codes in the badges
    if (!p.hasTag(want)) p.addTag(CHAT + JSON.stringify({ ...data, p: String(data.p).replace(/§./g, "") }));
  } catch {}
}

// name above the head: "OWNER" / "ADMIN" on a line above the player name
const lastTag = new Map();
function chatStyle(p) {
  const cb = badges(p, "chat");
  // m: the colour of the message (/settings → Chat Color): "§b", "rank", "rainbow" ("" = normal white)
  let m = "";
  try {
    if (canChatColor(p)) m = pref(p, "chatColor") ?? "";
  } catch {}
  if (m === "rank") m = shownColor(p, "chat") ?? "";
  return { p: (cb ? cb + "§r " : "") + clanTagFor(p), n: shownColor(p, "chat") ?? "§f", m };
}
let step = 0; // shine animation of the badges above the head
let tagExtra = () => "";
export const setTagExtra = (fn) => (tagExtra = fn);
// v3.56: a line right above the name (☮ Peaceful)
let tagTop = () => "";
export const setTagTop = (fn) => (tagTop = fn);
// the health bar line (hpbar.js) — hoisted (works whatever loads first: hpbar.js is imported early)
var tagHealth;
export function setTagHealth(fn) {
  tagHealth = fn;
}
/** redraw this player's name tag now (health changed) */
export function retag(p) {
  updateTag(p, true);
}
function updateTag(p, fast = false) {
  const c = rcfg();
  const b = badges(p, "head", step);
  const color = shownColor(p, "head") ?? "§f"; // the name in the colour of the rank
  const name = clanTagFor(p) + color + p.name; // [TAG] of the clan before the name
  const top = tagTop(p);
  let tag = (b ? `${b}§r\n` : "") + (top ? `${top}§r\n` : "") + name;
  const hp = tagHealth ? tagHealth(p) : ""; // ▬▬▬▬▬▬▬▬ 80%
  if (hp) tag += "\n" + hp;
  if (c.moneyTag) tag += "\n" + moneyLine(getMoney(p)); // the player's money under the name
  const extra = tagExtra(p); // 🎯 BOUNTY $X
  if (extra) tag += "\n" + extra;
  if (!fast) chatTag(p, chatStyle(p));
  if (lastTag.get(p.id) === tag && p.nameTag === tag) return;
  try {
    p.nameTag = tag;
    lastTag.set(p.id, tag);
  } catch {}
}
system.runInterval(() => {
  for (const p of world.getAllPlayers()) updateTag(p);
}, 40);
// the shine: every 3 ticks, only players with a badge (the name only changes while it shines)
system.runInterval(() => {
  step++;
  for (const p of world.getAllPlayers()) {
    if (lastTag.get(p.id)?.includes("§l")) updateTag(p, true);
  }
}, 3);
export function refreshTags() {
  lastTag.clear();
  for (const p of world.getAllPlayers()) updateTag(p);
}

// a new rank shows at once
onRankChange((p) => {
  lastTag.delete(p.id);
  updateTag(p);
});
