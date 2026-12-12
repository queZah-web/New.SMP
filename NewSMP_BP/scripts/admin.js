import { openSumoAdmin, sumoState } from "./sumo.js";
import { openBountyAdmin } from "./bounty.js";
import { openCrateAdmin } from "./crates.js";
import { openWarpAdmin, getWarps } from "./warps.js";
import { endOpen, setEndOpen } from "./endlock.js";
import { hbOn, openHealthBar } from "./hpbar.js";
import { openArenaAdmin } from "./arenas.js";
import { mobcapDefaults } from "./mobcap.js";
import { openLifestealAdmin } from "./lifesteal.js";
import { oneMaceOn, openMaceAdmin, openNethAdmin, nethLocked, lockText } from "./special.js";
import { openRouletteAdmin } from "./roulette.js";
import { openLagGuard, serverTps } from "./lagguard.js";
import { openPunish, openPunishFor } from "./punish.js";
import { openMonitor, unseen } from "./monitor.js";
import { openReports } from "./staffcmds.js";
import { ItemStack, world, system, EquipmentSlot } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, PAGE_SLOTS, showForced, itemName, GLASS } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { headIcon, ICON, fail, fmt, ok, getContainer, prettyName } from "./utils.js";
import { getMoney, setMoney } from "./economy.js";
import { catalogItem, shopCategories, invalidateShop } from "./shop.js";
import { getSettings, saveSettings, getPriceEdits, savePriceEdits } from "./settings.js";
import { openWhisperLog, openCreativeLog } from "./stafflogs.js";
import { getLogs, clearLogs, LOG_TYPES, LOG_MINS, logMin, log, timeAgo } from "./logs.js";
import { getOwners, getChests, removeChestAt, isContainer } from "./chests.js";
import { borderInfo, setBorder } from "./border.js";
import { ItemTypes } from "@minecraft/server";
import {
  generatorDefs, getGenEdits, saveGenEdits, registry as genRegistry, parseKey, removeGenerator,
  setStack, openGenerator, generatorConfig, ratePerHour, generatorInfo,
} from "./generators.js";
import { ahListings, adminRemoveListing, clearBotListings, slotFor } from "./auction.js";
import { restockNow } from "./holograms.js";
import { wfOn, wfMace, wfMult, WF_STEPS } from "./windfix.js";
import { openZones, getZones } from "./zones.js";
import { PALETTES, LINES, dashDefaults, gradient, redrawAll, applyDeathMessageRule } from "./dashboard.js";
import { xcfg, nvName } from "./extras.js";
import { wcfg, clearLagNow, resetClearLagTimer } from "./worldrules.js";
import { openClearItems, clKeep, CL_GROUPS } from "./clearitems.js";
import { openEnchantAdmin } from "./enchants.js";
import { openValuables } from "./valuables.js";
import { GROUP_NAME } from "./shoplayout.js";
import { openRewardsAdmin } from "./rewards.js";
import { openToolsAdmin } from "./tools.js";
import { openRtpAdmin } from "./rtp.js";
import { openClanAdmin } from "./clans.js";
import { ccfg } from "./combat.js";
import { RANKS, playerRank, setRank, takeRank, ownedRanks, setChatColorOk } from "./playerranks.js";
import { openSpawnAdmin, spawnText } from "./spawn.js";
import { isOp, isOwner, ownerInfo, transferOwner, rankDefaults, refreshTags } from "./ranks.js";
import { dcfg, dfDefaults, eventState, openLobby, closeLobby, adminAdd, adminAddAll, adminRemove, startEvent, endEvent, saveKitFromView } from "./events.js";
import { EFFECTS, TITLE_TEXT, crownCfg, crownKeys, saveCrown, holders, crownLore, giveAdminCrown, resetHolder, setHolder, adminTag } from "./crowns.js";

// ======================================================================
//  /opr — ADMIN PANEL (operators only; the command itself is op-only and
//  every screen checks again)
// ======================================================================
// Only players who opened /opr (an operator-only command) get an admin session.
const sessions = new Set();
world.afterEvents.playerLeave.subscribe(({ playerId }) => sessions.delete(playerId));
const isAdmin = (p) => isOp(p) || isOwner(p); // live check, every screen and every click

/** called by the /opr command (the game only lets operators run it) */
export function openAdminCommand(player) {
  sessions.add(player.id);
  adminTag(player); // admins may keep admin crowns
  log("ADMIN", player.name, "opened the admin panel");
  openAdmin(player);
}
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const back = (fn) => ({ icon: ICON.back, name: "§eBack", onClick: fn });
const close = () => ({ icon: ICON.close, name: "§cClose", close: true });
const DIM = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };

export function openAdmin(player) {
  if (!guard(player)) return;
  const f = new ChestForm("§4§lAdmin Panel");
  // v3.27: tidy layout — Monitoring on top (the most important), then
  // players / economy, then the server, then events and fun
  const sus = unseen(player, "sus");
  f.set(4, {
    icon: icon("minecraft:ender_eye"),
    green: sus > 0,
    amount: Math.max(1, Math.min(64, sus)),
    name: "§b§l👁 Monitoring",
    lore: [sus ? `§c⚠ ${sus} new suspicious` : "§aNothing suspicious", `§7Players online: §f${world.getAllPlayers().length}`, "",
      "§7Every deal by category, alerts,", "§7online players, deaths, logs,", "§7whispers, chests, inventories", "", "§eClick to open"],
    onClick: (p) => openMonitorHub(p),
  });
  // ---- row 1: players
  f.set(10, {
    icon: icon("minecraft:iron_sword"),
    name: "§4§l⚖ Punishments",
    lore: ["§7Ban, mute, kick, warn,", "§7freeze, reset money / stats /", "§7inventory / ender chest...", "", "§eClick to open"],
    onClick: (p) => openPunish(p, openAdmin),
  });
  f.set(11, {
    icon: "textures/smp/ranks/legend",
    name: "§6§l👑 Player Ranks",
    lore: ["§7Give or remove a rank:", ...RANKS.map((r) => `${r.glyph} ${r.text} §r§8(-${r.pct}%)`), "", "§eClick to choose a player"],
    onClick: (p) => pickOnline(p, "§8§lGive a rank to...", (a, t) => openGiveRank(a, t), openAdmin),
  });
  f.set(12, {
    icon: icon("minecraft:anvil"),
    name: "§d§lEdit",
    lore: ["Item prices, player money,", "spawners & farms, server", "settings", "", "§eClick to open"],
    onClick: (p) => openEdit(p),
  });
  f.set(13, {
    icon: "textures/smp/spawners/zombie",
    name: "§5§lSpawners & Farms",
    lore: ["Speed, storage, prices, drops,", "turn on/off, placed ones", "", "§eClick to open"],
    onClick: (p) => genAdmin(p, openAdmin),
  });
  f.set(14, {
    icon: icon("minecraft:redstone"),
    name: `§c§l⚙ Lag Guard §r§7(TPS ${serverTps()})`,
    lore: ["§7Server speed, the busiest", "§7chunks, stops lag machines,", "§7no piston sugar cane", "", "§eClick to open"],
    onClick: (p) => openLagGuard(p, openAdmin),
  });
  f.set(15, {
    icon: "textures/items/smp_heart",
    name: "§c§l❤ Lifesteal",
    lore: ["§7Hearts: lose on death,", "§7heart shop, prices,", "§7players' hearts", "", "§eClick to open"],
    onClick: (p) => openLifestealAdmin(p, openAdmin),
  });
  f.set(16, {
    icon: icon("minecraft:netherite_chestplate"),
    name: `§4§l⛔ Netherite Lock: ${nethLocked() ? "§c" + lockText() : "§7OFF"}`,
    lore: ["§7No netherite armor for the", "§7first 3 or 7 days: no buying,", "§7no smithing, no wearing.", "", "§eClick to open"],
    onClick: (p) => openNethAdmin(p, openAdmin),
  });
  // ---- row 2: the world
  f.set(19, {
    icon: icon("minecraft:beacon"),
    name: "§d§l✦ Spawn",
    lore: [`§7Spawn: ${spawnText()}`, "", "§7Set it where you stand,", "§7go there, wait time,", "§7new players at spawn", "", "§eClick to open"],
    onClick: (p) => openSpawnAdmin(p, openAdmin),
  });
  f.set(20, {
    icon: icon("minecraft:compass"),
    name: "§b§l✦ Warps",
    lore: [`§7Warps: §f${getWarps().length}`, "§7Add a warp where you stand,", "§7move, rename, hide, delete", "", "§eClick to open"],
    onClick: (p) => openWarpAdmin(p, openAdmin),
  });
  const b = borderInfo();
  f.set(21, {
    icon: icon("minecraft:barrier"),
    name: "§c§lWorld Border",
    lore: [b.on ? `§aON§7: ${fmt(b.radius).replace("$", "")}§7 blocks each side` : "§cOFF", "", "§eClick to set up"],
    onClick: (p) => openBorder(p),
  });
  const eo = endOpen();
  f.set(22, {
    icon: icon(eo ? "minecraft:ender_eye" : "minecraft:end_portal_frame"),
    green: eo,
    name: `§5§l✦ The End: ${eo ? "§aOPEN" : "§c🔒 CLOSED"}`,
    lore: eo ? ["§7Players can go to the End.", "", "§eClick to CLOSE it", "§7(players inside go to spawn)"] : ["§7Nobody can get in: no eyes", "§7in the portal, everybody", "§7inside is sent to the spawn.", "", "§eClick to OPEN it for everybody"],
    onClick: (p) => {
      setEndOpen(p, !endOpen());
      openAdmin(p);
    },
  });
  f.set(23, {
    icon: hbOn() ? "textures/items/smp_heart" : "textures/smp/pane_red",
    green: hbOn(),
    name: `§c§l❤ Health Bars: ${hbOn() ? "§aON" : "§cOFF"}`,
    lore: ["§7Over everybody (players", "§7and mobs): on / off,", "§7the look, the distance", "", "§eClick to open"],
    onClick: (p) => openHealthBar(p, openAdmin),
  });
  f.set(24, {
    icon: icon("minecraft:purple_shulker_box"),
    name: "§6§l✦ Crates",
    lore: ["§7Build the crate plaza,", "§7key prices, prizes,", "§7give keys", "", "§eClick to open"],
    onClick: (p) => openCrateAdmin(p, openAdmin),
  });
  f.set(25, {
    icon: icon("minecraft:clock"),
    name: "§d§l🎰 Roulettes",
    lore: ["§7Tools and armor lucky wheels:", "§7place them at spawn, prizes,", "§7spins per player, give spins", "", "§eClick to open"],
    onClick: (p) => openRouletteAdmin(p, openAdmin),
  });
  // ---- row 3: fights and events
  f.set(29, {
    icon: "textures/items/diamond_sword",
    name: "§c§l⚔ Events",
    lore: [`Death Fight: §f${eventState().phase}`, "", "§eClick to open"],
    onClick: (p) => openEvents(p),
  });
  f.set(31, {
    icon: icon("minecraft:iron_sword"),
    name: "§c§l⚔ Arenas",
    lore: ["§7Jungle (money), Heart Sky", "§7(hearts), Chaos (random kits):", "§7build, open / close, prices", "", "§eClick to open"],
    onClick: (p) => openArenaAdmin(p, openAdmin),
  });
  f.set(30, {
    icon: icon("minecraft:shield"),
    name: "§b§l🛡 Protected Zones",
    lore: [`§7Zones: §f${getZones().length}`, "§7Pick point 1 + point 2: no", "§7breaking, no placing, no PvP,", "§7build height, auto clear...", "", "§eClick to open"],
    onClick: (p) => openZones(p, openAdmin),
  });
  f.set(33, {
    icon: icon("minecraft:target"),
    name: "§c§l🎯 Bounties",
    lore: ["§7On / off, lowest bounty,", "§7tax, remove a bounty", "", "§eClick to open"],
    onClick: (p) => openBountyAdmin(p, openAdmin),
  });
  f.set(49, close());
  f.border().show(player);
}

/** /opr → Monitoring, with the other staff pages linked in */
function openMonitorHub(admin) {
  if (!guard(admin)) return;
  const hub = (p) => openMonitorHub(p);
  openMonitor(admin, {
    back: openAdmin,
    logs: (p) => openLogs(p, 0, {}),
    valuables: (p) => openValuables(p, hub),
    whispers: (p) => openWhisperLog(p, 0, hub),
    creative: (p) => openCreativeLog(p, 0, hub),
    inventory: (p) => pickOnline(p, "§8§lChoose a player", (a, t) => playerChoice(a, t), hub),
    inventoryOf: (p, t) => playerChoice(p, t),
    chests: (p) => pickOwner(p),
    reports: (p) => openReports(p),
    punish: (p) => openPunish(p, hub),
    punishFor: (p, name, id) => openPunishFor(p, name, id),
  });
}

// ---------------------------------------------------------------- player ranks
const RANK_SLOTS = [11, 13, 15, 20, 22, 24, 29, 31, 33];
function openGiveRank(admin, target) {
  if (!guard(admin)) return;
  if (!target?.isValid) return fail(admin, "That player left.");
  const owned = new Set(ownedRanks(target).map((r) => r.id));
  const shown = playerRank(target);
  const f = new ChestForm(`§8§lRanks » ${target.name}`);
  f.set(4, { icon: headIcon(target.name), name: `§f§l${target.name}`, lore: [`§7Owns: ${owned.size ? RANKS.filter((r) => owned.has(r.id)).map((r) => r.text).join("§r§7, ") : "§8none"}`, `§7Shown: ${shown ? shown.text : "§8none"}`, "", "§7A player can own several ranks:", "§7the best one gives the perks,", "§7they choose which one is shown", "§7in /settings."] });
  RANKS.forEach((r, i) => {
    const has = owned.has(r.id);
    f.set(RANK_SLOTS[i], {
      icon: r.icon,
      name: `${r.glyph} ${r.text}`,
      lore: [`§a-${r.pct}% §7buy · §a+${r.pct}% §7sell`, `§a${r.homes} §7homes`, "", has ? "§a✔ Owns it §7— §cclick to take away" : "§eClick to give"],
      green: has,
      onClick: (p) => {
        if (!guard(p)) return;
        if (target.isValid) has ? takeRank(p, target, r.id) : setRank(p, target, r.id);
        openGiveRank(p, target);
      },
    });
  });
  // chat colours without a rank (for one player)
  const ccOk = target.getDynamicProperty("smp:chatcolor_ok") === true;
  f.set(42, {
    icon: getIcon("minecraft:magenta_dye") ?? UNKNOWN_ICON,
    green: ccOk,
    name: `§d§lChat Colors: ${ccOk ? "§aOPEN" : owned.size ? "§7(has a rank)" : "§cLOCKED"}`,
    lore: ["§7Chat colours are for ranks.", "§7Open them for this player", "§7even without a rank:", "", ccOk ? "§cClick to lock" : "§eClick to open"],
    onClick: (p) => {
      if (!guard(p)) return;
      if (target.isValid) {
        setChatColorOk(target, !ccOk);
        log("ADMIN", p.name, `chat colours ${!ccOk ? "opened" : "locked"} for ${target.name}`);
      }
      openGiveRank(p, target);
    },
  });
  if (owned.size) {
    f.set(40, {
      icon: "textures/smp/pane_red",
      name: "§c§lTake All Ranks",
      lore: ["§7Removes every rank", "", "§eClick to remove"],
      onClick: (p) => {
        if (!guard(p)) return;
        if (target.isValid) setRank(p, target, null);
        openGiveRank(p, target);
      },
    });
  }
  f.set(45, back((p) => pickOnline(p, "§8§lGive a rank to...", (a, t) => openGiveRank(a, t), openAdmin)));
  f.set(49, close());
  f.show(admin);
}

