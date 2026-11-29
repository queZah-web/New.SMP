import { ItemStack } from "@minecraft/server";
import { ChestForm, INNER_SLOTS } from "./chestui.js";
import { CATEGORIES } from "./shopdata.js";
import { addMoney, balanceItem, getMoney, takeMoney } from "./economy.js";
import { ICON, countItem, fail, fmt, giveItem, isValidItem, ok, prettyName, removeItem, spaceFor, getContainer } from "./utils.js";

// ---------- data ----------
let cache;
function data() {
  if (cache) return cache;
  const byId = new Map();
  const cats = CATEGORIES.map((c) => {
    const items = [];
    for (const [id, icon, buy, sell] of c.items) {
      if (!isValidItem(id)) {
        console.warn(`[New SMP] Unknown item in shop: ${id}`);
        continue;
      }
      const item = { id, icon, buy, sell, name: prettyName(id) };
      items.push(item);
      if (!byId.has(id)) byId.set(id, item);
    }
    return { ...c, items };
  });
  return (cache = { cats, byId });
}

const back = (fn) => ({ icon: ICON.back, name: "§eBack", onClick: fn });
const close = () => ({ icon: ICON.close, name: "§cClose" });

// ---------- /shop ----------
export function openShop(player) {
  const f = new ChestForm("§lSMP Shop");
  f.set(4, balanceItem(player));
  const slots = [19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34];
  data().cats.forEach((c, i) => {
    f.set(slots[i], {
      icon: c.icon,
      name: c.name,
      lore: [`${c.items.length} items`, "", "§eClick to browse"],
      onClick: (p) => openCategory(p, c, 0),
    });
  });
  f.set(40, {
    icon: "textures/items/gold_ingot",
    name: "§6Sell Items",
    lore: ["Sell items from your inventory", "", "§eClick to open"],
    onClick: (p) => openSell(p),
  });
  f.set(49, close());
  f.border().show(player);
}

function openCategory(player, cat, page) {
  const per = INNER_SLOTS.length;
  const pages = Math.max(1, Math.ceil(cat.items.length / per));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`${cat.name} §8(${page + 1}/${pages})`);
  cat.items.slice(page * per, page * per + per).forEach((item, i) => {
    f.set(INNER_SLOTS[i], {
      icon: item.icon,
      name: item.name,
      lore: [
        `Buy: ${fmt(item.buy)} §7each`,
        item.sell > 0 ? `Sell: ${fmt(item.sell)} §7each` : "§8Cannot be sold",
        "",
        "§eClick to buy / sell",
      ],
      onClick: (p) => openTrade(p, item, () => openCategory(p, cat, page)),
    });
  });
  f.set(45, back(openShop));
  if (page > 0) f.set(48, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => openCategory(p, cat, page - 1) });
  f.set(49, balanceItem(player));
  if (page < pages - 1) f.set(50, { icon: ICON.next, name: "§eNext Page", onClick: (p) => openCategory(p, cat, page + 1) });
  f.border().show(player);
}

function openTrade(player, item, goBack) {
  const bal = getMoney(player);
  const have = countItem(player, item.id);
  const f = new ChestForm(`§l${item.name}`);
  f.set(4, {
    icon: item.icon,
    name: item.name,
    lore: [`Buy: ${fmt(item.buy)} §7each`, item.sell > 0 ? `Sell: ${fmt(item.sell)} §7each` : "§8Cannot be sold", `You have: §f${have}`],
  });

  const reopen = (p) => openTrade(p, item, goBack);

  [1, 8, 16, 32, 64].forEach((n, i) => {
    const cost = item.buy * n;
    f.set(20 + i, {
      icon: item.icon,
      amount: n,
      name: `§aBuy x${n}`,
      lore: [`Cost: ${fmt(cost)}`, bal >= cost ? "§eClick to buy" : "§cNot enough money"],
      onClick: (p) => {
        buy(p, item, n);
        reopen(p);
      },
    });
  });

  if (item.sell > 0) {
    [1, 8, 16, 32].forEach((n, i) => {
      f.set(29 + i, {
        icon: item.icon,
        amount: n,
        name: `§6Sell x${n}`,
        lore: [`Earn: ${fmt(item.sell * n)}`, have >= n ? "§eClick to sell" : "§cYou don't have enough"],
        onClick: (p) => {
          sell(p, item, n);
          reopen(p);
        },
      });
    });
    f.set(33, {
      icon: "textures/items/gold_ingot",
      name: "§6Sell All",
      lore: [`${have} items → ${fmt(item.sell * have)}`, have > 0 ? "§eClick to sell all" : "§cYou have none"],
      onClick: (p) => {
        sell(p, item, countItem(p, item.id));
        reopen(p);
      },
    });
  }

  f.set(45, back(goBack));
  f.set(49, balanceItem(player));
  f.border().show(player);
}

