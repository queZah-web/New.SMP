import { system, world, ItemStack, EnchantmentTypes } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, prettyName, getContainer } from "./utils.js";
import { getSettings } from "./settings.js";
import { addMoney } from "./economy.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";
import { shopCategories, shopItem, sellCeiling, gearValue } from "./shop.js";
import { defaultPrizes } from "./roulette.js";
import { enchList } from "./enchants.js";

// ======================================================================
//  RANDOM BOX & MYSTERY BOX — sold by the market bots in /ah (tab 🎲)
//   A shulker you buy from another "player" on the auction house. Hold it
//   and use it (tap): it shakes, opens, and you see what was inside —
//   tools, armor, enchanted books, ores, blocks, food... + some cash.
//   Right when it opens you see its REAL value: how much you won / lost.
//   4 sizes (the bots ask about this, sometimes a bit more):
//      $1,000 · $10,000 · $100,000 · $1,000,000
//   • 🎁 Random Box: calm, x0.4 to x2.5 of the box price
//   • ❓ Mystery Box: wild, x0.15 up to a x10 JACKPOT ($1,000 box → $10,000)
//  SAFE / NO EXPLOIT:
//   • the box is its own item (it only LOOKS like a shulker): it can't be
//     placed, dyed, emptied or sold to /shop, the bots never buy it back
//   • on average a box is worth less than its price (Random ~91%, Mystery
//     ~89%) and the bots ask the full price or more
//   • "value" = the most anybody can sell the items for (best rank + crown),
//     enchanted gear = its /sell price: selling the loot never beats it
//   • no hearts, spawners, generators, maces, elytras, netherite armor,
//     crowns, nothing an admin hid in the shop
//   • the box is taken and the result SAVED before the show: leaving the
//     game gives it on the next join; two boxes at the same time: no
//   • players can resell unopened boxes on /ah to each other
// ======================================================================
export const BOXES = [
  { key: "s", price: 1000, c: "§a", name: "Small" },
  { key: "m", price: 10000, c: "§b", name: "Big" },
  { key: "l", price: 100000, c: "§d", name: "Epic" },
  { key: "x", price: 1000000, c: "§c", name: "Insane" },
];
export const KIND = {
  random: { name: "Random Box", icon: "🎁", colors: ["yellow", "orange", "magenta", "black"], range: "x0.4 - x2.5",
    table: [[0.4, 22], [0.6, 20], [0.8, 18], [1.0, 12], [1.25, 13], [1.6, 9], [2.0, 4], [2.5, 2]] },
  mystery: { name: "Mystery Box", icon: "❓", colors: ["lime", "light_blue", "purple", "red"], range: "x0.15 - x10",
    table: [[0.15, 22], [0.35, 20], [0.6, 16], [0.85, 13], [1.1, 11], [1.5, 8], [2.2, 5.5], [3.5, 2.8], [5, 1], [10, 0.7]] },
};
export const ev = (k) => KIND[k].table.reduce((s, [m, p]) => s + (m * p) / 100, 0); // random 0.91, mystery 0.89
export const boxDefaults = { boxOn: true, boxCount: 10 };
export const boxCfg = () => ({ ...boxDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const money = (n) => "$" + Math.floor(n).toLocaleString("en-US");

// ---------------------------------------------------------------- the box items
export const boxId = (kind, key) => `smp:box_${kind}_${key}`;
const RE = /^smp:box_(random|mystery)_([smlx])$/;
export const isBoxId = (id) => RE.test(id ?? "");
export function boxInfo(id) {
  const m = RE.exec(id ?? "");
  if (!m) return null;
  const b = BOXES.find((x) => x.key === m[2]);
  const i = BOXES.indexOf(b);
  return { kind: m[1], b, K: KIND[m[1]], color: KIND[m[1]].colors[i], title: `${b.c}§l${KIND[m[1]].icon} ${b.name} ${KIND[m[1]].name}` };
}
export const boxIcon = (id) => {
  const i = boxInfo(id);
  return i ? `textures/smp/blocks/${i.color}_shulker_box` : undefined;
};
export const boxName = (id) => {
  const i = boxInfo(id);
  return i ? `${i.b.name} ${i.K.name}` : prettyName(id);
};
const PRICE_LINE = "§7Box price: §f";
export function boxLore(id, price) {
  const i = boxInfo(id);
  const t = i.K.table;
  return [
    PRICE_LINE + money(price),
    `§7Inside: §f${money(price * t[0][0])} §7to §f${money(price * t[t.length - 1][0])}`,
    i.kind === "mystery" ? "§8Items, gear, books, blocks + cash" : "§8Cash + a few items",
    "§eHold it and use it to open!",
  ];
}
/** a box for sale by a market bot: { kind:"item", item, price } */
export function makeBoxListing() {
  const r = Math.random();
  const b = BOXES[r < 0.42 ? 0 : r < 0.74 ? 1 : r < 0.93 ? 2 : 3];
  const kind = Math.random() < 0.5 ? "random" : "mystery";
  // the bots ask the price, sometimes a little more (never less)
  const price = Math.round(b.price * (Math.random() < 0.5 ? 1 : 1 + Math.ceil(Math.random() * 4) * 0.05));
  const id = boxId(kind, b.key);
  return { kind: "item", item: { id, n: 1, lore: boxLore(id, price) }, price };
}
function priceOf(item, b) {
  try {
    const l = item.getLore().find((x) => x.startsWith(PRICE_LINE));
    const n = Number(String(l ?? "").split("$")[1]?.replace(/[^0-9]/g, "") ?? 0);
    if (n > 0) return n;
  } catch {}
  return b.price;
}

function roll(table) {
  let r = Math.random() * table.reduce((s, x) => s + x[1], 0);
  for (const [m, p] of table) if ((r -= p) < 0) return m;
  return table[0][0];
}

// ---------------------------------------------------------------- what can be inside
const BAN = /mace|heavy_core|spawner|spawn_egg|elytra|netherite_(helmet|chestplate|leggings|boots)|shulker_box|bundle|command|barrier|bedrock|structure|light_block|crown|^smp:/;
let pool = null, gear = null, poolAt = 0;
/** shop items [{ id, val (the most anybody can sell one for), max }] — cached a minute */
function itemPool() {
  if (pool && Date.now() - poolAt < 60000) return pool;
  const out = [];
  const seen = new Set();
  try {
    for (const cat of shopCategories()) {
      if (cat.hidden) continue;
      for (const it of cat.items ?? []) {
        const def = shopItem(it.id);
        if (!def || seen.has(def.id) || def.disabled || def.gen || def.isHeart || !(def.sell >= 1) || BAN.test(def.id)) continue;
        seen.add(def.id);
        let max = 64;
        try {
          max = new ItemStack(def.id, 1).maxAmount;
        } catch {
          continue; // not in this game version
        }
        const val = Math.max(def.sell, sellCeiling(def));
        if (val >= 1) out.push({ id: def.id, val, max });
      }
    }
  } catch {}
  pool = out;
  poolAt = Date.now();
  gear = null;
  return out;
}
function makeStack(id, n, ench) {
  const st = new ItemStack(id, 1);
  st.amount = Math.min(n, st.maxAmount);
  if (ench?.length) {
    try {
      const en = st.getComponent("minecraft:enchantable");
      for (const [e, lv] of ench) {
        const type = EnchantmentTypes.get(e);
        if (type) en?.addEnchantment({ type, level: lv });
      }
    } catch {}
  }
  return st;
}
/** enchanted tools / armor / books [{ id, ench, val (its /sell price) }] */
function gearPool() {
  if (gear) return gear;
  gear = [];
  const add = (id, ench) => {
    if (BAN.test(id)) return;
    try {
      const v = gearValue(null, makeStack(id, 1, ench));
      if (v >= 1) gear.push({ id, ench, val: v });
    } catch {}
  };
  try {
    for (const w of ["tools", "armor"]) for (const p of defaultPrizes(w)) if (p.id && !p.money && !p.spin && p.e) add(p.id, Object.entries(p.e));
    for (const x of enchList().values()) if (x.id !== "binding" && x.id !== "vanishing") for (let lv = 1; lv <= x.max; lv++) add("minecraft:enchanted_book", [[x.id, lv]]);
  } catch {}
  return gear;
}
const pickOne = (a) => a[Math.floor(Math.random() * a.length)];

/** the loot: { items: [[id, n, val, ench?]], cash, total } worth exactly `value` */
function fill(value, kind) {
  const items = [];
  const all = itemPool();
  const g = gearPool();
  const cashPart = kind === "random" ? 0.3 + Math.random() * 0.3 : Math.random() * 0.2;
  let forItems = value * (1 - cashPart);
  const kinds = kind === "random" ? 2 + Math.floor(Math.random() * 3) : 4 + Math.floor(Math.random() * 6);
  for (let k = 0; k < kinds && forItems >= 1; k++) {
    const share = k === kinds - 1 ? forItems : forItems * (0.2 + Math.random() * 0.5);
    // sometimes a piece of enchanted gear or a book (one, worth 35-100% of the share)
    if (Math.random() < (kind === "mystery" ? 0.35 : 0.2)) {
      const fit = g.filter((x) => x.val <= share && x.val >= share * 0.35);
      if (fit.length) {
        const x = pickOne(fit);
        items.push([x.id, 1, x.val, x.ench]);
        forItems -= x.val;
        continue;
      }
    }
    // anything from the shop that fits: 1 to 3 stacks
    const fit = all.filter((x) => x.val <= share && share / x.val <= x.max * 3 && !items.some((i) => i[0] === x.id));
    if (!fit.length) continue;
    const x = pickOne(fit);
    const n = Math.max(1, Math.floor(share / x.val));
    items.push([x.id, n, x.val]);
    forItems -= n * x.val;
  }
  const inItems = items.reduce((s, [, n, v]) => s + n * v, 0);
  const cash = Math.max(0, Math.floor(value - inItems));
  return { items, cash, total: inItems + cash };
}

// ---------------------------------------------------------------- opening
const PEND = "smp:box_pending";
const pending = (p) => {
  try {
    return JSON.parse(p.getDynamicProperty(PEND) ?? "null");
  } catch {
    return null;
  }
};
const busy = new Set();
const lastOpen = new Map();
function give(player, r) {
  player.setDynamicProperty(PEND, undefined); // first: never twice
  if (r.cash > 0) addMoney(player, r.cash);
  const c = getContainer(player);
  for (const [id, n0, , ench] of r.items) {
    let n = n0;
    while (n > 0) {
      let st;
      try {
        st = makeStack(id, n, ench);
      } catch {
        break;
      }
      n -= st.amount;
      const rest = c?.addItem(st);
      if (rest) player.dimension.spawnItem(rest, player.location);
    }
  }
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    const r = player.isValid && pending(player);
    if (!r) return;
    give(player, r);
    player.sendMessage(`§d✦ Your ${KIND[r.kind]?.name ?? "box"} from last time: §f${money(r.total)}§7 (box price ${money(r.price)})`);
  }, 70);
});