// ---------------------------------------------------------------- events
function openEvents(admin) {
  if (!guard(admin)) return;
  const f = new ChestForm("§8§l⚔ Events");
  const s = eventState();
  f.set(24, {
    icon: icon("minecraft:stick"),
    name: "§b§l🥋 Sumo",
    lore: ["Push them off the ring:", "1v1, 2v2 or 3v3 tournament", `Now: §f${sumoState().phase}${sumoState().players.size ? ` (${sumoState().players.size} players)` : ""}`, "", "§eClick to manage"],
    onClick: (p) => openSumoAdmin(p, openEvents),
  });
  f.set(20, {
    icon: "textures/items/diamond_sword",
    name: "§c§l⚔ Death Fight",
    lore: ["Last one standing wins", `Now: §f${s.phase}${s.players.size ? ` (${s.players.size} players)` : ""}`, "", "§eClick to manage"],
    onClick: (p) => openDeathFight(p),
  });
  f.set(45, back(openAdmin));
  f.set(49, close());
  f.border().show(admin);
}

function openDeathFight(admin) {
  if (!guard(admin)) return;
  const c = dcfg(), s = eventState();
  const a = c.dfArena;
  const running = s.phase === "countdown" || s.phase === "running";
  const f = new ChestForm(`§8§l⚔ Death Fight §r§8(${s.phase})`);
  const reopen = (p) => openDeathFight(p);
  f.set(4, {
    icon: "textures/items/diamond_sword",
    name: "§c§l⚔ Death Fight",
    lore: [
      `Arena: §f${a ? `${a.size}x${a.size} at ${Math.floor(a.x)} ${a.y} ${Math.floor(a.z)}` : "§cnot set"}`,
      `Kit: ${c.dfKit ? `§a${c.dfKitInfo?.items ?? "?"} stacks` : "§cnot set"}`,
      `Countdown: §f${c.dfCountdown}s §7· Time: §f${c.dfMinutes} min`,
      `Winner: ${fmt(c.dfWinPrize)} §7· Others: ${fmt(c.dfJoinPrize)}`,
      `Players: §f${s.players.size}/${c.dfMaxPlayers}`,
    ],
  });
  // ---- setup row
  f.set(10, {
    icon: icon("minecraft:grass_block"),
    name: "§a§lSet Arena Here",
    lore: ["Center = where you stand", "Floor = your feet (players can't", `go more than ${c.dfDepth} blocks below it)`, "", running ? "§cNot while running" : "§eClick to set"],
    onClick: (p) => {
      if (running) return reopen(p);
      const l = p.location;
      saveSettings({ ...getSettings(), dfArena: { x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5, dim: p.dimension.id, size: c.dfSize } });
      ok(p, `Arena set: §e${c.dfSize}x${c.dfSize}§r around you.`);
      log("ADMIN", p.name, `Death Fight arena set at ${Math.floor(l.x)} ${Math.floor(l.y)} ${Math.floor(l.z)}`);
      reopen(p);
    },
  });
  f.set(11, {
    icon: icon("minecraft:shulker_box") ?? "textures/blocks/shulker_top_undyed",
    name: "§d§lSave Kit",
    lore: ["Put the kit items in a shulker", "box, place it, LOOK at it", "and click. Every player gets", "an exact copy under them.", "", "§eClick to save"],
    onClick: (p) => {
      const err = saveKitFromView(p);
      if (err) fail(p, err);
      else {
        ok(p, "Kit saved! §7(every player gets this shulker box)");
        log("ADMIN", p.name, "saved Death Fight kit");
      }
      reopen(p);
    },
  });
  f.set(12, {
    icon: icon("minecraft:comparator"),
    name: "§b§lSettings",
    lore: ["Arena size, countdown, time,", "prizes, spacing, max players", "", "§eClick to edit"],
    onClick: async (p) => {
      const SIZES = [25, 50, 75, 100, 150, 200];
      const res = await showForced(p, new ModalFormData().title("Death Fight")
        .dropdown("Arena size", SIZES.map((n) => `${n} x ${n}`), { defaultValueIndex: Math.max(0, SIZES.indexOf(c.dfSize)) })
        .slider("Countdown before the fight (seconds)", 5, 120, { valueStep: 5, defaultValue: c.dfCountdown })
        .slider("Time limit (minutes)", 1, 60, { valueStep: 1, defaultValue: c.dfMinutes })
        .textField("Prize for everyone except the winner", "40000", { defaultValue: String(c.dfJoinPrize) })
        .textField("Prize for the winner", "150000", { defaultValue: String(c.dfWinPrize) })
        .slider("Blocks between players at start", 7, 20, { valueStep: 1, defaultValue: c.dfSpacing })
        .slider("Max players", 2, 50, { valueStep: 1, defaultValue: c.dfMaxPlayers }));
      if (res && !res.canceled) {
        const [si, cd, mins, jp, wp, sp, mx] = res.formValues;
        const j = Math.floor(Number(jp)), w = Math.floor(Number(wp));
        if (!(j >= 0) || !(w >= 0)) fail(p, "Enter valid prizes.");
        else {
          const size = SIZES[si];
          const arena = c.dfArena ? { ...c.dfArena, size } : null;
          saveSettings({ ...getSettings(), dfSize: size, dfArena: arena, dfCountdown: Number(cd), dfMinutes: Number(mins),
            dfJoinPrize: j, dfWinPrize: w, dfSpacing: Number(sp), dfMaxPlayers: Number(mx) });
          ok(p, "Death Fight settings saved.");
          log("ADMIN", p.name, `Death Fight: ${size}x${size}, ${cd}s, ${mins}min, prizes ${j}/${w}`);
        }
      }
      reopen(p);
    },
  });
  f.set(14, {
    icon: c.dfBorderVisible ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: c.dfBorderVisible ? "§a§lBorder visible: ON" : "§c§lBorder visible: OFF",
    lore: ["Show the arena wall to everyone", "(works while the fight is running;", "the wall always blocks players)", "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), dfBorderVisible: !c.dfBorderVisible });
      reopen(p);
    },
  });
  // ---- players row
  f.set(28, s.phase === "lobby" ? {
    icon: "textures/smp/pane_red",
    name: "§c§lClose Joining",
    lore: ["Cancel the lobby"],
    onClick: (p) => { closeLobby(); reopen(p); },
  } : {
    icon: "textures/smp/pane_lime",
    name: "§a§lOpen Joining",
    lore: ["Announces the event — players", "type §e/event join", "", running ? "§cA fight is running" : "§eClick to open"],
    onClick: (p) => { const e = openLobby(p); if (e) fail(p, e); reopen(p); },
  });
  f.set(29, {
    icon: "textures/items/name_tag",
    name: "§b§lAdd Players",
    lore: ["Add online players yourself", "(they keep their items: they come", "back after the fight)"],
    onClick: (p) => pickOnline(p, "§8§lAdd to Death Fight", (q, t) => {
      const e = adminAdd(t);
      if (e) fail(q, e);
      else ok(q, `Added §e${t.name}`);
      openDeathFight(q);
    }, reopen),
  });
  f.set(31, {
    icon: icon("minecraft:totem_of_undying") ?? "textures/items/name_tag",
    name: "§d§lAdd Everyone",
    lore: ["Every online player joins", `(up to ${c.dfMaxPlayers}, the most players)`, "", running ? "§cA fight is running" : "§eClick to add"],
    onClick: (p) => {
      if (running) return reopen(p);
      const n = adminAddAll();
      if (n) ok(p, `Added §e${n}§r players to Death Fight`);
      else fail(p, "Nobody new could be added.");
      if (n) world.sendMessage(`§c⚔ §7${n} players were added to §c§lDeath Fight§r§7 by an admin.`);
      log("ADMIN", p.name, `added ${n} players to Death Fight`);
      reopen(p);
    },
  });
  f.set(38, {
    icon: icon("minecraft:iron_sword") ?? "textures/items/name_tag",
    name: "§d§lAdd Everyone (no admins)",
    lore: ["Every online player joins,", "except the owner and admins (OP)", "", running ? "§cA fight is running" : "§eClick to add"],
    onClick: (p) => {
      if (running) return reopen(p);
      const n = adminAddAll(true);
      if (n) ok(p, `Added §e${n}§r players to Death Fight`);
      else fail(p, "Nobody new could be added.");
      if (n) world.sendMessage(`§c⚔ §7${n} players were added to §c§lDeath Fight§r§7 by an admin.`);
      log("ADMIN", p.name, `added ${n} players (no admins) to Death Fight`);
      reopen(p);
    },
  });
  f.set(16, {
    icon: c.dfNoHeartLoss ? "textures/items/smp_heart" : "textures/smp/pane_red",
    green: c.dfNoHeartLoss,
    name: c.dfNoHeartLoss ? "§a§lNo Heart Loss: ON" : "§c§lNo Heart Loss: OFF",
    lore: c.dfNoHeartLoss
      ? ["Dying in Death Fight takes", "no heart and drops no heart"]
      : ["Dying in Death Fight takes a", "heart and drops it (normal)"],
    onClick: (p) => {
      if (running) return fail(p, "Not while running"), reopen(p);
      saveSettings({ ...getSettings(), dfNoHeartLoss: !dcfg().dfNoHeartLoss });
      reopen(p);
    },
  });
  f.set(30, {
    icon: icon("minecraft:player_head") ?? "textures/items/name_tag",
    name: `§e§lPlayers (${s.players.size})`,
    lore: [...[...s.players.values()].slice(0, 12).map((r) => `${r.alive ? "§a" : "§8"}${r.name}${s.phase === "running" ? ` §7(${r.kills} kills)` : ""}`), "", "§eClick to remove someone"],
    onClick: (p) => {
      const ff = new ChestForm("§8§lRemove a player");
      [...s.players.entries()].slice(0, 45).forEach(([id, r], i) => ff.set(i, {
        icon: headIcon(r.name), name: `${r.alive ? "§a" : "§8"}${r.name}`, lore: ["§cClick to remove"],
        onClick: (q) => { adminRemove(id); openDeathFight(q); },
      }));
      ff.set(45, back(reopen));
      ff.bottomBar().show(p);
    },
  });
  f.set(32, {
    icon: "textures/smp/pane_lime",
    name: "§a§l▶ START",
    lore: [`${s.players.size} players`, "Spreads everyone out with a", "kit shulker under their feet", "", "§eClick to start"],
    onClick: (p) => {
      const e = startEvent();
      if (e) fail(p, e);
      else ok(p, "Death Fight started!");
      reopen(p);
    },
  });
  f.set(34, {
    icon: "textures/smp/pane_red",
    name: "§c§l■ STOP",
    lore: [running ? "End the fight now" : "§7Nothing running"],
    onClick: (p) => {
      if (!running) return reopen(p);
      const ff = new ChestForm("§8§lStop Death Fight?");
      ff.set(20, { icon: "textures/smp/pane_lime", name: "§a§lStop & give prizes", lore: ["Alive player with most kills wins"], onClick: (q) => { endEvent("stopped by an admin", true); openDeathFight(q); } });
      ff.set(24, { icon: "textures/smp/pane_red", name: "§c§lCancel (no prizes)", onClick: (q) => { endEvent("cancelled by an admin", false); openDeathFight(q); } });
      ff.set(40, back(reopen));
      ff.border().show(p);
    },
  });
  f.set(45, back(openEvents));
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- world border
const SIZES = [1000, 2500, 5000, 10000, 15000, 20000];

//  Row 1: status    Row 2: sizes    Row 3: custom / center
function openBorder(admin) {
  if (!guard(admin)) return;
  const b = borderInfo();
  const n = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const f = new ChestForm("§8§lWorld Border");
  f.set(4, {
    icon: b.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: b.on ? "§a§lBORDER: ON" : "§c§lBORDER: OFF",
    lore: [
      `Size: §f${n(b.radius)}§7 blocks each side`,
      `Total: §f${n(b.radius * 2)} x ${n(b.radius * 2)}`,
      `Center: §f${b.cx}, ${b.cz}`,
      `Nether: §f${n(Math.floor(b.radius / 8))}§7 (÷8 like Minecraft)`,
      "",
      b.on ? "§eClick to turn OFF" : "§eClick to turn ON",
    ],
    onClick: (p) => {
      setBorder({ borderOn: !b.on });
      ok(p, `World border is now ${!b.on ? "§aON" : "§cOFF"}`);
      log("ADMIN", p.name, `world border ${!b.on ? "ON" : "OFF"} (${b.radius} blocks)`);
      openBorder(p);
    },
  });
  SIZES.forEach((size, i) => {
    const cur = b.radius === size;
    f.set(19 + i + (i >= 3 ? 1 : 0), {
      icon: icon(cur ? "minecraft:lime_concrete" : "minecraft:white_concrete"),
      name: `${cur ? "§a✔ " : "§f"}${n(size)} blocks`,
      lore: [`${n(size * 2)} x ${n(size * 2)} world`, `From ${-size} to ${size}`, "", cur ? "§aCurrent size" : "§eClick to use"],
      onClick: (p) => {
        setBorder({ borderRadius: size, borderOn: true });
        ok(p, `World border set to §e${n(size)}§r blocks each side`);
        log("ADMIN", p.name, `world border set to ${size} blocks`);
        openBorder(p);
      },
    });
  });
  f.set(22, { icon: GLASS, name: "" });
  f.set(30, {
    icon: icon("minecraft:name_tag") ?? "textures/items/name_tag",
    name: "§e§lCustom Size",
    lore: ["Type any size", "", "§eClick to enter"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("World Border Size")
        .textField("Blocks from the center to each side (100 - 1000000):", "10000", { defaultValue: String(b.radius) }));
      const v = Math.floor(Number(res?.formValues?.[0]));
      if (res && !res.canceled) {
        if (v >= 100 && v <= 1000000) {
          setBorder({ borderRadius: v, borderOn: true });
          ok(p, `World border set to §e${n(v)}§r blocks each side`);
          log("ADMIN", p.name, `world border set to ${v} blocks`);
        } else fail(p, "Enter a number between 100 and 1000000.");
      }
      openBorder(p);
    },
  });
  f.set(32, {
    icon: icon("minecraft:compass") ?? "textures/items/compass_item",
    name: "§b§lCenter",
    lore: [`Now: §f${b.cx}, ${b.cz}`, "", "§eClick: reset to 0, 0", "§7(or use the button on the right", "§7to center it where you stand)"],
    onClick: (p) => {
      setBorder({ borderX: 0, borderZ: 0 });
      ok(p, "Border center set to §e0, 0");
      log("ADMIN", p.name, "world border center set to 0 0");
      openBorder(p);
    },
  });
  f.set(33, {
    icon: "textures/items/ender_pearl",
    name: "§b§lCenter Here",
    lore: ["Use your current position", "as the border center", "", "§eClick to set"],
    onClick: (p) => {
      const x = Math.floor(p.location.x), z = Math.floor(p.location.z);
      setBorder({ borderX: x, borderZ: z });
      ok(p, `Border center set to §e${x}, ${z}`);
      log("ADMIN", p.name, `world border center set to ${x} ${z}`);
      openBorder(p);
    },
  });
  f.set(45, back(openAdmin));
  f.set(49, close());
  f.border().show(admin);
}

