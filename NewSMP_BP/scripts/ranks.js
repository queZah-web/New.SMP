import { system, world } from "@minecraft/server";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";
import { getMoney } from "./economy.js";
import { clanTagFor } from "./clans.js";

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

export function ownerInfo() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:owner") ?? "null");
  } catch {
    return null;
  }
}
export const isOwner = (p) => ownerInfo()?.id === p.id;
export function isOp(p) {
  try {
    if (p.playerPermissionLevel >= 2) return true;
  } catch {}
  try {
    if (p.commandPermissionLevel >= 1) return true;
  } catch {}
  return false;
}
/** owner, operators and players who opened /opr */
export const isStaff = (p) => isOwner(p) || isOp(p) || p.hasTag("smp_admin");

export function rankOf(p) {
  if (isOwner(p)) return "owner";
  if (isOp(p) || p.hasTag("smp_admin")) return "admin";
  return "member";
}
export function rankLabel(p) {
  const c = rcfg();
  const r = rankOf(p);
  return r === "owner" ? c.rankOwner : r === "admin" ? c.rankAdmin : "§7Member";
}

function setOwner(player) {
  world.setDynamicProperty("smp:owner", JSON.stringify({ id: player.id, name: player.name, since: Date.now(), crown: false }));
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
/** owner crown handed out once (crowns.js gives it) */
export function ownerCrownGiven() {
  const o = ownerInfo();
  if (!o || o.crown) return;
  o.crown = true;
  world.setDynamicProperty("smp:owner", JSON.stringify(o));
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!ownerInfo()) setOwner(player); // the very first player is the owner
    else if (isOwner(player)) {
      const o = ownerInfo();
      if (o.name !== player.name) world.setDynamicProperty("smp:owner", JSON.stringify({ ...o, name: player.name }));
    }
    updateTag(player);
  }, 20);
});

// the rank in chat: the add-on "Zyther SMP Chat" (other pack, needs the Beta APIs
// experiment) reads this tag and writes "OWNER name: message" in the chat
const CHAT = "smpchat:";
function chatTag(p, prefix) {
  const want = CHAT + encodeURIComponent(prefix);
  try {
    const tags = p.getTags().filter((t) => t.startsWith(CHAT));
    if (tags.length === 1 && tags[0] === want) return;
    for (const t of tags) p.removeTag(t);
    p.addTag(want);
  } catch {}
}

// name above the head: "OWNER" / "ADMIN" on a line above the player name
const lastTag = new Map();
function updateTag(p) {
  const c = rcfg();
  const r = rankOf(p);
  const name = clanTagFor(p) + "§f" + p.name; // [TAG] of the clan before the name
  let tag = !c.ranksOn || r === "member" ? name : `${r === "owner" ? c.rankOwner : c.rankAdmin}§r\n${name}`;
  if (c.moneyTag) tag += "\n" + moneyLine(getMoney(p)); // the player's money under the name
  chatTag(p, (!c.ranksOn || r === "member" ? "" : (r === "owner" ? c.rankOwner : c.rankAdmin) + " ") + clanTagFor(p));
  if (lastTag.get(p.id) === tag && p.nameTag === tag) return;
  try {
    p.nameTag = tag;
    lastTag.set(p.id, tag);
  } catch {}
}
system.runInterval(() => {
  for (const p of world.getAllPlayers()) updateTag(p);
}, 40);
export function refreshTags() {
  lastTag.clear();
  for (const p of world.getAllPlayers()) updateTag(p);
}
