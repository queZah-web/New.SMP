import { moneyFx } from "./notify.js";
import { actionBar } from "./regen.js";
import { ItemStack, system, world } from "@minecraft/server";
import { ChestForm, PAGE_SLOTS } from "./chestui.js";
import { addMoney, addSaleMoney, balanceItem } from "./economy.js";
import { shopItem, shopCategories, openSell, sellPriceFor } from "./shop.js";
import { getIcon } from "./icons.js";
import { ICON, fail, fmt, fmtSell, getContainer, ok, isPlainItem } from "./utils.js";
import { log } from "./logs.js";
import { setting } from "./settings.js";
import { inEvent } from "./events.js";
import { recordSale } from "./valuables.js";
import { pref } from "./prefs.js";

const shown = new Map(); // playerId -> { n, m, t } total shown in the action bar
const SHOW_MS = 3000; // the action bar text stays about 3 s

// ======================================================================
//  AUTO SELL
//  Players choose items; while it is ON, those items are sold the moment
//  they enter the inventory (checked twice a second).
//  Saved per player: { on: boolean, items: string[], earned: number }
// ======================================================================
const KEY = "smp:autosell";
const MAX_ITEMS = 45;
const CHECK_TICKS = 10;

function load(player) {
  try {
    const d = JSON.parse(player.getDynamicProperty(KEY) ?? "{}");
    return { on: !!d.on, items: Array.isArray(d.items) ? d.items : [], earned: d.earned ?? 0 };
  } catch {
    return { on: false, items: [], earned: 0 };
  }
}
function save(player, d) {
  player.setDynamicProperty(KEY, JSON.stringify(d));
  cache.delete(player.id);
}

// fast lookup for the background check
const cache = new Map(); // playerId -> { on, set }
function settings(player) {
  let c = cache.get(player.id);
  if (!c) {
    const d = load(player);
    c = { on: d.on, set: new Set(d.items) };
    cache.set(player.id, c);
  }
  return c;
}

const sellable = (id) => {
  const def = shopItem(id);
  return def && def.sell > 0 ? def : undefined;
};

function toggleItem(player, id) {
  const def = sellable(id);
  if (!def) return fail(player, "This item cannot be sold.");
  const d = load(player);
  const i = d.items.indexOf(id);
  if (i >= 0) {
    d.items.splice(i, 1);
    save(player, d);
    ok(player, `Auto-sell §cremoved§r: §e${def.name}`);
  } else {
    if (d.items.length >= MAX_ITEMS) return fail(player, `You can auto-sell up to ${MAX_ITEMS} items.`);
    if (d.items.length === 0) d.on = true; // adding the first item turns it on
    d.items.push(id);
    save(player, d);
    ok(player, `Auto-sell §aadded§r: §e${def.name}`);
  }
}

// ---------------------------------------------------------------- background selling
// v3.62: a player's inventory is only looked at when something in it changed (+ every 5 s)
const asDirty = new Set();
try {
  world.afterEvents.playerInventoryItemChange.subscribe(({ player, itemStack }) => {
    if (itemStack) asDirty.add(player.id);
  });
} catch {}
let asRound = 0;
system.runInterval(() => {
  if (!setting("autoSell")) return; // turned off by an admin
  asRound++;
  const all = asRound % 10 === 0;
  if (!all && !asDirty.size) return;
  for (const player of world.getAllPlayers()) {
    if (!all && !asDirty.has(player.id)) continue;
    asDirty.delete(player.id);
    if (inEvent(player)) continue; // no selling during events
    const s = settings(player);
    if (!s.on || s.set.size === 0) continue;
    const c = getContainer(player);
    if (!c) continue;
    let earned = 0, count = 0;
    for (let i = 0; i < c.size; i++) {
      const it = c.getItem(i);
      if (!it || !s.set.has(it.typeId)) continue;
      const def = sellable(it.typeId);
      if (!def) continue;
      const each = sellPriceFor(player, def);
      if (each <= 0) continue;
      if (!isPlainItem(it)) continue; // never renamed / enchanted / damaged items
      c.setItem(i, undefined);
      earned += it.amount * each;
      count += it.amount;
      recordSale(player, it.typeId, it.amount, it.amount * each, "auto sell");
    }
    if (earned > 0) {
      earned = addSaleMoney(player, earned); // cents are kept for the next sale
      moneyFx(player, earned);
      const d = load(player);
      d.earned = (d.earned ?? 0) + earned;
      player.setDynamicProperty(KEY, JSON.stringify(d));
      log("AUTOSELL", player.name, `auto-sold ${count} items for $${earned}`);
      // keep adding up while the message is still on screen; it starts again after it disappears
      const now = Date.now();
      const r = shown.get(player.id);
      const sum = r && now - r.t < SHOW_MS ? { n: r.n + count, m: r.m + earned, t: now } : { n: count, m: earned, t: now };
      shown.set(player.id, sum);
      if (pref(player, "asMsg")) actionBar(player, `§6Auto Sell §7» §e${sum.n.toLocaleString()} items §7→ ${fmt(sum.m)}`);
    }
  }
}, CHECK_TICKS);

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  cache.delete(playerId);
  shown.delete(playerId);
});

// ---------------------------------------------------------------- menus
const ON_ICON = "textures/smp/pane_lime";
const OFF_ICON = "textures/smp/pane_red";