// ---------------------------------------------------------------- helpers
function guard(player) {
  if (!isAdmin(player)) {
    fail(player, "Operators only.");
    return false;
  }
  return true;
}

function pickOnline(admin, title, onPick, goBack) {
  if (!guard(admin)) return;
  const f = new ChestForm(title);
  world.getAllPlayers().slice(0, 45).forEach((t, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: headIcon(t.name),
      name: `§e${t.name}`,
      lore: [`Balance: ${fmt(getMoney(t))}`, `${DIM[t.dimension.id] ?? t.dimension.id}`, `${Math.floor(t.location.x)} ${Math.floor(t.location.y)} ${Math.floor(t.location.z)}`, "", "§eClick to select"],
      onClick: (p) => onPick(p, t),
    });
  });
  f.set(45, back(goBack));
  f.set(53, close());
  f.bottomBar().show(admin);
}

/** show an item with enchantments, durability and lore */
function describe(it, extra = []) {
  const lore = [];
  try {
    for (const e of it.getComponent("minecraft:enchantable")?.getEnchantments() ?? [])
      lore.push(`§b${prettyName(e.type.id)} ${e.level}`);
  } catch {}
  try {
    const d = it.getComponent("minecraft:durability");
    if (d) lore.push(`Durability: §f${d.maxDurability - d.damage}/${d.maxDurability}`);
  } catch {}
  try {
    for (const l of it.getLore()) lore.push(`§5§o${l}`);
  } catch {}
  lore.push(...contentLore(it));
  lore.push(`§8${it.typeId}`);
  return { icon: getIcon(it.typeId) ?? UNKNOWN_ICON, amount: it.amount, name: itemName(it), lore: lore.concat(extra) };
}

/** take / delete an item from someone else's inventory or a chest */
function itemActions(admin, label, getItem, setItem, goBack, move) {
  if (!guard(admin)) return;
  const it = getItem();
  if (!it) return goBack(admin);
  const f = new ChestForm("§8§lItem");
  f.set(13, describe(it, ["", `§7From: §f${label}`]));
  if (storageOf(it)) {
    f.set(31, {
      icon: icon("minecraft:chest"),
      name: "§d§lView Contents",
      lore: ["See the items inside", "this shulker box", "", "§eClick to open"],
      onClick: (p) => viewContents(p, label, getItem, setItem, () => itemActions(p, label, getItem, setItem, goBack, move)),
    });
  }
  f.set(29, {
    icon: icon("minecraft:hopper"),
    name: "§a§lTake",
    lore: ["Move this item to", "your inventory"],
    onClick: (p) => {
      const cur = getItem();
      if (!cur) return goBack(p);
      const c = getContainer(p);
      if (!c || c.emptySlotsCount < 1) {
        fail(p, "Your inventory is full.");
        return goBack(p);
      }
      let moved = false;
      if (move && typeof c.transferItem === "function") {
        // the real item is moved (shulker contents stay inside)
        try {
          if (move(c)) fail(p, "Your inventory is full.");
          moved = true;
        } catch {}
      }
      if (!moved) {
        c.addItem(cur);
        setItem(undefined);
      }
      ok(p, `Took §e${cur.amount}x ${itemName(cur)}§r from ${label}`);
      log("ADMIN", p.name, `took ${cur.amount}x ${cur.typeId.replace("minecraft:", "")} from ${label}`);
      goBack(p);
    },
  });
  f.set(33, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lDelete",
    lore: ["Remove this item forever"],
    onClick: (p) => {
      const cur = getItem();
      if (!cur) return goBack(p);
      setItem(undefined);
      ok(p, `Deleted §e${cur.amount}x ${itemName(cur)}§r from ${label}`);
      log("ADMIN", p.name, `deleted ${cur.amount}x ${cur.typeId.replace("minecraft:", "")} from ${label}`);
      goBack(p);
    },
  });
  f.set(45, back(goBack));
  f.set(53, close());
  f.border().show(admin);
}

// ---------------------------------------------------------------- shulker box contents
/** container of a shulker box (or other storage) item, if the game exposes it */
function storageOf(item) {
  try {
    const c = item?.getComponent("minecraft:inventory")?.container;
    return c && c.size > 0 ? c : undefined;
  } catch {
    return undefined;
  }
}

function contentLore(item) {
  const c = storageOf(item);
  if (!c) return [];
  let n = 0;
  for (let i = 0; i < c.size; i++) if (c.getItem(i)) n++;
  return [`§dContains ${n} stacks §7(click to view)`];
}

