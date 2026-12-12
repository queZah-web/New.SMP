import { crownKeys, crownCfg } from "./crowns.js";
import { RANKS } from "./playerranks.js";
import { openHeartShop, nextPrice } from "./lifesteal.js";
import { oneMaceOn, openMaceTrade, nethLocked, isNethArmor, lockText } from "./special.js";
import { moneyFx } from "./notify.js";
import { ItemStack } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, GLASS_DARK, INNER_SLOTS, PAGE_SLOTS, showForced, setPriceInfo, rowCols } from "./chestui.js";
import { CATALOG } from "./catalog.js";
import { CATALOG_EXTRA } from "./catalog_extra.js";
import { openPotions, setPotionDiscount, EFFECTS as POTION_EFFECTS } from "./potions.js";
import { ITEM_ORDER } from "./shoporder.js";
import { recordSale } from "./valuables.js";
import { LAYOUT, PVP_ITEMS, GROUPS, SHOP_SLOTS, SHOP_HEARTS, SHOP_POTIONS, SHOP_KITS, SHOP_FREE, bucket, rankIn } from "./shoplayout.js";
import { openKits } from "./armorkits.js";
import { OVERRIDES, DISABLED } from "./prices.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { openAutoSell } from "./autosell.js";
import { getPriceEdits, getSettings } from "./settings.js";
import { log } from "./logs.js";
import { isBundle } from "./bundles.js";
import { generatorDefs } from "./generators.js";
import { crownPerks } from "./crowns.js";
import { rankPerks, bestRank, was, wasSell } from "./playerranks.js";
import { openEnchantShop, openShopEnchant, isEnchantableId, enchList, ecfg, enchPrice } from "./enchants.js";
import { addMoney, addSaleMoney, balanceItem, getMoney, takeMoney } from "./economy.js";
import { ICON, countItem, fail, fmt, fmtSell, giveItem, isValidItem, ok, prettyName, removeItem, spaceFor, getContainer, isPlainItem, ownLore } from "./utils.js";

// ======================= data (validated once) =======================
// CATALOG is generated from vanilla recipes (tools/gen_catalog.py); OVERRIDES lets admins change prices.
let cache;
/** Call after prices are edited in game. */
// similar items together (stone, slab, stairs, wall...): ITEM_ORDER first; an item that
// isn't listed stays right after the item it followed before
const RANK = new Map(ITEM_ORDER.map((id, i) => [id, i]));
function sortedItems(items) {
  let last = -1;
  return items
    .map((it, i) => {
      const r = RANK.get(it[0].replace("minecraft:", ""));
      if (r !== undefined) last = r;
      return { it, k: r ?? (last < 0 ? 1e6 + i : last + 0.001 * (i + 1)) };
    })
    .sort((a, b) => a.k - b.k)
    .map((x) => x.it);
}

// ore block -> [drop, most drops with Fortune III, fewest drops]
const ORE_DROPS = {
  "minecraft:diamond_ore": ["minecraft:diamond", 4, 1], "minecraft:deepslate_diamond_ore": ["minecraft:diamond", 4, 1],
  "minecraft:emerald_ore": ["minecraft:emerald", 4, 1], "minecraft:deepslate_emerald_ore": ["minecraft:emerald", 4, 1],
  "minecraft:coal_ore": ["minecraft:coal", 4, 1], "minecraft:deepslate_coal_ore": ["minecraft:coal", 4, 1],
  "minecraft:iron_ore": ["minecraft:raw_iron", 4, 1], "minecraft:deepslate_iron_ore": ["minecraft:raw_iron", 4, 1],
  "minecraft:gold_ore": ["minecraft:raw_gold", 4, 1], "minecraft:deepslate_gold_ore": ["minecraft:raw_gold", 4, 1],
  "minecraft:copper_ore": ["minecraft:raw_copper", 20, 2], "minecraft:deepslate_copper_ore": ["minecraft:raw_copper", 20, 2],
  "minecraft:lapis_ore": ["minecraft:lapis_lazuli", 36, 4], "minecraft:deepslate_lapis_ore": ["minecraft:lapis_lazuli", 36, 4],
  "minecraft:redstone_ore": ["minecraft:redstone", 8, 4], "minecraft:deepslate_redstone_ore": ["minecraft:redstone", 8, 4],
  "minecraft:nether_gold_ore": ["minecraft:gold_nugget", 24, 2], "minecraft:quartz_ore": ["minecraft:quartz", 4, 1],
  "minecraft:gilded_blackstone": ["minecraft:gold_nugget", 5, 2], "minecraft:amethyst_cluster": ["minecraft:amethyst_shard", 16, 4],
  "minecraft:glowstone": ["minecraft:glowstone_dust", 4, 2],
};