// hold the box and use it (tap the air, or a block that is not a chest/door/...)
const opens = (b) => {
  try {
    if (b.getComponent("minecraft:inventory")) return true;
  } catch {}
  return /door|gate|button|lever|table|anvil|furnace|smoker|chest|barrel|hopper|bed|bell|beacon|loom|stonecutter|grindstone|lectern|cartography|smithing|brewing|cauldron|note_block|jukebox|respawn_anchor|repeater|comparator|frame|sign|campfire|crafter|dispenser|dropper/.test(b.typeId);
};
world.beforeEvents.itemUse.subscribe((ev) => {
  if (!isBoxId(ev.itemStack?.typeId)) return;
  ev.cancel = true;
  const p = ev.source;
  system.run(() => p.isValid && openBox(p));
});
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  if (!isBoxId(ev.itemStack?.typeId) || opens(ev.block)) return;
  ev.cancel = true;
  if (!ev.isFirstEvent) return;
  const p = ev.player;
  system.run(() => p.isValid && openBox(p));
});

export function openBox(player) {
  if (busy.has(player.id) || pending(player)) return fail(player, "Wait, a box is still opening!");
  if (Date.now() - (lastOpen.get(player.id) ?? 0) < 1500) return;
  const c = getContainer(player);
  const slot = player.selectedSlotIndex;
  const it = c?.getItem(slot);
  const info = boxInfo(it?.typeId);
  if (!info) return;
  if (!boxCfg().boxOn) return fail(player, "The boxes are closed right now. Try again later.");
  if (info.kind === "mystery" && !itemPool().length) return fail(player, "The box won't open right now, try later.");
  const price = priceOf(it, info.b);
  // take the box first (stacks: one of them)
  if (it.amount > 1) {
    it.amount -= 1;
    c.setItem(slot, it);
  } else c.setItem(slot, undefined);
  lastOpen.set(player.id, Date.now());
  // the luck is decided on the box's normal size price: paying a bot more never changes it
  const r = { kind: info.kind, key: info.b.key, price, ...fill(Math.round(info.b.price * roll(info.K.table)), info.kind) };
  player.setDynamicProperty(PEND, JSON.stringify(r)); // saved before the show
  busy.add(player.id);
  log("PAY", player.name, `opened ${boxName(it.typeId)} (price ${money(price)}) -> ${money(r.total)} (${r.items.length} items, ${money(r.cash)} cash)`);
  show(player, r, info);
}

