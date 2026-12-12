import { setSpawnCmd } from "./spawn.js";
import { staffChat, report, openReports, watch, crateGive, endCommand, backSet } from "./staffcmds.js";
import { setWarpCmd, delWarpCmd } from "./warps.js";
import { goClanHome, topClans } from "./clans.js";
import { whisper, reply, openWhisperLog, openCreativeLog } from "./stafflogs.js";
import { endOpen, setEndOpen } from "./endlock.js";
import { isStaff } from "./ranks.js";
import { sumoBlocks, joinSumo, leaveSumo, openSumo } from "./sumo.js";
import { openBounty } from "./bounty.js";
import { openHealthBar } from "./hpbar.js";
import { openCrates } from "./crates.js";
import { openWarps, goWarp } from "./warps.js";
import { arenaBlocks, leaveArena, openArenas } from "./arenas.js";
import {
  system,
  world,
  Player,
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
} from "@minecraft/server";
import { openShop, openSell, sellInventory, sellHand, setShopAHLink } from "./shop.js";
import { autoSellCommand } from "./autosell.js";
import { openAH, sellHand as ahSellHand } from "./auction.js";
import { startMoney, setMoney, addMoney, getMoney, rememberName } from "./economy.js";
import {
  openMenu, openHomes, setHome, delHome, goHome, setSpawn, goSpawn, openPay,
  sendTpa, tpAccept, tpDeny, openTpa, showCommands, pay, showMoney, openBaltop,
} from "./social.js";
import { fmt, ok, fail } from "./utils.js";
import { log } from "./logs.js";
import "./chests.js";
import "./bundles.js";
import "./border.js";
import "./generators.js";
import "./ranks.js";
import "./worldrules.js";
import "./hoppers.js";
import "./holograms.js";
import { openDashboard } from "./dashboard.js";
import { goBack, nvCommand } from "./extras.js";
import { openCrowns } from "./crowns.js";
import { BLOCKED_IN_EVENT, inEvent, joinEvent, leaveEvent, eventState, dcfg } from "./events.js";
import { openAdminCommand } from "./admin.js";
import "./combat.js";
import "./iteminfo.js";
import { openDaily, openKits } from "./rewards.js";
import { openTools, toolCommand, cycleOutline } from "./tools.js";
import { openRtp, startRtp } from "./rtp.js";
import { openClan, clanChat } from "./clans.js";
import { openUpgrade } from "./upgrade.js";
import { openSettings, setSettingsLinks } from "./prefs.js";
import { RANKS, openRanks, setRank, rankById } from "./playerranks.js";
import { freeOn } from "./tools.js";
import "./regen.js";
import "./punish.js";
import "./lagguard.js";
import "./roulette.js";
import "./special.js";
import "./lifesteal.js";
import "./spawnzone.js";
import "./leaderboards.js";
import "./mobcap.js";
import "./windfix.js";
import "./zones.js";
import "./newbie.js";
import { crownOff, toggleCrown } from "./crowns.js";

/** an online player from a typed name (exact, else the only one that starts with / contains it) */
function findPlayer(name) {
  const n = String(name ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!n) return undefined;
  const all = world.getAllPlayers();
  const exact = all.find((p) => p.name.toLowerCase() === n);
  if (exact) return exact;
  const starts = all.filter((p) => p.name.toLowerCase().startsWith(n));
  if (starts.length === 1) return starts[0];
  const has = all.filter((p) => p.name.toLowerCase().includes(n));
  return has.length === 1 ? has[0] : undefined;
}
const UI_HINT = "§7Close the chat to open the menu.";

/** Wrap a handler: players only, run outside the read-only command context. */
function forPlayer(fn, opensUi = false) {
  return (origin, ...args) => {
    const p = origin.sourceEntity;
    if (!(p instanceof Player)) return { status: CustomCommandStatus.Failure, message: "Only players can use this command." };
    system.run(() => fn(p, ...args));
    return { status: CustomCommandStatus.Success, message: opensUi ? UI_HINT : undefined };
  };
}

