import { system, world, ItemStack } from "@minecraft/server";
import { actionBar } from "./regen.js";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, headIcon, prettyName } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { enchList, applyAll, roman } from "./enchants.js";
import { isStaff } from "./ranks.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";
import { addMoney } from "./economy.js";

// ======================================================================
//  ROULETTES — two lucky wheels at spawn (entity smp:roulette):
//    TOOLS  diamond & iron swords, pickaxes, axes, shovels, hoes
//    ARMOR  diamond & iron helmets, chestplates, leggings, boots
//  ~100 prizes each with different enchantments, in 5 rarities:
//    Common 55% · Rare 28% · Epic 12% · Legendary 4% · Mythic 1%
//  (first the rarity is drawn, then one prize of that rarity: adding prizes
//   never changes how rare a rarity is)
//  Every player has 3 spins per wheel (admin changes the number, gives extra
//  spins, resets everyone, switches a wheel off). Click / hit the wheel.
//  Admin: /opr → Roulettes: place a wheel where you stand, remove it, prizes
//  (add the item in your hand, change rarity, move up / down, delete,
//  make the default prizes again).
// ======================================================================
export const WHEELS = {
  tools: { name: "§d§l✦ TOOLS ROULETTE ✦", short: "Tools Roulette", kind: 0, icon: "minecraft:diamond_pickaxe" },
  armor: { name: "§b§l✦ ARMOR ROULETTE ✦", short: "Armor Roulette", kind: 1, icon: "minecraft:diamond_chestplate" },
};
export const TIERS = [
  { name: "Common", color: "§7", note: "w", chance: 55, glass: "textures/smp/pane_gray" },
  { name: "Rare", color: "§b", note: "b", chance: 28, glass: "textures/smp/pane_cyan" },
  { name: "Epic", color: "§d", note: "p", chance: 12, glass: "textures/smp/pane_purple" },
  { name: "Legendary", color: "§6", note: "y", chance: 4, glass: "textures/smp/pane_orange" },
  { name: "Mythic", color: "§c", note: "r", chance: 1, glass: "textures/smp/pane_red" },
];
export const rouletteDefaults = { rlSpins: 3, rlHours: 24, rlToolsOn: true, rlArmorOn: true, rlSeason: 1 };
const cfg = () => ({ ...rouletteDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const isOn = (w) => (w === "tools" ? cfg().rlToolsOn : cfg().rlArmorOn);

// ---------------------------------------------------------------- default prizes
// a small seeded random, so the default list is always the same
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
// mats: made of iron / diamond ("" = one item, e.g. bow). min: lowest rarity it can be.
const TOOL_POOL = {
  sword: { mats: true, main: [["sharpness", 5], ["unbreaking", 3]], extra: [["fire_aspect", 2], ["looting", 3], ["knockback", 2], ["smite", 5], ["bane_of_arthropods", 5], ["mending", 1]] },
  pickaxe: { mats: true, main: [["efficiency", 5], ["unbreaking", 3]], extra: [["fortune", 3], ["silk_touch", 1], ["mending", 1]] },
  axe: { mats: true, main: [["efficiency", 5], ["unbreaking", 3]], extra: [["sharpness", 5], ["fortune", 3], ["silk_touch", 1], ["smite", 5], ["mending", 1]] },
  shovel: { mats: true, main: [["efficiency", 5], ["unbreaking", 3]], extra: [["fortune", 3], ["silk_touch", 1], ["mending", 1]] },
  hoe: { mats: true, max: 2, main: [["efficiency", 5], ["unbreaking", 3]], extra: [["fortune", 3], ["silk_touch", 1], ["mending", 1]] },
  spear: { mats: true, main: [["lunge", 3], ["unbreaking", 3]], extra: [["sharpness", 5], ["fire_aspect", 2], ["knockback", 2], ["looting", 3], ["mending", 1]] },
  bow: { id: "minecraft:bow", main: [["power", 5], ["unbreaking", 3]], extra: [["punch", 2], ["flame", 1], ["infinity", 1], ["mending", 1]] },
  crossbow: { id: "minecraft:crossbow", main: [["quick_charge", 3], ["unbreaking", 3]], extra: [["multishot", 1], ["piercing", 4], ["mending", 1]] },
  trident: { id: "minecraft:trident", min: 1, main: [["impaling", 5], ["unbreaking", 3]], extra: [["loyalty", 3], ["channeling", 1], ["riptide", 3], ["mending", 1]] },
  fishing_rod: { id: "minecraft:fishing_rod", max: 2, main: [["luck_of_the_sea", 3], ["lure", 3]], extra: [["unbreaking", 3], ["mending", 1]] },
  shears: { id: "minecraft:shears", max: 1, main: [["efficiency", 5], ["unbreaking", 3]], extra: [["mending", 1]] },
};
const ARMOR_POOL = {
  helmet: { mats: true, main: [["protection", 4], ["unbreaking", 3]], extra: [["respiration", 3], ["aqua_affinity", 1], ["thorns", 3], ["mending", 1]] },
  chestplate: { mats: true, main: [["protection", 4], ["unbreaking", 3]], extra: [["thorns", 3], ["mending", 1]] },
  leggings: { mats: true, main: [["protection", 4], ["unbreaking", 3]], extra: [["swift_sneak", 3], ["thorns", 3], ["mending", 1]] },
  boots: { mats: true, main: [["protection", 4], ["unbreaking", 3]], extra: [["feather_falling", 4], ["depth_strider", 3], ["frost_walker", 2], ["soul_speed", 3], ["mending", 1]] },
  turtle: { id: "minecraft:turtle_helmet", max: 2, main: [["protection", 4], ["unbreaking", 3]], extra: [["respiration", 3], ["aqua_affinity", 1], ["mending", 1]] },
  shield: { id: "minecraft:shield", max: 2, main: [["unbreaking", 3]], extra: [["mending", 1]] },
};
const PROT_ALT = ["fire_protection", "blast_protection", "projectile_protection"];
// enchantments that can't be on the same item
const CLASH = [["infinity", "mending"], ["multishot", "piercing"], ["loyalty", "riptide"], ["riptide", "channeling"], ["density", "breach"],
  ["silk_touch", "fortune"], ["silk_touch", "looting"], ["sharpness", "smite", "bane_of_arthropods"], ["depth_strider", "frost_walker"],
  ["protection", "fire_protection", "blast_protection", "projectile_protection"]];
const clashes = (e, id) => CLASH.some((g) => g.includes(id) && g.some((x) => x !== id && e[x]));
// how many of each rarity, and how strong
const SHAPE = [
  { n: 46, mats: ["iron"], picks: 1, lv: [0.25, 0.5] },
  { n: 34, mats: ["iron", "diamond"], picks: 2, lv: [0.4, 0.75] },
  { n: 21, mats: ["diamond", "iron"], picks: 3, lv: [0.6, 0.9] },
  { n: 11, mats: ["diamond"], picks: 4, lv: [0.85, 1] },
  { n: 5, mats: ["diamond"], picks: 99, lv: [1, 1] },
];
// money and free spins on both wheels
const BONUS = [
  { t: 0, money: 500 }, { t: 0, money: 1000 }, { t: 0, money: 1500 },
  { t: 1, money: 2500 }, { t: 1, money: 5000 }, { t: 1, spin: 1 },
  { t: 2, money: 10000 }, { t: 2, money: 15000 }, { t: 2, spin: 1 },
  { t: 3, money: 25000 }, { t: 3, spin: 2 }, { t: 3, money: 50000 },
  { t: 4, money: 100000 }, { t: 4, spin: 3 },
];
const exists = (id) => {
  try {
    new ItemStack(id, 1);
    return true;
  } catch {
    return false;
  }
};
export function defaultPrizes(wheel) {
  const r = rng(wheel === "tools" ? 4321 : 8765);
  const pool = wheel === "tools" ? TOOL_POOL : ARMOR_POOL;
  const out = [];
  const seen = new Set();
  SHAPE.forEach((sh, tier) => {
    const kinds = Object.keys(pool).filter((k) => (pool[k].min ?? 0) <= tier && (pool[k].max ?? 4) >= tier);
    let made = 0, tries = 0;
    while (made < sh.n && tries++ < sh.n * 40) {
      const kind = kinds[Math.floor(r() * kinds.length)];
      const p = pool[kind];
      const id = p.id ?? `minecraft:${sh.mats[Math.floor(r() * sh.mats.length)]}_${kind}`;
      if (!exists(id)) continue; // not in this game version
      const e = {};
      const lv = (max) => Math.max(1, Math.min(max, Math.round(max * (sh.lv[0] + r() * (sh.lv[1] - sh.lv[0])))));
      // strong prizes: the main enchantments first, then extras. common / rare: any mix
      const list = tier >= 2 ? [...p.main, ...p.extra.slice().sort(() => r() - 0.5)] : [...p.main, ...p.extra].sort(() => r() - 0.5);
      const picks = tier === 0 ? 1 + (r() < 0.45 ? 1 : 0) : sh.picks;
      for (const [en, max] of list) {
        if (Object.keys(e).length >= picks) break;
        if ((tier === 0 && en === "mending") || clashes(e, en)) continue;
        e[en] = lv(max);
      }
      // armor: sometimes another protection
      if (e.protection && kind !== "turtle" && r() < 0.3 && tier < 4) {
        e[PROT_ALT[Math.floor(r() * PROT_ALT.length)]] = e.protection;
        delete e.protection;
      }
      const key = id + JSON.stringify(Object.entries(e).sort());
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id, t: tier, e });
      made++;
    }
  });
  for (const b of BONUS) out.push({ ...b, e: {} });
  return out.sort((a, b) => b.t - a.t);
}

