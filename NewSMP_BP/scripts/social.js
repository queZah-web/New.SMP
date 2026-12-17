import { openEventsMenu, sumoState } from "./sumo.js";
import { world, system } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, INNER_SLOTS, showForced, rowCols } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { eventState, joinEvent } from "./events.js";
import { addMoney, balanceItem, getMoney, takeMoney, topBalances } from "./economy.js";
import { headIcon, ICON, fail, fmt, ok } from "./utils.js";
import { openSell, openShop } from "./shop.js";
import { openAutoSell } from "./autosell.js";
import { openAH } from "./auction.js";
import { openDashboard } from "./dashboard.js";
import { rememberBack, goBack, openNv } from "./extras.js";
import { openCrowns, crownOff, toggleCrown } from "./crowns.js";
import { log } from "./logs.js";
import { setting } from "./settings.js";
import { blockedByCombat } from "./combat.js";
import { openDaily, openKits } from "./rewards.js";
import { goArena } from "./spawnarena.js";
import { openTools } from "./tools.js";
import { openClan } from "./clans.js";
import { openUpgrade } from "./upgrade.js";
import { pref, isBlocked, openSettings } from "./prefs.js";
import { openRanks, homesFor, bestRank } from "./playerranks.js";
import { openBounty } from "./bounty.js";
import { openCrates } from "./crates.js";
import { openWarps } from "./warps.js";
import { setSpawn, goSpawn, openSpawnAdmin, spawnText, spawnDefaults } from "./spawn.js";
import { isStaff } from "./ranks.js";
import { afterCountdown, tpWaitSecs } from "./tpwait.js";

// homes: the server number (/opr), more with a rank (Legend: 20)
const maxHomes = (p) => homesFor(p, setting("maxHomes"));

// ---------- teleport helper ----------
function teleport(player, pos) {
  if (blockedByCombat(player)) return false;
  try {
    rememberBack(player, "teleport");
    player.teleport({ x: pos.x, y: pos.y, z: pos.z }, { dimension: world.getDimension(pos.dim) });
    return true;
  } catch {
    fail(player, "Teleport failed.");
    return false;
  }
}

function here(player) {
  const l = player.location;
  return { x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5, dim: player.dimension.id };
}

const dimName = (d) => ({ "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" })[d] ?? d;

// ---------- homes ----------
function getHomes(player) {
  try {
    return JSON.parse(player.getDynamicProperty("smp:homes") ?? "{}");
  } catch {
    return {};
  }
}
function saveHomes(player, homes) {
  player.setDynamicProperty("smp:homes", JSON.stringify(homes));
}

/** v3.31: /sethome with no name ADDS a home: "home", then "home2", "home3"... */
export function nextHomeName(player) {
  const homes = getHomes(player);
  if (!homes.home) return "home";
  for (let i = 2; i < 100; i++) if (!homes["home" + i]) return "home" + i;
  return "home";
}
export function setHome(player, name) {
  name = String(name ?? nextHomeName(player)).trim().toLowerCase().replace(/\s+/g, "_").slice(0, 16) || nextHomeName(player);
  const homes = getHomes(player);
  if (!homes[name] && Object.keys(homes).length >= maxHomes(player)) return fail(player, `You can only have ${maxHomes(player)} homes. Delete one in §e/homes§r or get a higher §e/ranks§r.`);
  homes[name] = here(player);
  saveHomes(player, homes);
  ok(player, `Home §e${name}§r set! §7(${Object.keys(homes).length}/${maxHomes(player)})`);
}

export function delHome(player, name) {
  const homes = getHomes(player);
  if (name === undefined || name === "") return Object.keys(homes).length ? openHomes(player, true) : fail(player, "You have no homes.");
  name = String(name).toLowerCase();
  if (!homes[name]) return fail(player, `Home §e${name}§r does not exist.`);
  delete homes[name];
  saveHomes(player, homes);
  ok(player, `Home §e${name}§r deleted.`);
}