//  Rows 1-3: the 27 slots of the shulker box
function viewContents(admin, label, getShulker, setShulker, goBack) {
  if (!guard(admin)) return;
  const sh = getShulker();
  const c = storageOf(sh);
  const name = sh ? itemName(sh) : "Shulker Box";
  const reopen = (p) => viewContents(p, label, getShulker, setShulker, goBack);
  const f = new ChestForm(`§8§l${name}`);
  for (let i = 0; i < 9; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(4, sh ? describe(sh, ["", `§7In: §f${label}`]) : { icon: UNKNOWN_ICON, name: "§cGone" });
  if (!c) {
    f.set(22, { icon: UNKNOWN_ICON, name: "§cCan't read this item's contents" });
  } else {
    for (let i = 0; i < Math.min(c.size, 27); i++) {
      const it = c.getItem(i);
      if (!it) continue;
      // read/write one slot inside the shulker, then save the shulker back where it was
      const get = () => storageOf(getShulker())?.getItem(i);
      const set = (v) => {
        const s = getShulker();
        const sc = storageOf(s);
        if (!sc) return;
        sc.setItem(i, v);
        setShulker(s);
      };
      f.set(9 + i, { ...describe(it, ["", "§eClick to take / delete"]), onClick: (p) => itemActions(p, `${name} in ${label}`, get, set, reopen) });
    }
  }
  for (let i = 36; i < 45; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(45, back(goBack));
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- inventory & ender chest
function playerChoice(admin, target) {
  if (!guard(admin)) return;
  const f = new ChestForm(`§8§l${target.name}`);
  f.set(4, { icon: headIcon(target.name), name: `§e${target.name}`, lore: [`Balance: ${fmt(getMoney(target))}`] });
  f.set(21, {
    icon: icon("minecraft:chest"),
    name: "§a§lInventory",
    lore: ["Armor, offhand, inventory", "and hotbar", "", "§eClick to open"],
    onClick: (p) => viewInventory(p, target),
  });
  f.set(23, {
    icon: icon("minecraft:ender_chest"),
    name: "§5§lEnder Chest",
    lore: ["Everything in their", "ender chest", "", "§eClick to open"],
    onClick: (p) => viewEnder(p, target),
  });
  f.set(45, back(openAdmin));
  f.set(53, close());
  f.border().show(admin);
}

const ARMOR = [
  ["Head", "Helmet"],
  ["Chest", "Chestplate"],
  ["Legs", "Leggings"],
  ["Feet", "Boots"],
];

// v3.22: ONE CLICK = the item is yours (or ASK mode: take / delete / look inside),
// and "Take Everything". Logged as ADMIN.
const invMode = new Map(); // adminId -> "take" | "ask"
const modeOf = (p) => invMode.get(p.id) ?? "take";
/** move one item from the player to the admin (true = done).
 *  v3.36: `move` (a slot of a container): the item ITSELF is moved with transferItem, never
 *  copied — a shulker box keeps everything inside it (a copy could come out empty). */
function grab(admin, label, it, set, move) {
  const c = getContainer(admin);
  if (!it) return false;
  if (!c || c.emptySlotsCount < 1) return fail(admin, "Your inventory is full."), false;
  let left;
  let moved = false;
  if (move && typeof c.transferItem === "function") {
    try {
      left = move(c);
      moved = true;
    } catch {}
  }
  if (!moved) {
    left = c.addItem(it);
    set(left ?? undefined); // what did not fit stays with the player
  }
  const n = it.amount - (left?.amount ?? 0);
  if (n > 0) log("ADMIN", admin.name, `took ${n}x ${it.typeId.replace("minecraft:", "")} from ${label}`);
  if (left) return fail(admin, "Your inventory is full."), false;
  return true;
}
function slotClick(label, getItem, setItem, reopen, move) {
  return (p) => {
    if (modeOf(p) === "ask") return itemActions(p, label, getItem, setItem, reopen, move);
    const it = getItem();
    if (grab(p, label, it, setItem, move)) ok(p, `Took §e${it.amount}x ${itemName(it)}`);
    reopen(p);
  };
}
function modeButton(f, slot, reopen) {
  return (admin) => {
    const take = modeOf(admin) === "take";
    f.set(slot, {
      icon: take ? icon("minecraft:hopper") : icon("minecraft:spyglass"),
      name: take ? "§a§lClick = TAKE" : "§e§lClick = ASK",
      lore: take ? ["§7One click moves the item", "§7to your inventory.", "", "§eClick: ASK mode", "§8(take / delete / look inside)"] : ["§7A click asks: take, delete", "§7or look inside a shulker.", "", "§eClick: TAKE mode"],
      onClick: (p) => (invMode.set(p.id, take ? "ask" : "take"), reopen(p)),
    });
  };
}

//  Row 0: helmet chestplate leggings boots | offhand | take all, mode, info, refresh
//  Rows 1-3: inventory   Row 4: hotbar   Row 5: buttons
function viewInventory(admin, target) {
  if (!guard(admin)) return;
  if (!target.isValid) return fail(admin, "That player is offline.");
  const f = new ChestForm(`§8§l${target.name}'s Inventory`);
  const eq = target.getComponent("minecraft:equippable");
  const reopen = (p) => viewInventory(p, target);
  const label = `${target.name}'s inventory`;
  ARMOR.forEach(([slot, lab], i) => {
    const it = eq?.getEquipment(EquipmentSlot[slot]);
    f.set(i, it
      ? { ...describe(it, ["", "§eClick to take"]), onClick: slotClick(`${target.name}'s ${lab}`, () => eq.getEquipment(EquipmentSlot[slot]), (v) => eq.setEquipment(EquipmentSlot[slot], v), reopen) }
      : { icon: GLASS, name: `§7${lab}: §8empty` });
  });
  const off = eq?.getEquipment(EquipmentSlot.Offhand);
  f.set(4, off
    ? { ...describe(off, ["", "§eClick to take"]), onClick: slotClick(`${target.name}'s offhand`, () => eq.getEquipment(EquipmentSlot.Offhand), (v) => eq.setEquipment(EquipmentSlot.Offhand, v), reopen) }
    : { icon: GLASS, name: "§7Offhand: §8empty" });
  const c = getContainer(target);
  f.set(5, {
    icon: icon("minecraft:chest"),
    name: "§6§lTake Everything",
    lore: ["§7Armor, offhand, inventory and", "§7hotbar — until your inventory", "§7is full", "", "§eClick"],
    onClick: (p) => {
      let n = 0;
      const all = [];
      for (const [slot] of ARMOR) all.push([() => eq?.getEquipment(EquipmentSlot[slot]), (v) => eq.setEquipment(EquipmentSlot[slot], v)]);
      all.push([() => eq?.getEquipment(EquipmentSlot.Offhand), (v) => eq.setEquipment(EquipmentSlot.Offhand, v)]);
      for (let k = 0; k < (c?.size ?? 0); k++) all.push([() => c.getItem(k), (v) => c.setItem(k, v), (to) => c.transferItem(k, to)]);
      for (const [g, st, mv] of all) {
        let it;
        try {
          it = g();
        } catch {}
        if (!it) continue;
        if (!grab(p, label, it, st, mv)) break;
        n += it.amount;
      }
      if (n) ok(p, `Took §e${n}§r items from §e${target.name}`);
      reopen(p);
    },
  });
  modeButton(f, 6, reopen)(admin);
  f.set(7, {
    icon: "textures/items/name_tag",
    name: `§e${target.name}`,
    lore: [
      `Balance: ${fmt(getMoney(target))}`,
      `Health: §f${Math.round(target.getComponent("minecraft:health")?.currentValue ?? 0)}`,
      `${DIM[target.dimension.id] ?? target.dimension.id}: §f${Math.floor(target.location.x)} ${Math.floor(target.location.y)} ${Math.floor(target.location.z)}`,
    ],
  });
  f.set(8, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });

  const place = (chestSlot, invSlot, extra = []) => {
    const it = c?.getItem(invSlot);
    if (!it) return;
    f.set(chestSlot, {
      ...describe(it, extra.concat(["", modeOf(admin) === "take" ? "§eClick to take" : "§eClick: take / delete"])),
      onClick: slotClick(label, () => c.getItem(invSlot), (v) => c.setItem(invSlot, v), reopen, (to) => c.transferItem(invSlot, to)),
    });
  };
  for (let i = 9; i < 36; i++) place(i, i);
  for (let i = 0; i < 9; i++) place(36 + i, i, i === target.selectedSlotIndex ? ["§a(holding)"] : []);

  f.set(45, back((p) => playerChoice(p, target)));
  f.set(47, { icon: icon("minecraft:ender_chest"), name: "§5Ender Chest", onClick: (p) => viewEnder(p, target) });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(51, {
    icon: "textures/items/ender_pearl",
    name: "§bTeleport to player",
    onClick: (p) => {
      p.teleport(target.location, { dimension: target.dimension });
      log("ADMIN", p.name, `teleported to ${target.name}`);
    },
  });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- ender chest (v3.22)
// The game gives add-ons NO direct access to a player's ender chest. So it is
// READ with commands: "has this player item X in the ender chest?" for every
// item type (spread over a few ticks: no lag), then the slot and the amount of
// each found item. Taking = the admin gets the same item and amount, the slot
// is cleared. (Enchantments / names / shulker contents can't be read this way:
// those come as a plain item — the page says so.)
const enderCache = new Map(); // targetId -> { at, slots: [{ slot, id, n }] }
const scanning = new Set();
let allTypes = null;
function itemTypeIds() {
  if (allTypes) return allTypes;
  try {
    allTypes = ItemTypes.getAll().map((t) => t.id).filter((id) => id && id !== "minecraft:air" && !/^minecraft:(element_|chemistry|compound|light_block|info_update|unknown|reserved|client_request|moving_block|portal|end_portal|end_gateway|frosted_ice|bubble_column|water$|lava$|flowing)/.test(id));
  } catch {
    allTypes = [];
  }
  return allTypes;
}
function hasEnder(t, id, extra = "") {
  try {
    return (t.runCommand(`testfor @s[hasitem={item=${id},location=slot.enderchest${extra}}]`)?.successCount ?? 0) > 0;
  } catch {
    return false;
  }
}
/** amount in one slot: binary search with quantity=N.. (1..64) */
function amountIn(t, id, slot) {
  let lo = 1, hi = 64;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (hasEnder(t, id, `,slot=${slot},quantity=${mid}..`)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
function scanEnder(target, done) {
  if (scanning.has(target.id)) return;
  scanning.add(target.id);
  const ids = itemTypeIds();
  const found = [];
  let k = 0;
  const step = () => {
    try {
      if (!target.isValid) return scanning.delete(target.id);
      const end = Math.min(ids.length, k + 120); // 120 checks a tick
      for (; k < end; k++) if (hasEnder(target, ids[k])) found.push(ids[k]);
      if (k < ids.length) return system.runTimeout(step, 1);
      const slots = [];
      for (const id of found) for (let s = 0; s < 27; s++) if (hasEnder(target, id, `,slot=${s}`)) slots.push({ slot: s, id, n: amountIn(target, id, s) });
      slots.sort((a, b) => a.slot - b.slot);
      enderCache.set(target.id, { at: Date.now(), slots });
    } catch {}
    scanning.delete(target.id);
    done();
  };
  step();
}
/** v3.36: the player's real ender chest (Minecraft 26.x) — or undefined on an older game */
function enderOf(target) {
  try {
    const c = target.getComponent("minecraft:ender_inventory")?.container;
    return c && c.size > 0 ? c : undefined;
  } catch {
    return undefined;
  }
}
/** v3.36: the ender chest with the real items: shulkers keep their contents, enchantments
 *  and names stay, "Ask" mode can look inside a shulker */
function viewEnderReal(admin, target, ec) {
  const f = new ChestForm(`§8§l${target.name}'s Ender Chest`);
  const reopen = (p) => viewEnder(p, target);
  const label = `${target.name}'s ender chest`;
  for (let i = 0; i < 9; i++) f.set(i, { icon: GLASS, name: "" });
  let used = 0;
  for (let s2 = 0; s2 < Math.min(27, ec.size); s2++) {
    const it = ec.getItem(s2);
    if (!it) continue;
    used++;
    f.set(9 + s2, {
      ...describe(it, ["", modeOf(admin) === "take" ? "§eClick to take" : "§eClick: take / delete / look inside"]),
      onClick: slotClick(label, () => ec.getItem(s2), (v) => ec.setItem(s2, v), reopen, (to) => ec.transferItem(s2, to)),
    });
  }
  f.set(4, {
    icon: icon("minecraft:ender_chest"),
    name: `§5§l${target.name}'s Ender Chest`,
    lore: [`§7${used}§7 slot(s) with items`, "", "§7The REAL items: shulker boxes", "§7keep what is inside them,", "§7enchantments and names stay."],
  });
  modeButton(f, 6, reopen)(admin);
  if (!used) f.set(22, { icon: GLASS, name: "§7The ender chest is empty" });
  for (let i = 36; i < 45; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(45, back((p) => playerChoice(p, target)));
  f.set(47, { icon: icon("minecraft:chest"), name: "§aInventory", onClick: (p) => viewInventory(p, target) });
  f.set(48, {
    icon: icon("minecraft:hopper"),
    name: "§6§lTake Everything",
    lore: ["§7Until your inventory is full", "", "§eClick"],
    onClick: (p) => {
      let n = 0;
      for (let k = 0; k < ec.size; k++) {
        const it = ec.getItem(k);
        if (!it) continue;
        if (!grab(p, label, it, (v) => ec.setItem(k, v), (to) => ec.transferItem(k, to))) break;
        n += it.amount;
      }
      if (n) ok(p, `Took §e${n}§r items from §e${target.name}§r's ender chest`);
      reopen(p);
    },
  });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(50, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lEmpty the Ender Chest",
    lore: ["§7Deletes everything in it", "", "§cClick (no undo)"],
    onClick: (p) => {
      try {
        ec.clearAll();
      } catch {
        for (let k = 0; k < ec.size; k++) ec.setItem(k, undefined);
      }
      log("ADMIN", p.name, `emptied ${target.name}'s ender chest`);
      ok(p, `Emptied §e${target.name}§r's ender chest`);
      reopen(p);
    },
  });
  f.set(53, close());
  f.bottomBar().show(admin);
}
function viewEnder(admin, target, rescan = false) {
  if (!guard(admin)) return;
  if (!target.isValid) return fail(admin, "That player is offline.");
  const ec = enderOf(target);
  if (ec) return viewEnderReal(admin, target, ec);
  const cached = enderCache.get(target.id);
  if (rescan || !cached || Date.now() - cached.at > 15000) {
    admin.sendMessage(`§7Reading §e${target.name}§7's ender chest...`);
    return scanEnder(target, () => admin.isValid && viewEnder(admin, target));
  }
  const f = new ChestForm(`§8§l${target.name}'s Ender Chest`);
  const reopen = (p) => viewEnder(p, target);
  for (let i = 0; i < 9; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(4, {
    icon: icon("minecraft:ender_chest"),
    name: `§5§l${target.name}'s Ender Chest`,
    lore: [`§7${cached.slots.length}§7 slot(s) with items`, "", "§eClick an item to TAKE it", "§8Enchantments, names and shulker", "§8contents can't be read here:", "§8they come as a normal item."],
  });
  const take = (p, e) => {
    const c = getContainer(p);
    if (!c || c.emptySlotsCount < 1) return fail(p, "Your inventory is full.");
    // still there?
    if (!hasEnder(target, e.id, `,slot=${e.slot},quantity=${e.n}..`)) return fail(p, "That item changed — refreshed.");
    let it;
    try {
      it = new ItemStack(e.id, e.n);
    } catch {
      return fail(p, "This item can't be made — it stays.");
    }
    const left = c.addItem(it);
    const rest = left?.amount ?? 0;
    try {
      target.runCommand(rest ? `replaceitem entity @s slot.enderchest ${e.slot} ${e.id} ${rest}` : `replaceitem entity @s slot.enderchest ${e.slot} air`);
    } catch {}
    log("ADMIN", p.name, `took ${e.n - rest}x ${e.id.replace("minecraft:", "")} from ${target.name}'s ender chest`);
    // the page is updated without reading the whole chest again
    const cc = enderCache.get(target.id);
    if (cc) {
      if (rest) e.n = rest;
      else cc.slots = cc.slots.filter((x) => x !== e);
      cc.at = Date.now();
    }
    if (rest) return fail(p, "Your inventory is full."), false;
    return true;
  };
  for (const e of cached.slots) {
    f.set(9 + e.slot, {
      icon: getIcon(e.id) ?? UNKNOWN_ICON,
      amount: e.n,
      name: `§f${prettyName(e.id.replace(/^\w+:/, ""))}`,
      lore: [`§7Amount: §f${e.n}`, `§8${e.id}`, "", "§eClick to take"],
      onClick: (p) => {
        if (take(p, e) === true) ok(p, `Took §e${e.n}x ${prettyName(e.id.replace(/^\w+:/, ""))}§r from the ender chest`);
        reopen(p);
      },
    });
  }
  if (!cached.slots.length) f.set(22, { icon: GLASS, name: "§7The ender chest is empty" });
  for (let i = 36; i < 45; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(45, back((p) => playerChoice(p, target)));
  f.set(47, { icon: icon("minecraft:chest"), name: "§aInventory", onClick: (p) => viewInventory(p, target) });
  f.set(48, {
    icon: icon("minecraft:hopper"),
    name: "§6§lTake Everything",
    lore: ["§7Until your inventory is full", "", "§eClick"],
    onClick: (p) => {
      let n = 0;
      for (const e of cached.slots) {
        if (take(p, e) !== true) break;
        n += e.n;
      }
      if (n) ok(p, `Took §e${n}§r items from §e${target.name}§r's ender chest`);
      reopen(p);
    },
  });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", lore: ["§7Read the chest again"], onClick: (p) => viewEnder(p, target, true) });
  f.set(50, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lEmpty the Ender Chest",
    lore: ["§7Deletes everything in it", "", "§cClick (no undo)"],
    onClick: (p) => {
      for (let s = 0; s < 27; s++) {
        try {
          target.runCommand(`replaceitem entity @s slot.enderchest ${s} air`);
        } catch {}
      }
      log("ADMIN", p.name, `emptied ${target.name}'s ender chest`);
      enderCache.set(target.id, { at: Date.now(), slots: [] });
      ok(p, `Emptied §e${target.name}§r's ender chest`);
      reopen(p);
    },
  });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- placed chests
function pickOwner(admin) {
  if (!guard(admin)) return;
  const owners = Object.entries(getOwners()).map(([id, name]) => ({ id, name, count: getChests(id).length }))
    .filter((o) => o.count > 0).sort((a, b) => b.count - a.count);
  const f = new ChestForm("§8§lPlayer Chests");
  owners.slice(0, 45).forEach((o, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: headIcon(o.name),
      amount: Math.min(o.count, 99),
      name: `§e${o.name}`,
      lore: [`${o.count} containers placed`, "", "§eClick to see them"],
      onClick: (p) => listChests(p, o, 0),
    });
  });
  if (!owners.length) f.set(22, { icon: icon("minecraft:chest"), name: "§7No chests placed yet", lore: ["Chests are tracked from now on"] });
  f.set(45, back(openAdmin));
  f.set(53, close());
  f.bottomBar().show(admin);
}

function listChests(admin, owner, page) {
  if (!guard(admin)) return;
  const list = getChests(owner.id).slice().reverse(); // newest first
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§l${owner.name}'s Chests §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach((e, i) => {
    const [x, y, z, dim, type] = e;
    f.set(PAGE_SLOTS[i], {
      icon: icon("minecraft:" + type),
      name: `§f${prettyName(type)}`,
      lore: [`${DIM[dim] ?? dim}`, `§f${x} ${y} ${z}`, "", "§eClick to look inside"],
      onClick: (p) => viewChest(p, owner, e, 0, () => (q) => listChests(q, owner, page)),
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:chest"), name: "§7No containers" });
  f.set(45, back(pickOwner));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => listChests(p, owner, page - 1) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => listChests(p, owner, page + 1) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

function viewChest(admin, owner, entry, page, goBack) {
  if (!guard(admin)) return;
  const [x, y, z, dim, type] = entry;
  const reopen = (p) => viewChest(p, owner, entry, page, goBack);
  const tp = {
    icon: "textures/items/ender_pearl",
    name: "§bTeleport here",
    lore: [`${DIM[dim] ?? dim}: ${x} ${y} ${z}`],
    onClick: (p) => {
      p.teleport({ x: x + 0.5, y: y + 1, z: z + 0.5 }, { dimension: world.getDimension(dim) });
      log("ADMIN", p.name, `teleported to ${owner.name}'s ${type} at ${x} ${y} ${z}`);
    },
  };
  let block;
  try {
    block = world.getDimension(dim).getBlock({ x, y, z });
  } catch {}
  const f = new ChestForm(`§8§l${owner.name}'s ${prettyName(type)}`);
  if (!block) {
    f.set(22, { icon: UNKNOWN_ICON, name: "§cArea not loaded", lore: ["Nobody is near this chest,", "so it can't be read right now.", "", "§eTeleport there, then try again"] });
    f.set(45, back(goBack()));
    f.set(49, tp);
    f.set(53, close());
    return f.bottomBar().show(admin);
  }
  if (!isContainer(block.typeId)) {
    removeChestAt(x, y, z, dim);
    fail(admin, "That container is gone (it was removed or destroyed).");
    return goBack()(admin);
  }
  const c = block.getComponent("minecraft:inventory")?.container;
  const size = c?.size ?? 0;
  const pages = Math.max(1, Math.ceil(size / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  let used = 0;
  for (let i = 0; i < size; i++) if (c.getItem(i)) used++;
  for (let i = page * 45; i < Math.min(size, page * 45 + 45); i++) {
    const it = c.getItem(i);
    const slot = i - page * 45;
    if (!it) continue;
    f.set(slot, {
      ...describe(it, ["", "§eClick to take / delete"]),
      onClick: (p) => itemActions(p, `${owner.name}'s ${type}`, () => c.getItem(i), (v) => c.setItem(i, v), reopen),
    });
  }
  f.set(45, back(goBack()));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => viewChest(p, owner, entry, page - 1, goBack) });
  f.set(48, {
    icon: icon("minecraft:" + type),
    name: `§f${prettyName(type)}`,
    lore: [`Owner: §f${owner.name}`, `${DIM[dim] ?? dim}: §f${x} ${y} ${z}`, `Slots used: §f${used}/${size}`],
  });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(50, tp);
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => viewChest(p, owner, entry, page + 1, goBack) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- logs
const TYPE_ORDER = ["ALL", ...Object.keys(LOG_TYPES)];

function openLogs(admin, page, filter) {
  if (!guard(admin)) return;
  let list = getLogs();
  if (filter.type && filter.type !== "ALL") list = list.filter((e) => e[1] === filter.type);
  if (filter.name) list = list.filter((e) => e[2] === filter.name);
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§lLogs §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach(([t, type, name, text], i) => {
    const T = LOG_TYPES[type] ?? LOG_TYPES.ADMIN;
    f.set(PAGE_SLOTS[i], {
      icon: T.icon,
      name: `${T.color}${type} §f${name}`,
      lore: [...wrap(text, 32).map((l) => "§f" + l), "", `§7${timeAgo(t)}`],
    });
  });
  if (!list.length) f.set(22, { icon: "textures/items/paper", name: "§7No logs" });

  f.set(45, back(openAdmin));
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => openLogs(p, page - 1, filter) });
  const curType = filter.type ?? "ALL";
  f.set(47, {
    icon: (LOG_TYPES[curType] ?? { icon: "textures/items/book_normal" }).icon,
    name: `§eType: §f${curType}`,
    lore: [...TYPE_ORDER.map((t) => (t === curType ? "§a» " : "§7  ") + t), "", "§eClick to change"],
    onClick: (p) => openLogs(p, 0, { ...filter, type: TYPE_ORDER[(TYPE_ORDER.indexOf(curType) + 1) % TYPE_ORDER.length] }),
  });
  f.set(49, {
    icon: "textures/items/name_tag",
    name: `§ePlayer: §f${filter.name ?? "everyone"}`,
    lore: ["§eClick to choose a player"],
    onClick: (p) => pickLogPlayer(p, filter),
  });
  f.set(48, {
    icon: icon("minecraft:diamond"),
    name: "§b§l💎 Valuable Sales",
    lore: ["Who sold diamonds, netherite", "and other expensive items", "(cheap items are not counted)", "", "§eClick to see"],
    onClick: (p) => openValuables(p, (q) => openLogs(q, page, filter)),
  });
  f.set(52, {
    icon: icon("minecraft:lava_bucket"),
    name: "§cClear all logs",
    onClick: (p) => confirm(p, "Clear all logs?", (q) => {
      clearLogs();
      log("ADMIN", q.name, "cleared the logs");
      ok(q, "Logs cleared.");
      openLogs(q, 0, {});
    }, (q) => openLogs(q, page, filter)),
  });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => openLogs(p, page + 1, filter) });
  {
    const m = logMin();
    f.set(50, {
      icon: icon("minecraft:gold_ingot"),
      name: `§6§lLog money from: §f$${m.toLocaleString("en-US")}`,
      lore: ["§7Only these are logged:", "§b• diamonds, netherite and", "§b  other valuable items", `§6• money of $${m.toLocaleString("en-US")} or more`, "§c• everything the admins do", "§7Cheap things (sugar cane,", "§7cobblestone...) are NOT logged,", "§7so the log stays small: no lag.", "", ...LOG_MINS.map((x) => (x === m ? "§a» $" : "§7  $") + x.toLocaleString("en-US")), "", "§eClick to change"],
      onClick: (p) => {
        const n = LOG_MINS[(LOG_MINS.indexOf(m) + 1) % LOG_MINS.length];
        saveSettings({ ...getSettings(), logMin: n });
        log("ADMIN", p.name, `logs: money from $${n}`);
        openLogs(p, page, filter);
      },
    });
  }
  f.set(53, close());
  f.bottomBar().show(admin);
}

function pickLogPlayer(admin, filter) {
  const names = [...new Set(getLogs().map((e) => e[2]))].slice(0, 44);
  const f = new ChestForm("§8§lLogs » Player");
  f.set(0, { icon: icon("minecraft:chest"), name: "§aEveryone", onClick: (p) => openLogs(p, 0, { ...filter, name: undefined }) });
  names.forEach((n, i) => f.set(i + 1, { icon: headIcon(n), name: `§e${n}`, onClick: (p) => openLogs(p, 0, { ...filter, name: n }) }));
  f.set(45, back((p) => openLogs(p, 0, filter)));
  f.set(53, close());
  f.bottomBar().show(admin);
}

function wrap(text, width) {
  const out = [];
  let line = "";
  for (const w of String(text).split(" ")) {
    if ((line + " " + w).trim().length > width) {
      if (line) out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}

function confirm(admin, question, yes, no) {
  const f = new ChestForm(`§8§l${question}`);
  f.set(21, { icon: "textures/smp/pane_lime", name: "§a§lYES", onClick: yes });
  f.set(23, { icon: "textures/smp/pane_red", name: "§c§lNO", onClick: no });
  f.border().show(admin);
}

// ---------------------------------------------------------------- edit
function openEdit(admin) {
  if (!guard(admin)) return;
  const f = new ChestForm("§8§lEdit");
  f.set(20, {
    icon: icon("minecraft:emerald"),
    name: "§a§lItem Prices",
    lore: ["Change buy / sell prices", "or hide items from the shop", "", "§eClick to open"],
    onClick: (p) => editCategories(p),
  });
  f.set(22, {
    icon: icon("minecraft:gold_ingot"),
    name: "§6§lPlayer Money",
    lore: ["Set an online player's balance", "", "§eClick to choose a player"],
    onClick: (p) => pickOnline(p, "§8§lPlayer Money", editMoney, openEdit),
  });
  f.set(24, {
    icon: icon("minecraft:comparator"),
    name: "§b§lServer Settings",
    lore: ["Start money, max homes,", "teleport time, auto sell", "", "§eClick to edit"],
    onClick: (p) => editSettings(p),
  });
  f.set(29, {
    icon: "textures/smp/spawners/zombie",
    name: "§5§lSpawners & Farms",
    lore: ["Prices, drops, XP, speed,", "turn on/off, placed ones", "", "§eClick to open"],
    onClick: (p) => genAdmin(p),
  });
  f.set(31, {
    icon: "textures/items/gold_nugget",
    name: "§6§lAuction House",
    lore: ["Bots, limits, tax,", "remove listings", "", "§eClick to open"],
    onClick: (p) => ahAdmin(p, 0),
  });
  f.set(4, {
    icon: "textures/smp/crowns/war_icon",
    name: "§6§l👑 Crowns",
    lore: ["Effects, sell bonus, buy", "discount, holders, give", "", "§eClick to edit"],
    onClick: (p) => editCrowns(p),
  });
  f.set(10, {
    icon: icon("minecraft:nether_star"),
    name: "§6§lDaily Reward & Kits",
    lore: ["Money for each day, kits", "on / off", "", "§eClick to edit"],
    onClick: (p) => guard(p) && openRewardsAdmin(p, openEdit),
  });
  f.set(16, {
    icon: icon("minecraft:diamond_pickaxe"),
    name: "§d§lMining Tools",
    lore: ["Timber, Vein Miner, Magnet:", "prices, on / off", "", "§eClick to edit"],
    onClick: (p) => guard(p) && openToolsAdmin(p, openEdit),
  });
  f.set(28, {
    icon: icon("minecraft:compass"),
    name: "§a§lRandom Teleport",
    lore: ["/rtp prices, wait time,", "water chance", "", "§eClick to edit"],
    onClick: (p) => guard(p) && openRtpAdmin(p, openEdit),
  });
  f.set(34, {
    icon: icon("minecraft:shield"),
    name: "§9§lClans",
    lore: ["Price, max members,", "see / delete clans", "", "§eClick to edit"],
    onClick: (p) => guard(p) && openClanAdmin(p, openEdit),
  });
  f.set(11, {
    icon: icon("minecraft:hopper"),
    name: "§c§lWorld Rules & Clear Lag",
    lore: ["Gold farms, powder snow in", "dispensers, Clear Lag,", "animal limit", "", "§eClick to edit"],
    onClick: (p) => editWorldRules(p),
  });
  f.set(15, {
    icon: icon("minecraft:enchanted_book"),
    name: "§d§lEnchantments",
    lore: ["Prices of every enchantment", "in the shop, on / off", "", "§eClick to edit"],
    onClick: (p) => guard(p) && openEnchantAdmin(p, openEdit),
  });
  f.set(13, {
    icon: "textures/smp/crowns/owner_icon",
    name: "§6§l♛ Ranks & Owner",
    lore: [`Owner: §f${ownerInfo()?.name ?? "nobody"}`, "OWNER / ADMIN texts above", "names, transfer ownership", "", "§eClick to edit"],
    onClick: (p) => editRanks(p),
  });
  f.set(38, {
    icon: "textures/items/compass_item",
    name: "§e§l/back & /nv",
    lore: ["Turn on/off, prices,", "night vision time options", "", "§eClick to edit"],
    onClick: (p) => editExtras(p),
  });
  f.set(42, {
    icon: "textures/items/map_filled",
    name: "§d§lDashboard",
    lore: ["Server name, colors, lines,", "footer, death messages", "", "§eClick to edit"],
    onClick: (p) => editDashboard(p),
  });
  f.set(33, {
    icon: icon("minecraft:bookshelf"),
    name: "§e§lShop Layout",
    lore: ["Category names, order", "and hidden categories", "", "§eClick to open"],
    onClick: (p) => editLayout(p),
  });
  const edits = getPriceEdits();
  f.set(40, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lReset All Prices",
    lore: [`${Object.keys(edits.prices).length} edited, ${edits.disabled.length} hidden`, `${Object.keys(edits.limits).length} limits`, "", "§eClick to reset to default"],
    onClick: (p) => confirm(p, "Reset all prices?", (q) => {
      savePriceEdits({ ...getPriceEdits(), prices: {}, disabled: [], limits: {}, order: {} });
      invalidateShop();
      log("ADMIN", q.name, "reset all prices to default");
      ok(q, "All prices reset.");
      openEdit(q);
    }, openEdit),
  });
  f.set(45, back(openAdmin));
  f.set(49, close());
  f.border().show(admin);
}

function editCategories(admin) {
  const f = new ChestForm("§8§lEdit » Item Prices");
  shopCategories().slice(0, 44).forEach((c, i) => {
    const edited = c.all.filter((x) => x.edited).length, hidden = c.all.filter((x) => x.disabled).length;
    f.set(i, {
      icon: c.icon,
      name: c.name,
      lore: [c.special ? "Enchantment prices" : `${c.all.length} items`, edited ? `§e${edited} edited` : "", hidden ? `§c${hidden} hidden` : "", "§eClick to open"].filter(Boolean),
      onClick: (p) => (c.special ? openEnchantAdmin(p, editCategories) : editItems(p, c, 0)),
    });
  });
  f.set(49, {
    icon: icon("minecraft:spyglass"),
    name: "§e§lSearch",
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Find item").textField("Item name:", "e.g. diamond"));
      const q = String(res?.formValues?.[0] ?? "").trim().toLowerCase();
      if (!q) return editCategories(p);
      const all = shopCategories().flatMap((c) => c.all).filter((x) => (x.name.toLowerCase() + " " + x.id).includes(q));
      editItems(p, { name: `§eSearch: ${q}`, all: all }, 0);
    },
  });
  f.set(45, back(openEdit));
  f.set(53, close());
  f.bottomBar().show(admin);
}

function editItems(admin, cat, page) {
  const pages = Math.max(1, Math.ceil(cat.all.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§lEdit » ${cat.name.replace(/§./g, "")} §r§8(${page + 1}/${pages})`);
  cat.all.slice(page * 45, page * 45 + 45).forEach((it, i) => {
    f.set(i, {
      icon: it.icon,
      name: (it.disabled ? "§c✘ §7" : it.edited ? "§e✎ §f" : "§f") + it.name,
      lore: [
        `Buy: ${fmt(it.buy)}${it.edited ? ` §8(default $${it.defBuy})` : ""}`,
        `Sell: ${fmt(it.sell)}${it.edited ? ` §8(default $${it.defSell})` : ""}`,
        it.disabled ? "§cHidden from the shop" : "§aIn the shop",
        "",
        "§eClick to edit",
      ],
      onClick: (p) => editItem(p, it.id, () => editItems(p, cat, page)),
    });
  });
  f.set(45, back(editCategories));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => editItems(p, cat, page - 1) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => editItems(p, cat, page + 1) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

const PERIODS = ["hour", "day", "week"];
async function editItem(admin, id, goBack) {
  if (!guard(admin)) return;
  const it = catalogItem(id);
  if (!it) return goBack();
  const edits0 = getPriceEdits();
  const lim = edits0.limits[id] ?? { n: 0, p: "day" };
  const form = new ModalFormData()
    .title(`Edit ${it.name}`)
    .textField(`Buy price (default $${it.defBuy})`, "buy", { defaultValue: String(it.buy) })
    .textField(`Sell price (default $${it.defSell}, 0 = can't sell)`, "sell", { defaultValue: String(it.sell) })
    .toggle("Hide from shop", { defaultValue: it.disabled })
    .toggle("Reset to default price", { defaultValue: false })
    .textField("Purchase limit per player (0 = no limit)", "0", { defaultValue: String(lim.n ?? 0) })
    .dropdown("Limit period", ["Per hour", "Per day", "Per week"], { defaultValueIndex: Math.max(0, PERIODS.indexOf(lim.p)) })
    .textField("Position in its category (empty = default, 0 = first)", "", { defaultValue: edits0.order[id] !== undefined ? String(edits0.order[id]) : "" });
  const res = await showForced(admin, form);
  if (!res || res.canceled) return goBack();
  const [b, s, hide, reset, limN, limP, pos] = res.formValues;
  const edits = getPriceEdits();
  if (reset) delete edits.prices[id];
  else {
    const buy = Math.floor(Number(b)), sell = Math.floor(Number(s));
    if (!(buy >= 1)) {
      fail(admin, "Buy price must be 1 or more.");
      return goBack();
    }
    if (!(sell >= 0) || sell >= buy) {
      fail(admin, "Sell price must be lower than the buy price (anti-cheat).");
      return goBack();
    }
    if (buy !== it.defBuy || sell !== it.defSell) edits.prices[id] = [buy, sell];
    else delete edits.prices[id];
  }
  edits.disabled = edits.disabled.filter((x) => x !== id);
  if (hide) edits.disabled.push(id);
  const n = Math.floor(Number(limN));
  if (n > 0) edits.limits[id] = { n, p: PERIODS[limP] ?? "day" };
  else delete edits.limits[id];
  const ps = String(pos ?? "").trim();
  if (ps !== "" && Number.isFinite(Number(ps))) edits.order[id] = Number(ps);
  else delete edits.order[id];
  savePriceEdits(edits);
  invalidateShop();
  const now = catalogItem(id);
  const limTxt = n > 0 ? `, limit ${n}/${PERIODS[limP]}` : "";
  ok(admin, `§e${it.name}§r: buy ${fmt(now.buy)}§r, sell ${fmt(now.sell)}${hide ? " §c(hidden)" : ""}§r${limTxt}`);
  log("ADMIN", admin.name, `edited ${it.name}: buy $${now.buy}, sell $${now.sell}${hide ? ", hidden" : ""}${limTxt}`);
  goBack();
}

// ---------------------------------------------------------------- world rules & clear lag
function editWorldRules(admin) {
  if (!guard(admin)) return;
  const c = wcfg();
  const f = new ChestForm("§8§lEdit » World Rules");
  const toggle = (slot, key, iconId, name, lore) =>
    f.set(slot, {
      icon: iconId,
      name: `${c[key] ? "§a" : "§c"}§l${name}: ${c[key] ? "ON" : "OFF"}`,
      lore: [...lore, "", "§eClick to switch"],
      onClick: (p) => {
        saveSettings({ ...getSettings(), [key]: !c[key] });
        if (key === "clOn") resetClearLagTimer();
        ok(p, `${name}: ${!c[key] ? "§aON" : "§cOFF"}`);
        log("ADMIN", p.name, `${name} ${!c[key] ? "on" : "off"}`);
        editWorldRules(p);
      },
    });
  f.set(4, { icon: icon("minecraft:hopper"), name: "§c§lWorld Rules", lore: ["Turn rules on (green) or", "off (red)"] });
  toggle(11, "noGoldFarms", icon("minecraft:gold_ingot"), "No Gold Farms", ["Zombified piglins can't come", "out of nether portals in the", "Overworld (stops portal gold farms).", "§7Piglins in the Nether stay normal."]);
  toggle(15, "noPowderSnow", icon("minecraft:powder_snow_bucket"), "No Powder Snow in Dispensers", ["Powder snow buckets are taken", "out of dispensers (given back", "as an empty bucket)."]);
  toggle(13, "javaRegen", icon("minecraft:golden_apple"), "Java Health Regen", ["Healing like Minecraft Java:", "§aFull food bar: fast healing", "§a(½ heart every 0.5 s)", "§7Food 18+: ½ heart every 4 s", "§7OFF = normal Bedrock healing"]);
  toggle(29, "clOn", icon("minecraft:lava_bucket"), "Clear Lag", ["Removes blocks and cheap items", "lying on the ground every few", "minutes. §aOres, tools, armor and", "§avaluables stay §7(What to Clear).", "§aDeath loot is never removed."]);
  {
    const k = clKeep();
    f.set(34, {
      icon: icon("minecraft:hopper"),
      name: "§e§l🧹 What to Clear",
      lore: [...CL_GROUPS.map((g) => `${k[g.k] ? "§a✔ KEEP " : "§c✘ CLEAR"} §7${g.name}`), "", "§eClick to choose"],
      onClick: (p) => openClearItems(p, editWorldRules),
    });
  }
  f.set(30, {
    icon: icon("minecraft:clock"),
    amount: Math.min(64, c.clMinutes),
    name: `§e§lEvery ${c.clMinutes} minutes`,
    lore: ["How often Clear Lag runs", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Clear Lag")
        .slider("Clear items every (minutes)", 1, 60, { valueStep: 1, defaultValue: Math.min(60, Math.max(1, c.clMinutes)) }));
      if (res && !res.canceled) {
        saveSettings({ ...getSettings(), clMinutes: Number(res.formValues[0]) });
        resetClearLagTimer();
        log("ADMIN", p.name, `clear lag every ${res.formValues[0]} min`);
      }
      editWorldRules(p);
    },
  });
  toggle(31, "clWarn", icon("minecraft:bell"), "Warnings", ["Chat warning 60, 30, 10", "and 5..1 seconds before"]);
  toggle(32, "clArrows", icon("minecraft:arrow"), "Also Arrows", ["Remove arrows stuck in", "the ground too"]);
  toggle(33, "clXp", icon("minecraft:experience_bottle"), "Also XP Orbs", ["Remove XP orbs too"]);
  {
    const cc = ccfg();
    f.set(24, {
      icon: icon("minecraft:iron_sword"),
      name: `§c§lCombat Tag: ${cc.ctOn ? "§aON" : "§cOFF"}`,
      lore: [`Hit a player → no teleports`, `for §f${cc.ctSeconds}s§7 (home, spawn, tpa,`, "back, rtp, chorus...)", "", "§eClick to change"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title("Combat Tag")
          .toggle("Combat tag on", { defaultValue: cc.ctOn })
          .slider("Seconds", 5, 60, { valueStep: 5, defaultValue: cc.ctSeconds }));
        if (res && !res.canceled) {
          saveSettings({ ...getSettings(), ctOn: !!res.formValues[0], ctSeconds: Number(res.formValues[1]) });
          log("ADMIN", p.name, `combat tag ${res.formValues[0] ? "on" : "off"} ${res.formValues[1]}s`);
        }
        editWorldRules(p);
      },
    });
  }
  {
    const mc = { ...mobcapDefaults, ...getSettings() };
    f.set(23, {
      icon: icon("minecraft:zombie_head"),
      name: `§4§lMonster Limit: ${mc.mcOn ? "§aON" : "§cOFF"}`,
      lore: [`§7At most §f${mc.mcCap}§7 monsters within`, `§f${mc.mcRadius}§7 blocks of every player.`, "§7More: the farthest disappear", "§7(no drops). Named ones and", "§7bosses stay.", "", "§eClick to change"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title("Monster Limit").toggle("On", { defaultValue: mc.mcOn })
          .slider("Monsters around each player", 10, 120, { valueStep: 5, defaultValue: mc.mcCap })
          .slider("Around (blocks)", 16, 96, { valueStep: 8, defaultValue: mc.mcRadius }));
        if (res && !res.canceled) {
          const [on, cap, r] = res.formValues;
          saveSettings({ ...getSettings(), mcOn: !!on, mcCap: Number(cap), mcRadius: Number(r) });
          log("ADMIN", p.name, `monster limit ${on ? "on" : "off"} ${cap} / ${r}`);
        }
        editWorldRules(p);
      },
    });
  }
  toggle(22, "noCanePiston", icon("minecraft:sugar_cane"), "No Piston Sugar Cane", ["Sugar cane broken by a piston", "(itself, a pushed block, slime,", "honey, sticky piston) drops", "nothing: cane farms give nothing.", "§aBreaking by hand works normally."]);
  toggle(20, "mlOn", icon("minecraft:wheat"), "Animal Limit", ["When animals breed and there", "are too many around, the baby", "dies and drops its meat."]);
  f.set(21, {
    icon: icon("minecraft:lead"),
    name: "§e§lAnimal Limit Settings",
    lore: [`Area: §f${c.mlRadius} blocks around`, `Max of one animal: §f${c.mlPerType || "no limit"}`, `Max of all animals: §f${c.mlTotal || "no limit"}`, "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Animal Limit")
        .slider("Area: blocks around (also the size of the squares checked every 10 s)", 10, 100, { valueStep: 5, defaultValue: Math.min(100, Math.max(10, c.mlRadius)) })
        .slider("Max of ONE kind (cows, pigs...) - 0 = no limit", 0, 200, { valueStep: 5, defaultValue: Math.min(200, c.mlPerType) })
        .slider("Max of ALL animals together - 0 = no limit", 0, 500, { valueStep: 10, defaultValue: Math.min(500, c.mlTotal) }));
      if (res && !res.canceled) {
        const [r, t, a] = res.formValues.map(Number);
        saveSettings({ ...getSettings(), mlRadius: r, mlPerType: t, mlTotal: a });
        log("ADMIN", p.name, `animal limit: ${t} per kind, ${a} all, in ${r} blocks`);
      }
      editWorldRules(p);
    },
  });
  {
    const on = wfOn(), mace = wfMace(), m = wfMult();
    f.set(25, {
      icon: icon("minecraft:wind_charge"),
      name: `§b§lNetherite Wind Fix: ${on ? "§aON" : "§cOFF"}`,
      lore: ["A wind charge throws a player", "in netherite as high as one", "in diamond (3+ netherite pieces,", "no Blast Protection).", `§7Mace Wind Burst: ${mace ? "§aON" : "§cOFF"}`, `§7Height: §f${Math.round(m * 100)}%`, "", "§eClick to change"],
      onClick: async (p) => {
        const steps = WF_STEPS.map((v) => `${Math.round(v * 100)}%`);
        const res = await showForced(p, new ModalFormData().title("Netherite Wind Fix")
          .toggle("Fix on", { defaultValue: on })
          .toggle("Mace Wind Burst fix too", { defaultValue: mace })
          .dropdown("Launch height (100% = like diamond)", steps, { defaultValueIndex: Math.max(0, WF_STEPS.indexOf(m)) }));
        if (res && !res.canceled) {
          const [a, b, i] = res.formValues;
          saveSettings({ ...getSettings(), wfOn: !!a, wfMace: !!b, wfMult: WF_STEPS[Number(i)] ?? 1 });
          log("ADMIN", p.name, `netherite wind fix ${a ? "on" : "off"} mace ${b ? "on" : "off"} ${steps[Number(i)]}`);
        }
        editWorldRules(p);
      },
    });
  }
  f.set(40, {
    icon: icon("minecraft:tnt"),
    name: "§c§lClear Now",
    lore: ["Clear Lag right now", "(what you chose in What to Clear;", "death loot stays)", "", "§eClick to clear"],
    onClick: (p) => {
      const n = clearLagNow();
      ok(p, `Removed §e${n}§r items.`);
      editWorldRules(p);
    },
  });
  f.set(45, back(openEdit));
  f.set(49, close());
  f.border().show(admin);
}

// ---------------------------------------------------------------- ranks & owner
async function editRanks(admin) {
  if (!guard(admin)) return;
  const s = { ...rankDefaults, ...getSettings() };
  const f = new ChestForm("§8§lEdit » Ranks & Owner");
  f.set(4, { icon: "textures/smp/crowns/owner_icon", name: "§6§l♛ Owner", lore: [`§f${ownerInfo()?.name ?? "nobody"}`, "§7The first player who joined"] });
  f.set(20, {
    icon: "textures/items/name_tag",
    name: "§e§lTexts above names",
    lore: [`Owner: ${s.rankOwner}`, `Admin (OP): ${s.rankAdmin}`, s.ranksOn ? "§aShown" : "§cHidden", `Money under names: ${s.moneyTag ? "§aOn" : "§cOff"}`, "", "§eClick to edit"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Ranks")
        .toggle("Show ranks above names", { defaultValue: !!s.ranksOn })
        .textField("Owner text (§ for colors)", "§6§l♛ OWNER", { defaultValue: s.rankOwner })
        .textField("Admin / OP text", "§c§lADMIN", { defaultValue: s.rankAdmin })
        .toggle("Show each player's money under their name", { defaultValue: !!s.moneyTag }));
      if (res && !res.canceled) {
        const [on, ow, ad, mt] = res.formValues;
        saveSettings({ ...getSettings(), ranksOn: !!on, rankOwner: String(ow).trim() || rankDefaults.rankOwner, rankAdmin: String(ad).trim() || rankDefaults.rankAdmin, moneyTag: !!mt });
        refreshTags();
        ok(p, "Ranks saved.");
        log("ADMIN", p.name, `ranks: owner "${ow}", admin "${ad}"`);
      }
      editRanks(p);
    },
  });
  f.set(24, {
    icon: "textures/smp/crowns/owner_icon",
    name: "§6§lTransfer Ownership",
    lore: isOwner(admin) ? ["Give the server (and the", "Owner Crown) to another player", "", "§eClick to choose"] : ["§cOnly the owner can do this"],
    onClick: (p) => {
      if (!isOwner(p)) return fail(p, "Only the server owner can transfer ownership.");
      pickOnline(p, "§8§lNew owner...", (q, t) => confirm(q, `Make ${t.name} the owner?`, (r) => {
        transferOwner(t);
        refreshTags();
        ok(r, `§e${t.name}§r is now the owner.`);
        editRanks(r);
      }, (r) => editRanks(r)), (q) => editRanks(q));
    },
  });
  f.set(45, back(openEdit));
  f.set(49, close());
  f.border().show(admin);
}

// ---------------------------------------------------------------- crowns
function editCrowns(admin) {
  if (!guard(admin)) return;
  const h = holders();
  const f = new ChestForm("§8§lEdit » Crowns");
  const slots = { war: 20, wealth: 22, death: 24, owner: 38, admin: 40, mod: 42 };
  for (const key of crownKeys()) {
    const c = crownCfg(key);
    f.set(slots[key] ?? 31, {
      icon: c.icon,
      name: c.name,
      lore: [...crownLore(c, h[key]?.name), h[key]?.locked ? "§d(set by an admin)" : "", "", "§eClick to edit"].filter((l) => l !== ""),
      onClick: (p) => editCrown(p, key),
    });
  }
  f.set(45, back(openEdit));
  f.set(49, close());
  f.border().show(admin);
}

function editCrown(admin, key) {
  if (!guard(admin)) return;
  const c = crownCfg(key);
  const h = holders();
  const f = new ChestForm(`§8§l${c.name.replace(/§./g, "")}`);
  f.set(4, { icon: c.icon, name: c.name, lore: crownLore(c, h[key]?.name) });
  f.set(20, {
    icon: icon("minecraft:brewing_stand") ?? "textures/items/brewing_stand",
    name: "§a§lEffects & Perks",
    lore: ["Up to 4 effects, sell bonus,", "buy discount, on/off", "", "§eClick to edit"],
    onClick: async (p) => {
      const names = ["None", ...EFFECTS.map((e) => e[1])];
      const form = new ModalFormData().title(c.name.replace(/§./g, ""));
      form.toggle("Crown is on", { defaultValue: c.on });
      for (let i = 0; i < 4; i++) {
        const e = c.effects?.[i];
        const idx = e ? 1 + EFFECTS.findIndex((x) => x[0] === e[0]) : 0;
        form.dropdown(`Effect ${i + 1}`, names, { defaultValueIndex: Math.max(0, idx) });
        form.slider(`Effect ${i + 1} level`, 1, 5, { valueStep: 1, defaultValue: (e?.[1] ?? 0) + 1 });
      }
      form.slider("Shop sell bonus (%)", 0, 50, { valueStep: 1, defaultValue: c.sell ?? 0 });
      form.slider("Shop buy discount (%)", 0, 30, { valueStep: 1, defaultValue: c.buy ?? 0 });
      const res = await showForced(p, form);
      if (res && !res.canceled) {
        const v = res.formValues;
        const effects = [];
        for (let i = 0; i < 4; i++) {
          const sel = v[1 + i * 2], lvl = v[2 + i * 2];
          if (sel > 0) effects.push([EFFECTS[sel - 1][0], Number(lvl) - 1]);
        }
        saveCrown(key, { on: !!v[0], effects, sell: Number(v[9]), buy: Number(v[10]) });
        ok(p, `${c.name}§r saved.`);
        log("ADMIN", p.name, `edited ${key} crown: ${effects.map((e) => e[0] + " " + (e[1] + 1)).join(", ")}, sell +${v[9]}%, buy -${v[10]}%`);
      }
      editCrown(p, key);
    },
  });
  f.set(22, {
    icon: "textures/items/name_tag",
    name: "§b§lGive to a player",
    lore: c.title === "owner" ? ["Only the owner can hold it.", "To give it to someone else,", "transfer ownership in", "§eRanks & Owner"] : c.title === "admin" ? ["Admins swap admin crowns", "(the player becomes allowed", "to keep admin crowns)"] : ["Makes them the holder", "(locked until you reset it)"],
    onClick: (p) => pickOnline(p, "§8§lGive crown to...", (q, t) => {
      if (c.title === "owner") {
        if (!isOwner(q)) return fail(q, "Only the server owner can give the Owner Crown (use Ranks & Owner to transfer ownership).");
        giveAdminCrown(t, key);
      } else if (c.title === "admin") giveAdminCrown(t, key);
      else setHolder(key, t.name);
      ok(q, `${c.name}§r → §e${t.name}`);
      log("ADMIN", q.name, `gave ${key} crown to ${t.name}`);
      editCrown(q, key);
    }, (q) => editCrown(q, key)),
  });
  if (c.title !== "admin" && c.title !== "owner") {
    f.set(24, {
      icon: icon("minecraft:clock"),
      name: "§e§lReset Holder",
      lore: [`Now: §f${h[key]?.name ?? "nobody"}${h[key]?.locked ? " §d(locked)" : ""}`, "§7The #1 player gets it again", "§7within a minute"],
      onClick: (p) => {
        resetHolder(key);
        ok(p, `${c.name}§r will go to the #1 player.`);
        log("ADMIN", p.name, `reset ${key} crown holder`);
        editCrown(p, key);
      },
    });
  }
  f.set(31, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lReset to default",
    onClick: (p) => {
      const s = getSettings();
      const cr = { ...(s.crowns ?? {}) };
      delete cr[key];
      saveSettings({ ...s, crowns: cr });
      ok(p, `${c.name}§r reset.`);
      editCrown(p, key);
    },
  });
  f.set(45, back(editCrowns));
  f.set(49, close());
  f.border().show(admin);
}

// ---------------------------------------------------------------- /back & /nv
function editExtras(admin) {
  if (!guard(admin)) return;
  const c = xcfg();
  const f = new ChestForm("§8§lEdit » /back & /nv");
  f.set(4, { icon: "textures/items/compass_item", name: "§e§l/back", lore: [c.backOn ? "§aOn" : "§cOff", `Price: ${c.backPrice > 0 ? fmt(c.backPrice) : "§aFree"}`, `Cooldown: §f${c.backCooldown}s`, `After teleports too: ${c.backTeleports ? "§aYes" : "§cNo (deaths only)"}`] });
  f.set(13, {
    icon: c.backOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: "§e§lEdit /back",
    lore: ["On/off, price, cooldown", "", "§eClick to edit"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("/back")
        .toggle("/back is on", { defaultValue: c.backOn })
        .textField("Price (0 = free)", "0", { defaultValue: String(c.backPrice) })
        .slider("Cooldown (seconds)", 0, 600, { valueStep: 5, defaultValue: c.backCooldown })
        .toggle("Also works after /home, /spawn, /tpa (not only deaths)", { defaultValue: c.backTeleports }));
      if (res && !res.canceled) {
        const [on, price, cd, tps] = res.formValues;
        const pr = Math.floor(Number(price));
        if (!(pr >= 0)) fail(p, "Enter a valid price.");
        else {
          saveSettings({ ...getSettings(), backOn: !!on, backPrice: pr, backCooldown: Number(cd), backTeleports: !!tps });
          ok(p, "/back saved.");
          log("ADMIN", p.name, `/back: ${on ? "on" : "off"}, $${pr}, ${cd}s`);
        }
      }
      editExtras(p);
    },
  });
  // night vision options
  f.set(22, { icon: "textures/items/potion_bottle_nightVision", name: "§9§l/nv", lore: [c.nvOn ? "§aOn" : "§cOff", `${c.nvOptions.length} time options`] });
  f.set(31, {
    icon: c.nvOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: c.nvOn ? "§a§l/nv: ON" : "§c§l/nv: OFF",
    lore: ["§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), nvOn: !c.nvOn });
      log("ADMIN", p.name, `/nv ${!c.nvOn ? "on" : "off"}`);
      editExtras(p);
    },
  });
  const opts = c.nvOptions;
  opts.slice(0, 7).forEach((o, i) => {
    f.set(37 + i, {
      icon: o.min === 0 ? "textures/items/nether_star" : icon("minecraft:clock"),
      name: `§b${nvName(o.min)}`,
      lore: [o.price > 0 ? `Price: ${fmt(o.price)}` : "§aFree", "", "§eClick to edit / remove"],
      onClick: (p) => editNvOption(p, i),
    });
  });
  if (opts.length < 7) {
    f.set(37 + opts.length, {
      icon: "textures/smp/pane_lime",
      name: "§a§l+ Add option",
      lore: ["Add a new time button", "§7(e.g. 2 hours for $1,500)"],
      onClick: (p) => editNvOption(p, -1),
    });
  }
  f.set(45, back(openEdit));
  f.set(49, close());
  f.border().show(admin);
}