/** Main auto-sell screen: your selected items + controls. Click items in YOUR inventory to add them. */
export function openAutoSell(player, page = 0) {
  const d = load(player);
  const list = d.items.map((id) => sellable(id)).filter(Boolean);
  const per = PAGE_SLOTS.length;
  const pages = Math.max(1, Math.ceil(list.length / per));
  page = Math.min(Math.max(page, 0), pages - 1);

  const f = new ChestForm(`§8§lAuto Sell ${d.on ? "§r§a(ON)" : "§r§c(OFF)"}`);
  list.slice(page * per, page * per + per).forEach((def, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: def.icon,
      name: `§a✔ §f${def.name}`,
      lore: [`§c§lSell §r${fmtSell(sellPriceFor(player, def))} §7each`, "", "§cClick to remove"],
      onClick: (p) => {
        toggleItem(p, def.id);
        openAutoSell(p, page);
      },
    });
  });
  if (!list.length) {
    f.set(22, {
      icon: getIcon("minecraft:hopper"),
      name: "§eNo items yet",
      lore: ["§fClick an item in your inventory", "below to add it,", "§for use §aAdd Items§f."],
    });
  }

  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openSell(p) });
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => openAutoSell(p, page - 1) });
  f.set(47, {
    icon: getIcon("minecraft:chest"),
    name: "§a§lAdd Items",
    lore: ["Pick items from the shop list", "", "§eClick to choose"],
    onClick: (p) => pickCategory(p),
  });
  f.set(49, {
    icon: d.on ? ON_ICON : OFF_ICON,
    name: d.on ? "§a§lAUTO SELL: ON" : "§c§lAUTO SELL: OFF",
    lore: [
      `${list.length} items selected`,
      `Earned so far: ${fmt(d.earned ?? 0)}`,
      "",
      d.on ? "§eClick to turn OFF" : "§eClick to turn ON",
    ],
    onClick: (p) => {
      const x = load(p);
      x.on = !x.on;
      save(p, x);
      ok(p, `Auto sell is now ${x.on ? "§aON" : "§cOFF"}`);
      openAutoSell(p, page);
    },
  });
  f.set(51, {
    icon: getIcon("minecraft:lava_bucket"),
    name: "§c§lClear All",
    lore: ["Remove every item", "", "§eClick to clear"],
    onClick: (p) => {
      const x = load(p);
      x.items = [];
      save(p, x);
      ok(p, "Auto-sell list cleared.");
      openAutoSell(p, 0);
    },
  });
  if (page < pages - 1) f.set(52, { icon: ICON.next, name: "§eNext Page", onClick: (p) => openAutoSell(p, page + 1) });
  f.set(50, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });

  autoSellInventory(f, () => (p) => openAutoSell(p, page));
  f.bottomBar().show(player);
}

// Inventory part: click any item to add/remove it from auto sell
function autoSellInventory(form, back) {
  return form.inventory(
    (it) => {
      const def = sellable(it.typeId);
      if (!def) return {};
      return { lore: ["§eClick to toggle auto sell"] };
    },
    (p, _slot, it) => {
      toggleItem(p, it.typeId);
      back()(p);
    }
  );
}

function pickCategory(player) {
  const f = new ChestForm("§8§lAuto Sell §r§8» Choose");
  const cats = shopCategories()
    .map((c) => ({ ...c, items: c.items.filter((i) => i.sell > 0) }))
    .filter((c) => c.items.length);
  cats.slice(0, 45).forEach((c, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: c.icon,
      name: c.name,
      lore: [`${c.items.length} sellable items`, "", "§eClick to open"],
      onClick: (p) => pickItems(p, c, 0),
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openAutoSell(p) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  autoSellInventory(f, () => (p) => pickCategory(p));
  f.bottomBar().show(player);
}

function pickItems(player, cat, page) {
  const selected = settings(player).set;
  const per = PAGE_SLOTS.length;
  const pages = Math.max(1, Math.ceil(cat.items.length / per));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§l${cat.name.replace(/§./g, "")} §r§8(${page + 1}/${pages})`);
  cat.items.slice(page * per, page * per + per).forEach((def, i) => {
    const on = selected.has(def.id);
    f.set(PAGE_SLOTS[i], {
      icon: def.icon,
      name: on ? `§a✔ §f${def.name}` : `§f${def.name}`,
      lore: [`§c§lSell §r${fmtSell(sellPriceFor(player, def))} §7each`, on ? "§aAuto sell: ON" : "§7Auto sell: OFF", "", on ? "§cClick to remove" : "§eClick to add"],
      onClick: (p) => {
        toggleItem(p, def.id);
        pickItems(p, cat, page);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => pickCategory(p) });
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => pickItems(p, cat, page - 1) });
  f.set(49, { icon: getIcon("minecraft:hopper"), name: "§6My Auto Sell List", lore: ["§eClick to open"], onClick: (p) => openAutoSell(p) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => pickItems(p, cat, page + 1) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  autoSellInventory(f, () => (p) => pickItems(p, cat, page));
  f.bottomBar().show(player);
}

export function autoSellCommand(player, mode) {
  if (mode === "on" || mode === "off") {
    const d = load(player);
    d.on = mode === "on";
    save(player, d);
    return ok(player, `Auto sell is now ${d.on ? "§aON" : "§cOFF"}`);
  }
  openAutoSell(player);
}
