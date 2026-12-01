import { world } from "@minecraft/server";
import { ChestForm, rowCols } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, ok, headIcon } from "./utils.js";
import { playerRank, PLACES, displayMode, setDisplayMode, GLYPH } from "./playerranks.js";

// ======================================================================
//  /settings — each player's own switches (like DonutSMP)
//   * Teleport requests  ON / OFF
//   * Block a player     he can't send you /tpa — until he leaves the server
//   * Payments           ON / OFF (nobody can /pay you)
//   * Clan invites       ON / OFF
//   * Auto Sell messages ON / OFF
//  plus quick links: Vein Miner, Magnet, Crown, Dashboard
// ======================================================================
const DEF = { tpa: true, pay: true, clanInv: true, asMsg: true };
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
  const bottom = [
    sw("asMsg", "minecraft:hopper", "§d§lAuto Sell Messages", s.asMsg, ["§7Shows what auto sell sold"], ["§7Auto sell is quiet"]),
    links.vein && { item: { ...links.vein(player), onClick: (p) => { links.toggleVein(p); openSettings(p); } }, state: links.veinOn(player) },
    links.magnet && { item: { ...links.magnet(player), onClick: (p) => { links.toggleMagnet(p); openSettings(p); } }, state: links.magnetOn(player) },
    links.crown && { item: { ...links.crown(player), onClick: (p) => { links.toggleCrown(p); openSettings(p); } }, state: links.crownOn(player) },
    {
      item: {
        icon: playerRank(player)?.icon ?? "textures/smp/ranks/silver",
        name: "§6§l👑 Rank Display",
        lore: ["§7Show your rank with its crown,", "§7only the rank, or hide it:", ...PLACES.map((x) => `§f${x.name}: ${MODE_NAME[displayMode(player, x.id)]}`), "", "§7Your perks always stay.", "", "§eClick to change"],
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
      if (x.state !== null) f.set((row + 1) * 9 + cols[i], { icon: x.state ? "textures/smp/pane_lime" : "textures/smp/pane_red", name: x.state ? "§a§lON" : "§c§lOFF", onClick: x.item.onClick });
    });
  };
  put(1, top);
  put(3, bottom);
  f.set(4, { icon: getIcon("minecraft:comparator") ?? UNKNOWN_ICON, name: "§f§l⚙ Your Settings", lore: ["§7Switch things on / off", "§7just for you"] });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

const MODE_NAME = { full: "§aCrown + Rank", text: "§eRank only", off: "§cHidden" };
function openRankDisplay(player) {
  const r = playerRank(player);
  const f = new ChestForm("§8§l👑 Rank Display");
  const crown = r ? r.glyph : GLYPH.owner;
  const text = r ? r.text : "§7(your rank)";
  f.set(4, {
    icon: r?.icon ?? "textures/smp/ranks/silver",
    name: r ? `${r.glyph} ${r.text}` : "§7No server rank",
    lore: ["§7Choose how your rank shows", "§7in each place.", "", "§7Hiding it does not remove", "§7your perks (discounts, sell bonus)."],
  });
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
