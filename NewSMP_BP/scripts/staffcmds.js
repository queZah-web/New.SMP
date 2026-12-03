import { system, world, GameMode } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, headIcon } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { isStaff } from "./ranks.js";
import { log } from "./logs.js";
import { CRATES, addKeys } from "./crates.js";
import { endOpen, setEndOpen } from "./endlock.js";

// ======================================================================
//  More commands (v3.2, from the old SMP add-on):
//   /sc <message>        staff chat (only staff see it)
//   /report <player> <reason>   tell the staff (+ /reports for staff)
//   /watch <player>      staff: watch a player as a spectator, /watch again = back
//   /crategive <player> [amount] [crate]   staff: give crate keys
//   /end open | close | status | start <minutes>   staff: the End
//   /backset on | off | status   staff: /back on or off
// ======================================================================
const staffOnly = (p) => (isStaff(p) ? true : (fail(p, "Only staff can use this."), false));
const staffOnline = () => world.getAllPlayers().filter((q) => isStaff(q));

// ---------------------------------------------------------------- /sc
export function staffChat(p, msg) {
  if (!staffOnly(p)) return;
  const m = String(msg ?? "").trim().slice(0, 300);
  if (!m) return fail(p, "Write a message: /sc <message>");
  for (const s of staffOnline()) s.sendMessage(`§c§l[STAFF] §r§e${p.name}§7: §f${m}`);
  log("ADMIN", p.name, m);
}

// ---------------------------------------------------------------- /report
const RKEY = "smp:reports";
function reports() {
  try {
    return JSON.parse(world.getDynamicProperty(RKEY) ?? "[]");
  } catch {
    return [];
  }
}
const lastReport = new Map();
export function report(p, target, reason) {
  if (!target) return fail(p, "Write: /report <player> <reason>");
  if (target.id === p.id) return fail(p, "You can't report yourself.");
  const why = String(reason ?? "").trim().slice(0, 150);
  if (!why) return fail(p, `Write why: /report ${target.name} <reason>`);
  const wait = 60000 - (Date.now() - (lastReport.get(p.id) ?? 0));
  if (wait > 0) return fail(p, `Wait §e${Math.ceil(wait / 1000)}s§r before the next report.`);
  lastReport.set(p.id, Date.now());
  const r = { by: p.name, who: target.name, why, t: Date.now(), where: `${p.dimension.id.replace("minecraft:", "")} ${Math.floor(target.location.x)} ${Math.floor(target.location.y)} ${Math.floor(target.location.z)}` };
  world.setDynamicProperty(RKEY, JSON.stringify([r, ...reports()].slice(0, 40)));
  ok(p, `Thanks! Your report about §e${target.name}§r was sent to the staff.`);
  for (const s of staffOnline()) {
    s.sendMessage(`§c§l⚠ REPORT §r§e${p.name}§7 → §c${target.name}§7: §f${why} §8(/reports)`);
    try {
      s.playSound("note.bell");
    } catch {}
  }
  log("ADMIN", p.name, `${target.name}: ${why}`);
}
export function openReports(p) {
  if (!staffOnly(p)) return;
  const list = reports();
  const f = new ChestForm("§4§l⚠ Reports");
  list.slice(0, 36).forEach((r, i) => {
    const m = Math.floor((Date.now() - r.t) / 60000);
    f.set(9 + i, {
      icon: headIcon(r.who),
      name: `§c§l${r.who}`,
      lore: [`§7By: §f${r.by}`, `§7Why: §f${r.why}`, `§7Where: §f${r.where}`, `§7When: §f${m < 60 ? m + "m" : Math.floor(m / 60) + "h"} ago`, "", "§eClick to delete"],
      onClick: (q) => {
        world.setDynamicProperty(RKEY, JSON.stringify(reports().filter((x) => !(x.t === r.t && x.by === r.by))));
        openReports(q);
      },
    });
  });
  if (!list.length) f.set(22, { icon: getIcon("minecraft:paper") ?? UNKNOWN_ICON, name: "§aNo reports" });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(p);
}