/** "minecraft:cut_copper" -> "minecraft:waxed_cut_copper" (copper_block -> waxed_copper) */
function waxedId(id) {
  const n = id.replace("minecraft:", "");
  if (!/copper/.test(n) || /waxed|raw_|ingot|nugget|_ore|torch|sword|pickaxe|_axe|shovel|hoe|spear|helmet|chestplate|leggings|boots|armor|egg/.test(n)) return undefined;
  return "minecraft:waxed_" + (n === "copper_block" ? "copper" : n);
}
export function invalidateShop() {
  cache = undefined;
}
function data() {
  if (cache) return cache;
  const byId = new Map();
  const edits = getPriceEdits();
  const disabled = new Set([...DISABLED, ...edits.disabled]);
  const order = (id, i) => (edits.order[id] !== undefined ? edits.order[id] - 0.5 : i);
  const cats = CATALOG.map((c) => {
    const all = [];
    sortedItems([...c.items, ...(CATALOG_EXTRA[c.id] ?? [])]).forEach(([id, buyRaw, sellRaw, margin], index) => {
      if (!isValidItem(id) || isBundle(id)) return; // missing in this game version / bundles are banned
      const o = edits.prices[id] ?? OVERRIDES[id];
      const buy = Math.max(1, Math.floor(o ? o[0] : buyRaw));
      let sell = Math.max(0, Math.floor(o ? o[1] : sellRaw));
      let max = 64;
      try {
        max = new ItemStack(id, 1).maxAmount;
      } catch {
        return;
      }
      if (sell >= buy) sell = Math.floor(buy / 2); // never sell for more than the buy price
      const item = {
        id, icon: getIcon(id) ?? UNKNOWN_ICON, buy, sell, max, name: prettyName(id), pos: order(id, index),
        defBuy: buyRaw, defSell: sellRaw, edited: !!edits.prices[id], disabled: disabled.has(id),
        limit: edits.limits[id], margin: margin ?? 10, // v3.19: edited prices keep the rank / crown sell bonus (it was 1 = no bonus)
      };
      all.push(item);
      if (!byId.has(id)) byId.set(id, item);
    });
    // v3.17: waxed copper (same prices as the normal copper: wax gives no profit)
    for (const it of [...all]) {
      const w = waxedId(it.id);
      if (!w || byId.has(w) || all.some((x) => x.id === w) || !isValidItem(w)) continue;
      const wi = { ...it, id: w, icon: getIcon(w) ?? it.icon, name: prettyName(w), pos: it.pos + 0.5, edited: !!edits.prices[w], disabled: disabled.has(w), limit: edits.limits[w] };
      const o = edits.prices[w];
      if (o) (wi.buy = Math.max(1, Math.floor(o[0]))), (wi.sell = Math.min(Math.max(0, Math.floor(o[1])), wi.buy - 1));
      all.push(wi);
      byId.set(w, wi);
    }
    return { ...c, icon: getIcon(c.icon) ?? UNKNOWN_ICON, all };
  });
  // ore blocks (silk touch): with Fortune III one block gives up to `max` of its drop, so
  // it costs at least that many drops (+10%) and sells like the fewest drops — buying ore
  // to mine it with fortune never makes money (admin price edits still win)
  for (const [ore, [drop, max, min]] of Object.entries(ORE_DROPS)) {
    const it = byId.get(ore), d = byId.get(drop);
    if (!it || !d || edits.prices[ore]) continue;
    it.buy = Math.max(it.buy, Math.ceil(d.buy * max * 1.1));
    it.sell = Math.min(it.sell, d.sell * min);
  }

  // the shop's own categories (shoplayout.js): items move from the price-list groups
  const pool = new Map();
  for (const d of LAYOUT) if (!d.special) pool.set(d.id, { id: d.id, group: d.group, name: d.name, icon: getIcon(d.icon) ?? UNKNOWN_ICON, all: [] });
  cats.forEach((c, ci) => {
    for (const it of c.all) {
      const to = pool.get(bucket(c.id, it.id)) ?? pool.get(c.id);
      if (!to) continue;
      it.pos = ci * 100000 + it.pos; // keeps the order of the price list (and the admin's order)
      to.all.push(it);
    }
  });
  // nicer order in a few categories (weapons, concrete, dirt & sand)
  for (const [cid, c] of pool) {
    const r = (it) => rankIn(cid, it.id);
    if (c.all.length && r(c.all[0]) !== undefined) c.all.forEach((it) => (it.pos = r(it) * 1e9 + it.pos));
  }
  // PVP: a "best of" list (the same items also stay in their own category)
  const pvp = pool.get("pvp");
  if (pvp) PVP_ITEMS.forEach((id, i) => {
    const it = byId.get(id);
    if (it && !pvp.all.includes(it)) pvp.all.push({ ...it, pos: i });
  });
  cats.length = 0;

  // Spawners + Farms (custom blocks, see generators.js). v3.28: they can't be sold, only bought.
  const gen = { spawner: [], farm: [] };
  generatorDefs().forEach((d, index) => {
    if (!isValidItem(d.id)) return;
    const o = edits.prices[d.id];
    const item = {
      id: d.id, icon: d.icon, buy: o ? o[0] : d.price, sell: 0, max: 64, name: d.name, pos: order(d.id, index),
      defBuy: d.price, defSell: 0, edited: !!o, disabled: disabled.has(d.id) || !d.enabled, gen: d, limit: edits.limits[d.id],
    };
    gen[d.kind].push(item);
    byId.set(d.id, item);
  });
  const extra = {
    spawners: { id: "spawners", group: "more", name: "§5Spawners", icon: "textures/smp/spawners/zombie", all: gen.spawner },
    farms: { id: "farms", group: "more", name: "§2Farms", icon: "textures/smp/farms/cobblestone", all: gen.farm },
    // Enchantments: their own page (see enchants.js)
    enchants: { id: "enchants", group: "gear", name: "§dEnchantments", icon: getIcon("minecraft:enchanted_book"), all: [], special: "enchants" },
  };
  for (const d of LAYOUT) cats.push(d.special ? extra[d.id] : pool.get(d.id));

  // admin layout: category names / positions / hidden, item positions
  cats.forEach((c, i) => {
    const e = edits.cats[c.id] ?? {};
    c.defName = c.name;
    if (e.name) c.name = e.name;
    c.pos = e.pos ?? i;
    c.hidden = !!e.hidden;
    c.all.sort((a, b) => a.pos - b.pos);
    c.items = c.all.filter((it) => !it.disabled);
  });
  cats.sort((a, b) => a.pos - b.pos);
  return (cache = { cats, byId });
}

// ======================= crown + rank perks =======================
/** buy discount / sell bonus in %: the server rank and the worn crown together
 *  (discounts multiply: -70% and -10% = -73%, never free; sell bonuses add up) */
setPotionDiscount((p) => perksOf(p).buy);
export function perksOf(player) {
  const c = crownPerks(player), r = rankPerks(player);
  const buy = Math.min(90, 100 - (100 - c.buy) * (100 - r.buy) / 100);
  return { buy, sell: c.sell + r.sell, crown: c, rank: r };
}
/** price per item for this player, after the rank / crown discount.
 *  v3.17: never below what the best seller can get for it (+1), so a friend with a
 *  big discount can't buy for a sell-for-profit — the SELL prices stay as shown */
