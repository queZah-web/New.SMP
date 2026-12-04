import { system, world, EquipmentSlot, InputPermissionCategory } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, headIcon, fmt } from "./utils.js";
import { getMoney, setMoney } from "./economy.js";
import { isOwner, isStaff, ownerInfo } from "./ranks.js";
import { resetStats } from "./dashboard.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";
import { knownPlayers, knownByName, knownCount } from "./knownplayers.js";

// ======================================================================
//  PUNISHMENTS — /opr → Punishments
//   • BAN   for 10 min … 30 days or forever (kicked at once, and every time
//           they join until it ends). Works for offline players by name too.
//   • MUTE  for 10 min … forever: no chat at all (any language, any text),
//           no clan chat. The chat pack (NewSMP_Chat) blocks it.
//   • KICK, WARN (counted, shown big on their screen), FREEZE (can't move)
//   • RESETS: money, stats (kills, deaths, playtime...), inventory + armor,
//     ender chest, XP, homes — or a FULL WIPE of all of them
//  Every punishment has a reason and is saved in the logs and in the
//  player's history. Only the owner can punish admins; nobody can punish
//  the owner or themselves.
// ======================================================================
const KEY = "smp:punish";
function data() {
  try {
    const d = JSON.parse(world.getDynamicProperty(KEY) ?? "{}");
    return { bans: d.bans ?? {}, mutes: d.mutes ?? {}, warns: d.warns ?? {}, hist: d.hist ?? {} };
  } catch {
    return { bans: {}, mutes: {}, warns: {}, hist: {} };
  }
}
function save(d) {
  world.setDynamicProperty(KEY, JSON.stringify(d));
}
const keyOf = (name) => String(name).toLowerCase();
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;

export const DURATIONS = [
  ["10 minutes", 10 * 60e3], ["1 hour", 3600e3], ["6 hours", 6 * 3600e3], ["1 day", 86400e3],
  ["3 days", 3 * 86400e3], ["7 days", 7 * 86400e3], ["30 days", 30 * 86400e3], ["Permanent", -1],
];
export const REASONS = ["Hacking / Cheats", "Spam", "Toxic / Insults", "Griefing", "Scamming", "Bug abuse", "Advertising", "Other"];

