import { system, world, ItemStack, ItemTypes, BlockPermutation } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt, prettyName } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { getMoney, takeMoney, addMoney } from "./economy.js";
import { isStaff } from "./ranks.js";
import { notify, moneyFx } from "./notify.js";
import { log } from "./logs.js";
import { applyAll, enchList, roman } from "./enchants.js";
import { addSpins } from "./roulette.js";
import { actionBar } from "./regen.js";

// ======================================================================
//  CRATES — 5 shulker-box crates (/crates, or click a crate at spawn)
//   Common (white) · Rare (light blue) · Epic (purple) · Legendary (orange) · Mythic (red)
//   • keys are VIRTUAL (saved on the player, never an item): no dupes, no theft
//   • buy keys with money (×1 / ×5), or win them (prizes, admins, higher crates)
//   • click a crate: every prize with its chance, open 1 (with a spinning
//     animation, sounds and particles) or quick open ×5
//   • the prize is chosen and SAVED before the animation: leaving mid-spin
//     gives it on the next join. Rare wins are told to the whole server.
//   • at spawn: /opr → Crates → "Build the Crate Plaza here": the 5 crates on
//     glowing pedestals in a half circle in front of you, with floating
//     names. They can't be broken (admins: sneak + break removes one), are
//     put back if pushed / blown up, and show you your keys when close.
//   • FREE KEYS (v3.13) for playing (not AFK): Common every 30 min, Rare
//     every 2 h, Epic every 6 h, Legendary every 12 h, Mythic every 24 h
//     (online time, admin can change it) + 1 Common key on the first join
//   • admin: on/off, key price, prizes (add the item in your hand with a
//     chance, add money, remove), reset prizes, give keys
// ======================================================================
export const CRATES = {
  common: { name: "Common", c: "§f", block: "minecraft:white_shulker_box", glass: "minecraft:white_stained_glass", price: 5000, fx: "minecraft:villager_happy" },
  rare: { name: "Rare", c: "§b", block: "minecraft:light_blue_shulker_box", glass: "minecraft:light_blue_stained_glass", price: 25000, fx: "minecraft:villager_happy" },
  epic: { name: "Epic", c: "§d", block: "minecraft:purple_shulker_box", glass: "minecraft:purple_stained_glass", price: 100000, fx: "minecraft:portal_reverse_particle" },
  legendary: { name: "Legendary", c: "§6", block: "minecraft:orange_shulker_box", glass: "minecraft:orange_stained_glass", price: 400000, fx: "minecraft:totem_particle" },
  mythic: { name: "Mythic", c: "§c", block: "minecraft:red_shulker_box", glass: "minecraft:red_stained_glass", price: 1500000, fx: "minecraft:basic_flame_particle" },
};
const KEYS = Object.keys(CRATES);
const NOTE = { common: "w", rare: "b", epic: "p", legendary: "y", mythic: "r" }; // notification colours
export const crateDefaults = { crOn: true, crPrices: {}, crOff: [] };
const cfg = () => ({ ...crateDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const priceOf = (k) => Number(cfg().crPrices?.[k] ?? CRATES[k].price);
const isOn = (k) => cfg().crOn && !(cfg().crOff ?? []).includes(k);
const label = (k) => `${CRATES[k].c}§l${CRATES[k].name} Crate`;

// ---------------------------------------------------------------- prizes
// { w: weight, money } | { w, id, n, e:{ench:lv}, name } | { w, spin: n } | { w, key: crate, n }
const M = (money, w) => ({ money, w });
const I = (id, n, w, e = {}, name) => ({ id, n, w, e, ...(name ? { name } : {}) });
const GOD_ARMOR = { protection: 4, unbreaking: 3, mending: 1 };
function defaults(k) {
  return {
    common: [M(1000, 25), M(3000, 20), M(7500, 10), M(15000, 3), I("minecraft:iron_ingot", 16, 12), I("minecraft:golden_apple", 3, 10), I("minecraft:experience_bottle", 16, 10),
      I("minecraft:diamond", 3, 6), I("minecraft:iron_sword", 1, 6, { sharpness: 3, unbreaking: 2 }), I("minecraft:iron_pickaxe", 1, 6, { efficiency: 3, unbreaking: 2 }), { spin: 1, w: 4 }, { key: "rare", n: 1, w: 2 }],
    rare: [M(5000, 25), M(15000, 15), M(40000, 5), M(100000, 1), I("minecraft:diamond", 8, 12), I("minecraft:golden_apple", 8, 8), I("minecraft:ender_pearl", 16, 8),
      I("minecraft:diamond_sword", 1, 8, { sharpness: 4, unbreaking: 3 }), I("minecraft:diamond_pickaxe", 1, 8, { efficiency: 4, unbreaking: 3, fortune: 2 }),
      I("minecraft:diamond_chestplate", 1, 6, { protection: 3, unbreaking: 3 }), I("minecraft:enchanted_golden_apple", 1, 1), { spin: 2, w: 4 }, M(100000, 3), { key: "epic", n: 1, w: 2 }],
    epic: [M(20000, 25), M(60000, 15), M(150000, 5), M(400000, 1), I("minecraft:diamond_block", 4, 10), I("minecraft:enchanted_golden_apple", 2, 6), I("minecraft:totem_of_undying", 1, 6),
      I("minecraft:diamond_sword", 1, 8, { sharpness: 5, unbreaking: 3, fire_aspect: 2, looting: 3 }, "§dEpic Blade"), I("minecraft:diamond_pickaxe", 1, 8, { efficiency: 5, unbreaking: 3, fortune: 3, mending: 1 }, "§dEpic Pickaxe"),
      I("minecraft:diamond_chestplate", 1, 6, GOD_ARMOR), I("minecraft:diamond_leggings", 1, 6, GOD_ARMOR), I("minecraft:netherite_ingot", 1, 2), M(200000, 4), { spin: 3, w: 4 }, { key: "legendary", n: 1, w: 2 }],
    legendary: [M(80000, 25), M(250000, 15), M(600000, 5), M(1500000, 1), I("minecraft:netherite_ingot", 2, 8), I("minecraft:enchanted_golden_apple", 4, 8), I("minecraft:totem_of_undying", 2, 8), I("minecraft:beacon", 1, 3),
      I("minecraft:diamond_sword", 1, 8, { sharpness: 5, unbreaking: 3, fire_aspect: 2, looting: 3, mending: 1 }, "§6Legendary Blade"),
      I("minecraft:diamond_pickaxe", 1, 6, { efficiency: 5, unbreaking: 3, fortune: 3, mending: 1 }, "§6Legendary Pickaxe"),
      I("minecraft:diamond_helmet", 1, 4, { ...GOD_ARMOR, respiration: 3 }), I("minecraft:diamond_chestplate", 1, 4, GOD_ARMOR), I("minecraft:diamond_leggings", 1, 4, GOD_ARMOR), I("minecraft:diamond_boots", 1, 4, { ...GOD_ARMOR, feather_falling: 4 }),
      M(300000, 5), { spin: 5, w: 4 }, { key: "mythic", n: 1, w: 2 }],
    mythic: [M(300000, 25), M(900000, 15), M(2500000, 5), M(6000000, 1), I("minecraft:netherite_ingot", 4, 6), I("minecraft:enchanted_golden_apple", 8, 8), I("minecraft:totem_of_undying", 4, 8), I("minecraft:beacon", 2, 3),
      I("minecraft:netherite_sword", 1, 6, { sharpness: 5, unbreaking: 3, fire_aspect: 2, looting: 3, mending: 1 }, "§c§lMythic Blade"),
      I("minecraft:netherite_pickaxe", 1, 6, { efficiency: 5, unbreaking: 3, fortune: 3, mending: 1 }, "§c§lMythic Pickaxe"),
      I("minecraft:netherite_helmet", 1, 3, GOD_ARMOR), I("minecraft:netherite_chestplate", 1, 3, GOD_ARMOR), I("minecraft:netherite_leggings", 1, 3, GOD_ARMOR), I("minecraft:netherite_boots", 1, 3, { ...GOD_ARMOR, feather_falling: 4 }),
      M(500000, 6), { spin: 10, w: 4 }],
  }[k].filter((p) => !p.id || ItemTypes.get(p.id));
}
// v3.42: no more lifesteal hearts — an old "heart" prize gives $100,000 per heart instead
const noHearts = (list) => list.map((p) => (p.heart ? { money: p.heart * 100000, w: p.w } : p));
export function prizesOf(k) {
  try {
    const s = world.getDynamicProperty(`smp:crate:${k}`);
    if (s) return noHearts(JSON.parse(s));
  } catch {}
  return defaults(k);
}
const savePrizes = (k, list) => world.setDynamicProperty(`smp:crate:${k}`, list ? JSON.stringify(list) : undefined);
const chance = (list, p) => (100 * p.w) / Math.max(1, list.reduce((s, x) => s + x.w, 0));
const pct = (n) => (n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(1) : n.toFixed(2)) + "%";
function enchText(e = {}) {
  return Object.entries(e).map(([id, lv]) => `${enchList().get(id)?.name ?? prettyName(id)}${(enchList().get(id)?.max ?? 2) > 1 ? " " + roman(lv) : ""}`);
}
function prizeTitle(p) {
  if (p.money) return `§a$${p.money.toLocaleString("en-US")}`;
  if (p.spin) return `§d🎰 ${p.spin} Roulette Spin${p.spin > 1 ? "s" : ""}`;
  if (p.key) return `${CRATES[p.key]?.c ?? "§f"}🔑 ${p.n ?? 1}× ${CRATES[p.key]?.name ?? p.key} Key`;
  return `§f${p.n > 1 ? p.n + "× " : ""}${p.name ?? prettyName(p.id)}`;
}
const plain = (s) => s.replace(/§./g, "");
function prizeIcon(p) {
  if (p.money) return icon(p.money >= 100000 ? "minecraft:gold_block" : "minecraft:gold_ingot");
  if (p.spin) return icon("minecraft:clock");
  if (p.key) return icon("minecraft:tripwire_hook");
  return icon(p.id);
}
function pick(list) {
  let r = Math.random() * list.reduce((s, x) => s + x.w, 0);
  for (const p of list) if ((r -= p.w) < 0) return p;
  return list[list.length - 1];
}

// ---------------------------------------------------------------- keys
function keysOf(player) {
  try {
    return JSON.parse(player.getDynamicProperty("smp:keys") ?? "{}");
  } catch {
    return {};
  }
}
export const keyCount = (player, k) => keysOf(player)[k] ?? 0;
export function addKeys(player, k, n) {
  const d = keysOf(player);
  d[k] = Math.max(0, (d[k] ?? 0) + n);
  player.setDynamicProperty("smp:keys", JSON.stringify(d));
}

// ---------------------------------------------------------------- giving
function give(player, p) {
  if (p.money) return addMoney(player, p.money);
  if (p.key) return addKeys(player, p.key, p.n ?? 1);
  if (p.spin) return addSpins(player, p.spin);
  const c = player.getComponent("minecraft:inventory")?.container;
  const put = (st) => {
    const left = c?.addItem(st);
    if (left) player.dimension.spawnItem(left, player.location);
  };
  let left = p.n ?? 1;
  while (left > 0) {
    const st = new ItemStack(p.id, 1);
    const n = Math.min(left, st.maxAmount);
    st.amount = n;
    if (p.e && Object.keys(p.e).length) applyAll(st, p.e);
    if (p.name) st.nameTag = p.name;
    put(st);
    left -= n;
  }
}
const PENDING = "smp:crate_pending";
function pendingOf(player) {
  try {
    return JSON.parse(player.getDynamicProperty(PENDING) ?? "[]");
  } catch {
    return [];
  }
}
const savePending = (player, l) => player.setDynamicProperty(PENDING, l.length ? JSON.stringify(l) : undefined);
function claim(player, id) {
  const l = pendingOf(player);
  const i = l.findIndex((x) => x.id === id);
  if (i < 0) return undefined;
  const [x] = l.splice(i, 1);
  savePending(player, l);
  give(player, x.p);
  return x;
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    const l = pendingOf(player);
    if (!l.length) return;
    savePending(player, []);
    for (const x of l) give(player, x.p);
    player.sendMessage(`§a✔ You got your crate prize${l.length > 1 ? "s" : ""} from last time: ${l.map((x) => prizeTitle(x.p)).join("§7, ")}`);
  }, 60);
});

