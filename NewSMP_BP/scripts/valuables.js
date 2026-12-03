import { system, world } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, PAGE_SLOTS, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { headIcon, ICON, fmt, ok, prettyName } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { timeAgo } from "./logs.js";

// ======================================================================
//  VALUABLE SALES — admin stats: who sold diamonds, netherite and other
//  expensive things (shop, /sell, auto sell, chest sell). Cheap items are
//  not counted. /opr → Logs → 💎 Valuable Sales
//  A sale counts when the item is in the list below OR it sells for at
//  least vMin $ each (admin can change it).
// ======================================================================
export const VALUABLE = new Set([
  "diamond", "diamond_block", "diamond_ore", "deepslate_diamond_ore", "netherite_ingot", "netherite_scrap", "netherite_block", "ancient_debris",
  "emerald", "emerald_block", "gold_block", "totem_of_undying", "elytra", "beacon", "nether_star", "enchanted_golden_apple", "golden_apple",
  "shulker_shell", "heart_of_the_sea", "trident", "heavy_core", "mace", "netherite_upgrade_smithing_template", "dragon_head", "wither_skeleton_skull",
].map((n) => "minecraft:" + n));
export const vcfg = () => ({ vMin: 200, ...getSettings() });

function loadBig(key, def) {
  try {
    const n = world.getDynamicProperty(`${key}#n`) ?? 0;
    if (!n) return def;
    let s = "";
    for (let i = 0; i < n; i++) s += world.getDynamicProperty(`${key}#${i}`) ?? "";
    return JSON.parse(s);
  } catch {
    return def;
  }
}
function saveBig(key, value) {
  const s = JSON.stringify(value);
  const parts = Math.max(1, Math.ceil(s.length / 30000));
  const old = world.getDynamicProperty(`${key}#n`) ?? 0;
  for (let i = 0; i < parts; i++) world.setDynamicProperty(`${key}#${i}`, s.slice(i * 30000, (i + 1) * 30000));
  for (let i = parts; i < old; i++) world.setDynamicProperty(`${key}#${i}`, undefined);
  world.setDynamicProperty(`${key}#n`, parts);
}

let data; // { players: { name: { money, n, items: { id: [n, money] }, last } }, recent: [[t, name, id, n, money, via]] }
let dirty = false;
const load = () => (data ??= loadBig("smp:valuable", { players: {}, recent: [] }));

/** call after every sale: counted only when the item is valuable */
export function recordSale(player, id, n, money, via) {
  try {
    if (!n || money <= 0) return;
    const each = money / n;
    if (!VALUABLE.has(id) && !/^minecraft:(netherite|diamond)_/.test(id) && each < vcfg().vMin) return;
    const d = load();
    const r = (d.players[player.name] ??= { money: 0, n: 0, items: {}, last: 0 });
    r.money += money;
    r.n += n;
    r.last = Date.now();
    const it = (r.items[id] ??= [0, 0]);
    it[0] += n;
    it[1] += money;
    d.recent.unshift([Date.now(), player.name, id, n, money, via]);
    if (d.recent.length > 200) d.recent.length = 200;
    dirty = true;
  } catch {}
}
system.runInterval(() => {
  if (!dirty) return;
  dirty = false;
  const d = load();
  const names = Object.keys(d.players);
  if (names.length > 120) {
    // keep the 120 players who sold valuables last
    names.sort((a, b) => d.players[b].last - d.players[a].last).slice(120).forEach((n) => delete d.players[n]);
  }
  saveBig("smp:valuable", d);
}, 200);

const name = (id) => prettyName(id.replace(/^minecraft:/, ""));
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;

// ---------------------------------------------------------------- admin pages
export function openValuables(admin, goBack) {
  const d = load();
  const list = Object.entries(d.players).sort((a, b) => b[1].money - a[1].money);
  const f = new ChestForm("§8§l💎 Valuable Sales");
  list.slice(0, 36).forEach(([n, r], i) => {
    const top = Object.entries(r.items).sort((a, b) => b[1][1] - a[1][1]).slice(0, 5);
    f.set(PAGE_SLOTS[i], {
      icon: headIcon(n),
      amount: Math.min(64, i + 1),
      name: `§e#${i + 1} §f${n}`,
      lore: [`§7Earned: ${fmt(r.money)}`, `§7Items: §f${r.n.toLocaleString()}`, "", ...top.map(([id, [k, m]]) => `§b${k.toLocaleString()}x ${name(id)} §7— ${fmt(m)}`),
        "", `§7Last: ${timeAgo(r.last)}`, "§eClick for details"],
      onClick: (p) => playerDetails(p, n, () => openValuables(p, goBack)),
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:diamond"), name: "§7Nobody sold valuable items yet" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(47, { icon: icon("minecraft:clock"), name: "§b§lLast Sales", lore: ["§7The newest valuable sales", "", "§eClick to see"], onClick: (p) => recent(p, () => openValuables(p, goBack)) });
  f.set(49, {
    icon: icon("minecraft:gold_ingot"),
    name: `§6§lCounts from: ${fmt(vcfg().vMin)} §6each`,
    lore: ["§7Items that sell for at least", "§7this much each are counted", "§7(+ diamond / netherite / totem /", "§7elytra... always)", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Valuable sales").textField("Count items that sell for at least ($ each)", "200", { defaultValue: String(vcfg().vMin) }));
      const v = Math.floor(Number(res?.formValues?.[0]));
      if (res && !res.canceled && v > 0) saveSettings({ ...getSettings(), vMin: v });
      openValuables(p, goBack);
    },
  });
  f.set(51, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lReset the stats",
    onClick: (p) => {
      data = { players: {}, recent: [] };
      dirty = true;
      ok(p, "Valuable sales reset.");
      openValuables(p, goBack);
    },
  });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}

function playerDetails(admin, n, back) {
  const r = load().players[n];
  const f = new ChestForm(`§8§l💎 ${n}`);
  if (!r) return back(admin);
  f.set(4, { icon: headIcon(n), name: `§f§l${n}`, lore: [`§7Earned: ${fmt(r.money)}`, `§7Items: §f${r.n.toLocaleString()}`] });
  Object.entries(r.items).sort((a, b) => b[1][1] - a[1][1]).slice(0, 27).forEach(([id, [k, m]], i) => {
    f.set(9 + i, { icon: icon(id), amount: Math.min(64, k), name: `§b${name(id)}`, lore: [`§7Sold: §f${k.toLocaleString()}`, `§7For: ${fmt(m)}`] });
  });
  const mine = load().recent.filter((e) => e[1] === n).slice(0, 9);
  mine.forEach(([t, , id, k, m, via], i) => {
    f.set(36 + i, { icon: icon(id), amount: Math.min(64, k), name: `§e${k}x ${name(id)}`, lore: [`§7${fmt(m)} §7(${via})`, `§7${timeAgo(t)}`] });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => back(p) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}

function recent(admin, back) {
  const f = new ChestForm("§8§l💎 Last Valuable Sales");
  load().recent.slice(0, 45).forEach(([t, n, id, k, m, via], i) => {
    f.set(PAGE_SLOTS[i], { icon: icon(id), amount: Math.min(64, k), name: `§f${n} §7sold §b${k}x ${name(id)}`, lore: [`§7For ${fmt(m)} §7(${via})`, `§7${timeAgo(t)}`] });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => back(p) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
