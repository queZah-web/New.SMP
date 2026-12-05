import { defaultPrizes } from "./roulette.js";
import { nethLocked, isNethArmor, lockText } from "./special.js";
import { EnchantmentTypes, ItemStack, system, world } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, PAGE_SLOTS, showForced, itemName } from "./chestui.js";
import { addMoney, getMoney, takeMoney, balanceItem } from "./economy.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, ok, prettyName, getContainer, isInfoLine } from "./utils.js";
import { log } from "./logs.js";
import { shopItem, shopCategories, catalogItem, maxDiscount } from "./shop.js";
import { getSettings, saveSettings } from "./settings.js";
import { giveXp } from "./generators.js";
import { isBoxId, boxName, makeBoxListing, boxCfg, ev as boxEv, KIND as BOX_KIND } from "./mystery.js";
import { isStaff } from "./ranks.js";
import { enchPrice, enchList } from "./enchants.js";

// ======================================================================
//  AUCTION HOUSE  /ah
//  * Players list items (or XP from farms/spawners) for any price.
//  * "Bot" sellers with random names keep the market full, priced between
//    72% and 105% of the shop price — never lower.
//  * Bots also buy players' listings, but only up to 65% of the shop price,
//    slower the closer the price is to that, and with a daily budget per
//    seller. Bots buy below what bots sell for, so nobody can loop them.
//  * Player listings always show above bot lists().
// ======================================================================
const cfg = () => {
  const s = getSettings();
  return {
    bots: s.ahBots ?? true, botListings: s.ahBotListings ?? 90, botBudget: s.ahBotBudget ?? 25000,
    maxListings: s.ahMaxListings ?? 10, hours: s.ahHours ?? 48, tax: s.ahTax ?? 0,
  };
};
const BOT_SELL_MIN = 0.72, BOT_SELL_MAX = 1.05; // bot asking price / shop buy price
const BOT_BUY_MAX = 0.65, BOT_BUY_FAST = 0.45; // bots pay at most this / shop buy price
const XP_PRICE = 8; // the market values 1 XP at about $8 (5,000 XP ≈ $40,000); players can't sell under ahXpMin (default $6)

// ---------------------------------------------------------------- storage (split across properties: 32k limit each)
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
// listing: { id, kind:"item"|"xp", item?, xp?, price, seller, sellerId?, bot, t (created), end }
// loaded on first use (world data can't be read while the add-on is starting)
let L = null;
const lists = () => (L ??= { players: loadBig("smp:ah:p", []), bots: loadBig("smp:ah:b", []) });
let dirty = false;
function saveListings() {
  dirty = true;
}
system.runInterval(() => {
  if (!dirty) return;
  dirty = false;
  saveBig("smp:ah:p", lists().players);
  saveBig("smp:ah:b", lists().bots);
}, 40);
const claims = () => loadBig("smp:ah:c", {}); // { playerId: { money, items: [serialized] , name } }
const saveClaims = (c) => saveBig("smp:ah:c", c);
const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

// ---------------------------------------------------------------- item <-> data
const BLOCKED = /potion|tipped_arrow|written_book|filled_map|firework_star|banner|goat_horn|suspicious_stew|ominous|bundle|crossbow/;
function contentsOf(item) {
  try {
    const c = item.getComponent("minecraft:inventory")?.container;
    if (c) for (let i = 0; i < c.size; i++) if (c.getItem(i)) return true;
  } catch {}
  return false;
}
function canList(item) {
  if (item && !item.typeId.startsWith("smp:")) {
    const c = catalogItem(item.typeId);
    if (c && c.disabled) return "This item is closed in the shop, so also on the auction house.";
  }
  if (!item) return "Hold an item first.";
  if (BLOCKED.test(item.typeId)) return "This item can't be sold on the auction house.";
  if (/^smp:(spawner|farm)_/.test(item.typeId)) return "Old spawners / farms no longer work: they can't be sold.";
  if (contentsOf(item)) return "Empty the shulker box first.";
  return null;
}
function serialize(item) {
  const d = { id: item.typeId, n: item.amount };
  if (item.nameTag) d.name = item.nameTag;
  try {
    const lore = item.getLore().filter((l) => !isInfoLine(l)); // not our price lines
    if (lore.length) d.lore = lore;
  } catch {}
  try {
    const e = item.getComponent("minecraft:enchantable")?.getEnchantments() ?? [];
    if (e.length) d.ench = e.map((x) => [x.type.id, x.level]);
  } catch {}
  try {
    const dur = item.getComponent("minecraft:durability");
    if (dur && dur.damage > 0) d.dmg = dur.damage;
  } catch {}
  return d;
}
function deserialize(d) {
  const it = new ItemStack(d.id, d.n);
  if (d.name) it.nameTag = d.name;
  try {
    if (d.lore) it.setLore(d.lore);
  } catch {}
  try {
    if (d.ench) {
      const en = it.getComponent("minecraft:enchantable");
      for (const [id, level] of d.ench) {
        const type = EnchantmentTypes.get(id);
        if (type) en?.addEnchantment({ type, level });
      }
    }
  } catch {}
  try {
    if (d.dmg) it.getComponent("minecraft:durability").damage = d.dmg;
  } catch {}
  return it;
}
function giveTo(player, item) {
  const rest = getContainer(player)?.addItem(item);
  if (rest) player.dimension.spawnItem(rest, player.location);
}

// ---------------------------------------------------------------- money for offline sellers
function pay(sellerId, sellerName, amount, note) {
  const p = world.getAllPlayers().find((x) => x.id === sellerId);
  if (p) {
    addMoney(p, amount);
    ok(p, note);
    p.playSound("random.levelup");
    return;
  }
  const c = claims();
  c[sellerId] = c[sellerId] ?? { money: 0, items: [], name: sellerName, notes: [] };
  c[sellerId].money += amount;
  c[sellerId].notes = (c[sellerId].notes ?? []).concat([note]).slice(-10);
  saveClaims(c);
}
function returnItem(sellerId, sellerName, data) {
  const c = claims();
  c[sellerId] = c[sellerId] ?? { money: 0, items: [], name: sellerName, notes: [] };
  c[sellerId].items.push(data);
  saveClaims(c);
}
/** money earned while offline is paid when the player joins */
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => collectMoney(player), 40);
});
function collectMoney(player) {
  const c = claims();
  const e = c[player.id];
  if (!e || (!e.money && !(e.notes ?? []).length)) return;
  if (e.money > 0) addMoney(player, e.money);
  for (const n of e.notes ?? []) player.sendMessage("§6[AH] §r" + n);
  if (e.money > 0) player.sendMessage(`§6[AH] §aYou received ${fmt(e.money)}§a from sales while you were away.`);
  e.money = 0;
  e.notes = [];
  saveClaims(c);
}