export function buyPriceFor(player, item) {
  const d = perksOf(player).buy;
  if (!(d > 0)) return item.buy;
  const disc = Math.max(1, Math.ceil(item.buy * (1 - d / 100)));
  return Math.min(item.buy, Math.max(disc, Math.floor(sellCeiling(item)) + 1));
}
/** the biggest discount anybody can have (best rank + best crown) — in % */
export function maxDiscount() {
  let crown = 0;
  try {
    for (const k of crownKeys()) {
      const c = crownCfg(k);
      if (c?.on) crown = Math.max(crown, Math.max(0, Math.min(30, c.buy ?? 0)));
    }
  } catch {}
  const rank = Math.max(0, ...RANKS.map((r) => r.pct));
  return Math.min(90, 100 - ((100 - crown) * (100 - rank)) / 100);
}
/** the biggest sell bonus anybody can have (best rank + best crown) — in % */
function maxSellBonus() {
  let crown = 0;
  try {
    for (const k of crownKeys()) {
      const c = crownCfg(k);
      if (c?.on) crown = Math.max(crown, Math.max(0, Math.min(50, c.sell ?? 0)));
    }
  } catch {}
  return Math.max(0, ...RANKS.map((r) => r.pct)) + crown;
}
let maxBonusCache = { at: 0, v: 0 };
const maxBonus = () => {
  if (Date.now() - maxBonusCache.at > 10000) maxBonusCache = { at: Date.now(), v: maxSellBonus() };
  return maxBonusCache.v;
};
/** the most ANY player can sell one of this item for (best rank + best crown) */
export const sellCeiling = (item) => (item?.sell > 0 ? Math.round(item.sell * (1 + maxBonus() / 100) * 100) / 100 : 0);
/** sell price per item for this player: the shown price + the rank / crown bonus */
export function sellPriceFor(player, item) {
  if (!(item?.sell > 0)) return 0;
  if (item.isHeart) return item.sell; // hearts: always the same price
  const { sell: b } = perksOf(player);
  if (!b) return item.sell;
  // never past the item's recipe margin (with this player's real buy price), so even
  // with perks no recipe / villager trade can make money
  const pay = buyPriceFor(player, item);
  const m = Math.max(1, Math.min(1 + b / 100, (item.margin ?? 10) * (pay / item.buy)));
  // v3.18: with cents (no rounding down: a $1 item +20% = $1.20, 64 of them = $76)
  const s = Math.round(item.sell * m * 100) / 100;
  return Math.max(item.sell, Math.min(s, pay - 0.01));
}
function perkLore(player) {
  const out = [];
  const r = bestRank(player);
  if (r) out.push(`${r.glyph} ${r.text}§r§7: §a-${r.pct}% buy, +${r.pct}% sell`);
  const p = crownPerks(player);
  if (p.sell || p.buy) out.push(`§6👑 ${p.name}§r§6: ${p.buy ? `-${p.buy}% buy` : ""}${p.buy && p.sell ? ", " : ""}${p.sell ? `+${p.sell}% sell` : ""}`);
  return out;
}

// ======================= purchase limits =======================
const PERIOD_MS = { hour: 3600000, day: 86400000, week: 604800000 };
const PERIOD_NAME = { hour: "hour", day: "day", week: "week" };
function limitState(player, item) {
  const lim = item.limit;
  if (!lim || !(lim.n > 0)) return undefined;
  const ms = PERIOD_MS[lim.p] ?? PERIOD_MS.day;
  const window = Math.floor(Date.now() / ms);
  let data = {};
  try {
    data = JSON.parse(player.getDynamicProperty("smp:buylimits") ?? "{}");
  } catch {}
  const rec = data[item.id];
  const used = rec && rec[0] === window ? rec[1] : 0;
  const resetIn = (window + 1) * ms - Date.now();
  return { n: lim.n, p: lim.p, used, left: Math.max(0, lim.n - used), window, data, resetIn };
}
function addLimitUse(player, item, n) {
  const st = limitState(player, item);
  if (!st) return;
  st.data[item.id] = [st.window, st.used + n];
  player.setDynamicProperty("smp:buylimits", JSON.stringify(st.data));
}
// v3.40: for the armor kits (armorkits.js)
export const kitLimitLeft = (player, item) => limitState(player, item)?.left ?? Infinity;
export const kitLimitUse = (player, item, n) => addLimitUse(player, item, n);
function limitLore(player, item) {
  const st = limitState(player, item);
  if (!st) return [];
  const mins = Math.ceil(st.resetIn / 60000);
  const reset = mins >= 120 ? `${Math.ceil(mins / 60)}h` : `${mins}m`;
  return [`§dLimit: §f${st.n} per ${PERIOD_NAME[st.p] ?? st.p} §7(${st.left} left, resets in ${reset})`];
}

/** shop item (undefined if hidden by an admin) */
// the Lifesteal Heart (lifesteal.js): sold in /sell at a fixed price (no perks), bought on its own page
const heartDef = () => ({ id: "smp:heart", name: "§c§l❤ Heart", icon: "textures/items/smp_heart", buy: nextHeartPrice(), sell: getSettings().lsSell ?? 100000, max: 16, margin: 1, isHeart: true });
function nextHeartPrice() {
  return getSettings().lsPrice ?? 500000;
}
export const shopItem = (id) => {
  if (id === "smp:heart") return heartDef();
  const it = data().byId.get(id);
  return it && !it.disabled ? it : undefined;
};
/** any catalog item, including hidden ones (for the admin editor) */
export const catalogItem = (id) => data().byId.get(id);
export const shopCategories = () => data().cats;

const backTo = (fn) => ({ icon: ICON.back, name: "§eBack", onClick: fn });
const closeBtn = () => ({ icon: ICON.close, name: "§cClose", close: true });
const isPlainStack = (it) => isPlainItem(it);