/** the show: the shulker shakes, names fly by, slower and slower — then it opens */
function show(player, r, info) {
  const names = itemPool();
  const STEPS = 16;
  let step = 0;
  const tickOne = () => {
    if (!player.isValid) return busy.delete(player.id);
    const last = step >= STEPS;
    if (!last) {
      try {
        const fake = Math.random() < 0.35 ? money(info.b.price * roll(info.K.table)) : prettyName(names.length ? pickOne(names).id : "minecraft:stone");
        notify(player, `? ${fake} ?`, ["p", "b", "y", "g"][step % 4]);
        player.playSound("note.hat", { pitch: 0.7 + (step / STEPS) * 1.3 });
        if (step % 3 === 0) player.playSound("random.shulkerboxclosed", { volume: 0.5, pitch: 1.4 });
        const l = player.location;
        player.dimension.spawnParticle("minecraft:portal_reverse_particle", { x: l.x + (Math.random() - 0.5), y: l.y + 1.2, z: l.z + (Math.random() - 0.5) });
      } catch {}
      step++;
      system.runTimeout(tickOne, step < 7 ? 2 : step < 12 ? 3 : step < 15 ? 5 : 7);
      return;
    }
    busy.delete(player.id);
    if (!pending(player)) return;
    give(player, r);
    reveal(player, r, info);
  };
  tickOne();
}

