import { world } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { ICON, fmt, headIcon } from "./utils.js";
import { log } from "./logs.js";

// ======================================================================
//  SERVER RANKS (bought from the owner): SILVER → LEGEND
//  * a crown + the rank name above the player's head and in chat
//  * cheaper prices for EVERYTHING you buy with money (shop, enchantments,
//    /mining, /nv, /upgrade, /rtp, /back, generators, clans)
//  * more money for everything you sell (shop, /sell, auto sell, chest sell)
//    — never more than what the item costs to buy, so no money loops
//  Admin gives / removes: /opr → Player Ranks, or /rank <player> <rank>
//  Crowns are font characters .. drawn by tools/gen_ranks.py
//  (same order as the list below).
// ======================================================================
const G = (i) => String.fromCharCode(0xe500 + i);
export const GLYPH = { owner: G(9), admin: G(10) };

// text: the rank name in its colours, color: the player name in chat / above the head
export const RANKS = [
  { id: "silver", name: "SILVER", text: "§i§lSILVER", color: "§i", homes: 6, pct: 5, price: "2$" },
  { id: "gold", name: "GOLD", text: "§e§lGOLD", color: "§e", homes: 7, pct: 10, price: "4$" },
  { id: "emerald", name: "EMERALD", text: "§a§lEMERALD", color: "§a", homes: 8, pct: 15, price: "5$" },
  { id: "diamond", name: "DIAMOND", text: "§b§lDIAMOND", color: "§b", homes: 10, pct: 20, price: "7$" },
  { id: "netherite", name: "NETHERITE", text: "§c§lNETHERITE", color: "§c", homes: 12, pct: 25, price: "10$" },
  { id: "master", name: "MASTER", text: "§6§lMASTER", color: "§6", homes: 14, pct: 30, price: "12$" },
  { id: "master2", name: "MASTER II", text: "§d§lMASTER II", color: "§d", homes: 16, pct: 40, price: "14$" },
  { id: "master3", name: "MASTER III", text: "§3§lMASTER III", color: "§3", homes: 18, pct: 50, price: "15$" },
  { id: "legend", name: "LEGEND", text: "§6§lL§eE§6G§eE§6N§eD", color: "§6", homes: 20, pct: 70, price: "20$" },
].map((r, i) => ({ ...r, glyph: G(i), icon: `textures/smp/ranks/${r.id}`, tier: i + 1 }));
const BY_ID = new Map(RANKS.map((r) => [r.id, r]));

/** the rank of a player (or undefined) */
// A player can OWN several ranks ("smp:pranks", list of ids). The best one gives
// the perks; the one they choose in /settings ("smp:prank_show") is shown.
/** every rank the player owns, lowest first */
export function ownedRanks(p) {
  let ids = [];
  try {
    ids = JSON.parse(p.getDynamicProperty("smp:pranks") ?? "[]");
  } catch {}
  try {
    const old = p.getDynamicProperty("smp:prank"); // from before (one rank)
    if (old && !ids.includes(old)) ids.push(old);
  } catch {}
  return ids.map((id) => BY_ID.get(id)).filter(Boolean).sort((a, b) => a.tier - b.tier);
}
/** the best rank owned (perks, homes) */
export function bestRank(p) {
  const o = ownedRanks(p);
  return o[o.length - 1];
}
/** the rank shown above the head / in chat / on the dashboard (the player's choice) */
export function playerRank(p) {
  const o = ownedRanks(p);
  if (!o.length) return undefined;
  let show;
  try {
    show = p.getDynamicProperty("smp:prank_show");
  } catch {}
  if (show === "none") return undefined;
  return o.find((r) => r.id === show) ?? o[o.length - 1];
}
export function setShownRank(p, id) {
  p.setDynamicProperty("smp:prank_show", id);
  onChange(p);
}
/** OWNER / ADMIN badge shown or hidden (the player's choice) */
export const staffShown = (p) => p.getDynamicProperty("smp:staff_hide") !== true;
export function setStaffShown(p, on) {
  p.setDynamicProperty("smp:staff_hide", on ? undefined : true);
  onChange(p);
}
/** crown + name, e.g. "♛ LEGEND" (glyph) — "" without a rank */
export const rankBadge = (p) => {
  const r = playerRank(p);
  return r ? `${r.glyph} ${r.text}` : "";
};
/** how many homes a player may have: the server number, or more with a rank */
export const homesFor = (p, base) => Math.max(base, bestRank(p)?.homes ?? 0);
/** % off buy prices and % more sell money */
export function rankPerks(p) {
  const r = bestRank(p);
  return r ? { buy: r.pct, sell: r.pct, name: r.name } : { buy: 0, sell: 0 };
}
/** a price after the rank discount (for everything bought with money) */
export function discounted(p, price) {
  price = Math.max(0, Math.floor(Number(price) || 0));
  const d = rankPerks(p).buy;
  return d > 0 && price > 0 ? Math.max(1, Math.ceil(price * (1 - d / 100))) : price;
}
// struck-through prices (font glyph_E6.png, tools/gen_strike.py): every glyph is TWO
// characters (the game gives each glyph a wide box), gray with a red line through them
const STRIKE_CHARS = "0123456789$,. km";
/** "$1,800" with a red line through it (like a sale price tag) */
export function strike(n) {
  let t = fmt(n).replace(/§./g, "");
  if (t.length % 2) t += " ";
  let out = "§r";
  for (let i = 0; i < t.length; i += 2) {
    const a = STRIKE_CHARS.indexOf(t[i]), b = STRIKE_CHARS.indexOf(t[i + 1]);
    if (a < 0 || b < 0) return "§8" + t.trim(); // (never: prices are only digits, $ and ,)
    out += String.fromCharCode(0xe600 + a * 16 + b);
  }
  return out;
}
// the struck price + a space (an odd length already ends with a blank half)
const struck = (n) => strike(n) + (fmt(n).replace(/§./g, "").length % 2 ? "" : " ");
/** a buy price: "~~$1,800~~ $1,440" when the rank made it cheaper, else "$1,800" */
export function was(base, now, f = fmt) {
  base = Math.floor(Number(base) || 0);
  return now < base ? `${struck(base)}${f(now)}` : f(now);
}
/** a sell price: "~~$430~~ $516" when the rank pays more, else the price */
export function wasSell(base, now, f = fmt) {
  base = Math.floor(Number(base) || 0);
  return now > base && base > 0 ? `${struck(base)}${f(now)}` : f(now);
}
/** price shown to a player: old one struck through if their rank makes it cheaper */
export const priceFor = (p, base, f = fmt) => was(base, discounted(p, base), f);