/** "2d 5h", "45m", "forever" */
export function timeLeft(until) {
  if (until === -1) return "forever";
  let s = Math.max(0, Math.round((until - Date.now()) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.ceil((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${Math.max(1, m)}m`;
}
const active = (e) => e && (e.until === -1 || e.until > Date.now());

function addHistory(d, name, line) {
  const k = keyOf(name);
  (d.hist[k] ??= []).unshift(`§8${new Date().toISOString().slice(0, 10)} §r${line}`);
  d.hist[k] = d.hist[k].slice(0, 12);
}

// ---------------------------------------------------------------- checks
export function banOf(player) {
  const d = data();
  const b = d.bans[keyOf(player.name)] ?? Object.values(d.bans).find((x) => x.id && x.id === player.id);
  return active(b) ? b : undefined;
}
export function muteOf(player) {
  const m = data().mutes[keyOf(player.name)];
  return active(m) ? m : undefined;
}
export const isMuted = (player) => !!muteOf(player);

/** the chat pack reads this tag: "smpmute:<until ms or -1>" */
function muteTag(player) {
  try {
    const m = muteOf(player);
    const want = m ? `smpmute:${m.until}` : undefined;
    for (const t of player.getTags()) if (t.startsWith("smpmute:") && t !== want) player.removeTag(t);
    if (want && !player.hasTag(want)) player.addTag(want);
  } catch {}
}
function kick(player, msg) {
  const name = player.name.replace(/"/g, "");
  const reason = String(msg).replace(/"/g, "'").replace(/\n/g, " ");
  try {
    world.getDimension("overworld").runCommand(`kick "${name}" ${reason}`);
    return true;
  } catch {
    return false;
  }
}
function banText(b) {
  if (b.text) return b.text;
  return `§c§lYou are banned!\n§r§7Reason: §f${b.reason}\n§7Time left: §f${timeLeft(b.until)}`;
}

// joining: banned players are kicked, the mute tag and freeze are put back
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    const b = banOf(player);
    if (b && !isOwner(player)) {
      if (!kick(player, banText(b))) {
        // could not kick (e.g. the world host): keep them locked
        freezeSet(player, true);
        player.sendMessage(banText(b));
      }
      return;
    }
    muteTag(player);
    if (player.getDynamicProperty("smp:frozen")) freezeSet(player, true);
  }, 20);
});
// mutes that end: remove the tag (every 30 s)
system.runInterval(() => {
  for (const p of world.getAllPlayers()) muteTag(p);
}, 600);

// ---------------------------------------------------------------- actions
function canPunish(admin, target) {
  if (!isStaff(admin)) return fail(admin, "Only admins can punish."), false;
  if (target.name === admin.name) return fail(admin, "You can't punish yourself."), false;
  if ((target.isValid && isOwner(target)) || keyOf(ownerInfo()?.name ?? "") === keyOf(target.name)) return fail(admin, "The owner can't be punished."), false;
  if (target.isValid && isStaff(target) && !isOwner(admin)) return fail(admin, "Only the owner can punish admins."), false;
  // offline: what we saved when they last joined
  const k = !target.isValid ? knownByName(target.name) : undefined;
  if (k?.staff === 2) return fail(admin, "The owner can't be punished."), false;
  if (k?.staff === 1 && !isOwner(admin)) return fail(admin, "Only the owner can punish admins."), false;
  return true;
}
const online = (name) => world.getAllPlayers().find((p) => keyOf(p.name) === keyOf(name));

export function ban(admin, target, ms, reason) {
  if (!canPunish(admin, target)) return;
  const d = data();
  const until = ms === -1 ? -1 : Date.now() + ms;
  d.bans[keyOf(target.name)] = { name: target.name, id: target.id, until, reason, by: admin.name, at: Date.now() };
  addHistory(d, target.name, `§cBan §7(${ms === -1 ? "permanent" : timeLeft(until)}) §f${reason} §8by ${admin.name}`);
  save(d);
  world.sendMessage(`§c§l⛔ ${target.name}§r§c was banned ${ms === -1 ? "permanently" : `for ${timeLeft(until)}`}. §7Reason: §f${reason}`);
  log("ADMIN", admin.name, `banned ${target.name} (${ms === -1 ? "permanent" : timeLeft(until)}): ${reason}`);
  const p = online(target.name);
  if (p) system.runTimeout(() => p.isValid && !kick(p, banText(d.bans[keyOf(target.name)])) && freezeSet(p, true), 5);
}
export function unban(admin, name) {
  const d = data();
  if (!d.bans[keyOf(name)]) return fail(admin, `${name} is not banned.`);
  delete d.bans[keyOf(name)];
  addHistory(d, name, `§aUnban §8by ${admin.name}`);
  save(d);
  ok(admin, `§e${name}§r is unbanned.`);
  log("ADMIN", admin.name, `unbanned ${name}`);
  const p = online(name);
  if (p) freezeSet(p, !!p.getDynamicProperty("smp:frozen"));
}
export function mute(admin, target, ms, reason) {
  if (!canPunish(admin, target)) return;
  const d = data();
  const until = ms === -1 ? -1 : Date.now() + ms;
  d.mutes[keyOf(target.name)] = { name: target.name, id: target.id, until, reason, by: admin.name, at: Date.now() };
  addHistory(d, target.name, `§6Mute §7(${ms === -1 ? "permanent" : timeLeft(until)}) §f${reason} §8by ${admin.name}`);
  save(d);
  log("ADMIN", admin.name, `muted ${target.name} (${ms === -1 ? "permanent" : timeLeft(until)}): ${reason}`);
  ok(admin, `§e${target.name}§r is muted ${ms === -1 ? "forever" : `for ${timeLeft(until)}`}.`);
  const p = online(target.name);
  if (p) {
    muteTag(p);
    p.sendMessage(`§6§l🔇 You are muted ${ms === -1 ? "permanently" : `for ${timeLeft(until)}`}.\n§r§7Reason: §f${reason}`);
    notify(p, "§cYou are muted");
  }
}
export function unmute(admin, name) {
  const d = data();
  if (!d.mutes[keyOf(name)]) return fail(admin, `${name} is not muted.`);
  delete d.mutes[keyOf(name)];
  addHistory(d, name, `§aUnmute §8by ${admin.name}`);
  save(d);
  ok(admin, `§e${name}§r can talk again.`);
  log("ADMIN", admin.name, `unmuted ${name}`);
  const p = online(name);
  if (p) {
    muteTag(p);
    p.sendMessage("§a§l🔊 You can talk again.");
  }
}
function kickPlayer(admin, target, reason) {
  if (!canPunish(admin, target)) return;
  const d = data();
  addHistory(d, target.name, `§eKick §f${reason} §8by ${admin.name}`);
  save(d);
  world.sendMessage(`§e👢 ${target.name}§r§e was kicked. §7Reason: §f${reason}`);
  log("ADMIN", admin.name, `kicked ${target.name}: ${reason}`);
  if (!kick(target, `§eYou were kicked.\n§7Reason: §f${reason}`)) fail(admin, "Could not kick this player (the world host can't be kicked).");
}
function warn(admin, target, reason) {
  if (!canPunish(admin, target)) return;
  const d = data();
  const k = keyOf(target.name);
  d.warns[k] = (d.warns[k] ?? 0) + 1;
  addHistory(d, target.name, `§eWarn #${d.warns[k]} §f${reason} §8by ${admin.name}`);
  save(d);
  log("ADMIN", admin.name, `warned ${target.name} (#${d.warns[k]}): ${reason}`);
  try {
    target.onScreenDisplay.setTitle("§c§l⚠ WARNING ⚠", { subtitle: `§f${reason}`, fadeInDuration: 5, stayDuration: 60, fadeOutDuration: 10 });
    target.playSound("mob.wither.spawn", { volume: 0.4 });
  } catch {}
  target.sendMessage(`§c§l⚠ Warning #${d.warns[k]}§r§c from ${admin.name}\n§7Reason: §f${reason}`);
  ok(admin, `§e${target.name}§r warned (warning #${d.warns[k]}).`);
}
function freezeSet(p, on) {
  try {
    p.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, !on);
  } catch {}
  return on;
}
function freeze(admin, target) {
  if (!canPunish(admin, target)) return;
  const on = !target.getDynamicProperty("smp:frozen");
  target.setDynamicProperty("smp:frozen", on ? true : undefined);
  freezeSet(target, on);
  const d = data();
  addHistory(d, target.name, `${on ? "§bFreeze" : "§aUnfreeze"} §8by ${admin.name}`);
  save(d);
  log("ADMIN", admin.name, `${on ? "froze" : "unfroze"} ${target.name}`);
  target.sendMessage(on ? "§b§l❄ You are frozen by an admin." : "§a§lYou can move again.");
  ok(admin, `§e${target.name}§r ${on ? "is frozen" : "can move again"}.`);
}

// resets (target online)
const RESETS = {
  money: { name: "§6§lReset Money", icon: "minecraft:gold_ingot", what: "Their money becomes $0",
    run: (t) => setMoney(t, 0) },
  stats: { name: "§b§lReset Stats", icon: "minecraft:book", what: "Kills, deaths, mob kills, streak and playtime",
    run: (t) => resetStats(t) },
  inv: { name: "§c§lReset Inventory", icon: "minecraft:chest", what: "Inventory, armor and offhand",
    run: (t) => {
      t.getComponent("minecraft:inventory")?.container?.clearAll();
      const eq = t.getComponent("minecraft:equippable");
      for (const s of [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand]) {
        try {
          eq?.setEquipment(s, undefined);
        } catch {}
      }
    } },
  ender: { name: "§5§lReset Ender Chest", icon: "minecraft:ender_chest", what: "Everything in their ender chest",
    run: (t) => {
      const c = t.getComponent("minecraft:ender_inventory")?.container;
      if (c) c.clearAll();
      else for (let i = 0; i < 27; i++) t.runCommand(`replaceitem entity @s slot.enderchest ${i} air`);
    } },
  xp: { name: "§a§lReset XP", icon: "minecraft:experience_bottle", what: "All levels and XP",
    run: (t) => t.resetLevel() },
  homes: { name: "§d§lReset Homes", icon: "minecraft:red_bed", what: "All their homes",
    run: (t) => t.setDynamicProperty("smp:homes", undefined) },
};
function doReset(admin, target, keys) {
  if (!canPunish(admin, target)) return;
  const done = [];
  for (const k of keys) {
    try {
      RESETS[k].run(target);
      done.push(RESETS[k].name.replace(/§./g, "").replace("Reset ", ""));
    } catch {}
  }
  const d = data();
  addHistory(d, target.name, `§cReset: §f${done.join(", ")} §8by ${admin.name}`);
  save(d);
  log("ADMIN", admin.name, `reset ${target.name}: ${done.join(", ")}`);
  target.sendMessage(`§c§lAn admin reset your: §r§f${done.join(", ")}`);
  ok(admin, `§e${target.name}§r: reset ${done.join(", ")}.`);
}

// ---------------------------------------------------------------- menus
let backToAdmin = () => {};
export function openPunish(admin, goBack) {
  if (!isStaff(admin)) return fail(admin, "Only admins can do this.");
  if (goBack) backToAdmin = goBack;
  const d = data();
  const f = new ChestForm("§4§l⚖ Punishments");
  const nb = Object.values(d.bans).filter(active).length, nm = Object.values(d.mutes).filter(active).length;
  f.set(4, { icon: icon("minecraft:iron_sword"), name: "§c§l⚖ Punishments", lore: ["§7Choose a player below,", "§7or type a name (offline).", "", `§7Banned now: §c${nb}`, `§7Muted now: §6${nm}`] });
  world.getAllPlayers().filter((p) => p.id !== admin.id).slice(0, 27).forEach((p, i) => {
    const b = banOf(p), m = muteOf(p), w = d.warns[keyOf(p.name)] ?? 0;
    f.set(9 + i, {
      icon: headIcon(p.name),
      name: `§f§l${p.name}`,
      lore: [isOwner(p) ? "§5Owner" : isStaff(p) ? "§cAdmin" : "§7Player", m ? `§6Muted: ${timeLeft(m.until)}` : "", b ? "§cBanned" : "", w ? `§eWarnings: ${w}` : "",
        p.getDynamicProperty("smp:frozen") ? "§bFrozen" : "", "", "§eClick to punish"].filter((x) => x !== ""),
      onClick: (a) => openTarget(a, p),
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (a) => backToAdmin(a) });
  f.set(47, {
    icon: icon("minecraft:name_tag"),
    name: "§e§lBy Name",
    lore: ["§7Ban or mute a player who", "§7is not online now", "", "§eClick to type a name"],
    onClick: async (a) => {
      const res = await showForced(a, new ModalFormData().title("Player name").textField("Exact player name", "Steve"));
      const name = String(res?.formValues?.[0] ?? "").trim();
      if (!res || res.canceled || !name) return openPunish(a);
      const p = online(name);
      const k = knownByName(name);
      openTarget(a, p ?? { name: k?.name ?? name, id: k?.id, isValid: false });
    },
  });
  f.set(48, {
    icon: icon("minecraft:player_head"),
    name: `§b§l📋 All Players §r§7(${knownCount()})`,
    lore: ["§7Everybody who joined at least", "§7once — online §aand offline§7.", "§7Ban or mute them from here.", "", "§eClick to open"],
    onClick: (a) => openKnown(a, 0),
  });
  f.set(49, { icon: icon("minecraft:barrier"), name: `§c§lBan List §r§7(${nb})`, lore: ["§7Everyone banned now", "", "§eClick to open"], onClick: (a) => openList(a, "bans") });
  f.set(51, { icon: icon("minecraft:writable_book"), name: `§6§lMute List §r§7(${nm})`, lore: ["§7Everyone muted now", "", "§eClick to open"], onClick: (a) => openList(a, "mutes") });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(admin);
}

/** the punish page of a player by name (online or offline) — used by other admin pages */
export function openPunishFor(admin, name, id) {
  const p = online(name);
  openTarget(admin, p ?? { name, id, isValid: false });
}
function openTarget(admin, target) {
  if (!isStaff(admin)) return;
  const on = target.isValid === true || !!online(target.name);
  if (on && !target.isValid) target = online(target.name);
  const d = data();
  const k = keyOf(target.name);
  const b = d.bans[k] && active(d.bans[k]) ? d.bans[k] : undefined;
  const m = d.mutes[k] && active(d.mutes[k]) ? d.mutes[k] : undefined;
  const w = d.warns[k] ?? 0;
  const frozen = on && !!target.getDynamicProperty("smp:frozen");
  const f = new ChestForm(`§4§l⚖ ${target.name}`);
  const reopen = (a) => openTarget(a, online(target.name) ?? target);
  f.set(4, {
    icon: headIcon(target.name),
    name: `§f§l${target.name} ${on ? "§a● online" : "§8● offline"}`,
    lore: [b ? `§cBanned: ${timeLeft(b.until)} §7(${b.reason})` : "§7Not banned", m ? `§6Muted: ${timeLeft(m.until)} §7(${m.reason})` : "§7Not muted",
      `§7Warnings: §e${w}`, on ? `§7Money: ${fmt(getMoney(target))}` : "", frozen ? "§bFrozen" : "", "", "§7History:", ...(d.hist[k]?.slice(0, 6) ?? ["§8nothing yet"])].filter((x) => x !== ""),
  });
  // row 2: ban, mute, kick, warn
  f.set(19, b
    ? { icon: "textures/smp/pane_lime", name: "§a§lUnban", lore: [`§7Banned: ${timeLeft(b.until)}`, `§7Reason: §f${b.reason}`, `§7By: §f${b.by}`, "", "§eClick to unban"], onClick: (a) => { unban(a, target.name); reopen(a); } }
    : { icon: icon("minecraft:barrier"), name: "§c§l⛔ Ban", lore: ["§7Temporary or permanent.", "§7Kicked at once and every", "§7time they join.", "", "§eClick to choose the time"], onClick: (a) => pickTime(a, target, "ban") });
  f.set(21, m
    ? { icon: "textures/smp/pane_lime", name: "§a§lUnmute", lore: [`§7Muted: ${timeLeft(m.until)}`, `§7Reason: §f${m.reason}`, "", "§eClick to unmute"], onClick: (a) => { unmute(a, target.name); reopen(a); } }
    : { icon: icon("minecraft:writable_book"), name: "§6§l🔇 Mute", lore: ["§7No chat at all (any", "§7language), no clan chat.", "§7Temporary or permanent.", "", "§eClick to choose the time"], onClick: (a) => pickTime(a, target, "mute") });
  if (on) {
    f.set(23, { icon: icon("minecraft:leather_boots"), name: "§e§l👢 Kick", lore: ["§7Out of the server now", "§7(they can join again)", "", "§eClick and give a reason"], onClick: (a) => askReason(a, target, "Kick", (r) => kickPlayer(a, online(target.name) ?? target, r), () => openPunish(a)) });
    f.set(25, { icon: icon("minecraft:bell"), name: `§e§l⚠ Warn §r§7(${w})`, lore: ["§7A big warning on their", "§7screen, counted and saved.", "", "§eClick and give a reason"], onClick: (a) => askReason(a, target, "Warn", (r) => warn(a, online(target.name) ?? target, r), reopen) });
    // row 4: freeze + resets
    f.set(28, { icon: icon("minecraft:packed_ice"), name: frozen ? "§a§lUnfreeze" : "§b§l❄ Freeze", lore: [frozen ? "§7They can't move now" : "§7They can't move until", frozen ? "" : "§7you unfreeze them", "", "§eClick to switch"].filter((x) => x !== ""), onClick: (a) => { freeze(a, online(target.name) ?? target); reopen(a); } });
    const ks = Object.keys(RESETS);
    ks.forEach((key, i) => {
      const r = RESETS[key];
      f.set(29 + i, { icon: icon(r.icon), name: r.name, lore: [`§7${r.what}`, "", "§cClick (asks first)"], onClick: (a) => confirm(a, `${r.name.replace(/§./g, "")} of ${target.name}?`, r.what, () => doReset(a, online(target.name) ?? target, [key]), reopen) });
    });
    f.set(40, { icon: icon("minecraft:tnt"), name: "§4§l☠ Full Wipe", lore: ["§7Money, stats, inventory,", "§7ender chest, XP and homes", "§7— all at once.", "", "§cClick (asks first)"], onClick: (a) => confirm(a, `FULL WIPE of ${target.name}?`, "Money, stats, inventory, ender chest, XP, homes", () => doReset(a, online(target.name) ?? target, ks), reopen) });
  } else {
    f.set(31, { icon: icon("minecraft:gray_dye"), name: "§7Offline", lore: ["§7Kick, warn, freeze and resets", "§7need the player online.", "§7Ban and mute work offline."] });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (a) => openPunish(a) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(admin);
}

const SLOTS_T = [19, 20, 21, 22, 23, 24, 25, 31];
function pickTime(admin, target, kind) {
  const f = new ChestForm(`§8§l${kind === "ban" ? "⛔ Ban" : "🔇 Mute"} ${target.name} — how long?`);
  f.set(4, { icon: headIcon(target.name), name: `§f§l${target.name}` });
  DURATIONS.forEach(([label, ms], i) => {
    f.set(SLOTS_T[i], {
      icon: ms === -1 ? icon("minecraft:bedrock") : icon("minecraft:clock"),
      green: ms === -1,
      name: `${ms === -1 ? "§4§l" : "§e§l"}${label}`,
      lore: ["", "§eClick, then give a reason"],
      onClick: (a) => askReason(a, target, kind === "ban" ? "Ban" : "Mute", (r) => (kind === "ban" ? ban : mute)(a, target, ms, r), (q) => openTarget(q, target)),
    });
  });
  f.set(40, {
    icon: icon("minecraft:name_tag"),
    name: "§b§lCustom Time",
    lore: ["§7Any number of minutes,", "§7hours or days", "", "§eClick to type"],
    onClick: async (a) => {
      const res = await showForced(a, new ModalFormData().title("Custom time").textField("How many", "2", { defaultValue: "2" }).dropdown("Unit", ["minutes", "hours", "days"], { defaultValueIndex: 1 }));
      if (!res || res.canceled) return pickTime(a, target, kind);
      const n = Math.max(1, Math.floor(Number(res.formValues[0])) || 1);
      const ms = n * [60e3, 3600e3, 86400e3][res.formValues[1]];
      askReason(a, target, kind === "ban" ? "Ban" : "Mute", (r) => (kind === "ban" ? ban : mute)(a, target, ms, r), (q) => openTarget(q, target));
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (a) => openTarget(a, target) });
  f.fillGlass().show(admin);
}

async function askReason(admin, target, what, done, after) {
  const res = await showForced(admin, new ModalFormData().title(`${what} ${target.name}`)
    .dropdown("Reason", REASONS, { defaultValueIndex: 0 })
    .textField("Or write your own (optional)", "..."));
  if (!res || res.canceled) return openTarget(admin, target);
  const own = String(res.formValues[1] ?? "").trim().slice(0, 80);
  done(own || REASONS[res.formValues[0]]);
  if (after) system.runTimeout(() => admin.isValid && after(admin), 5);
}

function confirm(admin, question, what, yes, back) {
  const f = new ChestForm(`§4§l${question}`);
  f.set(13, { icon: icon("minecraft:tnt"), name: `§c§l${question}`, lore: [`§7${what}`, "§cThis can't be undone."] });
  f.set(29, { icon: "textures/smp/pane_lime", name: "§a§lYes, do it", onClick: (a) => { yes(); back(a); } });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lNo", onClick: (a) => back(a) });
  f.fillGlass().show(admin);
}

function openList(admin, kind) {
  const d = data();
  const list = Object.values(d[kind]).filter(active).slice(0, 36);
  const f = new ChestForm(kind === "bans" ? "§4§lBan List" : "§6§lMute List");
  list.forEach((e, i) => {
    f.set(9 + i, {
      icon: headIcon(e.name),
      name: `§f§l${e.name}`,
      lore: [`§7Time left: §f${timeLeft(e.until)}`, `§7Reason: §f${e.reason}`, `§7By: §f${e.by}`, "", kind === "bans" ? "§aClick to unban" : "§aClick to unmute"],
      onClick: (a) => {
        (kind === "bans" ? unban : unmute)(a, e.name);
        openList(a, kind);
      },
    });
  });
  if (!list.length) f.set(22, { icon: "textures/smp/pane_lime", name: kind === "bans" ? "§aNobody is banned" : "§aNobody is muted" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (a) => openPunish(a) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(admin);
}

// ---------------------------------------------------------------- bans from the server itself (lifesteal elimination)
/** ban by the server (no admin): kicked now if online */
export function systemBan(name, id, reason, text) {
  const d = data();
  d.bans[keyOf(name)] = { name, id, until: -1, reason, by: "Server", at: Date.now(), text };
  addHistory(d, name, `§4Eliminated §7(${reason})`);
  save(d);
  const p = online(name);
  if (p) system.runTimeout(() => p.isValid && !isOwner(p) && kick(p, text ?? banText(d.bans[keyOf(name)])), 60);
}
/** unban by the server (a revive) */
export function systemUnban(name, why) {
  const d = data();
  if (!d.bans[keyOf(name)]) return false;
  delete d.bans[keyOf(name)];
  addHistory(d, name, `§aBack: §f${why}`);
  save(d);
  return true;
}

// ---------------------------------------------------------------- all players (v3.14)
const KSLOTS = Array.from({ length: 45 }, (_, i) => i);
function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 60) return `${Math.max(0, m)}m ago`;
  if (m < 1440) return `${Math.floor(m / 60)}h ago`;
  return `${Math.floor(m / 1440)}d ago`;
}
function openKnown(admin, page = 0, search = "") {
  if (!isStaff(admin)) return;
  const d = data();
  const on = new Set(world.getAllPlayers().map((p) => keyOf(p.name)));
  let list = knownPlayers();
  if (search) list = list.filter((e) => keyOf(e.name).includes(keyOf(search)));
  // online players first, then the last seen
  list.sort((a, b) => (on.has(keyOf(b.name)) ? 1 : 0) - (on.has(keyOf(a.name)) ? 1 : 0) || b.seen - a.seen);
  const pages = Math.max(1, Math.ceil(list.length / KSLOTS.length));
  page = Math.max(0, Math.min(page, pages - 1));
  const f = new ChestForm(`§8§l📋 All Players ${page + 1}/${pages}`);
  list.slice(page * KSLOTS.length, (page + 1) * KSLOTS.length).forEach((e, i) => {
    const k = keyOf(e.name);
    const b = d.bans[k] && active(d.bans[k]), m = d.mutes[k] && active(d.mutes[k]);
    const isOn = on.has(k);
    f.set(KSLOTS[i], {
      icon: b ? icon("minecraft:barrier") : headIcon(e.name),
      name: `${b ? "§c" : m ? "§6" : "§f"}§l${e.name}`,
      lore: [isOn ? "§a● online" : `§8● offline §7(seen ${ago(e.seen)})`, e.staff === 2 ? "§5Owner" : e.staff ? "§cAdmin" : "", b ? `§cBanned: ${timeLeft(d.bans[k].until)}` : "", m ? `§6Muted: ${timeLeft(d.mutes[k].until)}` : "", d.warns[k] ? `§eWarnings: ${d.warns[k]}` : "", "", "§eClick to ban / mute"].filter((x) => x !== ""),
      onClick: (a) => openTarget(a, online(e.name) ?? { name: e.name, id: e.id, isValid: false }),
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:paper"), name: search ? `§7Nobody with "${search}"` : "§7Nobody yet" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (a) => openPunish(a) });
  f.set(46, {
    icon: icon("minecraft:spyglass"),
    name: search ? `§e§lSearch: §f${search}` : "§e§lSearch a Name",
    lore: [search ? "§7Click to search again" : "§7Type a part of the name", search ? "§7(empty = show all)" : ""].filter(Boolean),
    onClick: async (a) => {
      const res = await showForced(a, new ModalFormData().title("Search").textField("Part of the name", "ste", { defaultValue: search }));
      if (!res || res.canceled) return openKnown(a, page, search);
      openKnown(a, 0, String(res.formValues[0] ?? "").trim());
    },
  });
  if (page > 0) f.set(48, { icon: icon("minecraft:arrow"), name: "§e« Back a page", onClick: (a) => openKnown(a, page - 1, search) });
  f.set(49, { icon: icon("minecraft:book"), name: `§b§l${list.length} players`, lore: ["§7Saved the first time they", "§7join. §aOnline§7 ones first."] });
  if (page < pages - 1) f.set(50, { icon: icon("minecraft:arrow"), name: "§eNext page »", onClick: (a) => openKnown(a, page + 1, search) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(admin);
}
