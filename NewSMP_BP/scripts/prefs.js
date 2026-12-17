import { selPref, openSelection, toggleSel } from "./selection.js";
import { isArabic, setLang } from "./i18n.js";
import { arText } from "./arabic.js";
import { hbPref, openHealthBar, toggleHb } from "./hpbar.js";
import { world } from "@minecraft/server";
import { ChestForm, rowCols } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, ok, fail, headIcon } from "./utils.js";
import { playerRank, PLACES, displayMode, setDisplayMode, GLYPH, ownedRanks, setShownRank, staffShown, setStaffShown, rankDisplayChanged, canChatColor } from "./playerranks.js";
import { rankOf } from "./ranks.js";

// ======================================================================
//  /settings — each player's own switches (like DonutSMP)
//   * Teleport requests  ON / OFF
//   * Block a player     he can't send you /tpa — until he leaves the server
//   * Payments           ON / OFF (nobody can /pay you)
//   * Clan invites       ON / OFF
//   * Auto Sell messages ON / OFF
//   * Clear Lag messages ON / OFF
//   * Auto TNT ON / OFF
//   * Chat Color (white = off, 16 colours, your rank colour, rainbow)
//  plus quick links: Vein Miner, Magnet, Crown, Dashboard
// ======================================================================
const DEF = { tpa: true, pay: true, clanInv: true, asMsg: true, clMsg: true, chatColor: "", showHearts: true, autoTnt: false };
export function prefs(p) {
  try {
    return { ...DEF, ...JSON.parse(p.getDynamicProperty("smp:prefs") ?? "{}") };
  } catch {
    return { ...DEF };
  }
}
export const pref = (p, k) => prefs(p)[k];
function setPref(p, k, v) {
  const s = prefs(p);
  s[k] = v;
  p.setDynamicProperty("smp:prefs", JSON.stringify(s));
}

// /settings → Auto TNT: TNT this player places lights itself at once
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (block.typeId !== "minecraft:tnt" || !pref(player, "autoTnt")) return;
  try {
    const { x, y, z } = block.location;
    const dim = block.dimension;
    block.setType("minecraft:air");
    dim.spawnEntity("minecraft:tnt", { x: x + 0.5, y, z: z + 0.5 }); // primed TNT (4 s fuse, like vanilla)
    dim.playSound("random.fuse", { x: x + 0.5, y, z: z + 0.5 });
  } catch {}
});

// blocks only last while the blocked player is online (they reset when he leaves)
const blocks = new Map(); // blockerId -> Set(blockedId)
export const isBlocked = (target, from) => !!blocks.get(target.id)?.has(from.id);
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  blocks.delete(playerId);
  for (const set of blocks.values()) set.delete(playerId);
});

// links to other menus (set by main.js to avoid import loops)
const links = {};
export const setSettingsLinks = (l) => Object.assign(links, l);