// Inventory tooltips + click used on every shop screen: click an item → its trade page
// price lines for the item info of inventory items in every menu
// ======================= tools / armor with enchantments, stars, damage =======================
// They can be sold one by one in /sell (or /sell hand, after a "sure?"), never by "sell all" /
// auto sell / chest sell (nobody loses their best sword by mistake). Worth: the item's normal
// sell price + 10% of what its enchantments cost in the enchant shop + 25% of what its stars
// cost, times the durability left (at least 10%). Always far below what it cost to make.
const STAR = "§6Speed ";
export const GEAR_ENCH_PCT = 10, GEAR_STAR_PCT = 25;
/** worth of one tool / armor / book at full durability (0 = can't be sold) */
export function gearValue(player, it) {
  if (!it || it.maxAmount !== 1) return 0;
  if (ownLore(it).some((l) => !l.startsWith(STAR))) return 0; // special items (kits, crowns, events...)
  try {
    if (it.getComponent("minecraft:inventory")?.container) return 0; // shulkers / bundles
  } catch {}
  const def = shopItem(it.typeId);
  const book = it.typeId === "minecraft:enchanted_book";
  if (!book && (!def || !(def.sell > 0) || def.isHeart || def.gen)) return 0;
  let v = def && def.sell > 0 ? (player ? sellPriceFor(player, def) : def.sell) : 0;
  let stars = 0;
  try {
    for (const e of it.getComponent("minecraft:enchantable")?.getEnchantments() ?? []) {
      const id = e.type.id.replace("minecraft:", "");
      let lv = e.level;
      if (id === "efficiency" && lv > 5) {
        stars = Math.min(5, lv - 5);
        lv = 5;
      }
      const p = enchPrice(id, lv);
      if (Number.isFinite(p)) v += Math.floor((p * GEAR_ENCH_PCT) / 100);
    }
  } catch {}
  const up = getSettings().upPrices ?? [25000, 50000, 90000, 150000, 250000];
  for (let i = 0; i < stars; i++) v += Math.floor(((up[i] ?? 0) * GEAR_STAR_PCT) / 100);
  return Math.max(0, Math.floor(v));
}
/** what it sells for right now (with its damage) */
export function gearSellNow(player, it) {
  const v = gearValue(player, it);
  if (!v) return 0;
  let f = 1;
  try {
    const d = it.getComponent("minecraft:durability");
    if (d?.maxDurability) f = Math.max(0.1, 1 - d.damage / d.maxDurability);
  } catch {}
  return Math.max(1, Math.floor(v * f));
}
const gearLore = (player, it) => {
  const now = gearSellNow(player, it), full = gearValue(player, it);
  return [`§c§lSell §r${fmtSell(now)}`, ...(now < full ? [`§7Full durability: ${fmtSell(full)}`] : []), "§8Sold one by one in /sell"];
};
setPriceInfo((player, it) => {
  const def = shopItem(it.typeId);
  if (!isPlainStack(it) || it.typeId === "minecraft:enchanted_book") {
    return gearValue(player, it) ? gearLore(player, it) : ["§8This item can't be sold"];
  }
  if (!def || def.sell <= 0) return ["§8Can't be sold in the shop"];
  const each = sellPriceFor(player, def);
  return it.amount > 1 ? [`§c§lSell §r${fmtSell(each)} §7each`, `§7These ${it.amount}: ${fmtSell(each * it.amount)}`] : [`§c§lSell §r${fmtSell(each)}`];
});

function shopInventory(form) {
  return form.inventory(
    (it) => {
      const def = shopItem(it.typeId);
      if (!def) return {};
      return { lore: [`§a§lBuy §r${fmt(def.buy)} §7each`, "§eClick to trade"] };
    },
    (p, _slot, it) => {
      const def = shopItem(it.typeId);
      if (def) openTrade(p, def, () => openShop(p));
      else openShop(p);
    }
  );
}

// ============================== /shop ==============================
//  Row 0:   [RESOURCES]      [balance]      [ITEMS]
//  Rows 1-4: resource categories (3 x 4) | divider | item categories (3 x 4)
//  Row 5:   [Auto Sell] [Sell Items] [Sell Everything] ░ [Search] ░ [Auction House] ░ [Close]   (gray glass around)
// the auction house is opened through a link (auction.js imports shop.js)
let openAHLink;
export const setShopAHLink = (fn) => (openAHLink = fn);

export function openShop(player) {
  const f = new ChestForm("§8§lSMP Shop");
  const { cats } = data();
  const shown = (c) => (c.special ? ecfg().enchOn : c.items.length) && !c.hidden;
  f.set(4, balanceItem(player));
  // the Lifesteal hearts: in the middle of the last row
  f.set(SHOP_HEARTS, {
    icon: "textures/items/smp_heart",
    name: "§c§l❤ Hearts",
    lore: ["§7Lifesteal hearts: more max", "§7health for good", "", `§7Next heart: ${fmt(nextPrice(player))}`, "", "§eClick to open"],
    onClick: (p) => openHeartShop(p, openShop),
  });
  // v3.31: potions (potions.js) in the middle of the nature row
  f.set(SHOP_POTIONS, {
    icon: "textures/smp/potions/pot_d_strength",
    name: "§d§l🧪 Potions",
    lore: [`${POTION_EFFECTS.length} potions: Drinkable,`, "Splash and Lingering", "Levels I, II...", "", "§eClick to browse"],
    onClick: (p) => openPotions(p, openShop),
  });
  // v3.40: maxed diamond / netherite kits + colored leather armor (armorkits.js)
  f.set(SHOP_KITS, {
    icon: getIcon("minecraft:netherite_chestplate"),
    name: "§b§l🛡 Armor Kits",
    lore: ["§7Maxed §bDiamond§7 & §8Netherite§7 kits", "§7or pieces, and §dcolored", "§darmor§7 in any color", "", "§eClick to browse"],
    onClick: (p) => openKits(p, openShop),
  });
  // every category has its own place (shoplayout.js): PVP in the middle, the rest around it
  const btn = (cat) => ({
    icon: cat.icon,
    name: cat.id === "pvp" ? "§c§l⚔ PVP ⚔" : cat.name,
    lore: [cat.special ? `${enchList().size} enchantments` : `${cat.items.length} items`, "", "§eClick to browse"],
    onClick: (p) => (cat.special ? openEnchantShop(p, "armor", openShop) : openCategory(p, cat, 0)),
  });
  const extra = [];
  for (const cat of cats.filter(shown)) {
    const slot = SHOP_SLOTS[cat.id];
    if (slot === undefined) extra.push(cat);
    else f.set(slot, btn(cat));
  }
  // a category without a place (never by default) goes in a free slot
  extra.slice(0, SHOP_FREE.length).forEach((cat, i) => f.set(SHOP_FREE[i], btn(cat)));

  f.set(45, {
    icon: getIcon("minecraft:hopper"),
    name: "§d§lAuto Sell",
    lore: ["Choose items that are sold", "automatically when you", "pick them up", "", "§eClick to open"],
    onClick: (p) => openAutoSell(p),
  });
  f.set(46, {
    icon: getIcon("minecraft:gold_ingot"),
    name: "§6§lSell Items",
    lore: ["Open the sell menu", "", "§eClick to open"],
    onClick: (p) => openSell(p),
  });
  f.set(47, {
    icon: getIcon("minecraft:emerald"),
    name: "§a§lSell Everything",
    lore: [`Sell all for ${fmtSell(sellTotal(player))}`, "", "§eClick to sell"],
    onClick: (p) => {
      sellAll(p);
      openShop(p);
    },
  });
  f.set(51, {
    icon: getIcon("minecraft:bell"),
    name: "§6§lAuction House",
    lore: ["Buy and sell with players", "", "§eClick to open"],
    onClick: (p) => openAHLink?.(p),
  });
  f.set(49, {
    icon: getIcon("minecraft:spyglass") ?? getIcon("minecraft:compass"),
    name: "§e§lSearch",
    lore: ["Find any item by name", "", "§eClick to search"],
    onClick: (p) => searchShop(p),
  });
  f.set(53, closeBtn());
  f.fillGlass();
  shopInventory(f).show(player);
}