system.beforeEvents.startup.subscribe(({ customCommandRegistry: reg }) => {
  reg.registerEnum("smp:sellmode", ["gui", "hand", "all"]);
  reg.registerEnum("smp:ecoaction", ["give", "take", "set"]);
  reg.registerEnum("smp:onoff", ["on", "off"]);
  reg.registerEnum("smp:ahaction", ["sell", "open"]);
  reg.registerEnum("smp:eventaction", ["join", "leave", "info"]);
  reg.registerEnum("smp:tool", ["timber", "vein", "hammer", "chestsell", "smelter", "magnet"]);
  reg.registerEnum("smp:autoword", ["sell", "on", "off"]);
  reg.registerEnum("smp:rtpmode", ["surface", "cave"]);
  reg.registerEnum("smp:arenaaction", ["leave", "menu"]);
  reg.registerEnum("smp:sumoaction", ["join", "leave"]);
  reg.registerEnum("smp:rankid", [...RANKS.map((r) => r.id), "none"]);

  const cmd = (name, description, handler, { perm = CommandPermissionLevel.Any, mandatory, optional } = {}) => {
    const def = { name: `smp:${name}`, description, permissionLevel: perm, cheatsRequired: false };
    if (BLOCKED_IN_EVENT.has(def.name)) {
      const inner = handler;
      handler = (origin, ...args) => {
        const p = origin.sourceEntity;
        if (p instanceof Player && inEvent(p)) return { status: CustomCommandStatus.Failure, message: "§cYou can't use this during Death Fight." };
        return inner(origin, ...args);
      };
    }
    {
      const inner = handler;
      handler = (origin, ...args) => {
        const p = origin.sourceEntity;
        const msg = p instanceof Player ? arenaBlocks(p, def.name) ?? sumoBlocks(p, def.name) : null;
        if (msg) return { status: CustomCommandStatus.Failure, message: msg };
        return inner(origin, ...args);
      };
    }
    if (mandatory) def.mandatoryParameters = mandatory;
    if (optional) def.optionalParameters = optional;
    // one command that can't be registered (e.g. the same name in another add-on)
    // must never stop all the commands after it
    try {
      reg.registerCommand(def, handler);
    } catch (e) {
      console.warn(`[SMP] /${name} could not be registered: ${e}`);
    }
  };
  const P = (name) => ({ type: CustomCommandParamType.PlayerSelector, name });
  const I = (name) => ({ type: CustomCommandParamType.Integer, name });
  const S = (name) => ({ type: CustomCommandParamType.String, name });

  cmd("menu", "Open the SMP menu", forPlayer(openMenu, true));
  cmd("shop", "Open the shop", forPlayer(openShop, true));
  cmd(
    "sell",
    "Sell items: gui / hand / all (all = everything except the hotbar)",
    forPlayer((p, mode) => {
      if (mode === "hand") sellHand(p);
      else if (mode === "all") sellInventory(p); // everything except the hotbar
      else openSell(p);
    }, true),
    { optional: [{ type: CustomCommandParamType.Enum, name: "smp:sellmode" }] }
  );
  cmd("autosell", "Auto sell menu (or on / off)", forPlayer((p, mode) => autoSellCommand(p, mode), true), {
    optional: [{ type: CustomCommandParamType.Enum, name: "smp:onoff" }],
  });
  cmd("opr", "Admin panel (operators only)", forPlayer(openAdminCommand, true), { perm: CommandPermissionLevel.GameDirectors });
  cmd(
    "ah",
    "Auction house (or: /ah sell <price>)",
    forPlayer((p, action, price) => (action === "sell" ? ahSellHand(p, price) : openAH(p)), true),
    { optional: [{ type: CustomCommandParamType.Enum, name: "smp:ahaction" }, I("price")] }
  );
  cmd("dashboard", "Dashboard: show/hide, move it, leaderboards", forPlayer(openDashboard, true));
  cmd("back", "Go back to where you died / last teleported", forPlayer(goBack, true));
  cmd("crowns", "Crowns: holders, perks, get yours back", forPlayer(openCrowns, true));
  cmd("sumo", "Sumo event (/sumo join, /sumo leave)", forPlayer((p, act) => (act === "join" ? joinSumo(p) : act === "leave" ? leaveSumo(p) : openSumo(p)), true), {
    optional: [{ type: CustomCommandParamType.Enum, name: "smp:sumoaction" }],
  });
  cmd("arena", "Fighting arenas (or /arena leave)", forPlayer((p, act) => (act === "leave" ? leaveArena(p) : openArenas(p)), true), {
    optional: [{ type: CustomCommandParamType.Enum, name: "smp:arenaaction" }],
  });
  cmd(
    "event",
    "Events: /event join | leave | info",
    forPlayer((p, action) => {
      if (action === "join") return joinEvent(p);
      if (action === "leave") return leaveEvent(p);
      const s = eventState(), c = dcfg();
      const names = [...s.players.values()].map((r) => (r.alive ? "§a" : "§8") + r.name).join("§7, ");
      p.sendMessage(`§c§l⚔ Death Fight §r§7— ${s.phase === "idle" ? "no event right now" : s.phase === "lobby" ? "§aopen! §e/event join" : "§crunning"}\n` +
        `§7Players (${s.players.size}): ${names || "§8none"}\n§7Winner: §6${fmt(c.dfWinPrize)} §7· everyone else: §6${fmt(c.dfJoinPrize)}`);
    }),
    { optional: [{ type: CustomCommandParamType.Enum, name: "smp:eventaction" }] }
  );
  cmd("nv", "Night vision (or: /nv on, /nv off)", forPlayer((p, mode) => nvCommand(p, mode), true), {
    optional: [{ type: CustomCommandParamType.Enum, name: "smp:onoff" }],
  });
  cmd("board", "Dashboard (same as /dashboard)", forPlayer(openDashboard, true));
  cmd("daily", "Daily reward (keep your streak!)", forPlayer(openDaily, true));
  cmd("kit", "Free kits", forPlayer(openKits, true));
  cmd("kits", "Free kits", forPlayer(openKits, true));
  cmd("tools", "Timber, Vein Miner, Magnet (or /tools <name> to switch)", forPlayer((p, t) => (t ? toolCommand(p, t) : openTools(p)), true), {
    optional: [{ type: CustomCommandParamType.Enum, name: "smp:tool" }],
  });
  // shortcuts
  cmd("mining", "Mining tools: Timber, Vein Miner, Hammer 3x3, Magnet", forPlayer(openTools, true));
  cmd("timber", "Switch Timber on / off", forPlayer((p) => toolCommand(p, "timber"), true));
  cmd("vein", "Switch Vein Miner on / off", forPlayer((p) => toolCommand(p, "vein"), true));
  cmd("veinminer", "Switch Vein Miner on / off", forPlayer((p) => toolCommand(p, "vein"), true));
  cmd("hammer", "Switch the 3x3 Hammer on / off", forPlayer((p) => toolCommand(p, "hammer"), true));
  cmd("magnet", "Switch the Magnet on / off", forPlayer((p) => toolCommand(p, "magnet"), true));
  cmd("chestsell", "Chest Sell: rent it / switch on / off", forPlayer((p) => toolCommand(p, "chestsell"), true));
  cmd("smelter", "Smelter: rent it / switch on / off", forPlayer((p) => toolCommand(p, "smelter"), true));
  cmd("outline", "Change the block outline colour (or turn it off)", forPlayer((p) => cycleOutline(p)));
  // "/auto sell" (some keyboards put a space in /autosell) and /as
  cmd("auto", "Auto sell (/auto sell, /auto on, /auto off)", forPlayer((p, w) => autoSellCommand(p, w === "on" || w === "off" ? w : undefined), true), {
    optional: [{ type: CustomCommandParamType.Enum, name: "smp:autoword" }],
  });
  cmd("as", "Auto sell menu", forPlayer((p) => autoSellCommand(p), true));
  cmd("rtp", "Random teleport (surface / cave)", forPlayer((p, m) => (m ? startRtp(p, m === "cave") : openRtp(p)), true), {
    optional: [{ type: CustomCommandParamType.Enum, name: "smp:rtpmode" }],
  });
  cmd("clan", "Your clan", forPlayer(openClan, true));
  cmd("upgrade", "Upgrade the tool in your hand (5 stars of speed)", forPlayer(openUpgrade, true));
  cmd("settings", "Your settings: teleport requests, block a player, payments...", forPlayer(openSettings, true));
  cmd("ranks", "Server ranks: Silver to Legend and their perks", forPlayer((p) => openRanks(p), true));
  cmd("rank", "Server ranks: Silver to Legend and their perks", forPlayer((p) => openRanks(p), true));
  cmd(
    "setrank",
    "Give a server rank to a player (admin): /setrank <player> <rank|none>",
    forPlayer((p, targets, id) => {
      for (const t of targets ?? []) {
        setRank(p, t, id === "none" ? null : id);
        ok(p, `§e${t.name}§r: ${id === "none" ? "rank removed" : `now ${rankById(id)?.text ?? id}`}`);
      }
    }, true),
    { perm: CommandPermissionLevel.GameDirectors, mandatory: [P("player"), { type: CustomCommandParamType.Enum, name: "smp:rankid" }] }
  );
  // clan chat: every word is its own parameter, so a message works without "quotes"
  cmd("cc", "Clan chat: /cc <message>", forPlayer((p, ...w) => clanChat(p, w.filter((x) => x !== undefined).join(" "))), {
    mandatory: [S("message")],
    optional: Array.from({ length: 15 }, (_, i) => S("w" + (i + 2))),
  });
  cmd("money", "Show your balance", forPlayer(showMoney));
  cmd("baltop", "Richest players", forPlayer(openBaltop, true));
  cmd(
    "pay",
    "Send money to a player (/pay opens the pay menu)",
    // /pay → pay menu, /pay <name> → pay page for that player, /pay <name> <amount> → pays at once.
    // (the name is plain text, part of the name is enough; an empty / 0 amount opens the menu)
    forPlayer((p, name, amount) => {
      const t = findPlayer(name);
      if (name && !t) return fail(p, `No online player called §e${name}`);
      if (!(Number(amount) > 0)) return openPay(p, t);
      pay(p, t, amount);
    }, true),
    { optional: [S("player"), I("amount")] }
  );
  // v3.31: /home = your homes, /home <name> = go there, /sethome = add one, /dhome <name> = delete
  cmd("sethome", "Add a home here: /sethome [name]", forPlayer((p, name) => setHome(p, name)), { optional: [S("name")] });
  cmd("home", "Your homes (/home <name> = teleport)", forPlayer((p, name) => goHome(p, name), true), { optional: [S("name")] });
  cmd("homes", "Open homes menu", forPlayer((p) => openHomes(p), true));
  cmd("dhome", "Delete a home: /dhome <name>", forPlayer((p, name) => delHome(p, name), true), { optional: [S("name")] });
  cmd("delhome", "Delete a home (= /dhome)", forPlayer((p, name) => delHome(p, name), true), { optional: [S("name")] });
  cmd("spawn", "Teleport to spawn", forPlayer(goSpawn));
  cmd("warp", "Warps: /warp (menu) or /warp <name>", forPlayer((p, name) => (name ? goWarp(p, name) : openWarps(p)), true), { optional: [S("name")] });
  cmd("warps", "All the warps", forPlayer(openWarps, true));
  cmd("healthbar", "Health bars over players and mobs: style / off", forPlayer(openHealthBar, true));
  cmd("bounty", "Bounties: put money on a player's head", forPlayer(openBounty, true));
  cmd("crates", "Crates: keys, prizes, open", forPlayer(openCrates, true));
  cmd("endlock", "Open / close the End (admin)", forPlayer((p) => (isStaff(p) ? setEndOpen(p, !endOpen()) : p.sendMessage("§cOnly admins can do that."))));
  cmd("setspawn", "Set server spawn where you stand (admin)", forPlayer(setSpawnCmd));
  // /tpa → the menu (go to a player / bring a player here). A name: part of it is enough.
  const tpaTo = (here) => forPlayer((p, name) => {
    if (!name) return openTpa(p);
    const t = findPlayer(name);
    if (!t) return fail(p, `No online player called §e${name}`);
    sendTpa(p, t, here);
  }, true);
  cmd("tpa", "TPA menu: go to a player / bring one here (/tpa <player>)", tpaTo(false), { optional: [S("player")] });
  cmd("tphere", "Ask a player to teleport to you", tpaTo(true), { optional: [S("player")] });
  cmd("tpahere", "Ask a player to teleport to you (= /tphere)", tpaTo(true), { optional: [S("player")] });
  // v3.2: the commands of the old add-on
  cmd("commands", "All the commands", forPlayer(showCommands));
  cmd("bal", "Show your balance (= /money)", forPlayer(showMoney));
  cmd("clanhome", "Teleport to your clan home", forPlayer(goClanHome));
  cmd("clantop", "The top clans", forPlayer((p) => topClans(p, openClan), true));
  // a message of many words: one word per parameter, put back together
  const words = (n) => Array.from({ length: n }, (_, i) => S("w" + (i + 2)));
  const join = (w) => w.filter((x) => x !== undefined).join(" ");
  cmd("sc", "Staff chat: /sc <message> (only staff see it)", forPlayer((p, ...w) => staffChat(p, join(w))), { mandatory: [S("message")], optional: words(15) });
  cmd("report", "Report a player to the staff: /report <player> <reason>", forPlayer((p, name, ...why) => {
    const t = findPlayer(name);
    if (!t) return fail(p, name ? `No online player called §e${name}` : "Write: /report <player> <reason>");
    report(p, t, join(why));
  }), { optional: [S("player"), S("reason"), ...words(14)] });
  // v3.9: whispers (only the two players see them; the staff log keeps them)
  const wh = forPlayer((p, name, ...w) => {
    const t = findPlayer(name);
    if (!t) return fail(p, `No online player called §e${name}`);
    whisper(p, t, join(w));
  });
  cmd("whisper", "Whisper to a player: /whisper <player> <message>", wh, { mandatory: [S("player"), S("message")], optional: words(14) });
  cmd("dm", "Whisper to a player: /dm <player> <message>", wh, { mandatory: [S("player"), S("message")], optional: words(14) });
  cmd("r", "Answer the last whisper: /r <message>", forPlayer((p, ...w) => reply(p, join(w), findPlayer)), { mandatory: [S("message")], optional: words(15) });
  cmd("whispers", "Staff: the whisper log", forPlayer((p) => openWhisperLog(p), true));
  cmd("creativelog", "Staff: who went into creative and what they took", forPlayer((p) => openCreativeLog(p), true));
  cmd("reports", "Staff: the reports of the players", forPlayer(openReports, true));
  cmd("watch", "Staff: watch a player (spectator), /watch again = back", forPlayer((p, name) => watch(p, name ? findPlayer(name) : undefined)), { optional: [S("player")] });
  cmd("setwarp", "Staff: add a warp where you stand: /setwarp <name>", forPlayer((p, n) => setWarpCmd(p, n)), { mandatory: [S("name")] });
  cmd("deletewarp", "Staff: delete a warp: /deletewarp <name>", forPlayer((p, n) => delWarpCmd(p, n)), { mandatory: [S("name")] });
  cmd("crategive", "Staff: give crate keys: /crategive <player> [amount] [crate]", forPlayer((p, t, n, k) => crateGive(p, t, n, k)), { mandatory: [P("player")], optional: [I("amount"), S("crate")] });
  cmd("end", "Staff: the End: /end open | close | status | start <minutes> | cancel", forPlayer((p, a, m) => endCommand(p, a, m)), { optional: [S("action"), I("minutes")] });
  cmd("backset", "Staff: /back on or off: /backset on | off | status", forPlayer((p, a) => backSet(p, a)), { optional: [S("action")] });
  cmd("tpaccept", "Accept a teleport request", forPlayer(tpAccept));
  cmd("tpdeny", "Deny a teleport request", forPlayer(tpDeny));
  cmd(
    "eco",
    "Manage player money (admin)",
    forPlayer((p, action, targets, amount) => {
      for (const t of targets ?? []) {
        if (action === "give") addMoney(t, amount);
        else if (action === "take") addMoney(t, -amount);
        else setMoney(t, amount);
        ok(p, `§e${t.name}§r now has ${fmt(getMoney(t))}`);
        log("ADMIN", p.name, `/eco ${action} ${t.name} ${amount} -> $${getMoney(t)}`);
      }
    }),
    {
      perm: CommandPermissionLevel.GameDirectors,
      mandatory: [{ type: CustomCommandParamType.Enum, name: "smp:ecoaction" }, P("player"), I("amount")],
    }
  );
});