function reveal(player, r, info) {
  const diff = r.total - r.price;
  const win = diff >= 0;
  const big = r.total >= r.price * 2.5;
  try {
    // right away, on top of the screen: the real value + won / lost
    notify(player, `VALUE ${money(r.total)} | ${win ? `WIN +${money(diff)}` : `LOSS -${money(-diff)}`}`, win ? (big ? "y" : "g") : "r");
    player.playSound("random.shulkerboxopen");
    player.playSound(big ? "random.totem" : win ? "random.levelup" : "mob.villager.no", { volume: big ? 0.6 : 1 });
    const l = player.location;
    for (let i = 0; i < (big ? 14 : win ? 6 : 0); i++) player.dimension.spawnParticle(big ? "minecraft:totem_particle" : "minecraft:villager_happy", { x: l.x + Math.cos(i) * 0.9, y: l.y + 1 + (i % 3) * 0.3, z: l.z + Math.sin(i) * 0.9 });
  } catch {}
  player.sendMessage(`${info.title}§r§7 opened! Real value §f${money(r.total)}§7 (box price ${money(r.price)}) ${win ? `§a§lWIN +${money(diff)}` : `§c§lLOSS -${money(-diff)}`}`);
  if (big) world.sendMessage(`§d§l✦ ${player.name}§r§d hit ${r.total >= r.price * 5 ? "the §6§lJACKPOT§r§d" : "big"} in a ${info.title}§r§d: §f${money(r.total)}§d!`);
  // the opened shulker: what was inside
  const f = new ChestForm(`§8§l${KIND[r.kind].icon} ${info.b.name} ${KIND[r.kind].name} — opened`);
  f.set(4, {
    icon: win ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: win,
    name: win ? `§a§l+${money(diff)} PROFIT` : `§c§l-${money(-diff)} LOSS`,
    lore: [`§7Real value: §f${money(r.total)} §8(x${(r.total / r.price).toFixed(2)})`, `§7Box price: §f${money(r.price)}`, "", "§7Everything is in your", "§7inventory already."],
  });
  const SLOTS = [];
  for (let row = 1; row <= 3; row++) for (let col = 0; col <= 8; col++) SLOTS.push(row * 9 + col);
  let i = 0;
  if (r.cash > 0) f.set(SLOTS[i++], { icon: icon(r.cash >= 100000 ? "minecraft:gold_block" : "minecraft:gold_ingot"), name: `§6§lCash ${money(r.cash)}`, lore: ["§7Added to your money"] });
  for (const [id, n, val, ench] of r.items) {
    if (i >= SLOTS.length) break;
    const en = (ench ?? []).map(([e, lv]) => `§b${prettyName(e)} ${lv}`);
    f.set(SLOTS[i++], { icon: icon(id), amount: Math.min(64, n), name: `§f${n}× ${prettyName(id)}`, lore: [...en, `§7Worth §f${money(n * val)}`] });
  }
  f.set(49, { icon: ICON.close, name: "§a§lNice!", close: true });
  f.fillGlass();
  f.show(player);
}