async function searchShop(player) {
  const form = new ModalFormData().title("Search the shop").textField("Item name (English):", "e.g. diamond, oak, wool");
  const res = await showForced(player, form);
  if (!res || res.canceled) return openShop(player);
  const q = String(res.formValues?.[0] ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return openShop(player);
  const words = q.split(" ");
  const found = [...data().byId.values()].filter((it) => !it.disabled).filter((it) => {
    const name = it.name.toLowerCase() + " " + it.id;
    return words.every((w) => name.includes(w));
  });
  openCategory(player, { name: `§eSearch: ${q}`, icon: getIcon("minecraft:spyglass"), items: found }, 0);
}

function openCategory(player, cat, page) {
  const per = PAGE_SLOTS.length;
  const pages = Math.max(1, Math.ceil(cat.items.length / per));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§l${cat.name.replace(/§./g, "")} §r§8(${page + 1}/${pages})`);
  if (!cat.items.length) f.set(22, { icon: ICON.close, name: "§cNo items found" });
  cat.items.slice(page * per, page * per + per).forEach((item, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: item.icon,
      name: item.name,
      lore: item.gen ? [
        `Buy: ${was(item.buy, buyPriceFor(player, item))}`,
        item.gen.kind === "farm" ? "§7Makes:" : "§7Drops:",
        ...item.gen.loot.map(([id, lo, hi, ch]) => `§f ${prettyName(id)} §8${lo === hi ? lo : lo + "-" + hi}${ch < 1 ? ` (${Math.round(ch * 1000) / 10}%)` : ""}`),
        ...(item.gen.xp > 0 ? [`§f ${item.gen.xp} XP §7per cycle`] : []),
        ...(item.gen.fuel ? ["§aBone meal makes it faster"] : []),
        item.gen.kind === "farm" ? "§7Stores everything inside." : "§7No mobs spawn — loot is stored inside.",
        "§7Upgrade it for more speed.",
        ...limitLore(player, item),
        "",
        "§eClick to buy",
      ] : [
        `§a§lBuy §r${was(item.buy, buyPriceFor(player, item))} §7each`,
        item.sell > 0 ? `§c§lSell §r${wasSell(item.sell, sellPriceFor(player, item), fmtSell)} §7each` : "§8Cannot be sold",
        ...limitLore(player, item),
        "",
        "§eClick to buy / sell",
      ],
      onClick: (p) => openTrade(p, item, () => openCategory(p, cat, page)),
    });
  });

  f.set(45, backTo(openShop));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", lore: [`Page ${page} of ${pages}`], onClick: (p) => openCategory(p, cat, page - 1) });
  f.set(49, balanceItem(player));
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", lore: [`Page ${page + 2} of ${pages}`], onClick: (p) => openCategory(p, cat, page + 1) });
  f.set(53, closeBtn());
  shopInventory(f).bottomBar().show(player);
}

function buyAmounts(max) {
  if (max <= 1) return [1];
  if (max <= 16) return [1, 4, 8, 16];
  return [1, 8, 16, 32, 64];
}

//  Row 1:  item info
//  Row 2:  [BUY]  x1 x8 x16 x32 x64
//  Row 3:  [SELL] x1 x8 x16 x32 [ALL]
function openTrade(player, item, goBack) {
  // special rules (special.js): the One Mace has its own page, netherite armor can be locked
  if (item.id === "minecraft:mace" && oneMaceOn()) return openMaceTrade(player, goBack);
  if (nethLocked() && isNethArmor(item.id)) {
    fail(player, `Netherite armor is locked for §e${lockText()}§r more.`);
    return goBack?.(player);
  }
  const bal = getMoney(player);
  const have = countItem(player, item.id);
  const f = new ChestForm(`§8§l${item.name}`);
  const reopen = (p) => openTrade(p, item, goBack);

  f.set(4, balanceItem(player));
  f.set(13, {
    icon: item.icon,
    name: `§f§l${item.name}`,
    lore: [`§a§lBuy §r${was(item.buy, buyPriceFor(player, item))} §7each`, item.sell > 0 ? `§c§lSell §r${wasSell(item.sell, sellPriceFor(player, item), fmtSell)} §7each` : "§8Cannot be sold", `You have: §f${have}`, ...limitLore(player, item), ...perkLore(player)],
  });

  f.set(19, { icon: "textures/smp/pane_lime", name: "§a§lBUY", lore: ["Pick an amount →"] });
  buyAmounts(item.max).forEach((n, i) => {
    const cost = buyPriceFor(player, item) * n;
    f.set(20 + i, {
      icon: item.icon,
      amount: n,
      name: `§aBuy x${n}`,
      lore: [`Cost: ${was(item.buy * n, cost)}`, bal >= cost ? "§eClick to buy" : "§cNot enough money"],
      onClick: (p) => {
        buy(p, item, n);
        reopen(p);
      },
    });
  });

  f.set(25, {
    icon: "textures/items/name_tag",
    name: "§a§lBuy Custom Amount",
    lore: ["Choose exactly how many", "you want to buy", "", "§eClick to choose"],
    onClick: async (p) => {
      const max = Math.min(Math.floor(getMoney(p) / item.buy), spaceFor(p, item.id), 2304);
      if (max < 1) fail(p, getMoney(p) < item.buy ? "You can't afford any." : "Your inventory is full!");
      else {
        const n = await askAmount(p, `Buy ${item.name}`, max, `Price: $${item.buy} each\nYou can buy up to ${max}`);
        if (n) buy(p, item, n);
      }
      reopen(p);
    },
  });

  if (item.sell > 0) {
    f.set(28, { icon: "textures/smp/pane_orange", name: "§6§lSELL", lore: ["Pick an amount →"] });
    const amounts = item.max <= 1 ? [1] : [1, 8, 16, 32];
    amounts.forEach((n, i) => {
      f.set(29 + i, {
        icon: item.icon,
        amount: n,
        name: `§6Sell x${n}`,
        lore: [`Earn: ${wasSell(item.sell * n, sellPriceFor(player, item) * n, fmtSell)}`, have >= n ? "§eClick to sell" : "§cYou don't have enough"],
        onClick: (p) => {
          sell(p, item, n);
          reopen(p);
        },
      });
    });
    f.set(33, {
      icon: "textures/items/name_tag",
      name: "§6§lSell Custom Amount",
      lore: ["Choose exactly how many", "you want to sell", "", have > 0 ? "§eClick to choose" : "§cYou have none"],
      onClick: async (p) => {
        const max = countItem(p, item.id);
        if (max < 1) fail(p, `You don't have any ${item.name}.`);
        else {
          const n = await askAmount(p, `Sell ${item.name}`, max, `Price: $${item.sell} each\nYou have ${max}`);
          if (n) sell(p, item, n);
        }
        reopen(p);
      },
    });
    f.set(34, {
      icon: "textures/items/gold_ingot",
      name: "§6§lSell All",
      lore: [`${have}x → ${fmt(sellPriceFor(player, item) * have)}`, have > 0 ? "§eClick to sell all" : "§cYou have none"],
      onClick: (p) => {
        sell(p, item, countItem(p, item.id));
        reopen(p);
      },
    });
  }

  // v3.30: Bad Omen straight from the shop (level I-V, like drinking an Ominous Bottle of that level)
  if (item.id === "minecraft:ominous_bottle") {
    f.set(40, {
      icon: item.icon,
      name: "§c§lGet Bad Omen Now",
      lore: ["Get the §cBad Omen§r effect right now", "(level I to V, 100 minutes)", "Walk into a village to start a raid,", "or into a trial chamber for ominous trials", "", "§eClick to choose the level"],
      onClick: (p) => openBadOmen(p, item, reopen),
    });
  }
  if (!item.gen && ecfg().enchOn && isEnchantableId(item.id)) {
    f.set(40, {
      icon: getIcon("minecraft:enchanted_book"),
      name: "§d§lBuy Enchanted",
      lore: ["Buy it with the enchantments", "you choose (only ones that fit", "this item are shown)", "", "§eClick to choose"],
      onClick: (p) => {
        const lim = limitState(p, item);
        if (lim && lim.left < 1) {
          fail(p, `You reached the limit for §e${item.name}§r (${lim.n} per ${PERIOD_NAME[lim.p] ?? lim.p}).`);
          return reopen(p);
        }
        openShopEnchant(p, item, buyPriceFor(p, item), {}, reopen, (q) => addLimitUse(q, item, 1));
      },
    });
  }
  f.set(45, backTo(goBack));
  f.set(49, balanceItem(player));
  f.set(53, closeBtn());
  shopInventory(f).border().show(player);
}