const NV_TIMES = [[15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours"], [180, "3 hours"], [360, "6 hours"],
  [720, "12 hours"], [1440, "24 hours"], [4320, "3 days"], [10080, "7 days"], [0, "Permanent"]];
async function editNvOption(admin, index) {
  const c = xcfg();
  const opts = c.nvOptions.map((o) => ({ ...o }));
  const cur = opts[index] ?? { min: 60, price: 1000 };
  const ti = NV_TIMES.findIndex(([m]) => m === cur.min);
  const form = new ModalFormData().title(index < 0 ? "New night vision option" : `Edit: ${nvName(cur.min)}`)
    .dropdown("Time", NV_TIMES.map(([, n]) => n), { defaultValueIndex: ti >= 0 ? ti : 2 })
    .textField("Or exact minutes (empty = use the list)", "", { defaultValue: ti >= 0 ? "" : String(cur.min) })
    .textField("Price (0 = free)", "1000", { defaultValue: String(cur.price) });
  if (index >= 0) form.toggle("Remove this option", { defaultValue: false });
  const res = await showForced(admin, form);
  if (!res || res.canceled) return editExtras(admin);
  const [t, exact, price, remove] = res.formValues;
  if (remove) opts.splice(index, 1);
  else {
    const ex = String(exact ?? "").trim();
    const min = ex !== "" ? Math.floor(Number(ex)) : NV_TIMES[t][0];
    const pr = Math.floor(Number(price));
    if (!(min >= 0) || !(pr >= 0)) {
      fail(admin, "Enter valid numbers.");
      return editExtras(admin);
    }
    const o = { min, price: pr };
    if (index < 0) opts.push(o);
    else opts[index] = o;
    opts.sort((a, b) => (a.min === 0) - (b.min === 0) || a.min - b.min); // permanent last
  }
  saveSettings({ ...getSettings(), nvOptions: opts });
  ok(admin, "Night vision options saved.");
  log("ADMIN", admin.name, `night vision options: ${opts.map((o) => `${nvName(o.min)} $${o.price}`).join(", ")}`);
  editExtras(admin);
}

// ---------------------------------------------------------------- dashboard
const PAL_KEYS = Object.keys(PALETTES);
const COLORS = [["§7", "Gray"], ["§f", "White"], ["§8", "Dark gray"], ["§e", "Yellow"], ["§6", "Gold"], ["§b", "Aqua"],
  ["§d", "Pink"], ["§a", "Green"], ["§c", "Red"], ["§9", "Blue"]];
async function editDashboard(admin) {
  if (!guard(admin)) return;
  const s = { ...dashDefaults, ...getSettings() };
  const lines = { ...dashDefaults.dbLines, ...(s.dbLines ?? {}) };
  const form = new ModalFormData().title("Dashboard")
    .textField(`Server name (now: ${gradient(s.dbName, s.dbPalette, s.dbBold)}§r)`, "『Zyther SMP²』", { defaultValue: s.dbName })
    .dropdown("Name colors", PAL_KEYS.map((k) => gradient(k[0].toUpperCase() + k.slice(1), k, false)), { defaultValueIndex: Math.max(0, PAL_KEYS.indexOf(s.dbPalette)) })
    .toggle("Bold name", { defaultValue: !!s.dbBold })
    .dropdown("Label color", COLORS.map(([c, n]) => c + n), { defaultValueIndex: Math.max(0, COLORS.findIndex(([c]) => c === s.dbLabel)) })
    .dropdown("Value color", ["§aAuto §7(each stat its own color)", ...COLORS.map(([c, n]) => c + n)],
      { defaultValueIndex: s.dbValue === "auto" ? 0 : 1 + Math.max(0, COLORS.findIndex(([c]) => c === s.dbValue)) })
    .textField("Footer (empty = none, § for colors)", "", { defaultValue: s.dbFooter ?? "" });
  for (const [k, label] of Object.entries(LINES)) form.toggle(`Show: ${label}`, { defaultValue: !!lines[k] });
  form.toggle("Styled death & kill messages (replaces vanilla)", { defaultValue: !!s.dbDeathMsgs });
  const res = await showForced(admin, form);
  if (!res || res.canceled) return openEdit(admin);
  const v = res.formValues;
  const keys = Object.keys(LINES);
  const newLines = {};
  keys.forEach((k, i) => (newLines[k] = !!v[6 + i]));
  const next = {
    ...getSettings(),
    dbName: String(v[0]).trim() || dashDefaults.dbName,
    dbPalette: PAL_KEYS[v[1]] ?? "zyther",
    dbBold: !!v[2],
    dbLabel: COLORS[v[3]]?.[0] ?? "§7",
    dbValue: v[4] === 0 ? "auto" : COLORS[v[4] - 1]?.[0] ?? "auto",
    dbFooter: String(v[5] ?? ""),
    dbLines: newLines,
    dbDeathMsgs: !!v[6 + keys.length],
  };
  saveSettings(next);
  applyDeathMessageRule();
  redrawAll();
  ok(admin, `Dashboard saved: ${gradient(next.dbName, next.dbPalette, next.dbBold)}`);
  log("ADMIN", admin.name, `dashboard: name "${next.dbName}", ${next.dbPalette}`);
  openEdit(admin);
}

// ---------------------------------------------------------------- auction house
function ahAdmin(admin, page) {
  if (!guard(admin)) return;
  const L = ahListings();
  const list = L.players;
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§lAH » Player Listings §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach((l, i) => {
    f.set(i, {
      ...slotFor(l, admin, ["§cClick to remove", "§7(item goes back to the seller)"]),
      onClick: (p) => confirm(p, "Remove this listing?", (q) => {
        const x = adminRemoveListing(l.id);
        if (x) {
          ok(q, "Listing removed.");
          log("ADMIN", q.name, `removed AH listing of ${x.seller} (${x.price})`);
        }
        ahAdmin(q, page);
      }, (q) => ahAdmin(q, page)),
    });
  });
  if (!list.length) f.set(22, { icon: UNKNOWN_ICON, name: "§7No player listings" });
  const s = getSettings();
  f.set(45, back(openEdit));
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => ahAdmin(p, page - 1) });
  f.set(47, {
    icon: icon("minecraft:comparator"),
    name: "§b§lAH Settings",
    lore: [`Bots: ${s.ahBots ? "§aON" : "§cOFF"}`, `Bot listings: §f${s.ahBotListings}`, `Bots spend per seller/day: ${fmt(s.ahBotBudget)}`,
      `Max listings/player: §f${s.ahMaxListings}`, `Listing time: §f${s.ahHours}h`, `Tax: §f${s.ahTax}%`, `XP lowest price: §f$${s.ahXpMin ?? 6}§7/XP`, "", "§eClick to edit"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Auction House Settings")
        .toggle("Bots (random sellers & buyers)", { defaultValue: !!s.ahBots })
        .slider("Bot listings on the market", 0, 300, { valueStep: 10, defaultValue: s.ahBotListings })
        .textField("Max $ bots spend on one seller per day", "25000", { defaultValue: String(s.ahBotBudget) })
        .slider("Max listings per player", 1, 50, { valueStep: 1, defaultValue: s.ahMaxListings })
        .slider("Listing time (hours)", 1, 168, { valueStep: 1, defaultValue: s.ahHours })
        .slider("Tax on sales (%)", 0, 30, { valueStep: 1, defaultValue: s.ahTax })
        .textField("Lowest XP price ($ per 1 XP) - stops cheap XP trading", "6", { defaultValue: String(s.ahXpMin ?? 6) }));
      if (res && !res.canceled) {
        const [bots, n, budget, maxL, hours, tax, xpMin] = res.formValues;
        const xm = Number(xpMin);
        const b = Math.floor(Number(budget));
        saveSettings({ ...getSettings(), ahBots: !!bots, ahBotListings: Number(n), ahBotBudget: b >= 0 ? b : s.ahBotBudget,
          ahMaxListings: Number(maxL), ahHours: Number(hours), ahTax: Number(tax), ahXpMin: xm > 0 ? Math.round(xm * 100) / 100 : s.ahXpMin ?? 6 });
        ok(p, "Auction house settings saved.");
        log("ADMIN", p.name, `AH settings: bots ${bots ? "on" : "off"}, ${n} listings, budget ${b}, max ${maxL}, ${hours}h, tax ${tax}%`);
      }
      ahAdmin(p, page);
    },
  });
  f.set(49, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lClear Bot Listings",
    lore: [`${L.bots.length} bot listings`, "§7New ones appear over time"],
    onClick: (p) => {
      clearBotListings();
      ok(p, "Bot listings cleared.");
      log("ADMIN", p.name, "cleared AH bot listings");
      ahAdmin(p, page);
    },
  });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => ahAdmin(p, page + 1) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- shop layout