// ---------------------------------------------------------------- opening
const opening = new Set();
function canOpen(player, k, n) {
  if (!cfg().crOn) return fail(player, "Crates are closed right now."), false;
  if (!isOn(k)) return fail(player, `${label(k)}§r is closed right now.`), false;
  if (opening.has(player.id)) return fail(player, "Wait, a crate is still opening!"), false;
  if (keyCount(player, k) < n) {
    fail(player, `You need ${n > 1 ? n + " " : "a "}${label(k)} §ckey${n > 1 ? "s" : ""}. Buy ${n > 1 ? "them" : "one"} in the crate menu.`);
    try {
      player.playSound("note.bass");
    } catch {}
    return false;
  }
  return true;
}
function tell(player, k, p, list) {
  const ch = chance(list, p);
  if (ch <= 3) world.sendMessage(`§6§l✦ §r${CRATES[k].c}${player.name}§7 opened a ${label(k)}§r§7 and won ${prizeTitle(p)} §8(${pct(ch)})§7!`);
  log("PAY", player.name, `${CRATES[k].name} crate: ${plain(prizeTitle(p))}`);
}
export function openCrate(player, k) {
  if (!canOpen(player, k, 1)) return;
  const list = prizesOf(k);
  if (!list.length) return fail(player, "This crate has no prizes yet.");
  addKeys(player, k, -1);
  const win = pick(list);
  const id = Date.now() + ":" + Math.random();
  savePending(player, [...pendingOf(player), { id, p: win, k }]); // saved first: leaving mid-spin is fine
  opening.add(player.id);
  const STEPS = 26;
  let step = 0;
  const roll = () => {
    if (!player.isValid) return opening.delete(player.id);
    const last = step === STEPS;
    const shown = last ? win : pick(list);
    try {
      // the spinning line in the notification field (like the roulette; a plain title would be
      // covered by the side dashboard every second)
      notify(player, last ? `> ${plain(prizeTitle(win))} <` : plain(prizeTitle(shown)), NOTE[k]);
      player.playSound(last ? "random.totem" : "note.hat", { pitch: last ? 1 : 0.8 + (step / STEPS) * 1.2, volume: last ? 0.6 : 0.8 });
    } catch {}
    if (!last) {
      step++;
      system.runTimeout(roll, step < 12 ? 2 : step < 18 ? 3 : step < 23 ? 5 : 8); // slows down at the end
      return;
    }
    opening.delete(player.id);
    if (!claim(player, id)) return;
    player.sendMessage(`§6✦ ${label(k)}§r§7: you won ${prizeTitle(win)}§7!`);
    try {
      const l = player.location;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        player.dimension.spawnParticle(CRATES[k].fx, { x: l.x + Math.cos(a) * 1.2, y: l.y + 1 + (i % 3) * 0.3, z: l.z + Math.sin(a) * 1.2 });
      }
      player.dimension.spawnParticle("minecraft:totem_particle", { x: l.x, y: l.y + 1.5, z: l.z });
    } catch {}
    tell(player, k, win, list);
  };
  roll();
}
export function quickOpen(player, k, n) {
  if (!canOpen(player, k, n)) return;
  const list = prizesOf(k);
  if (!list.length) return fail(player, "This crate has no prizes yet.");
  addKeys(player, k, -n);
  const wins = Array.from({ length: n }, () => pick(list));
  let money = 0;
  for (const w of wins) {
    give(player, w);
    if (w.money) money += w.money;
    tell(player, k, w, list);
  }
  player.sendMessage(`§6✦ ${label(k)} ×${n}§r§7:\n${wins.map((w) => "§8 • " + prizeTitle(w)).join("\n")}`);
  try {
    notify(player, `${CRATES[k].name} x${n} opened - see chat`, NOTE[k]);
    player.playSound("random.levelup");
  } catch {}
}
function buyKeys(player, k, n) {
  if (!isOn(k)) return fail(player, `${label(k)}§r is closed right now.`);
  const cost = priceOf(k) * n;
  if (!takeMoney(player, cost)) return fail(player, `You need ${fmt(cost)} for ${n} key${n > 1 ? "s" : ""}.`);
  moneyFx(player, cost, true);
  addKeys(player, k, n);
  ok(player, `+${n} ${label(k)} §akey${n > 1 ? "s" : ""}! §7(you have ${keyCount(player, k)})`);
  log("PAY", player.name, `bought ${n} ${CRATES[k].name} key(s) for $${cost}`);
}