// ---------------------------------------------------------------- values
const shopBuy = (id) => shopItem(id)?.buy;
function fairValue(l) {
  if (l.kind === "xp") return l.xp * XP_PRICE;
  if (l.item.id === "smp:heart") return undefined; // the market never buys / prices hearts
  const b = shopBuy(l.item.id);
  return b ? b * l.item.n : undefined;
}

// ---------------------------------------------------------------- bots
// one time: a fuller, busier market (old worlds had 90 bot listings saved)
system.runTimeout(() => {
  try {
    const st = getSettings();
    if (!st.ahV2) saveSettings({ ...st, ahBotListings: Math.max(st.ahBotListings ?? 0, 160), ahV2: true });
    // v1.91: a bigger market and XP worth more
    const s2 = getSettings();
    if (!s2.ahV3) saveSettings({ ...s2, ahBotListings: Math.max(s2.ahBotListings ?? 0, 240), ahXpMin: Math.max(Number(s2.ahXpMin ?? 6), 6), ahV3: true });
  } catch {}
}, 60);
const FIRST = ["Steve", "Alex", "Ahmed", "Abood", "Hamoody", "Yousef", "Omar", "Ali", "Zaid", "Mohmd", "Saif", "Khalid",
  "Faisal", "Noor", "Sara", "Lulu", "Moza", "Dana", "Jack", "Leo", "Max", "Nova", "Ghost", "Shadow", "Blaze", "Frost",
  "Pixel", "Crafty", "Miner", "Builder", "Dragon", "Ninja", "Wolf", "Fox", "Kiro", "Zero", "Rex", "Sky", "Storm", "Toxic",
  "Donut", "Cookie", "Tiger", "Falcon", "Viper", "Raven", "Luna", "Ace", "King", "Hero"];
const LAST = ["Pro", "MC", "YT", "x", "PvP", "Gamer", "King", "Lord", "God", "Boy", "Girl", "TTV", "OP", "HD", "Craft",
  "Miner", "Clan", "Live", "Plays", "IQ", "Ez", "Max", "SMP", "Gaming", "_", "Xx", "Real", "Official"];
function botName() {
  const r = Math.random();
  const a = FIRST[Math.floor(Math.random() * FIRST.length)], b = LAST[Math.floor(Math.random() * LAST.length)];
  const num = Math.random() < 0.6 ? String(Math.floor(Math.random() * (Math.random() < 0.5 ? 100 : 10000))) : "";
  if (r < 0.15) return `xX_${a}_Xx`;
  if (r < 0.35) return `${a}${num}`;
  if (r < 0.55) return `${a}_${b}${num}`;
  if (r < 0.75) return `${b}${a}${num}`;
  return `${a}${b}${num}`;
}
// ---- realistic market (like DonutSMP): what people really sell, in real amounts
// how often each shop category shows up (eggs never: nobody sells spawn eggs)
const CAT_WEIGHT = { ores: 6, food: 4, wood: 4, stone: 3, mobs: 4, farming: 3, redstone: 2, tools: 3, armor: 3, magic: 3,
  nether: 2, ocean: 1, colors: 1, deco: 1, plants: 0.6, special: 2, eggs: 0, pvp: 2, weapons: 2, earth: 1.5, glass: 1, wool: 1, concrete: 1, collect: 0.5 };
// items players sell a lot on SMP servers
const HOT = ["minecraft:diamond", "minecraft:iron_ingot", "minecraft:gold_ingot", "minecraft:netherite_ingot", "minecraft:netherite_scrap",
  "minecraft:emerald", "minecraft:redstone", "minecraft:lapis_lazuli", "minecraft:coal", "minecraft:obsidian", "minecraft:ender_pearl",
  "minecraft:blaze_rod", "minecraft:golden_apple", "minecraft:enchanted_golden_apple", "minecraft:totem_of_undying",
  "minecraft:shulker_shell", "minecraft:experience_bottle", "minecraft:cooked_beef", "minecraft:golden_carrot", "minecraft:bread",
  "minecraft:oak_log", "minecraft:spruce_log", "minecraft:cobblestone", "minecraft:stone", "minecraft:glass", "minecraft:sand",
  "minecraft:gunpowder", "minecraft:bone", "minecraft:string", "minecraft:slime_ball", "minecraft:arrow", "minecraft:tnt",
  "minecraft:sugar_cane", "minecraft:wheat", "minecraft:carrot", "minecraft:potato", "minecraft:pumpkin", "minecraft:melon_slice",
  "minecraft:diamond_block", "minecraft:iron_block", "minecraft:gold_block", "minecraft:beacon", "minecraft:nether_star",
  "minecraft:end_crystal", "minecraft:firework_rocket", "minecraft:shulker_box", "minecraft:anvil", "minecraft:bookshelf"];