// ---------------------------------------------------------------- /watch
const WKEY = "smp:watch_back";
export function watch(p, target) {
  if (!staffOnly(p)) return;
  const back = p.getDynamicProperty(WKEY);
  if (back && (!target || target.id === p.id)) {
    // stop watching: back where you were, in your old game mode
    try {
      const b = JSON.parse(back);
      p.teleport({ x: b.x, y: b.y, z: b.z }, { dimension: world.getDimension(b.dim) });
      p.setGameMode(b.gm ?? GameMode.Survival);
    } catch {}
    p.setDynamicProperty(WKEY, undefined);
    return ok(p, "You stopped watching.");
  }
  if (!target || target.id === p.id) return fail(p, "Write: /watch <player> (and /watch again to come back)");
  if (!back) {
    const l = p.location;
    p.setDynamicProperty(WKEY, JSON.stringify({ x: l.x, y: l.y, z: l.z, dim: p.dimension.id, gm: p.getGameMode() }));
  }
  try {
    p.setGameMode(GameMode.Spectator);
    const t = target.location;
    p.teleport({ x: t.x, y: t.y + 3, z: t.z }, { dimension: target.dimension, facingLocation: t });
  } catch {}
  ok(p, `Watching §e${target.name}§r. §7/watch again to come back.`);
  log("ADMIN", p.name, `watching ${target.name}`);
}

// ---------------------------------------------------------------- /crategive
export function crateGive(p, targets, amount, type) {
  if (!staffOnly(p)) return;
  const keys = Object.keys(CRATES);
  const k = keys.find((x) => x === String(type ?? "").toLowerCase()) ?? (type ? null : "common");
  if (!k) return fail(p, `Crates: §e${keys.join("§7, §e")}`);
  const n = Math.max(1, Math.min(1000, Math.floor(Number(amount) || 1)));
  if (!targets?.length) return fail(p, "Write: /crategive <player> [amount] [crate]");
  for (const t of targets) {
    addKeys(t, k, n);
    t.sendMessage(`§6✦ You got §e${n}× ${CRATES[k].name}§6 key${n > 1 ? "s" : ""}! §7(/crates)`);
    ok(p, `Gave §e${n}× ${k}§r key${n > 1 ? "s" : ""} to §e${t.name}`);
    log("ADMIN", p.name, `gave ${n} ${k} keys to ${t.name}`);
  }
}

// ---------------------------------------------------------------- /end
export function endCommand(p, action, minutes) {
  if (!staffOnly(p)) return;
  const a = String(action ?? "status").toLowerCase();
  const s = getSettings();
  if (a === "open") return setEndOpen(p, true), saveSettings({ ...getSettings(), endOpenAt: 0 });
  if (a === "close") return setEndOpen(p, false), saveSettings({ ...getSettings(), endOpenAt: 0 });
  if (a === "cancel") {
    saveSettings({ ...s, endOpenAt: 0 });
    world.sendMessage("§5§l✦ The End opening was cancelled.");
    return;
  }
  if (a === "start") {
    const m = Math.max(1, Math.min(1440, Math.floor(Number(minutes) || 10)));
    saveSettings({ ...s, endOpenAt: Date.now() + m * 60000 });
    world.sendMessage(`§5§l✦ THE END opens in §d${m} minute${m > 1 ? "s" : ""}§5§l! §r§7Get ready for the dragon!`);
    log("ADMIN", p.name, `the End opens in ${m} min`);
    return;
  }
  const at = s.endOpenAt ?? 0;
  ok(p, `The End is ${endOpen() ? "§aOPEN" : "§cCLOSED"}${at > Date.now() ? `§r — opens in §e${Math.ceil((at - Date.now()) / 60000)} min` : ""}. §7/end open | close | start <minutes> | cancel`);
}
// the countdown for /end start
system.runInterval(() => {
  const at = getSettings().endOpenAt ?? 0;
  if (!at) return;
  const left = at - Date.now();
  if (left <= 0) {
    saveSettings({ ...getSettings(), endOpenAt: 0 });
    if (!endOpen()) setEndOpen({ name: "timer" }, true);
    return;
  }
  const sec = Math.ceil(left / 1000);
  if ([300, 60, 30, 10, 5, 4, 3, 2, 1].includes(sec)) world.sendMessage(`§5§l✦ The End opens in §d${sec >= 60 ? sec / 60 + " min" : sec + "s"}§5§l!`);
}, 20);

// ---------------------------------------------------------------- /backset
export function backSet(p, action) {
  if (!staffOnly(p)) return;
  const a = String(action ?? "status").toLowerCase();
  if (a === "on" || a === "off") {
    saveSettings({ ...getSettings(), backOn: a === "on" });
    log("ADMIN", p.name, `/back ${a}`);
  }
  ok(p, `/back is ${getSettings().backOn !== false ? "§aON" : "§cOFF"}§r. §7/backset on | off`);
}
