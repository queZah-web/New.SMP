import { nethLocked, isNethArmor, lockText } from "./special.js";
import { EnchantmentTypes, ItemStack, system, world } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, PAGE_SLOTS, showForced, itemName } from "./chestui.js";
import { addMoney, getMoney, takeMoney, balanceItem } from "./economy.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, ok, prettyName, getContainer, isInfoLine } from "./utils.js";
import { log } from "./logs.js";
import { shopItem, shopCategories } from "./shop.js";
import { getSettings, saveSettings } from "./settings.js";
import { giveXp } from "./generators.js";
import { enchPrice } from "./enchants.js";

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
const XP_PRICE = 1; // bots value 1 XP at about $1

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
  if (!item) return "Hold an item first.";
  if (BLOCKED.test(item.typeId)) return "This item can't be sold on the auction house.";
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
  const b = shopBuy(l.item.id);
  return b ? b * l.item.n : undefined;
}

// ---------------------------------------------------------------- bots
// one time: a fuller, busier market (old worlds had 90 bot listings saved)
system.runTimeout(() => {
  try {
    const st = getSettings();
    if (!st.ahV2) saveSettings({ ...st, ahBotListings: Math.max(st.ahBotListings ?? 0, 160), ahV2: true });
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
  "minecraft:blaze_rod", "minecraft:golden_apple", "minecraft:enchanted_golden_apple", "minecraft:totem_of_undying", "minecraft:elytra",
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
  ["minecraft:elytra", { unbreaking: 3, mending: 1 }],
];
const BOOKS = [["mending", 1], ["unbreaking", 3], ["sharpness", 5], ["protection", 4], ["efficiency", 5], ["fortune", 3], ["silk_touch", 1],
  ["looting", 3], ["feather_falling", 4], ["power", 5], ["infinity", 1], ["sharpness", 4], ["protection", 3], ["respiration", 3], ["depth_strider", 3], ["fire_aspect", 2]];

const pick = (a) => a[Math.floor(Math.random() * a.length)];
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
  if (r < 0.04) {
    const xp = pick([100, 250, 500, 750, 1000, 1500, 2500]);
    return { kind: "xp", xp, price: human(Math.round(xp * XP_PRICE * (1.2 + Math.random() * 0.8))) };
  }
  // enchanted books and enchanted gear
  if (r < 0.14) {
    let id, ench, value = 0;
    if (Math.random() < 0.5) {
      const [e, lv] = pick(BOOKS);
      id = "minecraft:enchanted_book";
      ench = [[e, lv]];
      value = enchPrice(e, lv);
    } else {
      const [g, en] = pick(GEAR);
      const it = shopItem(g);
      if (!it) return null;
      id = g;
      ench = Object.entries(en);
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
  if (!item || /spawn_egg/.test(item.id)) return null;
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
  lists().bots = lists().bots.filter((l) => l.end > now);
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
    const maxPay = fair * (l.kind === "xp" ? 1 : BOT_BUY_MAX);
    const fast = fair * (l.kind === "xp" ? 0.7 : BOT_BUY_FAST);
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
function describeShort(l) {
  return l.kind === "xp" ? `${l.xp} XP` : `${l.item.n}x ${l.item.name ? l.item.name : prettyName(l.item.id)}`;
}
function timeLeft(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${m}m`;
}
function slotFor(l, player, extraLore) {
  const mine = l.sellerId === player.id;
  const base = l.kind === "xp"
    ? { icon: "textures/items/experience_bottle", amount: 1, name: `§a${l.xp} XP` }
    : { icon: getIcon(l.item.id) ?? UNKNOWN_ICON, amount: l.item.n, name: l.item.name ? `§o${l.item.name}` : prettyName(l.item.id) };
  const lore = [];
  if (l.kind === "item") {
    for (const [e, lv] of l.item.ench ?? []) lore.push(`§b${prettyName(e)} ${lv}`);
    if (l.item.dmg) lore.push(`§7Damaged`);
  }
  lore.push(`§7Seller: §f${l.seller}`, `§7Price: ${fmt(l.price)}`);
  const n = l.kind === "xp" ? l.xp : l.item.n;
  if (n > 1) lore.push(`§8(${fmt(l.price / n).replace("§a", "")} each)`);
  lore.push(`§7Ends in: §f${timeLeft(l.end - Date.now())}`, "", ...(extraLore ?? [mine ? "§cYour listing" : "§eClick to buy"]));
  return { ...base, lore };
}

const SORTS = ["Lowest Price", "Highest Price", "Newest", "Ending Soon"];
function sorted(list, sort) {
  const by = [
    (a, b) => a.price - b.price,
    (a, b) => b.price - a.price,
    (a, b) => b.t - a.t,
    (a, b) => a.end - b.end,
  ][sort] ?? ((a, b) => a.price - b.price);
  return list.slice().sort(by);
}

export function openAH(player, page = 0, sort = 0, query = "") {
  collectMoney(player);
  const now = Date.now();
  let players = lists().players.filter((l) => l.end > now);
  let bots = lists().bots.filter((l) => l.end > now);
  if (query) {
    const q = query.toLowerCase();
    const match = (l) => (l.kind === "xp" ? "xp experience" : `${prettyName(l.item.id)} ${l.item.id} ${l.item.name ?? ""}`).toLowerCase().includes(q);
    players = players.filter(match);
    bots = bots.filter(match);
  }
  // players' items first, then bots
  const list = [...sorted(players, sort), ...sorted(bots, sort)];
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§lAuction House §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach((l, i) => {
    f.set(PAGE_SLOTS[i], {
      ...slotFor(l, player),
      onClick: (p) => (l.sellerId === p.id ? openMine(p) : confirmBuy(p, l.id, () => openAH(p, page, sort, query))),
    });
  });
  if (!list.length) f.set(22, { icon: getIcon("minecraft:barrier") ?? UNKNOWN_ICON, name: "§7No listings" });

  f.set(45, {
    icon: getIcon("minecraft:chest"),
    name: "§a§lMy Listings",
    lore: [`${lists().players.filter((l) => l.sellerId === player.id).length}/${cfg().maxListings} listed`, "§7Cancel listings and", "§7collect expired items", "", "§eClick to open"],
    onClick: (p) => openMine(p),
  });
  f.set(46, {
    icon: getIcon("minecraft:hopper"),
    name: `§e§lSort: §f${SORTS[sort]}`,
    lore: [...SORTS.map((s, i) => (i === sort ? "§a» " : "§7  ") + s), "", "§eClick to change"],
    onClick: (p) => openAH(p, 0, (sort + 1) % SORTS.length, query),
  });
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => openAH(p, page - 1, sort, query) });
  f.set(48, {
    icon: getIcon("minecraft:spyglass"),
    name: query ? `§e§lSearch: §f${query}` : "§e§lSearch",
    lore: [query ? "§eClick to change / clear" : "§eClick to search"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Search").textField("Item name (empty = everything)", "diamond", { defaultValue: query }));
      openAH(p, 0, sort, res && !res.canceled ? String(res.formValues[0]).trim() : query);
    },
  });
  f.set(49, {
    icon: getIcon("minecraft:emerald"),
    name: "§a§lSell an Item",
    lore: ["§fClick any item in your", "§finventory below to sell it,", "§for type §e/ah sell <price>", "§fwhile holding it."],
  });
  if (page < pages - 1) f.set(50, { icon: ICON.next, name: "§eNext Page", onClick: (p) => openAH(p, page + 1, sort, query) });
  f.set(51, { icon: getIcon("minecraft:clock"), name: "§bRefresh", onClick: (p) => openAH(p, page, sort, query) });
  f.set(52, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });

  f.inventory(
    (it) => {
      const why = canList(it);
      if (why) return { lore: ["§c" + why] };
      const b = shopBuy(it.typeId);
      return { lore: [b ? `§7Shop price: ${fmt(b * it.amount)}` : "", "§eClick to sell on the AH"].filter(Boolean) };
    },
    (p, slot) => sellFromSlot(p, slot, () => openAH(p, page, sort, query))
  );
  f.bottomBar().show(player);
}

function confirmBuy(player, id, goBack) {
  const l = [...lists().players, ...lists().bots].find((x) => x.id === id);
  if (!l || l.end <= Date.now()) {
    fail(player, "That listing is gone.");
    return goBack(player);
  }
  const f = new ChestForm("§8§lConfirm Purchase");
  f.set(13, slotFor(l, player, [`§7Your balance: ${fmt(getMoney(player))}`]));
  f.set(29, {
    icon: "textures/smp/pane_lime",
    name: "§a§lBUY",
    lore: [`Pay ${fmt(l.price)}`],
    onClick: (p) => {
      buyListing(p, id);
      goBack(p);
    },
  });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lCANCEL", onClick: goBack });
  f.border().show(player);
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
async function askPrice(player, title, suggestion) {
  const res = await showForced(player, new ModalFormData().title(title)
    .textField(`Price${suggestion ? ` (shop price: $${suggestion})` : ""}`, "price", { defaultValue: suggestion ? String(suggestion) : "" }));
  if (!res || res.canceled) return 0;
  const v = Math.floor(Number(String(res.formValues[0]).replace(/[$,\s]/g, "")));
  if (!(v >= 1) || v > 1e9) {
    fail(player, "Enter a price between 1 and 1,000,000,000.");
    return 0;
  }
  return v;
}

function canAddListing(player) {
  const mine = lists().players.filter((l) => l.sellerId === player.id).length;
  if (mine >= cfg().maxListings) {
    fail(player, `You can have up to ${cfg().maxListings} lists().`);
    return false;
  }
  return true;
}

function addListing(player, data) {
  const now = Date.now();
  const l = { ...data, id: newId(), seller: player.name, sellerId: player.id, bot: false, t: now, end: now + cfg().hours * 3600000 };
  lists().players.push(l);
  saveListings();
  ok(player, `Listed §e${describeShort(l)}§r for ${fmt(l.price)}`);
  log("AH", player.name, `listed ${describeShort(l)} for $${l.price}`);
  for (const p of world.getAllPlayers()) if (p.id !== player.id) p.sendMessage(`§6[AH] §e${player.name}§r is selling §e${describeShort(l)}§r for ${fmt(l.price)} §7(/ah)`);
}

async function sellFromSlot(player, slot, goBack) {
  const c = getContainer(player);
  const it = c?.getItem(slot);
  const why = canList(it);
  if (why) {
    fail(player, why);
    return goBack(player);
  }
  if (!canAddListing(player)) return goBack(player);
  const b = shopBuy(it.typeId);
  const price = await askPrice(player, `Sell ${it.amount}x ${itemName(it).replace(/§./g, "")}`, b ? b * it.amount : 0);
  if (!price) return goBack(player);
  const now = c.getItem(slot);
  if (!now || now.typeId !== it.typeId || now.amount !== it.amount) {
    fail(player, "The item moved — try again.");
    return goBack(player);
  }
  c.setItem(slot, undefined);
  addListing(player, { kind: "item", item: serialize(now), price });
  goBack(player);
}

/** /ah sell <price> — sells the item in hand */
export function sellHand(player, price) {
  const c = getContainer(player);
  const slot = player.selectedSlotIndex;
  const it = c?.getItem(slot);
  const why = canList(it);
  if (why) return fail(player, why);
  if (!(price >= 1)) return fail(player, "Usage: /ah sell <price>");
  if (!canAddListing(player)) return;
  c.setItem(slot, undefined);
  addListing(player, { kind: "item", item: serialize(it), price: Math.floor(price) });
}

/** called from a farm / spawner: list stored XP */
export async function sellXp(player, maxXp, takeXp) {
  if (maxXp <= 0) return fail(player, "No XP to sell.");
  if (!canAddListing(player)) return;
  const res = await showForced(player, new ModalFormData().title("Sell XP on the AH")
    .slider("XP to sell", 1, maxXp, { valueStep: 1, defaultValue: maxXp })
    .textField("Price (bots pay about $1 per XP)", "price", { defaultValue: String(maxXp) }));
  if (!res || res.canceled) return;
  const xp = Math.floor(Number(res.formValues[0]));
  const price = Math.floor(Number(String(res.formValues[1]).replace(/[$,\s]/g, "")));
  if (!(price >= 1)) return fail(player, "Enter a valid price.");
  if (!takeXp(xp)) return fail(player, "That XP is no longer there.");
  addListing(player, { kind: "xp", xp, price });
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
      icon: d.xp ? "textures/items/experience_bottle" : getIcon(d.id) ?? UNKNOWN_ICON,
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