function editLayout(admin) {
  if (!guard(admin)) return;
  const f = new ChestForm("§8§lEdit » Shop Layout");
  shopCategories().slice(0, 45).forEach((c, i) => {
    f.set(i, {
      icon: c.icon,
      name: c.name + (c.hidden ? " §c(hidden)" : ""),
      lore: [`Row: ${GROUP_NAME[c.group] ?? c.group}`, `Position: §f${c.pos}`, `${c.all.length} items`, "", "§eClick to edit"],
      onClick: (p) => editCategory(p, c),
    });
  });
  f.set(45, back(openEdit));
  f.set(53, close());
  f.bottomBar().show(admin);
}

async function editCategory(admin, c) {
  const e0 = getPriceEdits().cats[c.id] ?? {};
  const res = await showForced(admin, new ModalFormData()
    .title(`Category: ${c.defName.replace(/§./g, "")}`)
    .textField("Name (colors with §, empty = default)", c.defName, { defaultValue: e0.name ?? "" })
    .textField("Position (lower = first)", "0", { defaultValue: String(c.pos) })
    .toggle("Hide this category", { defaultValue: !!e0.hidden })
    .toggle("Reset to default", { defaultValue: false }));
  if (!res || res.canceled) return editLayout(admin);
  const [name, pos, hidden, reset] = res.formValues;
  const edits = getPriceEdits();
  if (reset) delete edits.cats[c.id];
  else edits.cats[c.id] = { name: String(name).trim() || undefined, pos: Number.isFinite(Number(pos)) ? Number(pos) : c.pos, hidden: !!hidden };
  savePriceEdits(edits);
  invalidateShop();
  ok(admin, `Category §e${c.defName}§r saved.`);
  log("ADMIN", admin.name, `edited category ${c.id}${reset ? " (reset)" : `: pos ${pos}${hidden ? ", hidden" : ""}`}`);
  editLayout(admin);
}