// enchanted gear people sell: [item, enchants]
const GEAR = [
  ["minecraft:diamond_sword", { sharpness: 5, unbreaking: 3, looting: 3, mending: 1 }], ["minecraft:diamond_sword", { sharpness: 4, unbreaking: 3 }],
  ["minecraft:netherite_sword", { sharpness: 5, unbreaking: 3, fire_aspect: 2, mending: 1 }], ["minecraft:diamond_pickaxe", { efficiency: 5, unbreaking: 3, fortune: 3, mending: 1 }],
  ["minecraft:diamond_pickaxe", { efficiency: 4, unbreaking: 2 }], ["minecraft:netherite_pickaxe", { efficiency: 5, unbreaking: 3, silk_touch: 1, mending: 1 }],
  ["minecraft:diamond_axe", { efficiency: 5, unbreaking: 3 }], ["minecraft:diamond_shovel", { efficiency: 5, unbreaking: 3 }],
  ["minecraft:diamond_helmet", { protection: 4, unbreaking: 3, respiration: 3 }], ["minecraft:diamond_chestplate", { protection: 4, unbreaking: 3, mending: 1 }],
  ["minecraft:diamond_leggings", { protection: 4, unbreaking: 3 }], ["minecraft:diamond_boots", { protection: 4, feather_falling: 4, unbreaking: 3 }],
  ["minecraft:netherite_chestplate", { protection: 4, unbreaking: 3, mending: 1 }], ["minecraft:iron_pickaxe", { efficiency: 3, unbreaking: 2 }],
  ["minecraft:bow", { power: 5, unbreaking: 3, infinity: 1 }], ["minecraft:bow", { power: 4, punch: 1 }],
  ["minecraft:trident", { loyalty: 3, impaling: 5, unbreaking: 3 }], ["minecraft:fishing_rod", { lure: 3, luck_of_the_sea: 3, unbreaking: 3 }],
];
const BOOKS = [["mending", 1], ["unbreaking", 3], ["sharpness", 5], ["protection", 4], ["efficiency", 5], ["fortune", 3], ["silk_touch", 1],
  ["looting", 3], ["feather_falling", 4], ["power", 5], ["infinity", 1], ["sharpness", 4], ["protection", 3], ["respiration", 3], ["depth_strider", 3], ["fire_aspect", 2]];

const pick = (a) => a[Math.floor(Math.random() * a.length)];
// all the enchanted tools / weapons / armor of the roulettes (+ netherite copies of the best)
let GEAR_POOL;
function gearPool() {
  if (GEAR_POOL) return GEAR_POOL;
  GEAR_POOL = [];
  for (const w of ["tools", "armor"]) {
    for (const p of defaultPrizes(w)) {
      if (!p.id || p.money || p.spin) continue;
      GEAR_POOL.push({ id: p.id, e: p.e });
      if (p.t >= 3 && p.id.includes("diamond_")) GEAR_POOL.push({ id: p.id.replace("diamond_", "netherite_"), e: p.e });
    }
  }
  return GEAR_POOL;
}
/** the market never sells: elytra, netherite armor while it is locked (the mace is normal again) */
const botMaySell = (id) => id !== "minecraft:elytra" && !(nethLocked() && isNethArmor(id));
function weightedCategory(cats) {
  const total = cats.reduce((s, c) => s + (CAT_WEIGHT[c.id] ?? 1), 0);
  let r = Math.random() * total;
  for (const c of cats) if ((r -= CAT_WEIGHT[c.id] ?? 1) <= 0) return c;
  return cats[0];
}
/** how many a real player would sell: full stacks sometimes, but mostly odd numbers */
function realAmount(item) {
  if (item.max <= 1) return 1;
  const max = item.max;
  // expensive things come in small amounts
  if (item.buy >= 5000) return 1 + Math.floor(Math.random() * Math.min(max, 3));
  if (item.buy >= 1000) return 1 + Math.floor(Math.random() * Math.min(max, 8));
  const r = Math.random();
  if (r < 0.2) return max; // a full stack
  if (r < 0.28) return Math.max(1, Math.floor(max / 2));
  if (max === 16) return 1 + Math.floor(Math.random() * 16);
  if (r < 0.6) return 1 + Math.floor(Math.random() * 20); // a few
  return 1 + Math.floor(Math.random() * (max - 1)); // anything
}
/** asking price: most people a bit under the shop, some greedy, a few want it gone */
function askRatio() {
  const r = Math.random();
  if (r < 0.12) return BOT_SELL_MIN + Math.random() * 0.05; // cheap deal
  if (r < 0.85) return 0.78 + Math.random() * 0.17;
  return 0.95 + Math.random() * (BOT_SELL_MAX - 0.95); // greedy
}
const human = (p) => (p >= 100000 ? Math.round(p / 1000) * 1000 : p >= 10000 ? Math.round(p / 100) * 100 : p >= 1000 ? Math.round(p / 50) * 50 : p >= 100 ? Math.round(p / 5) * 5 : p);
function randomBotListing() {
  const cats = shopCategories().filter((c) => !c.hidden && !["spawners", "farms", "enchants", "eggs"].includes(c.id) && c.items.length);
  if (!cats.length) return null;
  const r = Math.random();
  if (r < 0.05) {
    const xp = pick([100, 250, 500, 1000, 1500, 2500, 5000, 10000]);
    return { kind: "xp", xp, price: human(Math.round(xp * XP_PRICE * (0.9 + Math.random() * 0.45))) };
  }
  // enchanted books (every enchantment, every level) and enchanted gear (~250 kinds)
  if (r < 0.24) {
    let id, ench, value = 0;
    const roll = Math.random();
    if (roll < 0.35) {
      const list = [...enchList().values()].filter((x) => x.id !== "binding" && x.id !== "vanishing");
      const x = list.length ? pick(list) : null;
      if (!x) return null;
      const lv = Math.min(x.max, 1 + Math.floor(Math.random() ** 0.6 * x.max)); // high levels more often
      id = "minecraft:enchanted_book";
      ench = [[x.id, lv]];
      value = enchPrice(x.id, lv);
    } else {
      const g = roll < 0.45 ? (() => { const [gid, en] = pick(GEAR); return { id: gid, e: en }; })() : pick(gearPool());
      if (!g) return null;
      const it = shopItem(g.id);
      if (!it || !botMaySell(g.id)) return null;
      id = g.id;
      ench = Object.entries(g.e);
      value = it.buy + ench.reduce((s, [e, lv]) => s + enchPrice(e, lv), 0);
    }
    if (!value) return null;
    return { kind: "item", item: { id, n: 1, ench }, price: Math.max(10, human(Math.ceil(value * askRatio()))) };
  }
  let item;
  if (r < 0.5) item = shopItem(pick(HOT));
  if (!item || item.disabled) {
    const cat = weightedCategory(cats);
    item = cat.items[Math.floor(Math.random() * cat.items.length)];
  }
  if (!item || /spawn_egg/.test(item.id) || !botMaySell(item.id)) return null;
  const n = realAmount(item);
  let price = human(Math.ceil(item.buy * n * askRatio()));
  price = Math.max(price, Math.ceil(item.buy * n * BOT_SELL_MIN)); // never below the floor
  return { kind: "item", item: { id: item.id, n }, price };
}