// Starting money + welcome
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  if (!player.getDynamicProperty("smp:joined")) {
    player.setDynamicProperty("smp:joined", true);
    setMoney(player, startMoney());
    player.sendMessage(`§6§lWelcome to the SMP!§r You got ${fmt(startMoney())}§r to start.`);
  } else {
    rememberName(player);
  }
  player.sendMessage("§7Type §e/menu§7, §e/shop§7 or §e/sell");
});

// /settings: quick switches that live in other files
setSettingsLinks({
  vein: (p) => ({ icon: "textures/items/diamond_pickaxe", name: "§b§lVein Miner", lore: [freeOn(p, "vein") ? "§7Sneak + pickaxe on an ore" : "§7Switched off"] }),
  veinOn: (p) => freeOn(p, "vein"),
  toggleVein: (p) => toolCommand(p, "vein"),
  magnet: (p) => ({ icon: "textures/items/iron_ingot", name: "§d§lMagnet", lore: [freeOn(p, "magnet") ? "§7Items come to you" : "§7Switched off"] }),
  magnetOn: (p) => freeOn(p, "magnet"),
  toggleMagnet: (p) => toolCommand(p, "magnet"),
  crown: () => ({ icon: "textures/smp/crowns/owner_icon", name: "§6§l👑 Crown", lore: ["§7Wear your crown or keep it", "§7in your bag"] }),
  crownOn: (p) => !crownOff(p),
  toggleCrown: (p) => toggleCrown(p),
  dashboard: (p) => openDashboard(p),
});

// /shop → Auction House button
setShopAHLink((p) => openAH(p));
