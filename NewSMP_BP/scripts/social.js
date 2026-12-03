import { openEventsMenu, sumoState } from "./sumo.js";
import { openArenas } from "./arenas.js";
import { world, system } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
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
import { openTools } from "./tools.js";
import { openRtp } from "./rtp.js";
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

export function setHome(player, name = "home") {
  name = String(name).toLowerCase().slice(0, 16);
  const homes = getHomes(player);
  if (!homes[name] && Object.keys(homes).length >= maxHomes(player)) return fail(player, `You can only have ${maxHomes(player)} homes. Delete one in §e/homes§r or get a higher §e/ranks§r.`);
  homes[name] = here(player);
  saveHomes(player, homes);
  ok(player, `Home §e${name}§r set!`);
}

export function delHome(player, name) {
  const homes = getHomes(player);
  name = String(name).toLowerCase();
  if (!homes[name]) return fail(player, `Home §e${name}§r does not exist.`);
  delete homes[name];
  saveHomes(player, homes);
  ok(player, `Home §e${name}§r deleted.`);
}

export function goHome(player, name) {
  const homes = getHomes(player);
  if (name === undefined) {
    const names = Object.keys(homes);
    if (names.length === 1) name = names[0];
    else return openHomes(player);
  }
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
    lore: [`§7Homes: §f${names.length}§7 / §f${max}`, r ? `§7Your rank ${r.glyph} ${r.text}§r§7 gives §a${r.homes}` : "§7More homes with a §e/ranks", `§7Teleport wait: §f${tpWaitSecs()}s`, "",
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
      lore: names.length >= max && !homes.home ? ["§cAll home slots are used.", "§7Delete one first."] : ["§7Saves this spot as §e\"home\"", "§7(or §e/sethome <name>§7)", "", "§eClick to set"],
      onClick: (p) => {
        setHome(p, "home");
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
const requests = new Map(); // targetId -> { fromId, expires }
const tpaSeconds = () => setting("tpaSeconds");

export function sendTpa(player, target) {
  if (!target || target.id === player.id) return fail(player, "Choose another player.");
  if (!pref(target, "tpa")) return fail(player, `§e${target.name}§r doesn't accept teleport requests.`);
  if (isBlocked(target, player)) return fail(player, `§e${target.name}§r blocked your teleport requests.`);
  requests.set(target.id, { fromId: player.id, expires: Date.now() + tpaSeconds() * 1000 });
  ok(player, `Teleport request sent to §e${target.name}`);
  target.sendMessage(`§e${player.name}§r wants to teleport to you.\n§a/tpaccept §7or §c/tpdeny §7(${tpaSeconds()}s)`);
  target.playSound("random.orb");
}

function takeRequest(player) {
  const r = requests.get(player.id);
  requests.delete(player.id);
  if (!r || r.expires < Date.now()) return undefined;
  return world.getAllPlayers().find((p) => p.id === r.fromId);
}

export function tpAccept(player) {
  const from = takeRequest(player);
  if (!from) return fail(player, "You have no pending teleport requests.");
  if (blockedByCombat(from)) return fail(player, `§e${from.name}§r is in combat and can't teleport now.`);
  ok(player, `Accepted §e${from.name}§r's request.`);
  afterCountdown(from, `§e§l${player.name}`, () => {
    if (!player.isValid || !from.isValid || blockedByCombat(from)) return;
    rememberBack(from, "teleport");
    try {
      from.teleport(player.location, { dimension: player.dimension });
      from.playSound("mob.endermen.portal");
    } catch {}
    ok(from, `Teleported to §e${player.name}`);
  });
}

export function tpDeny(player) {
  const from = takeRequest(player);
  if (!from) return fail(player, "You have no pending teleport requests.");
  fail(from, `§e${player.name}§r denied your teleport request.`);
  ok(player, "Request denied.");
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
function pickPlayer(player, title, onPick) {
  const others = world.getAllPlayers().filter((p) => p.id !== player.id);
  const f = new ChestForm(title);
  others.slice(0, INNER_SLOTS.length).forEach((o, i) => {
    f.set(INNER_SLOTS[i], { icon: headIcon(o.name), name: `§e${o.name}`, lore: [`§7Money: ${fmt(getMoney(o))}`, "", "§eClick to select"], onClick: (p) => onPick(p, o) });
  });
  if (!others.length) f.set(22, { icon: ICON.close, name: "§cNo other players online" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: openMenu });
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
      { icon: I("minecraft:iron_sword"), name: "§c§l⚔ Arenas", lore: ["Jungle (money), Heart Sky", "(hearts), Chaos (random kits)", "", "§e/arena"], onClick: (p) => openArenas(p, openMenu) },
      { icon: I("minecraft:compass"), name: "§b§l✦ Warps", lore: ["Places of the server", "", "§e/warp"], onClick: (p) => openWarps(p, openMenu) },
      { icon: I("minecraft:grass_block"), name: "§a§lRandom Teleport", lore: ["A random safe place", "(surface or cave)", "", "§e/rtp"], onClick: (p) => openRtp(p) },
      { icon: I("minecraft:ender_pearl"), name: "§5§lTeleport Request", lore: ["Ask to teleport to a player", "", "§e/tpa <player>"], onClick: (p) => pickPlayer(p, "§lTeleport to...", sendTpa) },
      { icon: I("minecraft:recovery_compass"), name: "§e§lBack", lore: ["Go back to where you", "died or last teleported", "", "§e/back"], onClick: (p) => goBack(p) },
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
      { icon: I("minecraft:purple_shulker_box"), name: "§6§l✦ Crates", lore: ["Keys and prizes: money,", "gear, hearts, spins", "", "§e/crates"], onClick: (p) => openCrates(p, openMenu) },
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
  //   row 3 🎁 Daily  Kits  Crates  Bounties  Arenas  Events  Upgrade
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
  place(28, [byName(rewards, "Daily"), byName(rewards, "Kits"), byName(rewards, "Crates"), byName(rewards, "Bounties"), byName(travel, "Arenas"), byName(travel, "Events"), byName(rewards, "Upgrade")]);
  place(37, [byName(you, "Settings"), byName(rewards, "Mining"), byName(rewards, "Night Vision"), byName(rewards, "Crowns"), byName(you, "Dashboard"), you.find((x) => x.name.includes("Crown:")), byName(you, "Commands")]);
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

function showCommands(p) {
  p.sendMessage([
    "§6§l✦ Commands ✦",
    "§e/shop §7buy  §e/sell §7sell  §e/ah §7auction  §e/autosell §7(or /as)",
    "§e/home §7/§e sethome §7/§e homes  §e/spawn  §e/warp §7(<name>)  §e/rtp  §e/tpa <player>  §e/back",
    "§e/crates §7keys & prizes  §e/bounty §7put money on a head  §e/healthbar §7health bars",
    "§e/daily §7reward  §e/kit §7kits  §e/mining §7tools  §e/upgrade §7tool stars  §e/nv",
    "§e/clan  §e/cc <message> §7clan chat  §e/pay <player> <amount>  §e/baltop",
    "§e/crowns  §e/dashboard  §e/outline  §e/event join  §e/sumo join  §e/arena §7fights (§e/arena leave§7)",
  ].join("\n"));
}

// clean up expired tpa requests
system.runInterval(() => {
  const now = Date.now();
  for (const [k, v] of requests) if (v.expires < now) requests.delete(k);
}, 200);