system.runInterval(() => {
  const c = cfg();
  const now = Date.now();
  // expire listings
  const before = lists().bots.length;
  lists().bots = lists().bots.filter((l) => l.end > now && (l.kind === "xp" || botMaySell(l.item.id)));
  const expired = lists().players.filter((l) => l.end <= now);
  if (expired.length) {
    lists().players = lists().players.filter((l) => l.end > now);
    for (const l of expired) {
      if (l.kind === "xp") returnItem(l.sellerId, l.seller, { xp: l.xp });
      else returnItem(l.sellerId, l.seller, l.item);
    }
  }
  if (!c.bots) {
    if (before !== lists().bots.length || expired.length) saveListings();
    return;
  }
  // bot sellers keep the market full
  const missing = c.botListings - lists().bots.length;
  // the market moves: other "players" buy some bot listings (cheap ones sell first)
  for (const l of [...lists().bots]) {
    const fair = fairValue(l);
    const ratio = fair ? l.price / fair : 0.9;
    if (Math.random() < (ratio < 0.8 ? 0.02 : ratio < 0.95 ? 0.008 : 0.003)) lists().bots = lists().bots.filter((x) => x.id !== l.id);
  }
  for (let i = 0, tries = 0; i < Math.min(c.botListings - lists().bots.length, 2 + Math.floor(Math.random() * 5)) && tries < 20; tries++) {
    const l = randomBotListing();
    if (!l) continue;
    i++;
    const hours = 1 + Math.random() * 11;
    lists().bots.push({ ...l, id: newId(), seller: botName(), bot: true, t: now, end: now + hours * 3600000 });
  }
  // the Random / Mystery Boxes: only the bots sell them (a few at a time)
  const bc = boxCfg();
  const boxes = lists().bots.filter((l) => l.kind === "item" && isBoxId(l.item.id)).length;
  if (!bc.boxOn && boxes) lists().bots = lists().bots.filter((l) => !(l.kind === "item" && isBoxId(l.item.id)));
  else if (bc.boxOn) for (let i = boxes; i < Math.min(bc.boxCount, boxes + 3); i++) lists().bots.push({ ...makeBoxListing(), id: newId(), seller: botName(), bot: true, t: now, end: now + (0.5 + Math.random() * 5.5) * 3600000 });
  // bot buyers
  const today = Math.floor(now / 86400000);
  let budgets = {};
  try {
    budgets = JSON.parse(world.getDynamicProperty("smp:ah:budget") ?? "{}");
  } catch {}
  if (budgets.day !== today) budgets = { day: today, spent: {} };
  for (const l of [...lists().players]) {
    const fair = fairValue(l);
    if (!fair) continue;
    // never more than the cheapest shop price anybody gets (a big discount + bots must not make money)
    const floor = l.kind === "xp" ? fair : fair * (1 - maxDiscount() / 100) * 0.95;
    const maxPay = Math.min(fair * (l.kind === "xp" ? 1 : BOT_BUY_MAX), floor);
    const fast = maxPay * 0.7;
    if (l.price > maxPay) continue;
    // cheaper = bought sooner. ~3 minutes when cheap, a few hours near the max
    let chance = l.price <= fast ? 0.15 : 0.15 - 0.145 * ((l.price - fast) / Math.max(1, maxPay - fast));
    if (Math.random() < 0.03) chance *= 5; // sometimes a buyer is quick
    if (Math.random() >= chance) continue;
    const spent = budgets.spent[l.sellerId] ?? 0;
    if (spent + l.price > c.botBudget) continue;
    budgets.spent[l.sellerId] = spent + l.price;
    lists().players = lists().players.filter((x) => x.id !== l.id);
    const buyer = botName();
    const earned = Math.floor(l.price * (1 - c.tax / 100));
    pay(l.sellerId, l.seller, earned, `§e${buyer}§r bought your ${describeShort(l)} for ${fmt(earned)}`);
    log("AH", l.seller, `sold ${describeShort(l)} to ${buyer} (bot) for $${l.price}`);
  }
  world.setDynamicProperty("smp:ah:budget", JSON.stringify(budgets));
  saveListings();
}, 400); // every 20 seconds