/** "§a-20% §7(DIAMOND)" line for menus, or [] */
export function discountLore(p) {
  const r = bestRank(p);
  return r ? [`${r.glyph} ${r.text}§r§7: §a-${r.pct}%`] : [];
}

let onChange = () => {};
export const onRankChange = (fn) => (onChange = fn);
/** the name above the head / chat changed (e.g. /settings → Rank Display) */
export const rankDisplayChanged = (p) => onChange(p);

// /settings → Rank Display: per place "full" (crown + rank), "text" (rank only), "off"
export const PLACES = [
  { id: "head", name: "Above your head", icon: "minecraft:armor_stand" },
  { id: "chat", name: "In the chat", icon: "minecraft:writable_book" },
  { id: "dash", name: "On the dashboard", icon: "minecraft:filled_map" },
];
export function displayMode(p, place) {
  try {
    const m = JSON.parse(p.getDynamicProperty("smp:rankshow") ?? "{}")[place];
    return m === "text" || m === "off" ? m : "full";
  } catch {
    return "full";
  }
}
export function setDisplayMode(p, place, mode) {
  let d = {};
  try {
    d = JSON.parse(p.getDynamicProperty("smp:rankshow") ?? "{}");
  } catch {}
  d[place] = mode;
  p.setDynamicProperty("smp:rankshow", JSON.stringify(d));
  onChange(p);
}
/** the server rank as shown in a place: "♛ LEGEND", "LEGEND" or "" (step: shine animation) */
export function shownRank(p, place, step) {
  const r = playerRank(p);
  const m = displayMode(p, place);
  if (!r || m === "off") return "";
  if (step !== undefined) return animBadge(r.tier - 1, r.text, step, m === "full");
  return m === "text" ? r.text : `${r.glyph} ${r.text}`;
}

