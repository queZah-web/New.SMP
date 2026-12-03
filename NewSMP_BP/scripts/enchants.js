import { isStaff } from "./ranks.js";
import { discounted, discountLore, priceFor, was } from "./playerranks.js";
import { ItemStack, EnchantmentTypes } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced, centerSlots } from "./chestui.js";
import { getIcon } from "./icons.js";
import { addMoney, balanceItem, getMoney, takeMoney } from "./economy.js";
import { ICON, fail, fmt, getContainer, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";

// ======================================================================
//  ENCHANTMENTS in the shop
//   * /shop → Enchantments: every enchantment of the game, sorted in
//     groups (armor, swords, mace, spear, tools, bow & crossbow,
//     trident & fishing rod, all items). Buy any level as an enchanted book.
//   * When buying a tool / weapon / armor in the shop: "Buy Enchanted" lets
//     the player pick the enchantments (only ones that fit and don't
//     conflict) and pays item price + enchantment prices.
//   * "Enchant item in hand" adds / upgrades enchantments on the item you
//     hold (you pay only the difference for an upgrade).
//  Admin: /opr → Edit → Enchantments (price of each, on/off, % for all)
// ======================================================================

// [id, name, base price for level I]
export const ENCH_GROUPS = [
  { id: "armor", name: "§b§lArmor", icon: "minecraft:diamond_chestplate", list: [
    ["protection", "Protection", 2500], ["fire_protection", "Fire Protection", 1100], ["blast_protection", "Blast Protection", 1250],
    ["projectile_protection", "Projectile Protection", 1100], ["thorns", "Thorns", 2300], ["respiration", "Respiration", 1750],
    ["aqua_affinity", "Aqua Affinity", 4000], ["feather_falling", "Feather Falling", 1250], ["depth_strider", "Depth Strider", 1900],
    ["frost_walker", "Frost Walker", 2850], ["soul_speed", "Soul Speed", 2300], ["swift_sneak", "Swift Sneak", 2900],
  ] },
  { id: "melee", name: "§c§lSwords & Weapons", icon: "minecraft:diamond_sword", list: [
    ["sharpness", "Sharpness", 1950], ["smite", "Smite", 1050], ["bane_of_arthropods", "Bane of Arthropods", 700],
    ["knockback", "Knockback", 1750], ["fire_aspect", "Fire Aspect", 3550], ["looting", "Looting", 3850],
  ] },
  { id: "mace", name: "§6§lMace", icon: "minecraft:mace", list: [
    ["density", "Density", 1350], ["breach", "Breach", 2250], ["wind_burst", "Wind Burst", 3850],
  ] },
  { id: "spear", name: "§b§lSpear", icon: "minecraft:diamond_spear", list: [
    ["lunge", "Lunge", 1900],
  ] },
  { id: "tools", name: "§e§lTools", icon: "minecraft:diamond_pickaxe", list: [
    ["efficiency", "Efficiency", 1800], ["fortune", "Fortune", 4250], ["silk_touch", "Silk Touch", 15000],
  ] },
  { id: "bow", name: "§6§lBow & Crossbow", icon: "minecraft:bow", list: [
    ["power", "Power", 1800], ["punch", "Punch", 2100], ["flame", "Flame", 10000], ["infinity", "Infinity", 15000],
    ["multishot", "Multishot", 10000], ["piercing", "Piercing", 1250], ["quick_charge", "Quick Charge", 1900],
  ] },
  { id: "trident", name: "§3§lTrident & Fishing Rod", icon: "minecraft:trident", list: [
    ["impaling", "Impaling", 1350], ["riptide", "Riptide", 2300], ["loyalty", "Loyalty", 1900], ["channeling", "Channeling", 15000],
    ["luck_of_the_sea", "Luck of the Sea", 2300], ["lure", "Lure", 1900],
  ] },
  { id: "general", name: "§d§lAll Items", icon: "minecraft:experience_bottle", list: [
    ["unbreaking", "Unbreaking", 2900], ["mending", "Mending", 20000], ["binding", "Curse of Binding", 500], ["vanishing", "Curse of Vanishing", 500],
  ] },
];
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
export const roman = (n) => ROMAN[n] ?? String(n);
const nice = (v) => (v < 1000 ? Math.round(v / 10) * 10 : v < 10000 ? Math.round(v / 50) * 50 : Math.round(v / 100) * 100);

export const enchDefaults = { enchOn: true, enchPct: 100, enchPrices: {}, enchOff: [] };
export const ecfg = () => ({ ...enchDefaults, ...getSettings() });

let types;
/** all enchantments that exist in this game version: id → {id, name, base, max, group, type} */
export function enchList() {
  if (types) return types;
  types = new Map();
  for (const g of ENCH_GROUPS) {
    for (const [id, name, base] of g.list) {
      let t;
      try {
        t = EnchantmentTypes.get(id);
      } catch {}
      if (!t) continue; // not in this game version
      types.set(id, { id, name, defBase: base, max: Math.max(1, t.maxLevel ?? 1), group: g.id, type: t });
    }
  }
  return types;
}
const curse = (id) => id === "binding" || id === "vanishing";
export function enchBase(id) {
  const e = enchList().get(id);
  return ecfg().enchPrices[id] ?? e?.defBase ?? 1000;
}
export const enchEnabled = (id) => ecfg().enchOn && !ecfg().enchOff.includes(id) && enchList().has(id);
/** price of one enchantment at a level (prices grow faster for higher levels) */
export function enchPrice(id, level) {
  if (level <= 0) return 0;
  const c = ecfg();
  return Math.max(10, nice(enchBase(id) * Math.pow(level, 1.5) * (c.enchPct / 100)));
}

function enchantable(stack) {
  try {
    return stack.getComponent("minecraft:enchantable");
  } catch {
    return undefined;
  }
}
/** can this item id get enchantments at all? (sword, armor, tools...) */
const canEnchCache = new Map();
export function isEnchantableId(id) {
  if (!canEnchCache.has(id)) canEnchCache.set(id, testEnchantable(id));
  return canEnchCache.get(id);
}
function testEnchantable(id) {
  if (id === "minecraft:book" || id === "minecraft:enchanted_book") return false;
  try {
    const s = new ItemStack(id, 1);
    if (s.maxAmount > 1) return false;
    const e = enchantable(s);
    if (!e) return false;
    for (const x of enchList().values()) {
      if (curse(x.id)) continue;
      try {
        if (e.canAddEnchantment({ type: x.type, level: 1 })) return true;
      } catch {}
    }
  } catch {}
  return false;
}

/** apply a selection {id: level} to a stack; returns false if something didn't fit */
function applyAll(stack, sel) {
  const e = enchantable(stack);
  if (!e) return false;
  for (const [id, lv] of Object.entries(sel)) {
    if (lv <= 0) continue;
    const x = enchList().get(id);
    if (!x) return false;
    try {
      if (e.hasEnchantment(x.type)) e.removeEnchantment(x.type);
      e.addEnchantment({ type: x.type, level: lv });
    } catch {
      return false;
    }
  }
  return true;
}

function makeBook(id, level) {
  const x = enchList().get(id);
  const b = new ItemStack("minecraft:enchanted_book", 1);
  const e = enchantable(b);
  if (!e) return undefined;
  try {
    e.addEnchantment({ type: x.type, level });
  } catch {
    return undefined;
  }
  return b;
}
const giveStack = (player, stack) => {
  const rest = getContainer(player)?.addItem(stack);
  if (rest) player.dimension.spawnItem(rest, player.location);
};
const freeSlots = (player) => getContainer(player)?.emptySlotsCount ?? 0;

// ================================================================ the Enchantments category
const TAB_SLOTS = [0, 1, 2, 3, 5, 6, 7, 8];
const LIST_SLOTS = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34];