export function openSettings(player) {
  const s = prefs(player);
  const f = new ChestForm("§8§l⚙ Settings");
  const nBlocked = blocks.get(player.id)?.size ?? 0;
  const sw = (key, iconId, name, on, onLore, offLore) => ({
    item: { icon: getIcon(iconId) ?? UNKNOWN_ICON, name, lore: [...(on ? onLore : offLore), "", "§eClick to switch"], onClick: (p) => { setPref(p, key, !prefs(p)[key]); openSettings(p); } },
    state: on,
  });
  const top = [
    sw("tpa", "minecraft:ender_pearl", "§5§lTeleport Requests", s.tpa, ["§7Players can send you /tpa"], ["§7Nobody can send you /tpa"]),
    {
      item: {
        icon: getIcon("minecraft:barrier") ?? ICON.close,
        name: "§c§lBlock a Player",
        lore: ["§7He can't send you /tpa until", "§7he leaves the server.", "", nBlocked ? `§fBlocked now: §c${nBlocked}` : "§7Nobody blocked", "", "§eClick to choose"],
        onClick: (p) => openBlocks(p),
      },
      state: null,
    },
    sw("pay", "minecraft:emerald", "§a§lPayments", s.pay, ["§7Players can /pay you"], ["§7Nobody can /pay you"]),
    sw("clanInv", "minecraft:white_banner", "§9§lClan Invites", s.clanInv, ["§7Clans can invite you"], ["§7No clan invites"]),
  ];
  top[3].item.icon = "textures/items/banner_pattern";
  {
    const o = selPref(player);
    top.push({
      item: {
        icon: getIcon("minecraft:glass") ?? UNKNOWN_ICON,
        name: "§f§l⬚ Block Outline",
        lore: ["§7A frame around the block you", "§7look at (only you see it).", "§7Colour, thickness, style...", "", "§eClick to set it up"],
        onClick: (p) => openSelection(p, openSettings),
      },
      state: o.on,
      toggle: (p) => {
        toggleSel(p);
        openSettings(p);
      },
    });
  }
  {
    const o = hbPref(player);
    top.push({
      item: {
        icon: "textures/items/smp_heart",
        name: "§c§l❤ Health Bars",
        lore: ["§7A bar with % under the name", "§7of players, monsters and", "§7animals (set by the admins)", "", "§e/healthbar §7· §eClick to see it"],
        onClick: (p) => openHealthBar(p, openSettings),
      },
      state: o.on,
      toggle: (p) => {
        toggleHb(p);
        openSettings(p);
      },
    });
  }
  // v3.51: ☮ Peaceful (NETHERITE and higher, or the friend they gave it to)
  if (links.peace && links.canPeace(player))
    top.push({ item: { ...links.peace(player), onClick: (p) => links.openPeace(p, openSettings) }, state: links.peaceOn(player), toggle: (p) => links.openPeace(p, openSettings) });
  top.push(
    sw("autoTnt", "minecraft:tnt", "§c§l💥 Auto TNT", s.autoTnt, ["§7TNT you place lights itself", "§7at once (no flint and steel)"], ["§7TNT you place stays a block", "§7(like normal Minecraft)"]),
  );
  const bottom = [
    sw("asMsg", "minecraft:hopper", "§d§lAuto Sell Messages", s.asMsg, ["§7Shows what auto sell sold"], ["§7Auto sell is quiet"]),
    {
      item: {
        icon: getIcon("minecraft:magenta_dye") ?? UNKNOWN_ICON,
        name: canChatColor(player) ? "§d§lChat Color" : "§8§lChat Color §r§c🔒",
        lore: canChatColor(player)
          ? ["§7The colour of your messages", `§7Now: ${colorName(s.chatColor)}`, "", "§eClick to choose"]
          : ["§7Coloured chat messages are", "§7for players with a rank.", "", "§eSee the ranks: §6/ranks"],
        onClick: (p) => (canChatColor(p) ? openChatColor(p) : (fail(p, "Chat colours are for ranks only. §e/ranks"), openSettings(p))),
      },
      state: null,
    },
    sw("clMsg", "minecraft:lava_bucket", "§e§lClear Lag Messages", s.clMsg, ["§7Warnings before items on the", "§7ground are cleared"], ["§7No clear lag messages"]),
    links.vein && { item: { ...links.vein(player), onClick: (p) => { links.toggleVein(p); openSettings(p); } }, state: links.veinOn(player) },
    links.magnet && { item: { ...links.magnet(player), onClick: (p) => { links.toggleMagnet(p); openSettings(p); } }, state: links.magnetOn(player) },
    links.crown && { item: { ...links.crown(player), onClick: (p) => { links.toggleCrown(p); openSettings(p); } }, state: links.crownOn(player) },
    {
      item: {
        icon: playerRank(player)?.icon ?? "textures/smp/ranks/silver",
        name: "§6§l👑 My Ranks",
        lore: ["§7Choose which rank is shown,", "§7with its crown, only the rank,", "§7or hide it:", ...PLACES.map((x) => `§f${x.name}: ${MODE_NAME[displayMode(player, x.id)]}`), "", "§7Your perks always stay.", "", "§eClick to change"],
        onClick: (p) => openRankDisplay(p),
      },
      state: null,
    },
    links.dashboard && { item: { icon: getIcon("minecraft:filled_map") ?? UNKNOWN_ICON, name: "§d§lDashboard", lore: ["§7Show / hide / move it", "", "§eClick to open"], onClick: (p) => links.dashboard(p) }, state: null },
  ].filter(Boolean);
  const put = (row, list) => {
    const cols = rowCols(list.length);
    list.forEach((x, i) => {
      f.set(row * 9 + cols[i], x.item);
      if (x.state !== null) f.set((row + 1) * 9 + cols[i], { icon: x.state ? "textures/smp/pane_lime" : "textures/smp/pane_red", name: x.state ? "§a§lON" : "§c§lOFF", onClick: x.toggle ?? x.item.onClick });
    });
  };
  put(1, top);
  put(3, bottom);
  f.set(4, { icon: getIcon("minecraft:comparator") ?? UNKNOWN_ICON, name: "§f§l⚙ Your Settings", lore: ["§7Switch things on / off", "§7just for you"] });
  const ar = isArabic(player);
  f.set(8, {
    icon: "textures/items/book_writable",
    green: ar,
    name: "§b§l🌐 Language / " + arText("اللغة"),
    lore: [ar ? "§a✔ " + arText("العربية") : "§a✔ English", ar ? "§7English" : "§7" + arText("العربية"), "", "§eClick to switch"],
    onClick: (p) => {
      setLang(p, isArabic(p) ? "en" : "ar");
      openSettings(p);
    },
  });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

const MODE_NAME = { full: "§aCrown + Rank", text: "§eRank only", off: "§cHidden" };
function openRankDisplay(player) {
  const r = playerRank(player);
  const owned = ownedRanks(player);
  const staff = rankOf(player);
  const f = new ChestForm("§8§l👑 My Ranks");
  const crown = r ? r.glyph : GLYPH.owner;
  const text = r ? r.text : "§7(your rank)";
  // row 0: which of my ranks is shown (or none), and my OWNER / ADMIN badge
  const choices = [...owned.map((x) => ({ id: x.id, icon: x.icon, name: `${x.glyph} ${x.text}`, on: r?.id === x.id })),
    { id: "none", icon: "textures/smp/pane_gray", name: "§7§lNo rank shown", on: !r && owned.length > 0 }];
  if (owned.length) {
    choices.slice(0, 8).forEach((c, i) => f.set(i, {
      icon: c.icon,
      green: c.on,
      name: `${c.name}${c.on ? " §r§a✔" : ""}`,
      lore: [c.on ? "§aShown now" : "§eClick to show this one", "", "§7Your perks always come", "§7from your best rank."],
      onClick: (p) => {
        setShownRank(p, c.id);
        openRankDisplay(p);
      },
    }));
  } else {
    f.set(4, { icon: "textures/smp/ranks/silver", name: "§7No server rank", lore: ["§7Get one: §e/ranks"] });
  }
  if (staff !== "member") {
    const on = staffShown(player);
    f.set(8, {
      icon: staff === "owner" ? "textures/smp/ranks/owner" : "textures/smp/ranks/admin",
      green: on,
      name: `${staff === "owner" ? "§d§lOWNER" : "§c§lADMIN"} badge: ${on ? "§aON" : "§cOFF"}`,
      lore: ["§7Show or hide your staff", "§7badge (head, chat, dashboard)", "", "§eClick to switch"],
      onClick: (p) => {
        setStaffShown(p, !on);
        openRankDisplay(p);
      },
    });
  }
  PLACES.forEach((pl, row) => {
    const now = displayMode(player, pl.id);
    const base = 18 + row * 9;
    f.set(base + 1, { icon: getIcon(pl.icon) ?? UNKNOWN_ICON, name: `§f§l${pl.name}` });
    [["full", `${crown} ${text}`], ["text", text], ["off", "§8(nothing)"]].forEach(([mode, look], k) => {
      f.set(base + 3 + k * 2, {
        icon: mode === "full" ? "textures/smp/pane_lime" : mode === "text" ? "textures/smp/pane_yellow" : "textures/smp/pane_red",
        green: now === mode,
        name: `${MODE_NAME[mode]}${now === mode ? " §r§a✔" : ""}`,
        lore: [`§7Looks like: §r${look}`, "", now === mode ? "§aChosen" : "§eClick to choose"],
        onClick: (p) => {
          setDisplayMode(p, pl.id, mode);
          openRankDisplay(p);
        },
      });
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openSettings(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

// ---------------------------------------------------------------- chat colour
export const CHAT_COLORS = [
  ["", "§fWhite §7(normal)", "minecraft:white_dye"], ["§7", "§7Gray", "minecraft:light_gray_dye"], ["§e", "§eYellow", "minecraft:yellow_dye"],
  ["§6", "§6Gold", "minecraft:orange_dye"], ["§a", "§aGreen", "minecraft:lime_dye"], ["§2", "§2Dark Green", "minecraft:green_dye"],
  ["§b", "§bAqua", "minecraft:light_blue_dye"], ["§3", "§3Teal", "minecraft:cyan_dye"], ["§9", "§9Blue", "minecraft:blue_dye"],
  ["§d", "§dPink", "minecraft:pink_dye"], ["§5", "§5Purple", "minecraft:purple_dye"], ["§c", "§cRed", "minecraft:red_dye"],
  ["§u", "§uAmethyst", "minecraft:amethyst_shard"], ["§s", "§sDiamond", "minecraft:diamond"], ["§q", "§qEmerald", "minecraft:emerald"],
  ["§n", "§nCopper", "minecraft:copper_ingot"], ["rank", "§6Your rank colour", "minecraft:golden_helmet"], ["rainbow", "§cR§6a§ei§an§bb§9o§dw", "minecraft:nether_star"],
];
const colorName = (c) => (CHAT_COLORS.find((x) => x[0] === (c ?? ""))?.[1] ?? "§fWhite");
const COLOR_SLOTS = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 29, 30, 32, 33];
function openChatColor(player) {
  if (!canChatColor(player)) return fail(player, "Chat colours are for ranks only. §e/ranks");
  const now = pref(player, "chatColor") ?? "";
  const f = new ChestForm("§8§l🎨 Chat Color");
  f.set(4, { icon: getIcon("minecraft:magenta_dye") ?? UNKNOWN_ICON, name: "§d§lChat Color", lore: ["§7The colour of the messages", "§7you write in the chat.", `§7Now: ${colorName(now)}`] });
  CHAT_COLORS.forEach(([code, name, icon], i) => {
    const on = code === now;
    f.set(COLOR_SLOTS[i], {
      icon: getIcon(icon) ?? UNKNOWN_ICON,
      green: on,
      name: `${name}${on ? " §r§a✔" : ""}`,
      lore: [`§7Looks like: ${code === "rainbow" ? "§cH§6e§el§al§bo§9!" : code === "rank" ? "§7(the colour of your rank)" : (code || "§f") + "Hello!"}`, "", on ? "§aChosen" : "§eClick to choose"],
      onClick: (p) => {
        setPref(p, "chatColor", code);
        rankDisplayChanged(p);
        ok(p, `Chat colour: ${name}`);
        openChatColor(p);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openSettings(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}

function openBlocks(player) {
  const f = new ChestForm("§8§lBlock a Player");
  const set = blocks.get(player.id) ?? new Set();
  const others = world.getAllPlayers().filter((t) => t.id !== player.id).slice(0, 36);
  others.forEach((t, i) => {
    const b = set.has(t.id);
    f.set(9 + i, {
      icon: headIcon(t.name),
      green: !b,
      name: `${b ? "§c✘" : "§a✔"} §f${t.name}`,
      lore: [b ? "§cBlocked: can't send you /tpa" : "§7Can send you /tpa", "", b ? "§eClick to unblock" : "§eClick to block"],
      onClick: (p) => {
        const s = blocks.get(p.id) ?? new Set();
        if (s.has(t.id)) s.delete(t.id);
        else s.add(t.id);
        blocks.set(p.id, s);
        ok(p, s.has(t.id) ? `§c${t.name}§r is blocked until they leave the server.` : `§a${t.name}§r is unblocked.`);
        openBlocks(p);
      },
    });
  });
  if (!others.length) f.set(22, { icon: headIcon("x"), name: "§7Nobody else is online" });
  f.set(4, { icon: getIcon("minecraft:barrier") ?? ICON.close, name: "§c§lBlock a Player", lore: ["§7Blocked players can't send", "§7you teleport requests.", "§7The block ends when they", "§7leave the server."] });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openSettings(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}