// v3.30: Bad Omen levels; each level costs one Ominous Bottle more (I = 1 bottle ... V = 5)
const OMEN_TICKS = 120000; // 100 minutes, like the bottle
const ROMAN = ["I", "II", "III", "IV", "V"];
function openBadOmen(player, item, goBack) {
  const f = new ChestForm("§8§lBad Omen");
  const each = buyPriceFor(player, item);
  let cur;
  try {
    cur = player.getEffect("bad_omen");
  } catch {}
  f.set(4, balanceItem(player));
  f.set(13, {
    icon: item.icon,
    name: "§c§lBad Omen",
    lore: ["A raid starts when you walk into a village.", "In a trial chamber, it turns into Trial Omen.", "", cur ? `§7You have: §cBad Omen ${ROMAN[cur.amplifier] ?? cur.amplifier + 1}` : "§7You don't have it now"],
  });
  for (let lv = 1; lv <= 5; lv++) {
    const cost = each * lv;
    f.set(19 + lv, {
      icon: item.icon,
      amount: lv,
      name: `§cBad Omen ${ROMAN[lv - 1]}`,
      lore: [`Cost: ${fmt(cost)}`, "Lasts 100 minutes", getMoney(player) >= cost ? "§eClick to get it" : "§cNot enough money"],
      onClick: (p) => {
        giveOmen(p, item, lv);
        goBack(p);
      },
    });
  }
  f.set(45, backTo(goBack));
  f.set(53, closeBtn());
  shopInventory(f).border().show(player);
}
function giveOmen(player, item, lv) {
  if (item.disabled) return fail(player, "This item is disabled.");
  const lim = limitState(player, item);
  if (lim && lv > lim.left) return fail(player, `You reached the limit for §e${item.name}§r (${lim.n} per ${PERIOD_NAME[lim.p] ?? lim.p}).`);
  const cost = buyPriceFor(player, item) * lv;
  if (getMoney(player) < cost || !takeMoney(player, cost)) return fail(player, `You need ${fmt(cost)}§r for that.`);
  try {
    player.addEffect("bad_omen", OMEN_TICKS, { amplifier: lv - 1, showParticles: true });
  } catch {
    addMoney(player, cost); // could not add it: money back
    return fail(player, "Bad Omen could not be given here.");
  }
  moneyFx(player, cost, true);
  addLimitUse(player, item, lv);
  ok(player, `You now have §cBad Omen ${ROMAN[lv - 1]}§r for 100 minutes (${fmt(cost)}).`);
  log("BUY", player.name, `bought Bad Omen ${lv} for $${cost}`);
}