// ---------------------------------------------------------------- spawners & farms (v3.27: the new stacked ones)
function placedCount(id) {
  return Object.values(genRegistry()).filter((e) => e.t === id).reduce((a, e) => a + (e.n ?? 1), 0);
}

function genAdmin(admin, goBack = openEdit) {
  if (!guard(admin)) return;
  const f = new ChestForm("§8§lEdit » Spawners & Farms");
  generatorDefs().slice(0, 45).forEach((d, i) => {
    f.set(i, {
      icon: d.icon,
      name: (d.enabled ? "" : "§c✘ §7") + (d.edited ? "§e✎ §f" : "§f") + d.name,
      lore: [
        `Price: ${fmt(catalogItem(d.id)?.buy ?? d.price)}`,
        `Speed: §f${ratePerHour(d)}§7 ${d.kind === "farm" ? "cycles" : "kills"}/h each${d.rate ? " §e(own)" : ""}`,
        `XP: §f${d.xp}§7 per ${d.kind === "farm" ? "cycle" : "kill"}`,
        `Drops: §f${d.loot.length} items`,
        `Placed: §f${placedCount(d.id)}`,
        d.enabled ? "§aOn" : "§cOff (makes nothing, hidden in shop)",
        "", "§eClick to edit",
      ],
      onClick: (p) => genEditor(p, d.id),
    });
  });
  const c = generatorConfig();
  f.set(45, back(goBack));
  f.set(47, {
    icon: icon("minecraft:clock"),
    name: "§b§lSettings",
    lore: [`Monsters: §f${c.rate}§7 kills/h each`, `Animals: §f${c.animalPct}%§7 of that`, `Farms: §f${c.farmRate}§7 cycles/h each`, `Storage: §f${c.hours}§7 hours of loot`,
      `Most in one block: §f${c.stackMax}`, `Pick up: ${c.anyoneBreak ? "§eanyone" : "§aowner + admins"}`, "", "§eClick to edit"],
    onClick: (p) => genSettings(p, goBack),
  });
  f.set(49, {
    icon: icon("minecraft:spyglass"),
    name: "§e§lAll Placed",
    lore: [`${Object.keys(genRegistry()).length} placed in the world`, "", "§eClick to see them"],
    onClick: (p) => placedList(p, null, 0),
  });
  f.set(51, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lReset All",
    lore: ["Undo every spawner/farm edit"],
    onClick: (p) => confirm(p, "Reset all spawners & farms?", (q) => {
      saveGenEdits({});
      invalidateShop();
      log("ADMIN", q.name, "reset all spawner/farm edits");
      ok(q, "Spawners & farms reset to default.");
      genAdmin(q, goBack);
    }, (q) => genAdmin(q, goBack)),
  });
  f.set(53, close());
  f.bottomBar().show(admin);
}

const genDef = (id) => generatorDefs().find((d) => d.id === id);
function editGen(id, change) {
  const e = getGenEdits();
  e[id] = { ...(e[id] ?? {}), ...change };
  saveGenEdits(e);
  invalidateShop();
}