// ---------------------------------------------------------------- shine animation
// Above the head a white glint runs over the crown (glyph frames \uE510/20/30 + i,
// tools/gen_ranks.py) and then over the letters of the rank, then a short pause.
// (Chat lines can't change after they are sent, so the chat keeps the still badge.)
const PAUSE = 20; // steps without shine between two sweeps (2 s)
// a soft glow next to the white letter: a brighter shade of the letter's colour
const GLOW = { "§6": "§e", "§5": "§d", "§3": "§b", "§2": "§a", "§4": "§c", "§8": "§7" };
function letters(text) {
  const out = [];
  let col = "§f";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "§") {
      const k = text[i + 1];
      if (k !== "l" && k !== "r") col = "§" + k;
      i++;
      continue;
    }
    out.push({ c: text[i], col });
  }
  return out;
}
const LETTERS = new Map();
/** a badge at a step of its shine: crown frame + letters, one letter lit up white */
export function animBadge(index, text, step, withCrown) {
  let L = LETTERS.get(text);
  if (!L) LETTERS.set(text, (L = letters(text)));
  const lead = withCrown && index >= 0 ? 3 : 0; // 3 crown frames first
  const s = step % (lead + L.length + 1 + PAUSE); // +1: the glow leaves the last letter
  const frame = s < lead ? s + 1 : 0;
  const lit = s - lead; // the letter that shines now (when 0..length-1)
  // white in the middle, a soft glow on the letters next to it
  const word = L.map((x, i) => {
    const d = Math.abs(i - lit);
    const col = x.c === " " ? x.col : d === 0 ? "§f" : d === 1 ? GLOW[x.col] ?? "§h" : x.col;
    return col + "§l" + x.c;
  }).join("");
  return withCrown && index >= 0 ? `${String.fromCharCode(0xe500 + frame * 16 + index)} ${word}` : word;
}
/** does this text shine at this step? (for the cheap update loop) */
export const animLength = (text, withCrown) => (withCrown ? 3 : 0) + letters(text).length + PAUSE;
/** the colour of the name in a place (white when the rank is hidden there) */
export const shownColor = (p, place) => (displayMode(p, place) === "off" ? undefined : playerRank(p)?.color);
/** give a rank (it is added to the ranks they own and shown), or id = null: take ALL ranks */
export function setRank(admin, target, id) {
  const r = BY_ID.get(id);
  try {
    const ids = r ? [...new Set([...ownedRanks(target).map((x) => x.id), r.id])] : [];
    target.setDynamicProperty("smp:pranks", ids.length ? JSON.stringify(ids) : undefined);
    target.setDynamicProperty("smp:prank", undefined);
    if (r) target.setDynamicProperty("smp:prank_show", r.id);
  } catch {}
  onChange(target);
  if (r) {
    world.sendMessage(`§8§l» §r${r.glyph} §f${target.name} §7is now ${r.text}§r§7! §8(§a-${r.pct}% buy · +${r.pct}% sell§8)`);
    try {
      target.playSound("ui.toast.challenge_complete");
    } catch {}
  } else target.sendMessage("§7Your rank was removed.");
  log("ADMIN", admin?.name ?? "server", `rank of ${target.name}: ${r ? r.name : "none"}`);
}
export const rankById = (id) => BY_ID.get(id);
/** chat colours: players with a rank, staff, or players an admin opened it for */
export function canChatColor(p) {
  try {
    if (ownedRanks(p).length) return true;
    if (p.hasTag("smp_admin") || p.hasTag("smp_owner")) return true;
    return p.getDynamicProperty("smp:chatcolor_ok") === true;
  } catch {
    return false;
  }
}
export function setChatColorOk(p, on) {
  p.setDynamicProperty("smp:chatcolor_ok", on ? true : undefined);
  onChange(p);
}
/** take one rank away (keeps the others) */
export function takeRank(admin, target, id) {
  const ids = ownedRanks(target).map((x) => x.id).filter((x) => x !== id);
  target.setDynamicProperty("smp:pranks", ids.length ? JSON.stringify(ids) : undefined);
  target.setDynamicProperty("smp:prank", undefined);
  if (target.getDynamicProperty("smp:prank_show") === id) target.setDynamicProperty("smp:prank_show", undefined);
  onChange(target);
  target.sendMessage(`§7The rank ${BY_ID.get(id)?.text ?? id}§r§7 was taken away.`);
  log("ADMIN", admin?.name ?? "server", `took rank ${id} from ${target.name}`);
}

// ---------------------------------------------------------------- /ranks
// the 9 ranks in a 3x3 square in the middle of the chest, like the poster
const SLOTS = [11, 13, 15, 20, 22, 24, 29, 31, 33];
export function openRanks(player, goBack) {
  const mine = bestRank(player);
  const owned = new Set(ownedRanks(player).map((r) => r.id));
  const f = new ChestForm("§8§l✦ §5ZYTHER §8RANKS ✦");
  f.set(4, {
    icon: headIcon(player.name),
    name: `§f§l${player.name}`,
    lore: mine ? [`§7Your rank: ${mine.glyph} ${mine.text}`, `§a-${mine.pct}% §7buy prices`, `§a+${mine.pct}% §7sell money`, `§a${mine.homes} §7homes`] : ["§7You have no rank yet.", "", "§7The higher your rank,", "§7the more you save!"],
  });
  RANKS.forEach((r, i) => {
    const have = owned.has(r.id);
    f.set(SLOTS[i], {
      icon: r.icon,
      name: `${r.glyph} ${r.text}`,
      lore: [
        `§8Tier ${r.tier} of ${RANKS.length}`,
        "",
        `§7🛒 Buy prices: §a-${r.pct}%`,
        `§7💰 Sell money: §a+${r.pct}%`,
        `§7🏠 Homes: §a${r.homes}`,
        "§8   (shop, /mining, /nv, enchants,",
        "§8    /upgrade, /sell, auto sell...)",
        `§7Crown above your head and in chat`,
        "",
        `§7Price: §a${r.price} §7Asiacell`,
        "",
        have ? (mine?.id === r.id ? "§a§l✔ YOUR RANK" : "§a§l✔ YOU HAVE IT") : "§eAsk the owner to buy it",
      ],
      green: have,
    });
  });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.show(player);
}