function buy(player, item, n) {
  if (item.id === "minecraft:mace" && oneMaceOn()) return fail(player, "The mace has its own page in the shop.");
  if (nethLocked() && isNethArmor(item.id)) return fail(player, `Netherite armor is locked for §e${lockText()}§r more.`);
  const lim = limitState(player, item);
  if (lim && n > lim.left) {
    return fail(player, lim.left > 0 ? `You can only buy §e${lim.left}§r more ${item.name} this ${PERIOD_NAME[lim.p] ?? lim.p}.`
      : `You reached the limit for §e${item.name}§r (${lim.n} per ${PERIOD_NAME[lim.p] ?? lim.p}).`);
  }
  const cost = buyPriceFor(player, item) * n;
  if (getMoney(player) < cost) return fail(player, `You need ${fmt(cost)}§r to buy that.`);
  if (spaceFor(player, item.id) < n) return fail(player, "Your inventory is full!");
  if (!takeMoney(player, cost)) return fail(player, "Not enough money.");
  moneyFx(player, cost, true);
  giveItem(player, item.id, n);
  addLimitUse(player, item, n);
  ok(player, `Bought §e${n}x ${item.name}§r for ${fmt(cost)}`);
  log("BUY", player.name, `bought ${n}x ${item.name} for $${cost}`);
}

function sell(player, item, n) {
  if (n <= 0 || item.sell <= 0) return fail(player, "You have nothing to sell.");
  if (countItem(player, item.id) < n) return fail(player, `You don't have ${n}x ${item.name}.`);
  const removed = removeItem(player, item.id, n);
  const total = removed * sellPriceFor(player, item);
  const got = Math.floor(total);
  addSaleMoney(player, total);
  moneyFx(player, got);
  recordSale(player, item.id, removed, got, "shop");
  ok(player, `Sold §e${removed}x ${item.name}§r for ${fmt(got)}`);
  log("SELL", player.name, `sold ${removed}x ${item.name} for $${got}`);
}

// ============================== /sell ==============================
function sellableInventory(player) {
  const out = new Map();
  const c = getContainer(player);
  if (!c) return [];
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    const def = it && shopItem(it.typeId);
    if (!def || def.sell <= 0 || out.has(def.id)) continue;
    const count = countItem(player, def.id);
    if (count > 0) out.set(def.id, { def, count });
  }
  return [...out.values()].sort((a, b) => b.count * b.def.sell - a.count * a.def.sell);
}

function sellTotal(player) {
  return sellableInventory(player).reduce((s, e) => s + e.count * sellPriceFor(player, e.def), 0);
}

// Super easy selling:
//   • click any item in YOUR INVENTORY (bottom)  → sells that stack
//   • click an item in the chest (top)           → sells all of that item
//   • big green button                            → sells everything
export function openSell(player, page = 0) {
  const list = sellableInventory(player);
  const per = PAGE_SLOTS.length;
  const pages = Math.max(1, Math.ceil(list.length / per));
  page = Math.min(Math.max(page, 0), pages - 1);
  const total = list.reduce((s, e) => s + e.count * sellPriceFor(player, e.def), 0);

  const f = new ChestForm(`§8§lSell Items${pages > 1 ? ` §r§8(${page + 1}/${pages})` : ""}`);
  f.set(50, {
    icon: "textures/items/book_normal",
    name: "§e§lHow to sell",
    lore: ["§fClick an item in your inventory", "to sell that stack.", "", "§fClick an item here to choose", "how many to sell.", "", "§fGreen button sells everything."],
  });

  list.slice(page * per, page * per + per).forEach(({ def, count }, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: def.icon,
      amount: count,
      name: def.name,
      lore: [`You have: §f${count}`, `§c§lSell §r${wasSell(def.sell, sellPriceFor(player, def), fmtSell)} §7each`, `Total: ${fmtSell(sellPriceFor(player, def) * count)}`, "", "§eClick to choose amount"],
      onClick: (p) => openTrade(p, def, () => openSell(p, page)),
    });
  });
  if (list.length === 0) {
    f.set(22, { icon: ICON.close, name: "§cNothing to sell", lore: ["You have no sellable items.", "Check §e/shop§7 for prices."] });
  }

  f.set(45, backTo(openShop));
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => openSell(p, page - 1) });
  f.set(47, balanceItem(player));
  f.set(49, {
    icon: "textures/items/emerald",
    name: "§a§lSELL EVERYTHING",
    lore: [`Total: ${fmt(total)}`, "", total > 0 ? "§eClick to sell all items" : "§cNothing to sell"],
    onClick: (p) => {
      sellAll(p);
      openSell(p);
    },
  });
  f.set(48, {
    icon: "textures/items/gold_ingot",
    name: "§6Sell Item In Hand",
    lore: ["Sells the stack you are holding"],
    onClick: (p) => {
      sellHand(p);
      openSell(p, page);
    },
  });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => openSell(p, page + 1) });
  f.set(52, {
    icon: getIcon("minecraft:hopper"),
    name: "§d§lAuto Sell",
    lore: ["Sell chosen items automatically", "when they enter your inventory", "", "§eClick to set up"],
    onClick: (p) => openAutoSell(p),
  });
  f.set(53, closeBtn());

  f.inventory(
    (it) => {
      const def = shopItem(it.typeId);
      if (!isPlainStack(it) || it.typeId === "minecraft:enchanted_book") return gearValue(player, it) ? { lore: ["§eClick to sell it"] } : {};
      if (!def || def.sell <= 0) return {};
      return { lore: ["§eClick to sell this stack"] };
    },
    (p, slot) => {
      if (sellSlot(p, slot, (q) => openSell(q, page)) !== "asked") openSell(p, page);
    }
  );
  f.bottomBar().show(player);
}