export function goHome(player, name) {
  const homes = getHomes(player);
  if (name === undefined || name === "") return openHomes(player); // v3.31: /home = your homes
  const key = String(name).toLowerCase();
  if (!homes[key]) return fail(player, `Home §e${name}§r does not exist.`);
  if (blockedByCombat(player)) return;
  afterCountdown(player, `home §e§l${key}`, () => {
    const h = getHomes(player)[key];
    if (h && teleport(player, h)) {
      ok(player, `Teleported to home §e${key}`);
      try {
        player.playSound("mob.endermen.portal");
      } catch {}
    }
  });
}

// up to 21 homes: 3 rows of 7 beds; "Delete Mode" turns the beds into delete buttons
const HOME_SLOTS = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34];
export function openHomes(player, del = false) {
  const homes = getHomes(player);
  const names = Object.keys(homes);
  const max = Math.min(HOME_SLOTS.length, maxHomes(player));
  const r = bestRank(player);
  const f = new ChestForm(del ? "§4§l✘ Delete a Home" : "§8§l🏠 Your Homes");
  f.set(4, {
    icon: "textures/items/bed_red",
    name: "§b§lYour Homes",
    lore: [`§7Homes: §f${names.length}§7 / §f${max}`, r ? `§7Your rank ${r.glyph} ${r.text}§r§7 gives §a${maxHomes(player)}` : "§7More homes with a §e/ranks", `§7Teleport wait: §f${tpWaitSecs()}s`, "",
      del ? "§cClick a home to delete it." : "§7Click a bed to go there."],
  });
  for (let i = 0; i < max; i++) {
    const name = names[i];
    if (name) {
      const h = homes[name];
      const where = [`§7${dimName(h.dim)}`, `§7X: §f${Math.floor(h.x)} §7Y: §f${h.y} §7Z: §f${Math.floor(h.z)}`, ""];
      f.set(HOME_SLOTS[i], del
        ? { icon: getIcon("minecraft:barrier") ?? ICON.close, name: `§c§lDelete §r§e${name}`, lore: [...where, "§cClick to delete"], onClick: (p) => confirmDelete(p, name) }
        : { icon: "textures/items/bed_red", name: `§a§l${name}`, lore: [...where, "§eClick to teleport"], onClick: (p) => goHome(p, name) });
    } else {
      f.set(HOME_SLOTS[i], { icon: "textures/items/bed_white", name: "§7Empty home slot", lore: ["§7Stand where you want it", "§7and click §aSet Home Here", "§7(or §e/sethome <name>§7)"] });
    }
  }
  if (!del) {
    f.set(48, {
      icon: "textures/items/bed_lime",
      name: "§a§lSet Home Here",
      lore: names.length >= max ? ["§cAll home slots are used.", "§7Delete one first."] : [`§7Adds a new home: §e"${nextHomeName(player)}"`, "§7(or §e/sethome <name>§7)", "", "§eClick to set"],
      onClick: (p) => {
        setHome(p);
        openHomes(p);
      },
    });
  }
  if (names.length) {
    f.set(50, del
      ? { icon: "textures/smp/pane_lime", name: "§a§lDone", lore: ["§7Back to your homes"], onClick: (p) => openHomes(p) }
      : { icon: getIcon("minecraft:barrier") ?? ICON.close, name: "§c§lDelete Mode", lore: ["§7Click, then click the", "§7home you want to delete"], onClick: (p) => openHomes(p, true) });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: del ? (p) => openHomes(p) : openMenu });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function confirmDelete(player, name) {
  const f = new ChestForm(`§8§lDelete home "${name}"?`);
  f.set(13, { icon: "textures/items/bed_red", name: `§e§l${name}`, lore: ["§7This can't be undone."] });
  f.set(29, { icon: "textures/smp/pane_lime", name: "§a§lYes, delete it", onClick: (p) => { delHome(p, name); openHomes(p, Object.keys(getHomes(p)).length > 0); } });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lNo, keep it", onClick: (p) => openHomes(p, true) });
  f.show(player);
}

// ---------- spawn ----------
// /spawn and /setspawn live in spawn.js
export { setSpawn, goSpawn };