export function openEnchantShop(player, groupId = "armor", goBack) {
  if (!ecfg().enchOn) return fail(player, "Enchantments are turned off in the shop.");
  const f = new ChestForm("§8§lShop » Enchantments");
  const groups = ENCH_GROUPS.filter((g) => g.list.some(([id]) => enchEnabled(id)));
  const g = groups.find((x) => x.id === groupId) ?? groups[0];
  f.set(4, { icon: getIcon("minecraft:enchanting_table"), name: "§d§lEnchantments", lore: ["Pick a group above, then an", "enchantment to buy it as a book.", "", "§7Tip: when you buy a sword, armor", "§7or a tool you can enchant it right", "§7away with §d\"Buy Enchanted\""] });
  groups.forEach((x, i) => {
    const sel = x === g;
    f.set(TAB_SLOTS[i], {
      icon: getIcon(x.icon),
      name: (sel ? "§a▶ " : "") + x.name,
      lore: [`${x.list.filter(([id]) => enchEnabled(id)).length} enchantments`, sel ? "§aSelected" : "§eClick to show"],
      onClick: (p) => openEnchantShop(p, x.id, goBack),
    });
  });
  if (g) {
    const list = g.list.filter(([id]) => enchEnabled(id)).slice(0, LIST_SLOTS.length);
    const at = centerSlots(list.length, 2, 7, 3);
    list.forEach(([id], i) => {
      const x = enchList().get(id);
      f.set(at[i], {
        icon: getIcon("minecraft:enchanted_book"),
        roman: roman(x.max),
        name: `${curse(id) ? "§c" : "§d"}§l${x.name}`,
        lore: [`Levels: §fI${x.max > 1 ? ` - ${roman(x.max)}` : ""}`, ...Array.from({ length: x.max }, (_, k) => `§7${roman(k + 1)}: ${priceFor(player, enchPrice(id, k + 1))}`), ...discountLore(player), "", "§eClick to buy a book"],
        onClick: (p) => openBookLevels(p, id, () => openEnchantShop(p, g.id, goBack)),
      });
    });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack?.(p) });
  f.set(47, {
    icon: getIcon("minecraft:anvil"),
    name: "§d§lEnchant Item In Hand",
    lore: ["Add or upgrade enchantments", "on the item you are holding.", "Upgrades cost only the", "difference.", "", "§eClick to open"],
    onClick: (p) => openHandEnchant(p, {}, () => openEnchantShop(p, g?.id, goBack)),
  });
  f.set(49, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

function openBookLevels(player, id, goBack) {
  const x = enchList().get(id);
  const f = new ChestForm(`§8§l${x.name} Book`);
  f.set(4, balanceItem(player));
  const start = 22 - Math.floor(x.max / 2);
  for (let lv = 1; lv <= x.max; lv++) {
    const price = discounted(player, enchPrice(id, lv));
    f.set(start + lv - 1, {
      icon: getIcon("minecraft:enchanted_book"),
      roman: roman(lv),
      name: `§d§l${x.name} ${roman(lv)}`,
      lore: [`Price: ${was(enchPrice(id, lv), price)}`, getMoney(player) >= price ? "§eClick to buy" : "§cNot enough money"],
      onClick: (p) => {
        buyBook(p, id, lv);
        openBookLevels(p, id, goBack);
      },
    });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

function buyBook(player, id, lv) {
  if (!enchEnabled(id)) return fail(player, "This enchantment is not for sale.");
  const x = enchList().get(id);
  const price = discounted(player, enchPrice(id, lv));
  if (freeSlots(player) < 1) return fail(player, "Your inventory is full!");
  const book = makeBook(id, lv);
  if (!book) return fail(player, "This book can't be made in this game version.");
  if (!takeMoney(player, price)) return fail(player, `You need ${fmt(price)}`);
  giveStack(player, book);
  ok(player, `Bought §d${x.name} ${roman(lv)}§r book for ${fmt(price)}`);
  log("BUY", player.name, `bought ${x.name} ${roman(lv)} book for $${price}`);
}

// ================================================================ enchant builder
/**
 * Shared page: choose enchantments for a stack.
 *   base: ItemStack to show / test on (with the enchantments it already has)
 *   have: {id: level} it already has (hand mode)
 *   sel:  {id: level} picked by the player
 */
function builder(player, { title, base, have, sel, extraCost, fullExtra, buyName, buyLore, onBuy, reopen, goBack }) {
  const f = new ChestForm(title);
  // what fits with the current picks?
  const test = base.clone();
  applyAll(test, sel);
  const e = enchantable(test);
  const cost = Object.entries(sel).reduce((s, [id, lv]) => s + Math.max(0, enchPrice(id, lv) - enchPrice(id, have[id] ?? 0)), 0);
  const total = discounted(player, cost) + extraCost; // rank discount on the enchantments (the item price has it already)
  const fullTotal = cost + (fullExtra ?? extraCost);

  const shown = [];
  for (const x of enchList().values()) {
    if (!enchEnabled(x.id)) continue;
    const cur = sel[x.id] ?? have[x.id] ?? 0;
    let fits = cur > 0;
    if (!fits) {
      try {
        fits = !!e?.canAddEnchantment({ type: x.type, level: 1 });
      } catch {}
    }
    if (fits) shown.push(x);
  }
  const lines = Object.entries({ ...have, ...sel }).filter(([, lv]) => lv > 0)
    .map(([id, lv]) => `§d${enchList().get(id)?.name ?? id} ${roman(lv)}${sel[id] && sel[id] !== have[id] ? " §a(new)" : ""}`);
  // layout: the item, an empty row, then the enchantments — all in the middle of the chest
  const n = Math.min(28, shown.length);
  const rows = Math.max(1, Math.ceil(n / 7));
  const gap = rows < 4 ? 1 : 0;
  const top = Math.max(0, Math.floor((5 - (1 + gap + rows)) / 2));
  const itemSlot = top * 9 + 4;
  f.set(itemSlot, {
    icon: getIcon(base.typeId),
    name: `§f§l${title.replace(/§./g, "").replace(/^Enchant » /, "")}`,
    lore: [...(lines.length ? lines : ["§7No enchantments yet"]), "", `Total: ${fmt(total)}`],
  });
  const slots = centerSlots(n, top + 1 + gap, Math.ceil(n / rows), rows); // rows of even length
  shown.slice(0, slots.length).forEach((x, i) => {
    const min = have[x.id] ?? 0;
    const cur = sel[x.id] ?? min;
    const nextLv = cur >= x.max ? min : cur + 1; // cycle: next level → ... → max → back to start
    f.set(slots[i], {
      icon: getIcon("minecraft:enchanted_book"),
      roman: cur > 0 ? roman(cur) : undefined,
      green: cur > min, // picked by you
      name: `${cur > 0 ? "§a" : curse(x.id) ? "§c" : "§d"}§l${x.name}${cur > 0 ? ` ${roman(cur)}` : ""}`,
      lore: [
        cur > min ? `§aSelected: ${roman(cur)}  §7(+${fmt(enchPrice(x.id, cur) - enchPrice(x.id, min))}§7)` : min > 0 ? `§7Has: ${roman(min)}` : "§7Not selected",
        ...Array.from({ length: x.max - min }, (_, k) => `§7${roman(min + k + 1)}: ${fmt(enchPrice(x.id, min + k + 1) - enchPrice(x.id, min))}`),
        "",
        cur >= x.max ? (cur > min ? "§eClick to remove" : "§8Already max level") : `§eClick for level ${roman(nextLv)}`,
      ],
      onClick: (p) => {
        const n = { ...sel };
        if (nextLv <= min) delete n[x.id];
        else n[x.id] = nextLv;
        // does it still fit with the other picks? (e.g. Sharpness vs Smite)
        if (nextLv > min && !applyAll(base.clone(), n)) {
          fail(p, `${x.name} doesn't work together with your other picks.`);
          return reopen(p, sel);
        }
        reopen(p, n);
      },
    });
  });
  if (!shown.length) f.set(22, { icon: ICON.close, name: "§cNo enchantments fit this item" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(47, { icon: "textures/smp/pane_red", name: "§c§lClear", lore: ["Remove all your picks"], onClick: (p) => reopen(p, {}) });
  f.set(49, balanceItem(player));
  f.set(51, {
    icon: "textures/smp/pane_lime",
    name: buyName,
    lore: [...buyLore, ...discountLore(player), `§fTotal: ${was(fullTotal, total)}`, "", getMoney(player) >= total ? "§eClick to buy" : "§cNot enough money"],
    onClick: (p) => onBuy(p, sel, total),
  });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

/** "Buy Enchanted" from a shop item's trade page */
export function openShopEnchant(player, item, priceEach, sel, goBack, onBought) {
  const base = new ItemStack(item.id, 1);
  builder(player, {
    title: `§8§lEnchant » ${item.name}`,
    base, have: {}, sel, extraCost: priceEach, fullExtra: item.buy,
    buyName: `§a§lBUY ENCHANTED ${item.name.toUpperCase()}`,
    buyLore: [`${item.name}: ${fmt(priceEach)}`, `Enchantments: ${fmt(Object.entries(sel).reduce((s, [id, lv]) => s + enchPrice(id, lv), 0))}`],
    reopen: (p, n) => openShopEnchant(p, item, priceEach, n, goBack, onBought),
    goBack,
    onBuy: (p, s, total) => {
      if (!Object.keys(s).length) return fail(p, "Pick at least one enchantment first."), openShopEnchant(p, item, priceEach, s, goBack, onBought);
      if (freeSlots(p) < 1) return fail(p, "Your inventory is full!"), openShopEnchant(p, item, priceEach, s, goBack, onBought);
      const stack = new ItemStack(item.id, 1);
      if (!applyAll(stack, s)) return fail(p, "Those enchantments don't fit together."), openShopEnchant(p, item, priceEach, {}, goBack, onBought);
      if (!takeMoney(p, total)) return fail(p, `You need ${fmt(total)}`), openShopEnchant(p, item, priceEach, s, goBack, onBought);
      giveStack(p, stack);
      onBought?.(p);
      const txt = Object.entries(s).map(([id, lv]) => `${enchList().get(id).name} ${roman(lv)}`).join(", ");
      ok(p, `Bought §e${item.name}§r with §d${txt}§r for ${fmt(total)}`);
      log("BUY", p.name, `bought enchanted ${item.name} (${txt}) for $${total}`);
      goBack(p);
    },
  });
}

const handSlot = (player) => {
  try {
    return player.selectedSlotIndex;
  } catch {
    return 0;
  }
};
function haveOf(stack) {
  const out = {};
  try {
    for (const en of enchantable(stack)?.getEnchantments() ?? []) out[en.type.id.replace("minecraft:", "")] = en.level;
  } catch {}
  return out;
}

/** "Enchant Item In Hand" */
export function openHandEnchant(player, sel, goBack) {
  const c = getContainer(player);
  const slot = handSlot(player);
  const stack = c?.getItem(slot);
  if (!stack || !enchantable(stack) || stack.typeId === "minecraft:enchanted_book" || stack.typeId === "minecraft:book") {
    fail(player, "Hold a tool, weapon or armor piece in your hand first.");
    return goBack(player);
  }
  const have = haveOf(stack);
  const name = stack.nameTag ?? stack.typeId.replace("minecraft:", "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  builder(player, {
    title: `§8§lEnchant » ${name}`,
    base: stack, have, sel, extraCost: 0,
    buyName: "§a§lENCHANT IT",
    buyLore: ["Adds your picks to the item", "in your hand"],
    reopen: (p, n) => openHandEnchant(p, n, goBack),
    goBack,
    onBuy: (p, s, total) => {
      const changes = Object.fromEntries(Object.entries(s).filter(([id, lv]) => lv > (have[id] ?? 0)));
      if (!Object.keys(changes).length) return fail(p, "Pick at least one enchantment first."), openHandEnchant(p, s, goBack);
      const cc = getContainer(p);
      const now = cc?.getItem(handSlot(p));
      // the item must still be the same one
      if (!now || now.typeId !== stack.typeId || JSON.stringify(haveOf(now)) !== JSON.stringify(have)) {
        fail(p, "The item in your hand changed. Try again.");
        return openHandEnchant(p, {}, goBack);
      }
      if (!applyAll(now, changes)) return fail(p, "Those enchantments don't fit this item."), openHandEnchant(p, {}, goBack);
      if (!takeMoney(p, total)) return fail(p, `You need ${fmt(total)}`), openHandEnchant(p, s, goBack);
      try {
        cc.setItem(handSlot(p), now);
      } catch {
        addMoney(p, total);
        return fail(p, "Couldn't enchant the item.");
      }
      const txt = Object.entries(changes).map(([id, lv]) => `${enchList().get(id).name} ${roman(lv)}`).join(", ");
      ok(p, `Enchanted §e${name}§r with §d${txt}§r for ${fmt(total)}`);
      log("BUY", p.name, `enchanted ${name} (${txt}) for $${total}`);
      openHandEnchant(p, {}, goBack);
    },
  });
}

// ================================================================ admin
export function openEnchantAdmin(admin, goBack, groupId = "armor") {
  if (!isStaff(admin)) return;
  const c = ecfg();
  const f = new ChestForm("§8§lEdit » Enchantments");
  const g = ENCH_GROUPS.find((x) => x.id === groupId) ?? ENCH_GROUPS[0];
  ENCH_GROUPS.forEach((x, i) => {
    f.set(TAB_SLOTS[i], {
      icon: getIcon(x.icon), name: (x === g ? "§a▶ " : "") + x.name,
      lore: [x === g ? "§aSelected" : "§eClick to show"], onClick: (p) => openEnchantAdmin(p, goBack, x.id),
    });
  });
  f.set(4, {
    icon: getIcon("minecraft:enchanting_table"),
    name: c.enchOn ? "§a§lEnchantments: ON" : "§c§lEnchantments: OFF",
    lore: ["Sell enchantments in the shop", "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), enchOn: !c.enchOn });
      log("ADMIN", p.name, `enchantments in shop ${!c.enchOn ? "on" : "off"}`);
      openEnchantAdmin(p, goBack, g.id);
    },
  });
  const alist = g.list.filter(([id]) => enchList().has(id)).slice(0, LIST_SLOTS.length);
  const aat = centerSlots(alist.length, 2, 7, 3);
  alist.forEach(([id], i) => {
    const x = enchList().get(id);
    const off = c.enchOff.includes(id);
    f.set(aat[i], {
      icon: off ? ICON.close : getIcon("minecraft:enchanted_book"),
      roman: roman(x.max),
      name: `${off ? "§c" : "§d"}§l${x.name}${off ? " §c(hidden)" : ""}`,
      lore: [`Level I: ${fmt(enchPrice(id, 1))}${c.enchPrices[id] !== undefined ? " §e(edited)" : ""}`, `Max (${roman(x.max)}): ${fmt(enchPrice(id, x.max))}`, `§7Default level I: $${x.defBase}`, "", "§eClick to edit"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title(x.name)
          .textField("Price for level I ($). Higher levels cost more automatically (level^1.5).", String(x.defBase), { defaultValue: String(enchBase(id)) })
          .toggle("Sell in shop", { defaultValue: !off })
          .toggle("Reset to default price", { defaultValue: false }));
        if (res && !res.canceled) {
          const [pr, on, reset] = res.formValues;
          const s = getSettings();
          const prices = { ...(s.enchPrices ?? {}) };
          const v = Math.floor(Number(pr));
          if (reset) delete prices[id];
          else if (v > 0) prices[id] = v;
          const offs = new Set(s.enchOff ?? []);
          if (on) offs.delete(id);
          else offs.add(id);
          saveSettings({ ...s, enchPrices: prices, enchOff: [...offs] });
          ok(p, `${x.name}: level I ${fmt(enchPrice(id, 1))}${on ? "" : " §c(hidden)"}`);
          log("ADMIN", p.name, `enchantment ${x.name}: $${prices[id] ?? x.defBase}, ${on ? "shown" : "hidden"}`);
        }
        openEnchantAdmin(p, goBack, g.id);
      },
    });
  });
  f.set(49, {
    icon: getIcon("minecraft:gold_ingot"),
    name: `§6§lAll Prices: ${c.enchPct}%`,
    lore: ["Make every enchantment", "cheaper or more expensive", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("All enchantment prices")
        .slider("Percent of the normal price", 10, 500, { valueStep: 10, defaultValue: Math.min(500, Math.max(10, c.enchPct)) }));
      if (res && !res.canceled) {
        saveSettings({ ...getSettings(), enchPct: Number(res.formValues[0]) });
        log("ADMIN", p.name, `enchantment prices ${res.formValues[0]}%`);
      }
      openEnchantAdmin(p, goBack, g.id);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(admin);
}
export { applyAll };