// ---------------------------------------------------------------- prize lists (saved in the world)
const PRIZE_VERSION = 3; // v1.78: no mace / elytra — made once again
export function prizes(wheel) {
  try {
    const raw = world.getDynamicProperty(`smp:roul:${wheel}`);
    if (raw && world.getDynamicProperty(`smp:roul:${wheel}:v`) === PRIZE_VERSION) return JSON.parse(raw);
  } catch {}
  const d = defaultPrizes(wheel);
  savePrizes(wheel, d);
  return d;
}
function savePrizes(wheel, list) {
  world.setDynamicProperty(`smp:roul:${wheel}`, JSON.stringify(list));
  world.setDynamicProperty(`smp:roul:${wheel}:v`, PRIZE_VERSION);
}

/** "Sharpness V, Unbreaking III" */
function enchText(e) {
  return Object.entries(e).map(([id, lv]) => `${enchList().get(id)?.name ?? prettyName(id)}${(enchList().get(id)?.max ?? 2) > 1 ? " " + roman(lv) : ""}`);
}
const money = (n) => "$" + Number(n).toLocaleString("en-US");
/** what the prize is called: "Diamond Sword", "$10,000", "+2 Free Spins" */
function title(p) {
  if (p.money) return money(p.money);
  if (p.spin) return `+${p.spin} Free Spin${p.spin > 1 ? "s" : ""}`;
  return prettyName(p.id);
}
const prizeIcon = (p) => (p.money ? icon(p.money >= 25000 ? "minecraft:gold_block" : "minecraft:gold_ingot") : p.spin ? icon("minecraft:clock") : icon(p.id));
function prizeName(p) {
  return `${TIERS[p.t].color}${p.money ? "§l" : ""}${title(p)}`;
}
function prizeLore(p, extra = []) {
  return [`${TIERS[p.t].color}§l${TIERS[p.t].name.toUpperCase()}`, ...enchText(p.e).map((l) => "§7" + l), ...extra];
}
function makeItem(p) {
  const st = new ItemStack(p.id, 1);
  applyAll(st, p.e);
  return st;
}
/** short text for the spinning line: "Diamond Sword - Sharp V" */
function tickerText(p) {
  const first = Object.entries(p.e)[0];
  const e = first ? ` - ${(enchList().get(first[0])?.name ?? first[0]).slice(0, 12)} ${roman(first[1])}` : "";
  return (title(p) + e).slice(0, 40);
}