// ---------- tpa ----------
// /tpa → a menu: "Teleport to a player" or "Bring a player here" → choose the player.
// The other player gets a menu at once: ACCEPT / DENY / BLOCK.
//  • BLOCK lasts until one of the two leaves the game (then they can send again)
//  • the same player can ask the same player once every 3 minutes (no spam)
//  • /tpaccept and /tpdeny still work (the newest request)
const requests = new Map(); // targetId -> [{ fromId, here, expires }]  (here = the target comes to the sender)
const tpaSeconds = () => setting("tpaSeconds");
const TPA_WAIT = 180000; // the same pair: once every 3 minutes
const lastAsk = new Map(); // "fromId>targetId" -> time
const sessionBlock = new Map(); // targetId -> Set(fromId)  (until one of them leaves)
const byId = (id) => world.getAllPlayers().find((p) => p.id === id);
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  sessionBlock.delete(playerId);
  for (const s of sessionBlock.values()) s.delete(playerId);
  requests.delete(playerId);
  for (const [k, list] of requests) requests.set(k, list.filter((r) => r.fromId !== playerId));
});
const live = (targetId) => (requests.get(targetId) ?? []).filter((r) => r.expires > Date.now());

/** /tpa with nothing: the menu */
export function openTpa(player) {
  const f = new ChestForm("§8§l🌀 Teleport Requests");
  f.set(4, { icon: getIcon("minecraft:ender_pearl") ?? UNKNOWN_ICON, name: "§5§l🌀 TPA", lore: ["§7Ask another player to", "§7teleport. They must accept.", "", `§7Requests end after §f${tpaSeconds()}s`, "§7The same player: once every §f3 min"] });
  f.set(20, {
    icon: getIcon("minecraft:ender_eye") ?? UNKNOWN_ICON,
    name: "§a§lTeleport to a Player",
    lore: ["§7You go to them", "§7(if they accept)", "", "§e/tpa <player>", "§eClick to choose"],
    onClick: (p) => pickPlayer(p, "§8§lTeleport to...", (q, t) => sendTpa(q, t), openTpa),
  });
  f.set(24, {
    icon: getIcon("minecraft:lodestone") ?? UNKNOWN_ICON,
    name: "§b§lBring a Player Here",
    lore: ["§7They come to you", "§7(if they accept)", "", "§e/tphere <player>", "§eClick to choose"],
    onClick: (p) => pickPlayer(p, "§8§lBring here...", (q, t) => sendTpa(q, t, true), openTpa),
  });
  const mine = live(player.id);
  f.set(31, mine.length
    ? { icon: getIcon("minecraft:paper") ?? UNKNOWN_ICON, green: true, name: `§e§lRequests for you: §f${mine.length}`, lore: ["§eClick to answer"], onClick: (p) => askNext(p) }
    : { icon: getIcon("minecraft:paper") ?? UNKNOWN_ICON, name: "§7No requests for you" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: openMenu });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

export function sendTpa(player, target, here = false) {
  if (!target || !target.isValid || target.id === player.id) return fail(player, "Choose another player.");
  if (!pref(target, "tpa")) return fail(player, `§e${target.name}§r doesn't accept teleport requests.`);
  if (isBlocked(target, player) || sessionBlock.get(target.id)?.has(player.id)) return fail(player, `§e${target.name}§r blocked your teleport requests.`);
  const key = player.id + ">" + target.id;
  const wait = TPA_WAIT - (Date.now() - (lastAsk.get(key) ?? 0));
  const secs = Math.ceil(wait / 1000);
  if (wait > 0) return fail(player, `You can ask §e${target.name}§r again in §e${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}§r (once every 3 minutes).`);
  lastAsk.set(key, Date.now());
  const list = live(target.id).filter((r) => r.fromId !== player.id);
  list.push({ fromId: player.id, here, expires: Date.now() + tpaSeconds() * 1000 });
  requests.set(target.id, list);
  ok(player, `${here ? "Request to bring" : "Teleport request sent to"} §e${target.name}${here ? "§r here sent" : ""} §7(${tpaSeconds()}s)`);
  target.sendMessage(here ? `§e${player.name}§r wants you to teleport to THEM. §a/tpaccept §7or §c/tpdeny` : `§e${player.name}§r wants to teleport to you. §a/tpaccept §7or §c/tpdeny`);
  try {
    target.playSound("random.orb");
  } catch {}
  askNext(target);
}

/** the request menu for the player who was asked (the newest request) */
function askNext(target) {
  const r = live(target.id).at(-1);
  if (!r) return;
  const from = byId(r.fromId);
  if (!from) return;
  const f = new ChestForm(`§8§l🌀 ${from.name}`);
  f.set(13, {
    icon: headIcon(from.name),
    name: `§e§l${from.name}`,
    lore: r.here ? ["§7wants you to teleport", "§7§lto them§r§7."] : ["§7wants to teleport", "§7§lto you§r§7."],
  });
  const still = (p) => {
    const x = live(p.id).find((q) => q.fromId === r.fromId && q.here === r.here);
    if (!x) fail(p, "That request is gone (too late, or they left).");
    return x;
  };
  f.set(29, { icon: "textures/smp/pane_lime", green: true, name: "§a§lACCEPT", lore: [r.here ? "§7You go to them" : "§7They come to you", "", "§eClick to accept"], onClick: (p) => still(p) && answer(p, r.fromId, "accept") });
  f.set(31, { icon: "textures/smp/pane_red", name: "§c§lDENY", lore: ["§eClick to deny"], onClick: (p) => still(p) && answer(p, r.fromId, "deny") });
  f.set(33, {
    icon: getIcon("minecraft:barrier") ?? UNKNOWN_ICON,
    name: "§4§lBLOCK",
    lore: ["§7Deny, and they can't send", "§7you requests any more —", "§7until one of you leaves", "§7the game."],
    onClick: (p) => answer(p, r.fromId, "block"),
  });
  f.fillGlass();
  f.show(target);
}

function answer(player, fromId, what) {
  const list = live(player.id);
  const r = list.find((q) => q.fromId === fromId);
  requests.set(player.id, list.filter((q) => q.fromId !== fromId));
  const from = byId(fromId);
  if (what === "block") {
    if (!sessionBlock.has(player.id)) sessionBlock.set(player.id, new Set());
    sessionBlock.get(player.id).add(fromId);
    ok(player, `§e${from?.name ?? "That player"}§r can't send you teleport requests now (until one of you leaves).`);
    if (from) fail(from, `§e${player.name}§r denied your teleport request.`);
    return;
  }
  if (!r || !from) return fail(player, "That request is gone (too late, or they left).");
  if (what === "deny") {
    fail(from, `§e${player.name}§r denied your teleport request.`);
    return ok(player, "Request denied.");
  }
  // accept: who moves
  const mover = r.here ? player : from;
  const dest = r.here ? from : player;
  if (blockedByCombat(mover)) return fail(player, `§e${mover.name}§r is in combat and can't teleport now.`);
  ok(player, `Accepted §e${from.name}§r's request.`);
  if (mover !== player) ok(from, `§e${player.name}§r accepted! ${tpWaitSecs() ? "Don't move..." : ""}`);
  afterCountdown(mover, `§e§l${dest.name}`, () => {
    if (!player.isValid || !from.isValid || blockedByCombat(mover)) return;
    rememberBack(mover, "teleport");
    try {
      mover.teleport(dest.location, { dimension: dest.dimension });
      mover.playSound("mob.endermen.portal");
    } catch {}
    ok(mover, `Teleported to §e${dest.name}`);
  });
}

export function tpAccept(player) {
  const r = live(player.id).at(-1);
  if (!r) return fail(player, "You have no pending teleport requests.");
  answer(player, r.fromId, "accept");
}

export function tpDeny(player) {
  const r = live(player.id).at(-1);
  if (!r) return fail(player, "You have no pending teleport requests.");
  answer(player, r.fromId, "deny");
}

// ---------- money ----------
/** /pay alone opens the pay menu (choose a player), /pay <player> opens the pay page */
export function openPay(player, target) {
  if (target && target.id !== player.id) return payForm(player, target);
  pickPlayer(player, "§8§l💸 Pay a Player", (pp, t) => payForm(pp, t));
}
export function pay(player, target, amount) {
  amount = Math.floor(amount);
  if (!target || target.id === player.id) return fail(player, "Choose another player.");
  if (!(amount > 0)) return fail(player, "Amount must be more than 0.");
  if (!pref(target, "pay")) return fail(player, `§e${target.name}§r doesn't accept payments right now.`);
  if (!takeMoney(player, amount)) return fail(player, `You don't have ${fmt(amount)}`);
  addMoney(target, amount);
  ok(player, `Sent ${fmt(amount)}§r to §e${target.name}`);
  ok(target, `You received ${fmt(amount)}§r from §e${player.name}`);
  try {
    target.playSound("random.levelup");
  } catch {}
  log("PAY", player.name, `paid $${amount} to ${target.name}`);
}

export function showMoney(player) {
  player.sendMessage(`§6Balance: ${fmt(getMoney(player))}`);
}

export function openBaltop(player) {
  const f = new ChestForm("§8§l💰 Top Balances");
  const medal = ["§6§l#1", "§f§l#2", "§c§l#3"];
  topBalances(INNER_SLOTS.length).forEach((e, i) => {
    f.set(INNER_SLOTS[i], {
      icon: headIcon(e.name),
      green: i < 3,
      amount: i + 1,
      name: `${medal[i] ?? `§e#${i + 1}`} §f${e.name}`,
      lore: [fmt(e.money)],
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: openMenu });
  f.set(49, balanceItem(player));
  f.border().show(player);
}

// ---------- player picker (for /pay and /tpa from the menu) ----------
function pickPlayer(player, title, onPick, back = openMenu) {
  const others = world.getAllPlayers().filter((p) => p.id !== player.id);
  const f = new ChestForm(title);
  others.slice(0, INNER_SLOTS.length).forEach((o, i) => {
    f.set(INNER_SLOTS[i], { icon: headIcon(o.name), name: `§e${o.name}`, lore: [`§7Money: ${fmt(getMoney(o))}`, "", "§eClick to select"], onClick: (p) => onPick(p, o) });
  });
  if (!others.length) f.set(22, { icon: ICON.close, name: "§cNo other players online" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.border().show(player);
}

/** pay page: quick amounts, your own amount, then a confirm button */
function payForm(player, target, amount = 0) {
  if (!target.isValid) return fail(player, "That player left.");
  const bal = getMoney(player);
  const f = new ChestForm(`§8§lPay » ${target.name}`);
  f.set(4, { icon: headIcon(target.name), name: `§f§l${target.name}`, lore: [pref(target, "pay") ? "§aAccepts payments" : "§cDoesn't accept payments"] });
  const quick = [100, 1000, 10000, 100000, 1000000];
  const cols = rowCols(quick.length + 2);
  quick.forEach((v, i) => {
    f.set(18 + cols[i], {
      icon: getIcon(v >= 100000 ? "minecraft:gold_block" : v >= 10000 ? "minecraft:gold_ingot" : "minecraft:gold_nugget") ?? UNKNOWN_ICON,
      green: amount === v,
      name: `§a${fmt(v)}`,
      lore: [bal >= v ? "§eClick to choose" : "§cYou don't have that much"],
      onClick: (p) => payForm(p, target, v),
    });
  });
  f.set(18 + cols[quick.length], {
    icon: "textures/items/name_tag",
    green: amount > 0 && !quick.includes(amount),
    name: "§e§lYour Own Amount",
    lore: [amount > 0 && !quick.includes(amount) ? `§fChosen: ${fmt(amount)}` : "§7Type any amount", "", "§eClick to type"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title(`Pay ${target.name}`).textField(`Your balance: ${fmt(getMoney(p))}\nAmount:`, "100"));
      const v = parseInt(String(res?.formValues?.[0] ?? "").replace(/[^0-9]/g, ""), 10);
      payForm(p, target, res && !res.canceled && v > 0 ? v : amount);
    },
  });
  f.set(18 + cols[quick.length + 1], {
    icon: getIcon("minecraft:emerald_block") ?? UNKNOWN_ICON,
    green: amount === bal && bal > 0,
    name: "§a§lAll Your Money",
    lore: [`§f${fmt(bal)}`, "", "§eClick to choose"],
    onClick: (p) => payForm(p, target, getMoney(p)),
  });
  f.set(40, {
    icon: amount > 0 ? "textures/smp/pane_lime" : "textures/smp/pane_gray",
    name: amount > 0 ? `§a§lSEND ${fmt(amount)}` : "§7§lChoose an amount",
    lore: amount > 0 ? [`§7To §f${target.name}`, `§7You keep: ${fmt(Math.max(0, bal - amount))}`, "", "§eClick to send"] : [],
    onClick: amount > 0 ? (p) => pay(p, target, amount) : undefined,
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openPay(p) });
  f.set(49, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

// ---------- main menu ----------
export function openMenu(player) {
  const f = new ChestForm("§8§l✦ SMP Menu ✦");
  const I = (id) => getIcon(id) ?? UNKNOWN_ICON;
  const cOff = crownOff(player);
  const ev = eventState();
  // one row per group, each row centered (like the shop)
  const rows = [
    // 💰 MONEY
    [
      { icon: I("minecraft:chest"), name: "§a§lShop", lore: ["Buy anything", "", "§e/shop"], onClick: openShop },
      { icon: I("minecraft:gold_ingot"), name: "§6§lSell", lore: ["Sell your items", "", "§e/sell"], onClick: (p) => openSell(p) },
      { icon: I("minecraft:bell"), name: "§6§lAuction House", lore: ["Buy and sell with players", "", "§e/ah"], onClick: (p) => openAH(p) },
      balanceItem(player),
      { icon: I("minecraft:hopper"), name: "§d§lAuto Sell", lore: ["Items you pick up are", "sold by themselves", "", "§e/autosell"], onClick: (p) => openAutoSell(p) },
      { icon: I("minecraft:emerald"), name: "§a§lPay a Player", lore: ["Send money", "", "§e/pay <player> <amount>"], onClick: (p) => openPay(p) },
      { icon: I("minecraft:gold_block"), name: "§e§lTop Balances", lore: ["The richest players", "", "§e/baltop"], onClick: openBaltop },
    ],
    // 🌍 TRAVEL
    [
      { icon: "textures/items/bed_red", name: "§b§lHomes", lore: ["Teleport to your homes", "", "§e/home"], onClick: (p) => openHomes(p) },
      { icon: I("minecraft:beacon"), name: "§d§l✦ Spawn", lore: ["Teleport to the server spawn", `§7${spawnText()}`, `§7Wait: §f${tpWaitSecs()}s §7(don't move)`, "", "§e/spawn"], onClick: goSpawn },
      { icon: I("minecraft:compass"), name: "§b§l✦ Warps", lore: ["Places of the server", "", "§e/warp"], onClick: (p) => openWarps(p, openMenu) },
      { icon: "textures/ui/wayst_waystone", name: "§a§l🗿 Waystones & RTP", lore: ["Random teleport: click the", "waystone at the spawn", "(pick how far you go)", "", "Buy waystones: §e/shop", "", "§eClick: go to the spawn"], onClick: goSpawn },
      { icon: I("minecraft:ender_pearl"), name: "§5§lTeleport Request", lore: ["Go to a player, or bring", "a player to you", "", "§e/tpa"], onClick: (p) => openTpa(p) },
      { icon: I("minecraft:recovery_compass"), name: "§e§lBack", lore: ["Go back to where you", "died or last teleported", "", "§e/back"], onClick: (p) => goBack(p) },
      { icon: I("minecraft:netherite_sword"), name: "§c§l⚔ Arena", lore: ["The arena at spawn: PvP only", "in its circle. You keep your", "items if you die there.", "", "§e/arena"], onClick: (p) => goArena(p) },
      { icon: "textures/items/banner_pattern", name: "§9§lClan", lore: ["Members, home, bank, chat", "", "§e/clan"], onClick: (p) => openClan(p) },
      {
        icon: I("minecraft:iron_sword"),
        name: "§e§l⚔ Events",
        lore: ["Death Fight and Sumo:", ev.phase === "lobby" || sumoState().phase === "lobby" ? "§aAn event is open — join!" : "§7No event right now", "", "§eClick to open"],
        onClick: (p) => openEventsMenu(p, openMenu, { state: eventState, join: joinEvent }),
      },
    ],
    // 🎁 REWARDS & TOOLS
    [
      { icon: I("minecraft:purple_shulker_box"), name: "§6§l✦ Crates", lore: ["Keys and prizes: money,", "gear, spins", "", "§e/crates"], onClick: (p) => openCrates(p, openMenu) },
      { icon: I("minecraft:target"), name: "§c§l🎯 Bounties", lore: ["Put money on a player's head", "or hunt the most wanted", "", "§e/bounty"], onClick: (p) => openBounty(p, openMenu) },
      { icon: I("minecraft:nether_star"), name: "§6§lDaily Reward", lore: ["Claim every day and keep", "your streak!", "", "§e/daily"], onClick: (p) => openDaily(p) },
      { icon: I("minecraft:ender_chest"), name: "§b§lKits", lore: ["Free item kits", "", "§e/kit"], onClick: (p) => openKits(p) },
      { icon: I("minecraft:anvil"), name: "§6§l★ Upgrade", lore: ["Up to 5 stars of extra speed", "for a maxed diamond / netherite", "pickaxe, axe, shovel or hoe", "(Efficiency VI to X)", "", "§e/upgrade"], onClick: (p) => openUpgrade(p) },
      { icon: I("minecraft:diamond_pickaxe"), name: "§d§lMining Tools", lore: ["Hammer 3x3, Timber, Vein Miner,", "Chest Sell, Smelter, Magnet", "", "§e/mining"], onClick: (p) => openTools(p) },
      { icon: "textures/items/potion_bottle_nightVision", name: "§9§lNight Vision", lore: ["See in the dark", "", "§e/nv"], onClick: (p) => openNv(p) },
      { icon: "textures/smp/crowns/wealth_icon", name: "§6§lCrowns", lore: ["Who holds each crown", "and what it gives", "", "§e/crowns"], onClick: (p) => openCrowns(p) },
    ],
    // ⚙ YOU
    [
      { icon: I("minecraft:comparator"), name: "§f§l⚙ Settings", lore: ["Teleport requests, block a", "player, payments, clan", "invites, messages...", "", "§e/settings"], onClick: (p) => openSettings(p) },
      { icon: "textures/smp/ranks/legend", name: "§6§l👑 Ranks", lore: ["Silver to Legend:", "cheaper buying, more", "money when you sell", "", "§e/ranks"], onClick: (p) => openRanks(p, openMenu) },
      { icon: I("minecraft:filled_map"), name: "§d§lDashboard", lore: ["Show / hide / move the", "side panel, leaderboards", "", "§e/dashboard"], onClick: (p) => openDashboard(p) },
      {
        icon: cOff ? "textures/smp/pane_red" : "textures/smp/crowns/owner_icon",
        name: `§6§l👑 Crown: ${cOff ? "§cOFF" : "§aON"}`,
        lore: cOff ? ["Your crown is in your bag", "and gives nothing.", "", "§eClick to wear it again"] : ["Take your crown off (it goes", "into your bag, no effects).", "", "§eClick to switch off"],
        onClick: (p) => {
          toggleCrown(p);
          openMenu(p);
        },
      },
      {
        icon: I("minecraft:writable_book"),
        name: "§f§lCommands",
        lore: ["All the commands of the", "server in the chat", "", "§eClick to see"],
        onClick: (p) => showCommands(p),
      },
    ],
  ];
  // plugin-style layout: a gray glass frame, one group per row (7 in each), your head on top
  //   row 1 💰 Shop  Sell  Auction  AutoSell  Pay  TopBalances  Ranks
  //   row 2 🌍 Homes  Spawn  Warps  RTP  TPA  Back  Clan
  //   row 3 🎁 Daily  Kits  Crates  Bounties  Arena  Events  Upgrade
  //   row 4 ⚙  Settings  Mining  NightVision  Crowns  Dashboard  Crown on/off  Commands
  const [money, travel, rewards, you] = rows;
  const byName = (list, key) => list.find((x) => x.name.includes(key));
  const place = (first, list) => list.forEach((it, i) => it && f.set(first + i, it));
  f.set(4, {
    icon: headIcon(player.name),
    name: `§f§l${player.name}`,
    lore: [`§7Money: ${fmt(getMoney(player))}`, "", "§7Everything of the server", "§7in one place."],
  });
  place(10, [byName(money, "Shop"), byName(money, "Sell"), byName(money, "Auction"), byName(money, "Auto Sell"), byName(money, "Pay"), byName(money, "Top Balances"), byName(you, "Ranks")]);
  place(19, [byName(travel, "Homes"), byName(travel, "Spawn"), byName(travel, "Warps"), byName(travel, "Random"), byName(travel, "Teleport Request"), byName(travel, "Back"), byName(travel, "Clan")]);
  place(28, [byName(rewards, "Daily"), byName(rewards, "Kits"), byName(rewards, "Crates"), byName(rewards, "Bounties"), byName(travel, "⚔ Arena"), byName(travel, "Events"), byName(rewards, "Upgrade")]);
  place(37, [byName(you, "Settings"), byName(rewards, "Mining"), byName(rewards, "Night Vision"), byName(rewards, "Crowns"), byName(you, "Dashboard"), you.find((x) => x.name.includes("Crown:")), byName(you, "Commands")]);
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

export function showCommands(p) {
  const lines = [
    "§6§l✦ Commands ✦",
    "§b§lMenus: §r§e/menu §7· §e/settings §7· §e/dashboard §7· §e/commands",
    "§a§lMoney: §r§e/shop §7· §e/sell §7(§e/sell all§7) · §e/ah §7· §e/autosell §7(§e/as§7) · §e/pay §7· §e/money §7(§e/bal§7) · §e/baltop",
    "§d§lTeleport: §r§e/spawn §7· §e/home §7/ §e/sethome §7/ §e/dhome §7· §e/warp §7· §e/back §7· §dRTP: the waystone at /spawn §7· §b/claim §7(land protection)",
    "§5§lTPA: §r§e/tpa §7(menu) · §e/tpa <player> §7· §e/tphere <player> §7· §e/tpaccept §7· §e/tpdeny",
    "§6§lRewards: §r§e/daily §7· §e/kit §7· §e/crates §7· §e/bounty §7· §e/crowns §7· §e/ranks",
    "§3§lTools: §r§e/mining §7· §e/upgrade §7· §e/nv §7· §e/healthbar §7· §e/outline",
    "§c§lClans: §r§e/clan §7· §e/cc <message> §7· §e/clanhome §7· §e/clantop",
    "§e§lFun: §r§e/arena §7· §e/event join §7· §e/sumo join",
    "§d§lWhisper: §r§e/whisper <player> <message> §7(§e/dm§7) · §e/r <message>",
    "§7§lHelp: §r§e/report <player> <reason>",
  ];
  if (isStaff(p)) lines.push("§4§lStaff: §r§e/opr §7· §e/sc §7· §e/reports §7· §e/whispers §7· §e/creativelog §7· §e/watch §7· §e/setwarp §7· §e/deletewarp §7· §e/crategive §7· §e/end §7· §e/endlock §7· §e/backset §7· §e/setspawn §7· §e/setrank §7· §e/eco");
  p.sendMessage(lines.join("\n"));
}

// clean up expired tpa requests
system.runInterval(() => {
  const now = Date.now();
  for (const [k, v] of requests) {
    const left = v.filter((r) => r.expires > now);
    if (left.length) requests.set(k, left);
    else requests.delete(k);
  }
  for (const [k, t] of lastAsk) if (now - t > TPA_WAIT) lastAsk.delete(k);
}, 200);