// ---------------------------------------------------------------- menus
/** /crates: the 5 crates with your keys */
export function openCrates(player, goBack) {
  const f = new ChestForm("§8§l✦ Crates");
  f.set(4, { icon: icon("minecraft:tripwire_hook"), name: "§6§l✦ Crates", lore: ["§7Buy keys, open crates,", "§7win money, gear,", "§7spins and better keys!", "", freeOn() ? "§a⏰ Free keys just for playing!" : "", freeOn() ? "§7(AFK time doesn't count)" : "", "§7Crates are at §d/spawn§7 too"].filter((x) => x !== "") });
  KEYS.forEach((k, i) => {
    const n = keyCount(player, k);
    f.set([20, 21, 22, 23, 24][i], {
      icon: icon(CRATES[k].block),
      name: label(k),
      amount: Math.max(1, Math.min(64, n)),
      green: n > 0,
      lore: [`§7Your keys: ${n ? "§a" + n : "§c0"}`, `§7Key price: ${fmt(priceOf(k))}`, freeOn() ? `§7Free key every §f${mins(freeEvery(k))}` : "", freeOn() ? `§7Next free key in: §b${mins(freeLeft(player, k))}` : "", isOn(k) ? "" : "§cClosed", "", "§eClick to see the prizes"].filter((x) => x !== ""),
      onClick: (p) => openCrateMenu(p, k, (q) => openCrates(q, goBack)),
    });
  });
  const pend = pendingOf(player).length;
  if (pend) f.set(40, { icon: icon("minecraft:chest"), name: "§e§lWaiting prizes", lore: [`§7${pend} prize(s) come on your next join`] });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
export function openCrateMenu(player, k, goBack) {
  const C = CRATES[k];
  const list = prizesOf(k).slice().sort((a, b) => b.w - a.w);
  const n = keyCount(player, k);
  const re = (p) => openCrateMenu(p, k, goBack);
  const f = new ChestForm(`§8§l${C.name} Crate`);
  f.set(4, { icon: icon(C.block), name: label(k), lore: [`§7Your keys: ${n ? "§a" + n : "§c0"}`, `§7Key price: ${fmt(priceOf(k))}`, `§7Prizes: §f${list.length}`] });
  const SLOTS = [];
  for (let r = 1; r <= 4; r++) for (let col = 1; col <= 7; col++) SLOTS.push(r * 9 + col);
  list.slice(0, SLOTS.length).forEach((p, i) => {
    const ch = chance(list, p);
    f.set(SLOTS[i], {
      icon: prizeIcon(p),
      name: prizeTitle(p),
      amount: p.id ? Math.max(1, Math.min(64, p.n ?? 1)) : 1,
      green: ch <= 3,
      lore: [...enchText(p.e).map((l) => "§7" + l), `§7Chance: ${ch <= 1 ? "§6§l" : ch <= 5 ? "§d" : "§f"}${pct(ch)}`],
    });
  });
  f.set(46, { icon: icon("minecraft:gold_ingot"), name: "§e§lBuy 1 Key", lore: [fmt(priceOf(k)), `§7You have ${fmt(getMoney(player))}`, "", "§eClick to buy"], onClick: (p) => (buyKeys(p, k, 1), re(p)) });
  f.set(47, { icon: icon("minecraft:gold_block"), name: "§e§lBuy 5 Keys", amount: 5, lore: [fmt(priceOf(k) * 5), "", "§eClick to buy"], onClick: (p) => (buyKeys(p, k, 5), re(p)) });
  f.set(49, {
    icon: n ? icon(C.block) : "textures/smp/pane_red",
    name: n ? `§a§l▶ OPEN §r§7(1 key)` : "§c§lNo key",
    green: n > 0,
    lore: n ? [`§7You have §a${n}§7 key${n > 1 ? "s" : ""}`, "", "§eClick to open!"] : ["§7Buy a key first"],
    onClick: (p) => (keyCount(p, k) > 0 ? openCrate(p, k) : (fail(p, "Buy a key first."), re(p))),
  });
  f.set(51, {
    icon: icon("minecraft:hopper"),
    name: "§d§lQuick Open ×5",
    lore: ["§7No animation, 5 at once", `§7You have §f${n}§7 key${n === 1 ? "" : "s"}`, "", "§eClick to open"],
    onClick: (p) => (keyCount(p, k) >= 5 ? quickOpen(p, k, 5) : (fail(p, "You need 5 keys."), re(p))),
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

// ---------------------------------------------------------------- the crates in the world
const PLACE = "smp:crate_spots";
let spotsCache = null;
function spots() {
  if (!spotsCache) {
    try {
      spotsCache = JSON.parse(world.getDynamicProperty(PLACE) ?? "[]");
    } catch {
      spotsCache = [];
    }
  }
  return spotsCache;
}
function saveSpots(s) {
  spotsCache = s;
  world.setDynamicProperty(PLACE, JSON.stringify(s));
}
/** forget every crate spot (a new spawn puts its own) */
export const clearCrateSpots = () => saveSpots([]);
const spotAt = (dim, l) => spots().find((s) => s.dim === dim && s.x === l.x && s.y === l.y && s.z === l.z);
const set = (dim, x, y, z, id) => {
  try {
    dim.getBlock({ x, y, z })?.setPermutation(BlockPermutation.resolve(id));
  } catch {}
};
export function placeCrate(dim, x, y, z, k) {
  // a 3x3 pedestal: dark corners, coloured glass sides, a sea lantern under the crate, end rods on the corners
  for (let dx = -1; dx <= 1; dx++)
    for (let dz = -1; dz <= 1; dz++) {
      const corner = dx && dz;
      set(dim, x + dx, y - 1, z + dz, dx === 0 && dz === 0 ? "minecraft:sea_lantern" : corner ? "minecraft:polished_blackstone_bricks" : CRATES[k].glass);
      for (let h = 0; h <= 3; h++) if (dx || dz || h) set(dim, x + dx, y + h, z + dz, corner && h === 0 ? "minecraft:end_rod" : "minecraft:air");
    }
  set(dim, x, y, z, CRATES[k].block);
  const s = spots().filter((q) => !(q.dim === dim.id && q.x === x && q.y === y && q.z === z));
  s.push({ dim: dim.id, x, y, z, k });
  saveSpots(s);
}
/** the 5 crates in a half circle in front of the admin, the best in the middle */
function buildPlaza(admin) {
  const l = admin.location, yaw = (admin.getRotation().y * Math.PI) / 180;
  const fx = -Math.sin(yaw), fz = Math.cos(yaw); // where the admin looks
  const sorted = ["common", "rare", "mythic", "epic", "legendary"]; // left → right, Mythic in the middle
  const angles = [-70, -35, 0, 35, 70];
  const R = 6;
  const cx = Math.floor(l.x), cy = Math.floor(l.y), cz = Math.floor(l.z);
  sorted.forEach((k, i) => {
    const a = (angles[i] * Math.PI) / 180;
    const dx = fx * Math.cos(a) - fz * Math.sin(a), dz = fx * Math.sin(a) + fz * Math.cos(a);
    placeCrate(admin.dimension, cx + Math.round(dx * R), cy, cz + Math.round(dz * R), k);
  });
  ok(admin, "The Crate Plaza is built! §7(sneak + break a crate to remove it)");
  log("ADMIN", admin.name, `built the crate plaza at ${cx} ${cy} ${cz}`);
}

world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const s = spotAt(ev.block.dimension.id, ev.block.location);
  if (!s) return;
  ev.cancel = true;
  if (!ev.isFirstEvent) return;
  const p = ev.player;
  system.run(() => p.isValid && openCrateMenu(p, s.k));
});
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  const s = spotAt(ev.block.dimension.id, ev.block.location);
  if (!s) return;
  if (isStaff(ev.player) && ev.player.isSneaking) {
    system.run(() => {
      saveSpots(spots().filter((q) => q !== s));
      ok(ev.player, `${label(s.k)}§a removed.`);
    });
    return;
  }
  ev.cancel = true;
  const p = ev.player;
  system.run(() => p.isValid && openCrateMenu(p, s.k));
});
world.beforeEvents.explosion.subscribe((ev) => {
  if (!spots().length) return;
  try {
    ev.setImpactedBlocks(ev.getImpactedBlocks().filter((b) => !spotAt(ev.dimension.id, b.location)));
  } catch {}
});