// ---------------------------------------------------------------- spins
// FREE SPINS COME BACK WITH TIME: rlSpins (3) spins every rlHours (24) hours = one spin every
// 8 hours, up to 3 stored. The clock starts when you use a spin while full. Extra spins (prizes,
// admins) never run out with time and are used after the free ones.
const spinCap = () => Math.max(0, cfg().rlSpins | 0);
export const spinPeriod = () => (Math.max(1, Number(cfg().rlHours ?? 24)) * 3600000) / Math.max(1, spinCap());
function spinData(player) {
  let d = {};
  try {
    d = JSON.parse(player.getDynamicProperty("smp:spins") ?? "{}");
  } catch {}
  const season = cfg().rlSeason, cap = spinCap(), now = Date.now(), per = spinPeriod();
  if (d.s !== season) d = { s: season, tools: { free: cap, t: now, extra: d.tools?.extra ?? 0 }, armor: { free: cap, t: now, extra: d.armor?.extra ?? 0 } };
  for (const w of ["tools", "armor"]) {
    const x = (d[w] ??= { free: cap, t: now, extra: 0 });
    if (x.used !== undefined) {
      // the old way (3 spins for good): what is left becomes the free spins now
      x.free = Math.max(0, cap - x.used);
      x.t = now;
      delete x.used;
    }
    x.free = Math.min(cap, x.free ?? cap);
    if (x.free >= cap) x.t = now;
    else {
      const k = Math.floor((now - (x.t ?? now)) / per);
      if (k > 0) {
        x.free = Math.min(cap, x.free + k);
        x.t = x.free >= cap ? now : x.t + k * per;
      }
    }
  }
  return d;
}
/** ms until the next free spin (0 = all free spins are there) */
export function nextSpinIn(player, wheel) {
  const x = spinData(player)[wheel];
  if (x.free >= spinCap()) return 0;
  return Math.max(0, spinPeriod() - (Date.now() - x.t));
}
export function timeText(ms) {
  const m = Math.ceil(ms / 60000), h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}
function saveSpins(player, d) {
  player.setDynamicProperty("smp:spins", JSON.stringify(d));
}
export function spinsLeft(player, wheel) {
  const d = spinData(player)[wheel];
  return Math.max(0, (d.free ?? 0) + (d.extra ?? 0));
}

// what was won but not given yet (the player left during the spin)
function givePending(player) {
  let list = [];
  try {
    list = JSON.parse(player.getDynamicProperty("smp:roul_pending") ?? "[]");
  } catch {}
  if (!list.length) return;
  player.setDynamicProperty("smp:roul_pending", undefined);
  for (const p of list) give(player, p);
}
function setPending(player, won) {
  let list = [];
  try {
    list = JSON.parse(player.getDynamicProperty("smp:roul_pending") ?? "[]");
  } catch {}
  if (won) list.push(won);
  else list.pop();
  player.setDynamicProperty("smp:roul_pending", list.length ? JSON.stringify(list) : undefined);
}
function give(player, p) {
  if (p.money) {
    addMoney(player, p.money);
    return;
  }
  if (p.spin) {
    const d = spinData(player);
    d[p.w ?? "tools"].extra = (d[p.w ?? "tools"].extra ?? 0) + p.spin;
    saveSpins(player, d);
    return;
  }
  const st = makeItem(p);
  const c = player.getComponent("minecraft:inventory")?.container;
  const left = c?.addItem(st);
  if (left) player.dimension.spawnItem(left, player.location);
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) system.runTimeout(() => player.isValid && givePending(player), 40);
});