// ---------------------------------------------------------------- menus
const ORB = "textures/smp/xp_orb";
function describeShort(l) {
  return l.kind === "xp" ? `${l.xp.toLocaleString("en-US")} XP` : `${l.item.n}x ${l.item.name ? l.item.name : isBoxId(l.item.id) ? boxName(l.item.id) : prettyName(l.item.id)}`;
}
function timeLeft(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${m}m`;
}
const romanLv = (n) => ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][n] ?? String(n);
/** "▼ 18% under shop price" — how good the deal is */
function dealLine(l) {
  const fair = fairValue(l);
  if (!fair) return "";
  const pct = Math.round((l.price / fair - 1) * 100);
  if (pct <= -3) return `§a▼ ${-pct}% under shop price`;
  if (pct >= 3) return `§c▲ ${pct}% over shop price`;
  return "§e= shop price";
}
function slotFor(l, player, extraLore) {
  const mine = l.sellerId === player.id;
  const base = l.kind === "xp"
    ? { icon: ORB, amount: 1, name: `§a§l${l.xp.toLocaleString("en-US")} XP` }
    : { icon: getIcon(l.item.id) ?? UNKNOWN_ICON, amount: l.item.n, name: l.item.name ? `§o${l.item.name}` : isBoxId(l.item.id) ? `§d§l${boxName(l.item.id)}` : `§f${prettyName(l.item.id)}` };
  const lore = [];
  if (l.kind === "item" && isBoxId(l.item.id)) lore.push(...(l.item.lore ?? []).filter((x) => !/Hold it/.test(x)), "§8A shulker of luck: win or lose!");
  if (l.kind === "item") {
    for (const [e, lv] of l.item.ench ?? []) lore.push(`§b${prettyName(e)} ${romanLv(lv)}`);
    if (l.item.dmg) lore.push("§8(used)");
    if (l.item.contents?.length) lore.push(`§7Contains §f${l.item.contents.length} §7stacks`);
  }
  if (lore.length) lore.push("");
  lore.push(`§7Price: ${fmt(l.price)}`);
  const n = l.kind === "xp" ? l.xp : l.item.n;
  if (n > 1) lore.push(`§8${fmt(l.price / n).replace("§a", "")} each`);
  const deal = dealLine(l);
  if (deal) lore.push(deal);
  lore.push(`§7Seller: §f${l.seller}`, `§7Ends in: §f${timeLeft(l.end - Date.now())}`, "", ...(extraLore ?? [mine ? "§cYour listing §7(click to manage)" : "§eClick to buy"]));
  return { ...base, lore, green: !extraLore && !!deal && deal.startsWith("§a") };
}

const SORTS = ["Lowest Price", "Highest Price", "Best Deal", "Newest", "Ending Soon"];
function sorted(list, sort) {
  const deal = (l) => {
    const f = fairValue(l);
    return f ? l.price / f : 9;
  };
  const by = [
    (a, b) => a.price - b.price,
    (a, b) => b.price - a.price,
    (a, b) => deal(a) - deal(b),
    (a, b) => b.t - a.t,
    (a, b) => a.end - b.end,
  ][sort] ?? ((a, b) => a.price - b.price);
  return list.slice().sort(by);
}

// the tabs on top of the auction house
const GEAR_RE = /_(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots|spear)$|^minecraft:(bow|crossbow|trident|shield|elytra|mace|fishing_rod|shears|turtle_helmet)$/;
const ORE_RE = /diamond|emerald|_ingot$|^minecraft:(coal|charcoal|redstone|lapis_lazuli|quartz|amethyst_shard|netherite_scrap|raw_\w+)$|_block$|_ore$/;
const FOOD_RE = /apple|beef|pork|chicken|mutton|rabbit|cod|salmon|bread|carrot|potato|melon_slice|cookie|pie|stew|soup|berries|kelp$/;
const TABS = [
  { id: "all", name: "§f§lEverything", icon: "minecraft:chest", test: () => true },
  { id: "players", name: "§b§lPlayers Only", icon: "minecraft:player_head", test: (l) => !l.bot },
  { id: "ores", name: "§b§lOres & Minerals", icon: "minecraft:diamond", test: (l) => l.kind === "item" && !l.item.ench?.length && ORE_RE.test(l.item.id) && !GEAR_RE.test(l.item.id) },
  { id: "gear", name: "§c§lTools & Armor", icon: "minecraft:diamond_sword", test: (l) => l.kind === "item" && GEAR_RE.test(l.item.id) },
  { id: "books", name: "§d§lEnchanted", icon: "minecraft:enchanted_book", test: (l) => l.kind === "item" && (l.item.ench?.length > 0 || l.item.id === "minecraft:enchanted_book") },
  { id: "food", name: "§e§lFood & Farming", icon: "minecraft:cooked_beef", test: (l) => l.kind === "item" && FOOD_RE.test(l.item.id) },
  { id: "blocks", name: "§6§lBlocks & Other", icon: "minecraft:grass_block", test: (l) => l.kind === "item" && !isBoxId(l.item.id) && !GEAR_RE.test(l.item.id) && !ORE_RE.test(l.item.id) && !FOOD_RE.test(l.item.id) && !l.item.ench?.length },
  { id: "xp", name: "§a§lXP", icon: ORB, test: (l) => l.kind === "xp" },
  // not on the top row: the button in the middle of the bottom row
  { id: "boxes", name: "§d§l🎲 Mystery Boxes", icon: "textures/smp/blocks/purple_shulker_box", test: (l) => l.kind === "item" && isBoxId(l.item.id), hidden: true },
];
const BOX_TAB = TABS.findIndex((t) => t.id === "boxes");
const LIST_SLOTS = Array.from({ length: 36 }, (_, i) => 9 + i);

export function openAH(player, page = 0, sort = 0, query = "", tab = 0) {
  collectMoney(player);
  const now = Date.now();
  const T = TABS[tab] ?? TABS[0];
  let players = lists().players.filter((l) => l.end > now && T.test(l));
  let bots = lists().bots.filter((l) => l.end > now && T.test(l));
  if (query) {
    const q = query.toLowerCase();
    const match = (l) => (l.kind === "xp" ? "xp experience orb" : `${prettyName(l.item.id)} ${l.item.id} ${l.item.name ?? ""} ${(l.item.ench ?? []).map((e) => e[0]).join(" ")}`).toLowerCase().includes(q);
    players = players.filter(match);
    bots = bots.filter(match);
  }
  // players' items first, then the rest of the market
  const list = [...sorted(players, sort), ...sorted(bots, sort)];
  const pages = Math.max(1, Math.ceil(list.length / LIST_SLOTS.length));
  page = Math.min(Math.max(page, 0), pages - 1);
  const go = (p, o = {}) => openAH(p, o.page ?? page, o.sort ?? sort, o.query ?? query, o.tab ?? tab);
  const f = new ChestForm(`§8§lAuction House §r§8(${page + 1}/${pages})`);
  // row 0: tabs (the 9th place: search)
  TABS.forEach((t, i) => {
    if (t.hidden) return;
    const on = i === tab;
    f.set(i, {
      icon: t.icon.startsWith("textures/") ? t.icon : getIcon(t.icon) ?? UNKNOWN_ICON,
      green: on,
      name: `${t.name}${on ? " §r§a✔" : ""}`,
      lore: [on ? `§a${list.length} listings` : "§eClick to show"],
      onClick: (p) => go(p, { tab: i, page: 0 }),
    });
  });
  if (T.id === "boxes") {
    const bc = boxCfg();
    f.set(8, {
      icon: "textures/smp/blocks/purple_shulker_box",
      green: true,
      name: "§d§l🎲 Random & Mystery Boxes",
      lore: ["§7Shulkers of luck, sold by", "§7other players: §f$1K §7· §f$10K §7· §f$100K §7· §f$1M", "§7Buy one, hold it, use it:", "§7it opens and shows its", "§7REAL value. §aWin§7 or §close§7!", "",
        `§e🎁 Random§7: calm, ${BOX_KIND.random.range}`, `§d❓ Mystery§7: wild, ${BOX_KIND.mystery.range}`, `§8On average a box gives back a bit`, `§8less than its price (~${Math.round(boxEv("random") * 100)}% / ~${Math.round(boxEv("mystery") * 100)}%)`,
        ...(isStaff(player) ? ["", `§c⚙ Admin: boxes ${bc.boxOn ? "§aON" : "§cOFF"}`, "§eClick to switch"] : [])],
      onClick: (p) => {
        if (!isStaff(p)) return go(p);
        saveSettings({ ...getSettings(), boxOn: !boxCfg().boxOn });
        log("ADMIN", p.name, `mystery boxes ${boxCfg().boxOn ? "on" : "off"}`);
        go(p);
      },
    });
  } else f.set(8, {
    icon: getIcon("minecraft:book") ?? UNKNOWN_ICON,
    name: "§f§lHow it works",
    lore: ["§7Buy: click a listing.", "§7Sell: click an item in your", "§7inventory below.", "§a▼ green§7 = cheaper than /shop", "", `§7Listings last §f${cfg().hours}h§7, unsold`, "§7items come back in §eMy Listings§7.", `§7XP: at least §f$${xpMin()}§7 per XP.`],
  });
  list.slice(page * LIST_SLOTS.length, page * LIST_SLOTS.length + LIST_SLOTS.length).forEach((l, i) => {
    f.set(LIST_SLOTS[i], {
      ...slotFor(l, player),
      onClick: (p) => (l.sellerId === p.id ? openMine(p) : confirmBuy(p, l.id, (q) => go(q))),
    });
  });
  if (!list.length) f.set(22, { icon: getIcon("minecraft:barrier") ?? UNKNOWN_ICON, name: "§7Nothing here", lore: query ? [`§7No match for "${query}"`] : T.id === "boxes" ? ["§7No boxes for sale right now", "§7— the sellers come back soon!"] : ["§7Try another tab"] });

  const mineN = lists().players.filter((l) => l.sellerId === player.id).length;
  const back = claims()[player.id]?.items?.length ?? 0;
  f.set(45, {
    icon: getIcon("minecraft:ender_chest") ?? UNKNOWN_ICON,
    name: "§a§lMy Listings",
    lore: [`§f${mineN}§7/${cfg().maxListings} listed`, back ? `§e${back} expired item${back > 1 ? "s" : ""} to collect` : "§7Nothing to collect", "", "§eClick to open"],
    green: back > 0,
    onClick: (p) => openMine(p),
  });
  f.set(46, {
    icon: getIcon("minecraft:hopper"),
    name: `§e§lSort: §f${SORTS[sort]}`,
    lore: [...SORTS.map((s, i) => (i === sort ? "§a» " : "§7  ") + s), "", "§eClick to change"],
    onClick: (p) => go(p, { sort: (sort + 1) % SORTS.length, page: 0 }),
  });
  if (page > 0) f.set(47, { icon: ICON.prev, name: `§ePrevious Page §7(${page}/${pages})`, onClick: (p) => go(p, { page: page - 1 }) });
  f.set(48, {
    icon: getIcon("minecraft:spyglass"),
    name: query ? `§e§lSearch: §f${query}` : "§e§lSearch",
    lore: [query ? "§eClick to change / clear" : "§eClick to search"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Search").textField("Item or enchantment (empty = everything)", "diamond", { defaultValue: query }));
      go(p, { page: 0, query: res && !res.canceled ? String(res.formValues[0]).trim() : query });
    },
  });
  f.set(49, {
    icon: "textures/smp/blocks/purple_shulker_box",
    green: tab !== BOX_TAB,
    name: tab === BOX_TAB ? "§d§l🎲 Mystery Boxes §r§a✔" : "§d§l🎲 Random & Mystery Boxes",
    lore: tab === BOX_TAB ? ["§eClick to show everything", "", "§8To sell: click an item in your inventory below"] : ["§7Shulkers of luck, sold by players:", "§f$1K §7· §f$10K §7· §f$100K §7· §f$1M", "§asometimes you win§7, §csometimes you lose", "§eClick to show the boxes", "", "§8To sell: click an item in your inventory below"],
    onClick: (p) => go(p, { tab: tab === BOX_TAB ? 0 : BOX_TAB, page: 0 }),
  });
  if (page < pages - 1) f.set(50, { icon: ICON.next, name: `§eNext Page §7(${page + 2}/${pages})`, onClick: (p) => go(p, { page: page + 1 }) });
  f.set(51, { icon: getIcon("minecraft:clock"), name: "§b§lRefresh", onClick: (p) => go(p) });
  f.set(52, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });

  f.inventory(
    (it) => {
      const why = canList(it);
      if (why) return { lore: ["§c" + why] };
      const b = shopBuy(it.typeId);
      return { lore: [b ? `§7Shop price: ${fmt(b * it.amount)}` : "", "§eClick to sell on the AH"].filter(Boolean) };
    },
    (p, slot) => openSellPage(p, slot, (q) => go(q))
  );
  f.show(player);
}

function confirmBuy(player, id, goBack) {
  const l = [...lists().players, ...lists().bots].find((x) => x.id === id);
  if (!l || l.end <= Date.now()) {
    fail(player, "That listing is gone.");
    return goBack(player);
  }
  const bal = getMoney(player);
  const f = new ChestForm("§8§lConfirm Purchase");
  f.set(13, slotFor(l, player, []));
  f.set(4, balanceItem(player));
  f.set(29, bal >= l.price
    ? { icon: "textures/smp/pane_lime", name: `§a§lBUY §r§a${fmt(l.price)}`, lore: [`§7Money after: ${fmt(bal - l.price)}`, "", "§eClick to buy"], green: true, onClick: (p) => { buyListing(p, id); goBack(p); } }
    : { icon: "textures/smp/pane_gray", name: "§c§lNot enough money", lore: [`§7You need ${fmt(l.price - bal)} more`] });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lCANCEL", onClick: goBack });
  f.fillGlass().show(player);
}

function buyListing(player, id) {
  const fromPlayers = lists().players.some((x) => x.id === id);
  const pool = fromPlayers ? lists().players : lists().bots;
  const l = pool.find((x) => x.id === id);
  if (!l || l.end <= Date.now()) return fail(player, "Someone was faster — that listing is gone.");
  if (l.sellerId === player.id) return fail(player, "That's your own listing.");
  if (nethLocked() && isNethArmor(l.item?.id)) return fail(player, `Netherite armor is locked for §e${lockText()}§r more.`);
  if (!takeMoney(player, l.price)) return fail(player, `You need ${fmt(l.price)}`);
  if (fromPlayers) lists().players = lists().players.filter((x) => x.id !== id);
  else lists().bots = lists().bots.filter((x) => x.id !== id);
  saveListings();
  if (l.kind === "xp") {
    const r = giveXp(player, l.xp);
    ok(player, `Bought §a${l.xp} XP§r for ${fmt(l.price)}` + (r?.repaired ? ` §7(repaired ${r.repaired} Mending item${r.repaired > 1 ? "s" : ""})` : ""));
  } else {
    giveTo(player, deserialize(l.item));
    ok(player, `Bought §e${describeShort(l)}§r for ${fmt(l.price)}`);
  }
  if (!l.bot) {
    const earned = Math.floor(l.price * (1 - cfg().tax / 100));
    pay(l.sellerId, l.seller, earned, `§e${player.name}§r bought your ${describeShort(l)} for ${fmt(earned)}`);
  }
  log("AH", player.name, `bought ${describeShort(l)} from ${l.seller}${l.bot ? " (bot)" : ""} for $${l.price}`);
}

// ---------------------------------------------------------------- selling
const xpMin = () => Math.max(0.1, Number(getSettings().ahXpMin ?? 6)); // lowest price for 1 XP
async function askNumber(player, title, label, def) {
  const res = await showForced(player, new ModalFormData().title(title).textField(label, "0", { defaultValue: def ? String(def) : "" }));
  if (!res || res.canceled) return 0;
  const v = Math.floor(Number(String(res.formValues[0]).replace(/[$,\s]/g, "")));
  return v >= 1 && v <= 1e9 ? v : -1;
}

function canAddListing(player) {
  const mine = lists().players.filter((l) => l.sellerId === player.id).length;
  if (mine >= cfg().maxListings) {
    fail(player, `You can have up to ${cfg().maxListings} listings. Cancel one in §eMy Listings§r.`);
    return false;
  }
  return true;
}

function addListing(player, data) {
  const now = Date.now();
  const l = { ...data, id: newId(), seller: player.name, sellerId: player.id, bot: false, t: now, end: now + cfg().hours * 3600000 };
  lists().players.push(l);
  saveListings();
  ok(player, `Listed §e${describeShort(l)}§r for ${fmt(l.price)} §7(${cfg().hours}h)`);
  log("AH", player.name, `listed ${describeShort(l)} for $${l.price}`);
  for (const p of world.getAllPlayers()) if (p.id !== player.id) p.sendMessage(`§6[AH] §e${player.name}§r sells §e${describeShort(l)}§r for ${fmt(l.price)} §7(/ah)`);
}

// price choices: % of the shop price
const PRICE_STEPS = [
  [0.6, "§a§lQuick Sale", "§7Cheap: sells fast", "§7(the market buys it soon)"],
  [0.8, "§2§lGood Price", "§7A bit under the shop"],
  [1.0, "§e§lShop Price", "§7The same as /shop"],
  [1.25, "§6§lHigh Price", "§7Takes longer to sell"],
];
/** sell an inventory slot: pick a price, then it is listed */
function openSellPage(player, slot, goBack) {
  const c = getContainer(player);
  const it = c?.getItem(slot);
  const why = canList(it);
  if (why) {
    fail(player, why);
    return goBack(player);
  }
  if (!canAddListing(player)) return goBack(player);
  const fair = (shopBuy(it.typeId) ?? 0) * it.amount;
  const f = new ChestForm(`§8§lSell » ${itemName(it).replace(/§./g, "")}`);
  f.set(13, { icon: getIcon(it.typeId) ?? UNKNOWN_ICON, amount: it.amount, name: `§f§l${it.amount}x ${itemName(it).replace(/§./g, "")}`, lore: [fair ? `§7Shop price: ${fmt(fair)}` : "§7Not in the shop", `§7Listed for §f${cfg().hours}h`] });
  const list = (p, price) => {
    const now = c.getItem(slot);
    if (!now || now.typeId !== it.typeId || now.amount !== it.amount) return fail(p, "The item moved — try again."), goBack(p);
    if (!canAddListing(p)) return goBack(p);
    c.setItem(slot, undefined);
    addListing(p, { kind: "item", item: serialize(now), price });
    goBack(p);
  };
  if (fair) {
    PRICE_STEPS.forEach(([k, name, ...lore], i) => {
      const price = Math.max(1, human(Math.round(fair * k)));
      f.set(28 + i * 2 - (i > 1 ? 0 : 0), {
        icon: ["textures/smp/pane_lime", "textures/smp/pane_cyan", "textures/smp/pane_yellow", "textures/smp/pane_orange"][i],
        name: `${name} §r${fmt(price)}`,
        lore: [...lore, "", "§eClick to list"],
        onClick: (p) => list(p, price),
      });
    });
  }
  f.set(fair ? 40 : 31, {
    icon: getIcon("minecraft:name_tag") ?? UNKNOWN_ICON,
    name: "§b§lYour Own Price",
    lore: ["§7Type any price", "", "§eClick to type"],
    onClick: async (p) => {
      const v = await askNumber(p, "Your price", `Price for ${it.amount}x${fair ? ` (shop: $${fair})` : ""}`, fair || "");
      if (v === -1) fail(p, "Enter a price between 1 and 1,000,000,000.");
      if (v > 0) return list(p, v);
      openSellPage(p, slot, goBack);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.fillGlass().show(player);
}

/** /ah sell <price> — sells the item in hand */
export function sellHand(player, price) {
  const c = getContainer(player);
  const slot = player.selectedSlotIndex;
  const it = c?.getItem(slot);
  const why = canList(it);
  if (why) return fail(player, why);
  if (!(price >= 1)) return openSellPage(player, slot, (p) => openAH(p));
  if (!canAddListing(player)) return;
  c.setItem(slot, undefined);
  addListing(player, { kind: "item", item: serialize(it), price: Math.floor(price) });
}

/** called from a farm / spawner: list stored XP (amount, then price per XP — never under the minimum) */
export function sellXp(player, maxXp, takeXp, goBack = () => {}) {
  if (maxXp <= 0) return fail(player, "No XP to sell."), goBack(player);
  if (!canAddListing(player)) return goBack(player);
  const f = new ChestForm("§8§lSell XP » How much?");
  f.set(13, { icon: ORB, name: `§a§l${maxXp.toLocaleString("en-US")} XP stored`, lore: [`§7Lowest price: §f$${xpMin()} §7per XP`] });
  const amounts = [...new Set([Math.floor(maxXp / 4), Math.floor(maxXp / 2), Math.floor((maxXp * 3) / 4), maxXp].filter((x) => x >= 1))];
  amounts.forEach((n, i) => {
    f.set(29 + i * 2 - (amounts.length < 4 ? 0 : 0) - (i >= 2 ? 0 : 0), {
      icon: ORB,
      amount: Math.min(64, Math.max(1, Math.round((n / maxXp) * 4))),
      name: `§a§l${n.toLocaleString("en-US")} XP`,
      lore: [n === maxXp ? "§7Everything" : `§7${Math.round((n / maxXp) * 100)}%`, "", "§eClick, then choose the price"],
      onClick: (p) => xpPrice(p, n, takeXp, goBack),
    });
  });
  f.set(40, {
    icon: getIcon("minecraft:name_tag") ?? UNKNOWN_ICON,
    name: "§b§lOther Amount",
    onClick: async (p) => {
      const v = await askNumber(p, "XP to sell", `XP (1 - ${maxXp})`, maxXp);
      if (v > 0 && v <= maxXp) return xpPrice(p, v, takeXp, goBack);
      if (v !== 0) fail(p, `Enter 1 - ${maxXp}.`);
      sellXp(p, maxXp, takeXp, goBack);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.fillGlass().show(player);
}
function xpPrice(player, xp, takeXp, goBack) {
  const min = xpMin();
  const f = new ChestForm(`§8§lSell ${xp.toLocaleString("en-US")} XP » Price`);
  f.set(13, { icon: ORB, name: `§a§l${xp.toLocaleString("en-US")} XP`, lore: [`§7Lowest price: §f$${min} §7per XP`, `§7= ${fmt(Math.ceil(xp * min))}`] });
  const list = (p, price) => {
    if (price < Math.ceil(xp * min)) return fail(p, `XP can't be sold under $${min} per XP (${fmt(Math.ceil(xp * min))}).`), xpPrice(p, xp, takeXp, goBack);
    if (!canAddListing(p)) return goBack(p);
    if (!takeXp(xp)) return fail(p, "That XP is no longer there."), goBack(p);
    addListing(p, { kind: "xp", xp, price });
    goBack(p);
  };
  [[1, "§a§lLowest", "§7Sells fastest"], [1.5, "§e§lNormal", "§7A fair price"], [2.5, "§6§lHigh", "§7Takes longer"]].forEach(([k, name, note], i) => {
    const per = Math.round(min * k * 100) / 100;
    const price = Math.ceil(xp * per);
    f.set(29 + i * 2, {
      icon: ["textures/smp/pane_lime", "textures/smp/pane_yellow", "textures/smp/pane_orange"][i],
      name: `${name} §r${fmt(price)}`,
      lore: [`§7$${per} per XP`, note, "", "§eClick to list"],
      onClick: (p) => list(p, price),
    });
  });
  f.set(40, {
    icon: getIcon("minecraft:name_tag") ?? UNKNOWN_ICON,
    name: "§b§lYour Own Price",
    lore: [`§7At least ${fmt(Math.ceil(xp * min))}`, "", "§eClick to type"],
    onClick: async (p) => {
      const v = await askNumber(p, "XP price", `Total price (at least $${Math.ceil(xp * min)})`, Math.ceil(xp * min * 1.5));
      if (v > 0) return list(p, v);
      if (v === -1) fail(p, "Enter a valid price.");
      xpPrice(p, xp, takeXp, goBack);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.fillGlass().show(player);
}

// ---------------------------------------------------------------- my listings / claims
function openMine(player) {
  const mine = lists().players.filter((l) => l.sellerId === player.id);
  const c = claims();
  const back = c[player.id]?.items ?? [];
  const f = new ChestForm("§8§lMy Listings");
  mine.slice(0, 27).forEach((l, i) => {
    f.set(i, {
      ...slotFor(l, player, ["§cClick to cancel", "§7(the item comes back)"]),
      onClick: (p) => {
        const x = lists().players.find((y) => y.id === l.id);
        if (x) {
          lists().players = lists().players.filter((y) => y.id !== l.id);
          saveListings();
          if (x.kind === "xp") player.addExperience(x.xp);
          else giveTo(p, deserialize(x.item));
          ok(p, `Cancelled: §e${describeShort(x)}`);
          log("AH", p.name, `cancelled ${describeShort(x)}`);
        }
        openMine(p);
      },
    });
  });
  for (let i = 27; i < 36; i++) f.set(i, { icon: "textures/smp/pane_gray", name: back.length ? "§7Expired items below" : "" });
  back.slice(0, 9).forEach((d, i) => {
    f.set(36 + i, {
      icon: d.xp ? ORB : getIcon(d.id) ?? UNKNOWN_ICON,
      amount: d.n ?? 1,
      name: d.xp ? `§a${d.xp} XP` : prettyName(d.id),
      lore: ["§7Expired — not sold", "", "§eClick to take back"],
      onClick: (p) => {
        const cc = claims();
        const list = cc[p.id]?.items ?? [];
        const idx = list.findIndex((x) => JSON.stringify(x) === JSON.stringify(d));
        if (idx >= 0) {
          list.splice(idx, 1);
          saveClaims(cc);
          if (d.xp) p.addExperience(d.xp);
          else giveTo(p, deserialize(d));
        }
        openMine(p);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openAH(p) });
  f.set(49, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(player);
}

// ---------------------------------------------------------------- admin helpers
export const ahListings = () => lists();
export function adminRemoveListing(id) {
  const l = lists().players.find((x) => x.id === id) ?? lists().bots.find((x) => x.id === id);
  if (!l) return null;
  lists().players = lists().players.filter((x) => x.id !== id);
  lists().bots = lists().bots.filter((x) => x.id !== id);
  if (!l.bot) returnItem(l.sellerId, l.seller, l.kind === "xp" ? { xp: l.xp } : l.item);
  saveListings();
  return l;
}
export function clearBotListings() {
  lists().bots = [];
  saveListings();
}
export { describeShort, slotFor };