// floating names, sparkles, your keys when close; a crate that is gone comes back
const holos = new Map();
system.runInterval(() => {
  const players = world.getAllPlayers();
  const near = new Set();
  for (const s of spots()) {
    const key = `${s.dim}|${s.x}|${s.y}|${s.z}`;
    const close = players.filter((p) => p.dimension.id === s.dim && Math.abs(p.location.x - s.x) < 16 && Math.abs(p.location.z - s.z) < 16 && Math.abs(p.location.y - s.y) < 10);
    if (!close.length) continue;
    near.add(key);
    try {
      const dim = world.getDimension(s.dim);
      const b = dim.getBlock(s);
      if (b && b.typeId !== CRATES[s.k].block) set(dim, s.x, s.y, s.z, CRATES[s.k].block);
      let e = holos.get(key);
      if (!e?.isValid) {
        e = dim.spawnEntity("smp:hologram", { x: s.x + 0.5, y: s.y + 1.25, z: s.z + 0.5 });
        holos.set(key, e);
      } else {
        // pushed away (wind charge, mace...)? straight back
        const l = e.location;
        if (Math.abs(l.x - s.x - 0.5) > 0.3 || Math.abs(l.y - s.y - 1.25) > 0.3 || Math.abs(l.z - s.z - 0.5) > 0.3) e.teleport({ x: s.x + 0.5, y: s.y + 1.25, z: s.z + 0.5 });
      }
      const tag = `${label(s.k)}\n§7${fmt(priceOf(s.k)).replace("§a", "§e")} §7a key\n${isOn(s.k) ? "§aClick to open!" : "§cClosed"}`;
      if (e.nameTag !== tag) e.nameTag = tag;
      const t = system.currentTick / 20;
      for (let i = 0; i < 2; i++) {
        const a = t * 1.6 + i * Math.PI;
        dim.spawnParticle(CRATES[s.k].fx, { x: s.x + 0.5 + Math.cos(a) * 0.9, y: s.y + 0.6 + Math.sin(t * 2) * 0.3, z: s.z + 0.5 + Math.sin(a) * 0.9 });
      }
      for (const p of close) {
        if (opening.has(p.id) || Math.hypot(p.location.x - s.x - 0.5, p.location.z - s.z - 0.5) > 3.5) continue;
        const n = keyCount(p, s.k);
        actionBar(p, `${label(s.k)}§r§7: ${n ? `§a${n} key${n > 1 ? "s" : ""}` : "§cno keys"} §7· key ${fmt(priceOf(s.k))}`);
      }
    } catch {}
  }
  for (const [key, e] of holos) {
    if (near.has(key)) continue;
    try {
      if (e.isValid) e.remove();
    } catch {}
    holos.delete(key);
  }
}, 20); // v3.44: once a second (was twice) — and only when a player is close