function pick(list) {
  const r = Math.random() * 100;
  let acc = 0, tier = 0;
  for (let i = 0; i < TIERS.length; i++) {
    acc += TIERS[i].chance;
    if (r < acc) {
      tier = i;
      break;
    }
  }
  // a rarity with no prizes: the nearest one that has some
  for (let d = 0; d < TIERS.length; d++) {
    for (const t of [tier - d, tier + d]) {
      const inTier = list.filter((p) => p.t === t);
      if (inTier.length) return inTier[Math.floor(Math.random() * inTier.length)];
    }
  }
  return list[0];
}

const spinning = new Set();
function stationOf(player, wheel) {
  try {
    return player.dimension.getEntities({ type: "smp:roulette", location: player.location, maxDistance: 8 })
      .find((e) => e.getProperty("smp:kind") === WHEELS[wheel].kind);
  } catch {
    return undefined;
  }
}

function spin(player, wheel) {
  if (!isOn(wheel)) return fail(player, "This roulette is closed right now.");
  if (spinning.has(player.id)) return fail(player, "Your wheel is still spinning!");
  if (spinsLeft(player, wheel) < 1) {
    notify(player, `§cNext spin in ${timeText(nextSpinIn(player, wheel))}`);
    return fail(player, `No spins right now. Your next free spin: §e${timeText(nextSpinIn(player, wheel))}`);
  }
  const list = prizes(wheel);
  if (!list.length) return fail(player, "This roulette has no prizes yet.");
  // the result is decided now and the spin is used now (leaving can't cheat)
  const won = { ...pick(list), w: wheel };
  const d = spinData(player);
  const x = d[wheel];
  if (x.free > 0) {
    if (x.free >= spinCap()) x.t = Date.now(); // the clock for the next one starts now
    x.free--;
  } else x.extra = Math.max(0, (x.extra ?? 0) - 1);
  saveSpins(player, d);
  setPending(player, won); // given at the end — or on the next join if they leave
  spinning.add(player.id);
  const st = stationOf(player, wheel);
  try {
    st?.setProperty("smp:spin", true);
  } catch {}
  // the ticker: names roll by, slower and slower, with clicks
  const steps = 52; // about 11 seconds in total
  let i = 0, wait = 0, next = 1;
  const id = system.runInterval(() => {
    if (++wait < next) return;
    wait = 0;
    if (!player.isValid) {
      system.clearRun(id);
      spinning.delete(player.id);
      try {
        st?.setProperty("smp:spin", false);
      } catch {}
      return; // the prize waits for the next join (below)
    }
    i++;
    const last = i >= steps;
    const show = last ? won : list[Math.floor(Math.random() * list.length)];
    notify(player, (last ? "> " : "") + tickerText(show) + (last ? " <" : ""), TIERS[show.t].note);
    try {
      player.playSound(last ? "random.levelup" : "note.hat", { pitch: last ? 1 : 0.8 + (i / steps) * 0.8, volume: 0.8 });
    } catch {}
    next = 1 + Math.floor((i / steps) ** 2.2 * 11); // fast at first (1 tick), slow at the end (12 ticks)
    if (!last) return;
    system.clearRun(id);
    spinning.delete(player.id);
    try {
      st?.setProperty("smp:spin", false);
    } catch {}
    finish(player, wheel, won);
  }, 1);
}

function finish(player, wheel, won) {
  setPending(player, undefined);
  give(player, won);
  const T = TIERS[won.t];
  player.sendMessage(`§8[§r${WHEELS[wheel].name}§r§8] §fYou won ${T.color}§l${T.name}§r §f${title(won)}${won.e && Object.keys(won.e).length ? `§7: ${enchText(won.e).join(", ")}` : ""}`);
  if (won.t >= 3) {
    world.sendMessage(`§6§l🎰 ${player.name}§r§e won a ${T.color}§l${T.name.toUpperCase()}§r§e ${title(won)} on the ${WHEELS[wheel].short}!`);
    try {
      player.playSound("ui.toast.challenge_complete");
    } catch {}
  }
  log("BUY", player.name, `roulette ${wheel}: ${T.name} ${title(won)} (${enchText(won.e).join(", ")})`);
  system.runTimeout(() => player.isValid && openWheel(player, wheel), 30);
}