function genEditor(admin, id) {
  if (!guard(admin)) return;
  const d = genDef(id);
  const f = new ChestForm(`§8§l${d.name}`);
  f.set(4, { icon: d.icon, name: `§e§l${d.name}`, lore: [d.kind === "farm" ? "Farm" : "Spawner", d.enabled ? "§aOn" : "§cOff"] });
  f.set(20, {
    icon: icon("minecraft:emerald"),
    name: "§a§lPrice, Speed, XP & On/Off",
    lore: [`Price: ${fmt(catalogItem(id)?.buy ?? d.price)}`, `Speed: §f${ratePerHour(d)}/h each`, `XP: §f${d.xp}`, "", "§eClick to edit"],
    onClick: async (p) => {
      const form = new ModalFormData().title(d.name)
        .textField(`Price (default $${d.base.price})`, "price", { defaultValue: String(catalogItem(id)?.buy ?? d.price) })
        .textField(`${d.kind === "farm" ? "Cycles" : "Kills"} per hour for ONE (0 = the general speed)`, "0", { defaultValue: String(d.rate ?? 0) })
        .textField(`XP per ${d.kind === "farm" ? "cycle" : "kill"} (default ${d.base.xp})`, "xp", { defaultValue: String(d.xp) })
        .toggle("On (makes loot and is in the shop)", { defaultValue: d.enabled });
      const res = await showForced(p, form);
      if (res && !res.canceled) {
        const [price, rate, xp, on] = res.formValues;
        const pr = Math.floor(Number(price)), x = Math.floor(Number(xp)), r = Math.floor(Number(rate));
        if (!(pr >= 1) || !(x >= 0) || !(r >= 0) || r > 100000) fail(p, "Enter valid numbers.");
        else {
          const pe = getPriceEdits();
          if (pr !== d.base.price) pe.prices[id] = [pr, 0];
          else delete pe.prices[id];
          savePriceEdits(pe);
          editGen(id, { xp: x, enabled: !!on, rate: r > 0 ? r : null });
          ok(p, `§e${d.name}§r saved.`);
          log("ADMIN", p.name, `edited ${d.name}: price $${pr}, ${r > 0 ? r + "/h" : "general speed"}, xp ${x}, ${on ? "on" : "off"}`);
        }
      }
      genEditor(p, id);
    },
  });
  f.set(22, {
    icon: icon("minecraft:chest"),
    name: "§6§lDrops",
    lore: d.loot.map(([it, lo, hi, ch]) => `§f${prettyName(it)} §8${lo}-${hi} (${Math.round(ch * 1000) / 10}%)`).concat(["", "§eClick to edit"]),
    onClick: (p) => lootEditor(p, id),
  });
  f.set(24, {
    icon: icon("minecraft:spyglass"),
    name: "§b§lPlaced",
    lore: [`${placedCount(id)} in the world`, "", "§eClick to see them"],
    onClick: (p) => placedList(p, id, 0),
  });
  f.set(31, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lReset to default",
    onClick: (p) => {
      const e = getGenEdits();
      delete e[id];
      saveGenEdits(e);
      const pe = getPriceEdits();
      delete pe.prices[id];
      savePriceEdits(pe);
      invalidateShop();
      ok(p, `§e${d.name}§r reset.`);
      log("ADMIN", p.name, `reset ${d.name}`);
      genEditor(p, id);
    },
  });
  f.set(45, back((p) => genAdmin(p)));
  f.set(53, close());
  f.border().show(admin);
}

function lootEditor(admin, id) {
  if (!guard(admin)) return;
  const d = genDef(id);
  const loot = d.loot.map((x) => [...x]);
  const f = new ChestForm(`§8§l${d.name} » Drops`);
  loot.slice(0, 45).forEach(([it, lo, hi, ch], i) => {
    f.set(i, {
      icon: getIcon(it) ?? UNKNOWN_ICON,
      amount: hi,
      name: `§f${prettyName(it)}`,
      lore: [`Amount: §f${lo}-${hi}`, `Chance: §f${Math.round(ch * 1000) / 10}%`, "", "§eClick to edit / remove"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title(prettyName(it))
          .textField("Min amount", "0", { defaultValue: String(lo) })
          .textField("Max amount", "1", { defaultValue: String(hi) })
          .textField("Chance % (0.1 - 100)", "100", { defaultValue: String(Math.round(ch * 1000) / 10) })
          .toggle("Remove this drop", { defaultValue: false }));
        if (res && !res.canceled) {
          const [a, b, c, del] = res.formValues;
          if (del) loot.splice(i, 1);
          else {
            const mn = Math.floor(Number(a)), mx = Math.floor(Number(b)), chn = Number(c) / 100;
            if (!(mn >= 0) || !(mx >= mn) || !(mx > 0) || !(chn > 0 && chn <= 1)) {
              fail(p, "Invalid values.");
              return lootEditor(p, id);
            }
            loot[i] = [it, mn, mx, chn];
          }
          editGen(id, { loot });
          log("ADMIN", p.name, `edited ${d.name} drops`);
        }
        lootEditor(p, id);
      },
    });
  });
  f.set(45, back((p) => genEditor(p, id)));
  f.set(49, {
    icon: "textures/smp/pane_lime",
    name: "§a§lAdd Drop",
    lore: ["Add any item to this", "spawner/farm's drops", "", "§eClick to add"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Add Drop")
        .textField("Item id (e.g. diamond, iron_ingot)", "diamond")
        .textField("Min amount", "1", { defaultValue: "1" })
        .textField("Max amount", "1", { defaultValue: "1" })
        .textField("Chance % (0.1 - 100)", "100", { defaultValue: "100" }));
      if (res && !res.canceled) {
        let [raw, a, b, c] = res.formValues;
        raw = String(raw).trim().toLowerCase().replace(/\s+/g, "_");
        const itemId = raw.includes(":") ? raw : "minecraft:" + raw;
        let valid = false;
        try {
          valid = !!ItemTypes.get(itemId);
        } catch {}
        const mn = Math.floor(Number(a)), mx = Math.floor(Number(b)), chn = Number(c) / 100;
        if (!valid) fail(p, `Unknown item: ${itemId}`);
        else if (!(mn >= 0) || !(mx >= mn) || !(mx > 0) || !(chn > 0 && chn <= 1)) fail(p, "Invalid values.");
        else {
          loot.push([itemId, mn, mx, chn]);
          editGen(id, { loot });
          ok(p, `Added §e${prettyName(itemId)}§r to ${d.name}`);
          log("ADMIN", p.name, `added ${itemId} to ${d.name} drops`);
        }
      }
      lootEditor(p, id);
    },
  });
  f.set(53, close());
  f.bottomBar().show(admin);
}

async function genSettings(admin, goBack) {
  const c = generatorConfig();
  const res = await showForced(admin, new ModalFormData().title("Spawner & Farm Settings")
    .textField("Monster spawners: kills per hour (for ONE)", "150", { defaultValue: String(c.rate) })
    .slider("Animal spawners: % of the monster speed", 10, 100, { valueStep: 5, defaultValue: c.animalPct })
    .textField("Farms: cycles per hour (for ONE)", "120", { defaultValue: String(c.farmRate) })
    .slider("Storage: hours of loot (then it stops until collected)", 1, 72, { valueStep: 1, defaultValue: c.hours })
    .slider("Most spawners in one block (stack)", 1, 256, { valueStep: 1, defaultValue: c.stackMax })
    .toggle("Anyone can pick up anyone's spawner (off = owner + admins only)", { defaultValue: c.anyoneBreak }));
  if (res && !res.canceled) {
    const [rate, ap, frate, hours, stack, anyone] = res.formValues;
    const r = Math.floor(Number(rate)), fr = Math.floor(Number(frate));
    if (!(r >= 1 && r <= 100000) || !(fr >= 1 && fr <= 100000)) fail(admin, "Enter valid numbers (1 - 100000).");
    else {
      saveSettings({ ...getSettings(), spRate: r, spAnimalPct: Number(ap), spFarmRate: fr, spHours: Number(hours), genStackMax: Number(stack), spAnyoneBreak: !!anyone });
      ok(admin, "Spawner & farm settings saved.");
      log("ADMIN", admin.name, `spawner settings: ${r}/h, animals ${ap}%, farms ${fr}/h, ${hours}h storage, stack ${stack}, pick up ${anyone ? "anyone" : "owner"}`);
    }
  }
  genAdmin(admin, goBack);
}

function placedList(admin, typeId, page) {
  if (!guard(admin)) return;
  const all = Object.entries(genRegistry()).filter(([, e]) => !typeId || e.t === typeId);
  const pages = Math.max(1, Math.ceil(all.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§lPlaced ${typeId ? genDef(typeId).name : "Spawners & Farms"} §r§8(${page + 1}/${pages})`);
  all.slice(page * 45, page * 45 + 45).forEach(([key, e], i) => {
    const at = parseKey(key);
    const d = genDef(e.t);
    f.set(i, {
      icon: d?.icon ?? UNKNOWN_ICON,
      amount: Math.min(64, e.n ?? 1),
      name: `§f${d?.name ?? e.t}`,
      lore: [`Owner: §f${e.o ?? "?"}`, `Inside: §f${e.n ?? 1}`, `${DIM[at.dim] ?? at.dim}: §f${at.x} ${at.y} ${at.z}`, "", "§eClick for options"],
      onClick: (p) => placedActions(p, key, () => placedList(p, typeId, page)),
    });
  });
  if (!all.length) f.set(22, { icon: UNKNOWN_ICON, name: "§7None placed" });
  f.set(45, back((p) => (typeId ? genEditor(p, typeId) : genAdmin(p))));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => placedList(p, typeId, page - 1) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => placedList(p, typeId, page + 1) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

function placedActions(admin, key, goBack) {
  const e = genRegistry()[key];
  if (!e) return goBack();
  const at = parseKey(key);
  const d = genDef(e.t);
  const info = generatorInfo(key);
  const f = new ChestForm(`§8§l${d?.name ?? "Generator"}`);
  f.set(4, { icon: d?.icon ?? UNKNOWN_ICON, name: `§e${d?.name}`, lore: [`Owner: §f${e.o}`, `Inside: §f${e.n ?? 1}`, info ? `Storage: §f${info.pct}%§7 (${info.items} items, ${info.xp} XP)` : "", `${DIM[at.dim] ?? at.dim}: §f${at.x} ${at.y} ${at.z}`].filter((l) => l !== "") });
  f.set(20, { icon: icon("minecraft:chest"), name: "§a§lOpen", lore: ["See / take what is inside"], onClick: (p) => openGenerator(p, key) });
  f.set(22, {
    icon: "textures/items/ender_pearl",
    name: "§b§lTeleport",
    onClick: (p) => {
      p.teleport({ x: at.x + 0.5, y: at.y + 1, z: at.z + 0.5 }, { dimension: world.getDimension(at.dim) });
      log("ADMIN", p.name, `teleported to ${d?.name} at ${at.x} ${at.y} ${at.z}`);
    },
  });
  f.set(24, {
    icon: icon("minecraft:hopper") ?? UNKNOWN_ICON,
    name: "§d§lSet How Many Inside",
    onClick: async (p) => {
      const max = generatorConfig().stackMax;
      const res = await showForced(p, new ModalFormData().title("How many inside")
        .slider("Spawners in this block", 1, max, { valueStep: 1, defaultValue: Math.min(e.n ?? 1, max) }));
      if (res && !res.canceled) {
        setStack(key, Number(res.formValues[0]));
        ok(p, `Now §d${res.formValues[0]}§r inside`);
        log("ADMIN", p.name, `set ${d?.name} of ${e.o} at ${at.x} ${at.y} ${at.z} to ${res.formValues[0]} inside`);
      }
      placedActions(p, key, goBack);
    },
  });
  f.set(31, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lRemove",
    lore: ["Removes it with everything", "inside (nothing drops)"],
    onClick: (p) => confirm(p, "Remove it?", (q) => {
      removeGenerator(key, { setAir: true });
      ok(q, "Removed.");
      log("ADMIN", q.name, `removed ${d?.name} ×${e.n ?? 1} of ${e.o} at ${at.x} ${at.y} ${at.z}`);
      goBack();
    }, (q) => placedActions(q, key, goBack)),
  });
  f.set(45, back(goBack));
  f.set(53, close());
  f.border().show(admin);
}

async function editMoney(admin, target) {
  if (!guard(admin)) return;
  const res = await showForced(admin, new ModalFormData()
    .title(`${target.name}'s money`)
    .textField(`Current balance: $${getMoney(target)}\nNew balance:`, "amount", { defaultValue: String(getMoney(target)) }));
  if (!res || res.canceled) return openEdit(admin);
  const v = Math.floor(Number(res.formValues[0]));
  if (!(v >= 0)) {
    fail(admin, "Enter a number (0 or more).");
    return openEdit(admin);
  }
  if (!target.isValid) return fail(admin, "That player left.");
  const before = getMoney(target);
  setMoney(target, v);
  ok(admin, `§e${target.name}§r now has ${fmt(v)}`);
  log("ADMIN", admin.name, `set ${target.name}'s money $${before} -> $${v}`);
  openEdit(admin);
}

async function editSettings(admin) {
  if (!guard(admin)) return;
  const s = getSettings();
  const res = await showForced(admin, new ModalFormData()
    .title("Server Settings")
    .textField("Start money for new players", "100", { defaultValue: String(s.startMoney) })
    .slider("Max homes per player", 1, 20, { valueStep: 1, defaultValue: s.maxHomes })
    .slider("Teleport request time (seconds)", 10, 300, { valueStep: 10, defaultValue: s.tpaSeconds })
    .toggle("Allow Auto Sell", { defaultValue: s.autoSell })
    .toggle("Ban bundles (remove them everywhere)", { defaultValue: s.banBundles })
    .slider("Hopper speed (x vanilla, 1 = normal)", 1, 20, { valueStep: 1, defaultValue: s.hopperSpeed ?? 10 })
    .slider("Villagers restock every (minutes)", 1, 120, { valueStep: 1, defaultValue: s.villagerRestockMin ?? 10 })
    .toggle("Restock all villagers now", { defaultValue: false }));
  if (!res || res.canceled) return openEdit(admin);
  const [start, homes, tpa, auto, bundles, hopper, restock, restockNowToggle] = res.formValues;
  const startMoney = Math.floor(Number(start));
  const next = { ...s, startMoney: startMoney >= 0 ? startMoney : s.startMoney, maxHomes: Number(homes), tpaSeconds: Number(tpa), autoSell: !!auto, banBundles: !!bundles,
    hopperSpeed: Number(hopper), villagerRestockMin: Number(restock) };
  if (restock !== s.villagerRestockMin) world.setDynamicProperty("smp:restock", Date.now() + Number(restock) * 60000);
  if (restockNowToggle) ok(admin, `Restocked §e${restockNow()}§r villagers.`);
  saveSettings(next);
  ok(admin, "Settings saved.");
  log("ADMIN", admin.name, `settings: start $${next.startMoney}, homes ${next.maxHomes}, tpa ${next.tpaSeconds}s, autosell ${next.autoSell ? "on" : "off"}, bundle ban ${next.banBundles ? "on" : "off"}`);
  openEdit(admin);
}
export { viewInventory as adminViewInventory, viewEnder as adminViewEnder };