/** Sell exactly one inventory slot. */
export function sellSlot(player, slot, back) {
  const c = getContainer(player);
  const it = c?.getItem(slot);
  if (!it) return fail(player, "That slot is empty.");
  if (!isPlainStack(it) || it.typeId === "minecraft:enchanted_book") {
    const v = gearSellNow(player, it);
    if (v > 0) {
      confirmGear(player, slot, it, v, back);
      return "asked";
    }
  }
  const def = shopItem(it.typeId);
  if (!def || def.sell <= 0) return fail(player, `${prettyName(it.typeId)} cannot be sold.`);
  if (!isPlainStack(it)) return fail(player, "Renamed, enchanted or damaged items can't be sold.");
  const exact = it.amount * sellPriceFor(player, def);
  const earned = Math.floor(exact);
  c.setItem(slot, undefined);
  addSaleMoney(player, exact);
  moneyFx(player, earned);
  recordSale(player, def.id, it.amount, earned, "sell");
  ok(player, `Sold §e${it.amount}x ${def.name}§r for ${fmt(earned)}`);
  log("SELL", player.name, `sold ${it.amount}x ${def.name} for $${earned}`);
}

export function sellAll(player) {
  const list = sellableInventory(player);
  if (!list.length) return fail(player, "You have no sellable items.");
  let earned = 0, items = 0;
  for (const { def } of list) {
    const removed = removeItem(player, def.id, countItem(player, def.id));
    earned += removed * sellPriceFor(player, def);
    items += removed;
    recordSale(player, def.id, removed, Math.floor(removed * sellPriceFor(player, def)), "sell all");
  }
  addSaleMoney(player, earned);
  earned = Math.floor(earned);
  moneyFx(player, earned);
  ok(player, `Sold §e${items}§r items for ${fmt(earned)}`);
  log("SELL", player.name, `sold everything: ${items} items for $${earned}`);
}

/** /sell all — sells the whole inventory EXCEPT the hotbar (the 9 slots at the bottom).
 *  Only normal items (tools / armor / renamed / enchanted ones are never sold here). */
export function sellInventory(player) {
  const c = getContainer(player);
  if (!c) return;
  let earned = 0, items = 0;
  const sold = new Map(); // id -> [n, money]
  for (let i = 9; i < c.size; i++) {
    const it = c.getItem(i);
    if (!it || !isPlainStack(it) || it.typeId === "minecraft:enchanted_book") continue;
    const def = shopItem(it.typeId);
    if (!def || def.sell <= 0) continue;
    const money = it.amount * sellPriceFor(player, def);
    c.setItem(i, undefined);
    earned += money;
    items += it.amount;
    const s = sold.get(def.id) ?? [0, 0];
    s[0] += it.amount;
    s[1] += money;
    sold.set(def.id, s);
  }
  if (!items) return fail(player, "Nothing to sell in your inventory §7(the hotbar is never sold by /sell all)§r.");
  for (const [id, [n, m]] of sold) recordSale(player, id, n, Math.floor(m), "sell all");
  addSaleMoney(player, earned);
  earned = Math.floor(earned);
  moneyFx(player, earned);
  ok(player, `Sold §e${items}§r items for ${fmt(earned)} §7(hotbar kept)`);
  log("SELL", player.name, `/sell all: ${items} items for $${earned}`);
}

/** a tool / armor piece: asks first (it may be your best one) */
function confirmGear(player, slot, it, v, back) {
  const f = new ChestForm("§8§lSell this item?");
  const name = it.nameTag ?? prettyName(it.typeId);
  f.set(13, { icon: getIcon(it.typeId) ?? UNKNOWN_ICON, name: `§f§l${name}`, lore: gearLore(player, it) });
  f.set(29, {
    icon: "textures/smp/pane_lime",
    name: `§a§lYes, sell it for ${fmtSell(v)}`,
    onClick: (p) => {
      const c = getContainer(p);
      const now = c?.getItem(slot);
      // still the same item in that slot?
      if (!now || now.typeId !== it.typeId || gearSellNow(p, now) !== v) return fail(p, "The item changed — try again.");
      c.setItem(slot, undefined);
      addMoney(p, v);
      moneyFx(p, v);
      recordSale(p, it.typeId, 1, v, "sell gear");
      ok(p, `Sold §e${name}§r for ${fmt(v)}`);
      log("SELL", p.name, `sold ${it.typeId} (gear) for $${v}`);
      back?.(p);
    },
  });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lNo, keep it", onClick: (p) => back?.(p) });
  f.show(player);
}

export function sellHand(player) {
  sellSlot(player, player.selectedSlotIndex);
}

/** Ask the player for an amount between 1 and max (slider, or type a number). */
async function askAmount(player, title, max, info) {
  const form = new ModalFormData().title(title);
  try {
    form.slider(`${info}\n\nAmount`, 1, max, { valueStep: 1, defaultValue: 1 });
  } catch {
    form.slider(`${info}\n\nAmount`, 1, max, 1, 1); // older API
  }
  form.textField("Or type an amount:", `1 - ${max}`);
  const res = await showForced(player, form);
  if (!res || res.canceled || !res.formValues) return 0;
  const typed = parseInt(String(res.formValues[1] ?? "").trim(), 10);
  const n = Number.isFinite(typed) && typed > 0 ? typed : Number(res.formValues[0]);
  if (!(n >= 1)) return 0;
  if (n > max) {
    fail(player, `Maximum is ${max}.`);
    return 0;
  }
  return Math.floor(n);
}