// ---------------------------------------------------------------- the player page
const ROW = [9, 10, 11, 12, 13, 14, 15, 16, 17];
export function openWheel(player, wheel) {
  const w = WHEELS[wheel];
  const left = spinsLeft(player, wheel);
  const list = prizes(wheel);
  const f = new ChestForm(`§8§l${w.short}`);
  // top: the best prizes of each rarity, as a preview
  const best = [];
  for (let t = TIERS.length - 1; t >= 0 && best.length < 9; t--) best.push(...list.filter((p) => p.t === t).slice(0, t >= 3 ? 3 : 2));
  best.slice(0, 9).forEach((p, i) => f.set(ROW[i], { icon: prizeIcon(p), name: prizeName(p), lore: prizeLore(p), green: p.t >= 3 }));
  // the chances
  TIERS.forEach((t, i) => {
    const n = list.filter((p) => p.t === i).length;
    f.set(29 + i, { icon: t.glass, name: `${t.color}§l${t.name}`, lore: [`§7Chance: §f${t.chance}%`, `§7Prizes: §f${n}`] });
  });
  f.set(4, {
    icon: icon(w.icon),
    name: w.name,
    lore: ["§7Spin the wheel and win an", "§7enchanted " + (wheel === "tools" ? "tool or sword" : "piece of armor") + "!", "", `§7${list.length} prizes in 5 rarities`],
  });
  f.set(49, left > 0 && isOn(wheel)
    ? { icon: "textures/smp/pane_lime", name: `§a§l🎰 SPIN! §r§7(${left} left)`, lore: ["§7Good luck!", "", "§eClick to spin"], green: true, amount: left, onClick: (p) => spin(p, wheel), close: false }
    : { icon: "textures/smp/pane_red", name: isOn(wheel) ? `§c§lNext spin in ${timeText(nextSpinIn(player, wheel))}` : "§c§lClosed", lore: isOn(wheel) ? [`§7${spinCap()} free spins every ${cfg().rlHours}h`, `§7(one every ${timeText(spinPeriod())})`] : ["§7The roulette is closed now"] });
  f.set(40, {
    icon: icon("minecraft:clock"),
    name: "§e§l⏱ Your Spins",
    lore: [`§7Ready now: §a${left}`, nextSpinIn(player, wheel) > 0 ? `§7Next free spin in: §e${timeText(nextSpinIn(player, wheel))}` : "§aAll your free spins are ready", "", `§7You get §f${spinCap()} §7free spins`, `§7every §f${cfg().rlHours}h §7(one every §f${timeText(spinPeriod())}§7),`, `§7up to §f${spinCap()} §7saved.`],
  });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}

// click (or hit) a wheel
function fromEntity(player, e) {
  if (e?.typeId !== "smp:roulette") return;
  const kind = e.getProperty("smp:kind") === 1 ? "armor" : "tools";
  system.run(() => player.isValid && openWheel(player, kind));
}
world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => fromEntity(player, target));
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => {
  if (damagingEntity?.typeId === "minecraft:player") fromEntity(damagingEntity, hitEntity);
});

// ---------------------------------------------------------------- admin
export function openRouletteAdmin(admin, goBack) {
  if (!isStaff(admin)) return fail(admin, "Only admins can do this.");
  const c = cfg();
  const f = new ChestForm("§5§l🎰 Roulettes");
  const reopen = (p) => openRouletteAdmin(p, goBack);
  f.set(4, { icon: icon("minecraft:clock"), name: "§d§l🎰 Roulettes", lore: ["§7Two lucky wheels for spawn:", "§7tools and armor.", "", `§7Spins per player: §f${c.rlSpins} §7each wheel`] });
  Object.entries(WHEELS).forEach(([key, w], i) => {
    const base = i === 0 ? 19 : 23;
    const on = key === "tools" ? c.rlToolsOn : c.rlArmorOn;
    f.set(base - 9, { icon: icon(w.icon), name: w.name, lore: [`§7Prizes: §f${prizes(key).length}`, on ? "§aOpen" : "§cClosed"] });
    f.set(base, {
      icon: icon("minecraft:armor_stand"),
      name: "§a§lPlace Here",
      lore: ["§7Puts this wheel where", "§7you stand, facing you", "", "§eClick to place"],
      onClick: (p) => {
        try {
          const l = p.location;
          const e = p.dimension.spawnEntity("smp:roulette", { x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5 });
          e.setProperty("smp:kind", w.kind);
          e.nameTag = wheelTag(key);
          const yaw = Math.round(p.getRotation().y / 90) * 90 + 180;
          e.setRotation({ x: 0, y: yaw });
          try {
            const oe = anchors()[key]?.id && world.getEntity(anchors()[key].id);
            if (oe?.isValid && oe.id !== e.id) oe.remove(); // one wheel of each kind
          } catch {}
          setAnchor(key, { dim: p.dimension.id, x: e.location.x, y: e.location.y, z: e.location.z, yaw, id: e.id });
          ok(p, `${w.short} placed. Step back to see it.`);
          log("ADMIN", p.name, `placed the ${w.short}`);
        } catch {
          fail(p, "Could not place it here.");
        }
        reopen(p);
      },
    });
    f.set(base + 1, {
      icon: icon("minecraft:barrier"),
      name: "§c§lRemove Nearest",
      lore: ["§7Removes this wheel if", "§7one is within 6 blocks", "", "§eClick to remove"],
      onClick: (p) => {
        const e = p.dimension.getEntities({ type: "smp:roulette", location: p.location, maxDistance: 6 }).find((x) => x.getProperty("smp:kind") === w.kind);
        if (e) {
          e.remove();
          if (anchors()[key]) setAnchor(key, null); // it does not come back
          ok(p, `${w.short} removed.`);
        } else fail(p, "No such wheel near you.");
        reopen(p);
      },
    });
    f.set(base + 9, {
      icon: on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
      name: on ? "§a§lOpen" : "§c§lClosed",
      lore: ["§7Players can / can't spin", "", "§eClick to switch"],
      onClick: (p) => {
        saveSettings({ ...getSettings(), [key === "tools" ? "rlToolsOn" : "rlArmorOn"]: !on });
        reopen(p);
      },
    });
    f.set(base + 10, { icon: icon("minecraft:chest"), name: "§e§lPrizes", lore: ["§7See, add, change, move", "§7or delete prizes", "", "§eClick to edit"], onClick: (p) => openPrizes(p, key, 0) });
  });
  f.set(40, {
    icon: icon("minecraft:paper"),
    name: `§e§lFree Spins: §f${c.rlSpins} §7every §f${c.rlHours}h`,
    lore: [`§7One spin comes back every §f${timeText(spinPeriod())}`, `§7(up to ${c.rlSpins} saved), on each wheel`, "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Free spins").slider("Free spins on each wheel", 0, 20, { valueStep: 1, defaultValue: Math.min(20, c.rlSpins) })
        .slider("...every how many hours", 1, 72, { valueStep: 1, defaultValue: Math.min(72, Number(c.rlHours ?? 24)) }));
      if (res && !res.canceled) {
        saveSettings({ ...getSettings(), rlSpins: Number(res.formValues[0]), rlHours: Number(res.formValues[1]) });
        log("ADMIN", p.name, `roulette spins per player: ${res.formValues[0]}`);
      }
      reopen(p);
    },
  });
  f.set(39, { icon: icon("minecraft:emerald"), name: "§a§lGive Spins", lore: ["§7Extra spins for a player", "", "§eClick to choose"], onClick: (p) => pickPlayer(p, (a, t) => giveSpins(a, t)) });
  f.set(41, {
    icon: icon("minecraft:tnt"),
    name: "§c§lReset Everyone",
    lore: ["§7Everybody gets ALL their free", "§7spins right now (a new round)", "", "§eClick to reset"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), rlSeason: (c.rlSeason ?? 1) + 1 });
      ok(p, "Everyone has their spins again.");
      log("ADMIN", p.name, "reset all roulette spins");
      reopen(p);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(admin);
}