// ---------------------------------------------------------------- admin
export function openCrateAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = cfg();
  const re = (p) => openCrateAdmin(p, goBack);
  const f = new ChestForm("§4§l✦ Crates");
  f.set(4, { icon: icon("minecraft:tripwire_hook"), name: "§6§l✦ Crates", lore: [`§7Placed in the world: §f${spots().length}`, "§7Players open crates with", "§7keys (bought or won)."] });
  f.set(10, {
    icon: c.crOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§lAll crates: ${c.crOn ? "§aON" : "§cOFF"}`,
    lore: ["§eClick to switch"],
    onClick: (p) => (saveSettings({ ...getSettings(), crOn: !c.crOn }), re(p)),
  });
  KEYS.forEach((k, i) => f.set([20, 21, 22, 23, 24][i], {
    icon: icon(CRATES[k].block),
    name: label(k),
    lore: [`§7Key: ${fmt(priceOf(k))}`, `§7Prizes: §f${prizesOf(k).length}`, isOn(k) ? "§aOpen" : "§cClosed", "", "§eClick to edit"],
    onClick: (p) => crateEdit(p, k, re),
  }));
  f.set(38, {
    icon: icon("minecraft:beacon"),
    name: "§d§lBuild the Crate Plaza here",
    lore: ["§7The 5 crates on glowing", "§7pedestals in a half circle", "§76 blocks in front of you", "§7(Mythic in the middle).", "§7Stand at spawn, look", "§7where they should be.", "", "§eClick to build"],
    onClick: (p) => (buildPlaza(p), re(p)),
  });
  f.set(40, {
    icon: icon("minecraft:tripwire_hook"),
    name: "§e§lGive Keys",
    lore: ["§7To one player or to", "§7everybody online", "", "§eClick to give"],
    onClick: (p) => giveKeysForm(p, re),
  });
  f.set(31, {
    icon: freeOn() ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: freeOn(),
    name: `§a§l⏰ Free Keys (playtime): ${freeOn() ? "§aON" : "§cOFF"}`,
    lore: [...KEYS.map((k) => `${CRATES[k].c}${CRATES[k].name}§7: every §f${mins(freeEvery(k))}`), "§7+1 Common key on the first join", "§7AFK time doesn't count", "", "§eClick to edit"],
    onClick: (p) => freeForm(p, re),
  });
  f.set(42, {
    icon: icon("minecraft:barrier"),
    name: "§c§lRemove all placed crates",
    lore: ["§7Forgets every crate spot", "§7(the blocks stay: break them)", "", "§eClick to remove"],
    onClick: (p) => {
      saveSpots([]);
      ok(p, "All crate spots removed.");
      re(p);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
function crateEdit(admin, k, goBack) {
  if (!isStaff(admin)) return;
  const re = (p) => crateEdit(p, k, goBack);
  const list = prizesOf(k);
  const f = new ChestForm(`§4§l${CRATES[k].name} Crate`);
  const SLOTS = [];
  for (let r = 1; r <= 4; r++) for (let col = 0; col <= 8; col++) SLOTS.push(r * 9 + col);
  list.slice(0, SLOTS.length).forEach((p, i) => f.set(SLOTS[i], {
    icon: prizeIcon(p),
    name: prizeTitle(p),
    amount: p.id ? Math.max(1, Math.min(64, p.n ?? 1)) : 1,
    lore: [...enchText(p.e).map((l) => "§7" + l), `§7Weight: §f${p.w} §8(${pct(chance(list, p))})`, "", "§cClick to remove"],
    onClick: (q) => {
      const l = prizesOf(k);
      l.splice(i, 1);
      savePrizes(k, l);
      log("ADMIN", q.name, `removed a prize from the ${CRATES[k].name} crate`);
      re(q);
    },
  }));
  f.set(0, {
    icon: isOn(k) ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§l${isOn(k) ? "§aOPEN" : "§cCLOSED"}`,
    lore: ["§eClick to switch"],
    onClick: (p) => {
      const off = new Set(cfg().crOff ?? []);
      off.has(k) ? off.delete(k) : off.add(k);
      saveSettings({ ...getSettings(), crOff: [...off] });
      re(p);
    },
  });
  f.set(4, { icon: icon(CRATES[k].block), name: label(k), lore: [`§7Key: ${fmt(priceOf(k))}`] });
  f.set(8, {
    icon: icon("minecraft:gold_ingot"),
    name: "§e§lKey Price",
    lore: [fmt(priceOf(k)), "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title(`${CRATES[k].name} key price`).textField("Price ($)", String(CRATES[k].price), { defaultValue: String(priceOf(k)) }));
      const n = Math.floor(Number(String(res?.formValues?.[0] ?? "").replace(/[^0-9]/g, "")));
      if (res && !res.canceled && n > 0) saveSettings({ ...getSettings(), crPrices: { ...(cfg().crPrices ?? {}), [k]: n } });
      re(p);
    },
  });
  f.set(46, {
    icon: icon("minecraft:chest"),
    name: "§a§lAdd the item in your hand",
    lore: ["§7With its enchantments,", "§7name and amount", "", "§eClick to add"],
    onClick: async (p) => {
      const it = p.getComponent("minecraft:inventory")?.container?.getItem(p.selectedSlotIndex);
      if (!it) return fail(p, "Hold the item you want to add."), re(p);
      const res = await showForced(p, new ModalFormData().title("Add a prize").slider("Weight (bigger = more often)", 1, 50, { valueStep: 1, defaultValue: 5 }));
      if (!res || res.canceled) return re(p);
      const e = {};
      try {
        for (const x of it.getComponent("minecraft:enchantable")?.getEnchantments() ?? []) e[x.type.id.replace("minecraft:", "")] = x.level;
      } catch {}
      const l = prizesOf(k);
      l.push({ id: it.typeId, n: it.amount, w: Number(res.formValues[0]), e, ...(it.nameTag ? { name: it.nameTag } : {}) });
      savePrizes(k, l);
      ok(p, `Added ${it.amount}× ${it.nameTag ?? prettyName(it.typeId)} to the ${CRATES[k].name} crate.`);
      log("ADMIN", p.name, `added ${it.typeId} to the ${CRATES[k].name} crate`);
      re(p);
    },
  });
  f.set(47, {
    icon: icon("minecraft:gold_block"),
    name: "§a§lAdd other prizes",
    lore: ["§7Money, roulette spins", "§7or keys", "", "§eClick to add"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Add a prize")
        .dropdown("Prize", ["Money", "Roulette spins", ...KEYS.map((x) => `${CRATES[x].name} key`)], { defaultValueIndex: 0 })
        .textField("How much / how many", "1000", { defaultValue: "1000" })
        .slider("Weight (bigger = more often)", 1, 50, { valueStep: 1, defaultValue: 5 }));
      if (!res || res.canceled) return re(p);
      const n = Math.floor(Number(String(res.formValues[1]).replace(/[^0-9]/g, "")));
      if (!(n > 0)) return fail(p, "Write a number."), re(p);
      const w = Number(res.formValues[2]), t = Number(res.formValues[0]);
      const prize = t === 0 ? { money: n, w } : t === 1 ? { spin: Math.min(50, n), w } : { key: KEYS[t - 2], n: Math.min(64, n), w };
      const l = prizesOf(k);
      l.push(prize);
      savePrizes(k, l);
      ok(p, `Added ${prizeTitle(prize)}§a.`);
      re(p);
    },
  });
  f.set(51, {
    icon: icon("minecraft:recovery_compass"),
    name: "§6§lReset the prizes",
    lore: ["§7Back to the default prizes", "", "§eClick to reset"],
    onClick: (p) => (savePrizes(k, undefined), ok(p, "Prizes reset."), re(p)),
  });
  f.set(52, {
    icon: icon(CRATES[k].block),
    name: "§d§lPlace this crate here",
    lore: ["§7Only this crate, on its", "§7pedestal, where you stand", "", "§eClick to place"],
    onClick: (p) => {
      const l = p.location;
      placeCrate(p.dimension, Math.floor(l.x), Math.floor(l.y), Math.floor(l.z), k);
      p.teleport({ x: Math.floor(l.x) + 0.5, y: Math.floor(l.y) + 1.05, z: Math.floor(l.z) + 2.5 });
      ok(p, `${label(k)}§a placed.`);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
async function giveKeysForm(admin, goBack) {
  const online = world.getAllPlayers();
  const res = await showForced(admin, new ModalFormData().title("Give Keys")
    .dropdown("To", ["§aEverybody online", ...online.map((p) => p.name)], { defaultValueIndex: 0 })
    .dropdown("Crate", KEYS.map((k) => CRATES[k].name), { defaultValueIndex: 0 })
    .slider("How many", 1, 64, { valueStep: 1, defaultValue: 1 }));
  if (!res || res.canceled) return goBack(admin);
  if (!isStaff(admin)) return;
  const who = Number(res.formValues[0]), k = KEYS[Number(res.formValues[1])], n = Number(res.formValues[2]);
  const list = who === 0 ? world.getAllPlayers() : [online[who - 1]].filter((p) => p?.isValid);
  for (const p of list) {
    addKeys(p, k, n);
    p.sendMessage(`§6✦ §fYou got §a${n}× ${label(k)} §akey${n > 1 ? "s" : ""}§f! §7(/crates)`);
    try {
      p.playSound("random.orb");
    } catch {}
  }
  ok(admin, `Gave ${n} ${CRATES[k].name} key(s) to ${who === 0 ? "everybody online" : list[0]?.name ?? "nobody"}.`);
  log("ADMIN", admin.name, `gave ${n} ${CRATES[k].name} keys to ${who === 0 ? "everybody" : list[0]?.name}`);
  goBack(admin);
}

// ---------------------------------------------------------------- free keys for playing (v3.13)
export const FREE_MIN = { common: 30, rare: 120, epic: 360, legendary: 720, mythic: 1440 }; // minutes online
const freeOn = () => cfg().crFreeOn !== false;
const freeEvery = (k) => Math.max(1, Number(cfg().crFree?.[k] ?? FREE_MIN[k]) || FREE_MIN[k]);
const TIME = "smp:key_time"; // { crate: minutes played since the last free key }
function timeOf(p) {
  try {
    return JSON.parse(p.getDynamicProperty(TIME) ?? "{}");
  } catch {
    return {};
  }
}
const freeLeft = (p, k) => Math.max(1, freeEvery(k) - (timeOf(p)[k] ?? 0));
function mins(m) {
  m = Math.round(m);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}
// AFK: no move and no turning for 5 minutes = the time doesn't count
const lastSeen = new Map(); // id -> { k: "x,y,z,yaw,pitch", idle: minutes }
function active(p) {
  let key = "";
  try {
    const l = p.location, r = p.getRotation?.() ?? { x: 0, y: 0 };
    key = `${Math.round(l.x)},${Math.round(l.y)},${Math.round(l.z)},${Math.round(r.y / 5)},${Math.round(r.x / 5)}`;
  } catch {}
  const o = lastSeen.get(p.id);
  const idle = o && o.k === key ? o.idle + 1 : 0;
  lastSeen.set(p.id, { k: key, idle });
  return idle < 5;
}
system.runInterval(() => {
  if (!freeOn() || !cfg().crOn) return;
  for (const p of world.getAllPlayers()) {
    try {
      if (!active(p)) continue;
      const t = timeOf(p);
      const got = [];
      for (const k of KEYS) {
        if (!isOn(k)) continue;
        t[k] = (t[k] ?? 0) + 1;
        if (t[k] >= freeEvery(k)) {
          t[k] = 0;
          addKeys(p, k, 1);
          got.push(k);
        }
      }
      p.setDynamicProperty(TIME, JSON.stringify(t));
      if (!got.length) continue;
      const best = got[got.length - 1];
      p.sendMessage(`§a§l⏰ Free key${got.length > 1 ? "s" : ""}! §r${got.map((k) => `${CRATES[k].c}+1 ${CRATES[k].name}`).join("§7, ")} §7for playing — open with §e/crates`);
      notify(p, `+1 ${CRATES[best].name} key - /crates`, NOTE[best]);
      p.playSound(best === "mythic" || best === "legendary" ? "random.totem" : "random.levelup", { pitch: 1.3 });
      if (best === "mythic" || best === "legendary") world.sendMessage(`§6✦ §e${p.name}§7 got a free ${label(best)} §7key for playing!`);
    } catch {}
  }
}, 1200); // once a minute
world.afterEvents.playerLeave?.subscribe?.(({ playerId }) => lastSeen.delete(playerId));
// 1 Common key on the first join: everybody can open a crate
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    try {
      if (!player.isValid || player.getDynamicProperty("smp:starter_key")) return;
      player.setDynamicProperty("smp:starter_key", true);
      addKeys(player, "common", 1);
      player.sendMessage("§a§l🔑 Welcome gift: §r§f1 Common Crate key! §7Open it with §e/crates§7. You get more keys just for playing.");
    } catch {}
  }, 80);
});
async function freeForm(admin, back) {
  const c = cfg();
  const form = new ModalFormData().title("Free Keys (playtime)").toggle("Free keys ON", { defaultValue: freeOn() });
  for (const k of KEYS) form.textField(`${CRATES[k].name}: minutes online for 1 key`, String(FREE_MIN[k]), { defaultValue: String(freeEvery(k)) });
  const res = await showForced(admin, form);
  if (res && !res.canceled) {
    const v = res.formValues;
    const crFree = {};
    KEYS.forEach((k, i) => {
      const n = Math.floor(Number(v[i + 1]));
      crFree[k] = n >= 1 && n <= 100000 ? n : freeEvery(k);
    });
    saveSettings({ ...getSettings(), crFreeOn: !!v[0], crFree });
    log("ADMIN", admin.name, `free crate keys ${v[0] ? "on" : "off"}: ${KEYS.map((k) => crFree[k]).join("/")} min`);
  }
  back(admin);
}