function buy(player, item, n) {
  const cost = item.buy * n;
  if (getMoney(player) < cost) return fail(player, `You need ${fmt(cost)}§r to buy that.`);
  if (spaceFor(player, item.id) < n) return fail(player, "Your inventory is full!");
  if (!takeMoney(player, cost)) return fail(player, "Not enough money.");
  giveItem(player, item.id, n);
  ok(player, `Bought §e${n}x ${item.name}§r for ${fmt(cost)}`);
}

function sell(player, item, n) {
  if (n <= 0 || item.sell <= 0) return fail(player, "You have nothing to sell.");
  if (countItem(player, item.id) < n) return fail(player, `You don't have ${n}x ${item.name}.`);
  const removed = removeItem(player, item.id, n);
  addMoney(player, removed * item.sell);
  ok(player, `Sold §e${removed}x ${item.name}§r for ${fmt(removed * item.sell)}`);
}

// ---------- /sell ----------
function sellableInventory(player) {
  const { byId } = data();
  const out = new Map();
  const c = getContainer(player);
  if (!c) return [];
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    const def = it && byId.get(it.typeId);
    if (!def || def.sell <= 0 || out.has(def.id)) continue;
    const count = countItem(player, def.id);
    if (count > 0) out.set(def.id, { def, count });
  }
  return [...out.values()];
}

export function openSell(player, page = 0) {
  const list = sellableInventory(player);
  const per = INNER_SLOTS.length;
  const pages = Math.max(1, Math.ceil(list.length / per));
  page = Math.min(Math.max(page, 0), pages - 1);
  const total = list.reduce((s, e) => s + e.count * e.def.sell, 0);

  const f = new ChestForm(`§lSell Items §8(${page + 1}/${pages})`);
  list.slice(page * per, page * per + per).forEach(({ def, count }, i) => {
    f.set(INNER_SLOTS[i], {
      icon: def.icon,
      amount: count,
      name: def.name,
      lore: [`You have: §f${count}`, `Price: ${fmt(def.sell)} §7each`, `Total: ${fmt(def.sell * count)}`, "", "§eClick to sell all"],
      onClick: (p) => {
        sell(p, def, countItem(p, def.id));
        openSell(p, page);
      },
    });
  });
  if (list.length === 0) {
    f.set(22, { icon: ICON.close, name: "§cNothing to sell", lore: ["You have no sellable items.", "Check §e/shop§7 for prices."] });
  }

  f.set(4, balanceItem(player));
  f.set(45, back(openShop));
  if (page > 0) f.set(48, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => openSell(p, page - 1) });
  f.set(49, {
    icon: "textures/items/emerald",
    name: "§a§lSELL EVERYTHING",
    lore: [`Total: ${fmt(total)}`, "", total > 0 ? "§eClick to sell all items" : "§cNothing to sell"],
    onClick: (p) => {
      sellAll(p);
      openSell(p);
    },
  });
  if (page < pages - 1) f.set(50, { icon: ICON.next, name: "§eNext Page", onClick: (p) => openSell(p, page + 1) });
  f.set(53, close());
  f.border().show(player);
}

export function sellAll(player) {
  const list = sellableInventory(player);
  if (!list.length) return fail(player, "You have no sellable items.");
  let earned = 0, items = 0;
  for (const { def } of list) {
    const removed = removeItem(player, def.id, countItem(player, def.id));
    earned += removed * def.sell;
    items += removed;
  }
  addMoney(player, earned);
  ok(player, `Sold §e${items}§r items for ${fmt(earned)}`);
}

export function sellHand(player) {
  const c = getContainer(player);
  const it = c?.getItem(player.selectedSlotIndex);
  if (!it) return fail(player, "You are not holding anything.");
  const def = data().byId.get(it.typeId);
  if (!def || def.sell <= 0) return fail(player, "This item cannot be sold.");
  if (!it.isStackableWith(new ItemStack(it.typeId, 1))) return fail(player, "Renamed/enchanted items cannot be sold.");
  c.setItem(player.selectedSlotIndex, undefined);
  addMoney(player, it.amount * def.sell);
  ok(player, `Sold §e${it.amount}x ${def.name}§r for ${fmt(it.amount * def.sell)}`);
}