function pickPlayer(admin, then) {
  const f = new ChestForm("§8§lChoose a player");
  world.getAllPlayers().slice(0, 36).forEach((t, i) => {
    f.set(9 + i, {
      icon: headIcon(t.name),
      name: `§f§l${t.name}`,
      lore: Object.keys(WHEELS).map((w) => `§7${WHEELS[w].short}: §f${spinsLeft(t, w)} ready${nextSpinIn(t, w) ? ` §8(next ${timeText(nextSpinIn(t, w))})` : ""}`),
      onClick: (a) => then(a, t),
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (a) => openRouletteAdmin(a) });
  f.show(admin);
}
async function giveSpins(admin, target) {
  const res = await showForced(admin, new ModalFormData().title(`Spins for ${target.name}`)
    .dropdown("Roulette", ["Tools", "Armor", "Both"], { defaultValueIndex: 2 })
    .slider("How many (minus = take away)", -10, 50, { valueStep: 1, defaultValue: 1 }));
  if (!res || res.canceled) return openRouletteAdmin(admin);
  const which = [["tools"], ["armor"], ["tools", "armor"]][res.formValues[0]];
  const n = Number(res.formValues[1]);
  if (!target.isValid) return fail(admin, "That player left.");
  const d = spinData(target);
  for (const w of which) d[w].extra = (d[w].extra ?? 0) + n;
  saveSpins(target, d);
  ok(admin, `§e${target.name}§r: ${n >= 0 ? "+" : ""}${n} spins (${which.join(" & ")}).`);
  log("ADMIN", admin.name, `gave ${n} roulette spins (${which.join(", ")}) to ${target.name}`);
  if (n > 0) {
    target.sendMessage(`§d§l🎰 You got ${n} extra roulette spin${n > 1 ? "s" : ""}!`);
    notify(target, `+${n} roulette spins`, "p");
  }
  openRouletteAdmin(admin);
}

const PAGE = 36;
function openPrizes(admin, wheel, page) {
  if (!isStaff(admin)) return;
  const list = prizes(wheel);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§l${WHEELS[wheel].short} §r§8(${page + 1}/${pages})`);
  list.slice(page * PAGE, page * PAGE + PAGE).forEach((p, i) => {
    const idx = page * PAGE + i;
    const inTier = list.filter((x) => x.t === p.t).length;
    f.set(i, {
      icon: prizeIcon(p),
      name: `§f#${idx + 1} ${prizeName(p)}`,
      lore: prizeLore(p, ["", `§7Chance: §f${(TIERS[p.t].chance / inTier).toFixed(2)}%`, "", "§eClick to change"]),
      green: p.t >= 3,
      onClick: (a) => editPrize(a, wheel, idx, page),
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (a) => openRouletteAdmin(a) });
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§ePrevious Page", onClick: (a) => openPrizes(a, wheel, page - 1) });
  f.set(48, {
    icon: icon("minecraft:anvil"),
    name: "§a§lAdd Item In Hand",
    lore: ["§7The tool / armor you hold,", "§7with its enchantments,", "§7becomes a prize", "", "§eClick to add"],
    onClick: async (a) => {
      const st = a.getComponent("minecraft:inventory")?.container?.getItem(a.selectedSlotIndex);
      if (!st) return fail(a, "Hold the item you want to add."), openPrizes(a, wheel, page);
      const e = {};
      try {
        for (const x of st.getComponent("minecraft:enchantable")?.getEnchantments() ?? []) e[x.type.id.replace("minecraft:", "")] = x.level;
      } catch {}
      const res = await showForced(a, new ModalFormData().title("New prize").dropdown("Rarity", TIERS.map((t) => t.name), { defaultValueIndex: 2 }));
      if (!res || res.canceled) return openPrizes(a, wheel, page);
      const l = prizes(wheel);
      l.push({ id: st.typeId, t: res.formValues[0], e });
      savePrizes(wheel, l);
      ok(a, `Added ${prettyName(st.typeId)} as a ${TIERS[res.formValues[0]].name} prize.`);
      log("ADMIN", a.name, `roulette ${wheel}: added ${st.typeId}`);
      openPrizes(a, wheel, Math.floor((l.length - 1) / PAGE));
    },
  });
  f.set(49, {
    icon: icon("minecraft:book"),
    name: "§e§lSort by Rarity",
    lore: ["§7Mythic first, Common last", "", "§eClick to sort"],
    onClick: (a) => {
      const l = prizes(wheel).sort((x, y) => y.t - x.t);
      savePrizes(wheel, l);
      openPrizes(a, wheel, 0);
    },
  });
  f.set(50, {
    icon: icon("minecraft:experience_bottle"),
    name: "§d§lDefault Prizes",
    lore: ["§7Throws away the list and", "§7makes the ~100 default", "§7prizes again", "", "§cClick to reset"],
    onClick: (a) => {
      savePrizes(wheel, defaultPrizes(wheel));
      ok(a, "Default prizes made again.");
      log("ADMIN", a.name, `roulette ${wheel}: default prizes`);
      openPrizes(a, wheel, 0);
    },
  });
  if (page < pages - 1) f.set(52, { icon: ICON.next, name: "§eNext Page", onClick: (a) => openPrizes(a, wheel, page + 1) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}

function editPrize(admin, wheel, idx, page) {
  const list = prizes(wheel);
  const p = list[idx];
  if (!p) return openPrizes(admin, wheel, page);
  const f = new ChestForm(`§8§lPrize #${idx + 1}`);
  const back = (a) => openPrizes(a, wheel, page);
  const change = (a, fn) => {
    const l = prizes(wheel);
    fn(l);
    savePrizes(wheel, l);
  };
  f.set(4, { icon: prizeIcon(p), name: prizeName(p), lore: prizeLore(p) });
  TIERS.forEach((t, i) => {
    f.set(20 + i, {
      icon: t.glass,
      green: p.t === i,
      name: `${t.color}§l${t.name}${p.t === i ? " §a✔" : ""}`,
      lore: [p.t === i ? "§aThis prize's rarity" : "§eClick to make it this rarity"],
      onClick: (a) => {
        change(a, (l) => (l[idx].t = i));
        editPrize(a, wheel, idx, page);
      },
    });
  });
  f.set(38, { icon: ICON.prev, name: "§e§lMove Up", lore: ["§7Earlier in the list"], onClick: (a) => { change(a, (l) => idx > 0 && ([l[idx - 1], l[idx]] = [l[idx], l[idx - 1]])); editPrize(a, wheel, Math.max(0, idx - 1), page); } });
  f.set(42, { icon: ICON.next, name: "§e§lMove Down", lore: ["§7Later in the list"], onClick: (a) => { change(a, (l) => idx < l.length - 1 && ([l[idx + 1], l[idx]] = [l[idx], l[idx + 1]])); editPrize(a, wheel, Math.min(list.length - 1, idx + 1), page); } });
  f.set(40, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lDelete",
    lore: ["§7Remove this prize", "", "§cClick to delete"],
    onClick: (a) => {
      change(a, (l) => l.splice(idx, 1));
      ok(a, "Prize deleted.");
      back(a);
    },
  });
  if (!p.money && !p.spin) f.set(31, {
    icon: icon("minecraft:chest"),
    name: "§b§lGive Me a Copy",
    lore: ["§7To see it in your hand"],
    onClick: (a) => {
      give(a, p);
      editPrize(a, wheel, idx, page);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.fillGlass().show(admin);
}

/** the spawn build puts a wheel here (yaw: the way it faces) */
export function placeWheel(key, dim, loc, yaw) {
  const w = WHEELS[key];
  // the old wheel of this kind goes (wherever it is), and any wheel on this spot
  const old = anchors()[key];
  try {
    const oe = old?.id && world.getEntity(old.id);
    if (oe?.isValid) oe.remove();
  } catch {}
  for (const e of dim.getEntities({ type: "smp:roulette", location: loc, maxDistance: 3 })) e.remove();
  const e = dim.spawnEntity("smp:roulette", loc);
  e.setProperty("smp:kind", w.kind);
  e.nameTag = wheelTag(key);
  e.setRotation({ x: 0, y: yaw });
  setAnchor(key, { dim: dim.id, x: loc.x, y: loc.y, z: loc.z, yaw, id: e.id });
}

// ---------------------------------------------------------------- the wheels can't be moved / lost
// v3.44: every wheel has its spot saved. It can't be hurt (entities/roulette.json), but a
// wind charge, a mace's Wind Burst, a fishing rod or an explosion could PUSH it — it has no
// gravity, so it flew away. Now: 2x a second, only when a player is near, the wheel is
// looked up by its id (no searching) and put straight back if it moved even a little; if it
// is gone, a new one is made on the spot. Costs nothing when nobody is near.
const AKEY = "smp:wheels";
let anchorCache = null;
function anchors() {
  if (!anchorCache) {
    try {
      anchorCache = JSON.parse(world.getDynamicProperty(AKEY) ?? "{}");
    } catch {
      anchorCache = {};
    }
  }
  return anchorCache;
}
function setAnchor(key, a) {
  const all = { ...anchors() };
  if (a) all[key] = a;
  else delete all[key];
  anchorCache = all;
  world.setDynamicProperty(AKEY, JSON.stringify(all));
}
const nearAnchor = (p, a, d) => p.dimension.id === a.dim && Math.abs(p.location.x - a.x) < d && Math.abs(p.location.z - a.z) < d && Math.abs(p.location.y - a.y) < d;
function wheelOf(key, a) {
  try {
    const e = a.id && world.getEntity(a.id);
    if (e?.isValid) return e;
  } catch {}
  // lost the id (e.g. after a restart the id stays; this is only a backup): look on the spot
  try {
    const dim = world.getDimension(a.dim);
    const list = dim.getEntities({ type: "smp:roulette", location: a, maxDistance: 6 }).filter((x) => x.getProperty("smp:kind") === WHEELS[key].kind);
    for (const x of list.slice(1)) x.remove();
    let e = list[0];
    if (!e) {
      if (!dim.getBlock(a)) return undefined; // not loaded
      e = dim.spawnEntity("smp:roulette", { x: a.x, y: a.y, z: a.z });
      e.setProperty("smp:kind", WHEELS[key].kind);
      e.nameTag = wheelTag(key);
      e.setRotation({ x: 0, y: a.yaw ?? 0 });
    }
    setAnchor(key, { ...a, id: e.id });
    return e;
  } catch {
    return undefined;
  }
}
system.runInterval(() => {
  const all = anchors();
  const keys = Object.keys(all);
  if (!keys.length) return;
  const players = world.getAllPlayers();
  for (const key of keys) {
    const a = all[key];
    if (!WHEELS[key] || !players.some((p) => nearAnchor(p, a, 48))) continue;
    const e = wheelOf(key, a);
    if (!e) continue;
    try {
      const l = e.location;
      if (e.dimension.id !== a.dim || Math.abs(l.x - a.x) > 0.25 || Math.abs(l.y - a.y) > 0.3 || Math.abs(l.z - a.z) > 0.25) {
        e.teleport({ x: a.x, y: a.y, z: a.z }, { dimension: world.getDimension(a.dim), rotation: { x: 0, y: a.yaw ?? 0 } });
        try {
          e.clearVelocity();
        } catch {}
      }
    } catch {}
  }
}, 10);

// ---------------------------------------------------------------- over the wheel
// the sign shows the rule for everybody; close to a wheel YOU see your own spins and the
// time to your next one (above the hotbar, only for you), every second
const wheelTag = (key) => `${WHEELS[key].name}\n§7${spinCap()} free spins every ${cfg().rlHours}h\n§eClick to spin!`;
system.runInterval(() => {
  const all = anchors();
  const keys = Object.keys(all);
  for (const p of world.getAllPlayers()) {
    if (spinning.has(p.id)) continue;
    try {
      // v3.44: wheels with a saved spot: a distance check only (no entity search)
      let e;
      if (keys.length) {
        const k = keys.find((kk) => nearAnchor(p, all[kk], 7));
        if (!k) continue;
        e = wheelOf(k, all[k]);
      } else e = p.dimension.getEntities({ type: "smp:roulette", location: p.location, maxDistance: 7, closest: 1 })[0];
      if (!e) continue;
      const key = Object.keys(WHEELS).find((k) => WHEELS[k].kind === e.getProperty("smp:kind"));
      if (!key) continue;
      const tag = wheelTag(key);
      if (e.nameTag !== tag) e.nameTag = tag;
      if (!isOn(key)) {
        actionBar(p, `${WHEELS[key].short}§7: §cclosed`);
        continue;
      }
      const left = spinsLeft(p, key), next = nextSpinIn(p, key);
      actionBar(p, `§d🎰 ${WHEELS[key].short}§7: ${left ? `§a${left} spin${left > 1 ? "s" : ""} ready` : "§cno spins"}${next ? ` §7· next in §e${timeText(next)}` : " §7· §afull"}`);
    } catch {}
  }
}, 20);

/** extra spins on both wheels (crate prizes) */
export function addSpins(player, n) {
  const d = spinData(player);
  for (const w of ["tools", "armor"]) d[w].extra = (d[w].extra ?? 0) + n;
  saveSpins(player, d);
}
