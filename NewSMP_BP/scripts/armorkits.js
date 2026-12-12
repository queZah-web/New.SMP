// ======================================================================
//  ARMOR KITS (/shop → Armor Kits)
//   * Maxed Diamond / Netherite kit: all 4 pieces with the best enchantments
//     (Protection IV, Unbreaking III, Mending + Respiration III, Aqua Affinity,
//     Swift Sneak III, Feather Falling IV, Depth Strider III, Soul Speed III).
//     Or one maxed piece. Price = the piece in the shop + its enchantments at
//     the enchantment shop prices (rank discount like everywhere).
//   * Colored leather armor: pick ANY color (16 dye colors or a custom one
//     with a #hex code / red-green-blue sliders), a different color for each
//     piece if you want, plain or maxed.
//  Netherite follows the netherite lock; disabled enchantments are skipped.
// ======================================================================
import { ItemStack } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, centerSlots, showForced } from "./chestui.js";
import { applyAll, enchEnabled, enchPrice, enchList, roman } from "./enchants.js";
import { shopItem, buyPriceFor, kitLimitLeft, kitLimitUse } from "./shop.js";
import { discounted, discountLore, was } from "./playerranks.js";
import { nethLocked, lockText } from "./special.js";
import { balanceItem, getMoney, takeMoney } from "./economy.js";
import { moneyFx } from "./notify.js";
import { getIcon } from "./icons.js";
import { ICON, fail, fmt, ok, getContainer } from "./utils.js";
import { log } from "./logs.js";

export const PARTS = [
  ["helmet", "Helmet"],
  ["chestplate", "Chestplate"],
  ["leggings", "Leggings"],
  ["boots", "Boots"],
];
const ALL = [["protection", 4], ["unbreaking", 3], ["mending", 1]];
const EXTRA = {
  helmet: [["respiration", 3], ["aqua_affinity", 1]],
  chestplate: [],
  leggings: [["swift_sneak", 3]],
  boots: [["feather_falling", 4], ["depth_strider", 3], ["soul_speed", 3]],
};
const MAT_NAME = { diamond: "§b§lDiamond", netherite: "§8§lNetherite", leather: "§6§lLeather" };

// 16 dye colors (Bedrock leather dye colors)
export const DYES = [
  ["white", "White", 0xf9fffe], ["light_gray", "Light Gray", 0x9d9d97], ["gray", "Gray", 0x474f52], ["black", "Black", 0x1d1d21],
  ["brown", "Brown", 0x835432], ["red", "Red", 0xb02e26], ["orange", "Orange", 0xf9801d], ["yellow", "Yellow", 0xfed83d],
  ["lime", "Lime", 0x80c71f], ["green", "Green", 0x5e7c16], ["cyan", "Cyan", 0x169c9c], ["light_blue", "Light Blue", 0x3ab3da],
  ["blue", "Blue", 0x3c44aa], ["purple", "Purple", 0x8932b8], ["magenta", "Magenta", 0xc74ebd], ["pink", "Pink", 0xf38baa],
];
const LEATHER_DEFAULT = 0xa06540;
const hex = (c) => "#" + c.toString(16).padStart(6, "0").toUpperCase();
const colorName = (c) => DYES.find((d) => d[2] === c)?.[1] ?? hex(c);
const toRgb = (c) => ({ red: ((c >> 16) & 255) / 255, green: ((c >> 8) & 255) / 255, blue: (c & 255) / 255 });
// the nearest dye (for the icon of a custom color)
function nearestDye(c) {
  let best = DYES[0], bd = Infinity;
  for (const d of DYES) {
    const dr = ((c >> 16) & 255) - ((d[2] >> 16) & 255), dg = ((c >> 8) & 255) - ((d[2] >> 8) & 255), db = (c & 255) - (d[2] & 255);
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bd) {
      bd = dist;
      best = d;
    }
  }
  return best;
}
const dyeIcon = (c) => getIcon(`minecraft:${nearestDye(c)[0]}_dye`);

/** the maxed enchantments of a piece (only the ones that are on in the enchantment shop) */
export function maxSel(part) {
  const sel = {};
  for (const [id, lv] of [...ALL, ...EXTRA[part]]) {
    if (!enchEnabled(id)) continue;
    sel[id] = Math.min(lv, enchList().get(id)?.max ?? lv);
  }
  return sel;
}
const enchCost = (sel) => Object.entries(sel).reduce((s, [id, lv]) => s + enchPrice(id, lv), 0);
const enchLines = (sel) => Object.entries(sel).map(([id, lv]) => `§d${enchList().get(id)?.name ?? id}${(enchList().get(id)?.max ?? 1) > 1 ? " " + roman(lv) : ""}`);

/** price of one piece: { item, now (with discount), full (without), sel } or undefined */
function piece(player, mat, part, maxed = true) {
  const item = shopItem(`minecraft:${mat}_${part}`);
  if (!item) return undefined;
  const sel = maxed ? maxSel(part) : {};
  const e = enchCost(sel);
  return { item, sel, now: buyPriceFor(player, item) + discounted(player, e), full: item.buy + e };
}
const freeSlots = (player) => {
  const c = getContainer(player);
  if (!c) return 0;
  if (typeof c.emptySlotsCount === "number") return c.emptySlotsCount;
  let n = 0;
  for (let i = 0; i < c.size; i++) if (!c.getItem(i)) n++;
  return n;
};

function makeStack(p, color) {
  const st = new ItemStack(p.item.id, 1);
  if (Object.keys(p.sel).length && !applyAll(st, p.sel)) return undefined;
  if (color !== undefined) {
    try {
      const d = st.getComponent("minecraft:dyeable");
      if (d) d.color = toRgb(color);
    } catch {}
  }
  return st;
}

/** buy a list of pieces [{p, color, label}] at once (all or nothing) */
function buyPieces(player, list, what) {
  if (!list.length || list.some((x) => !x.p)) return fail(player, "That isn't sold in the shop right now."), false;
  if (list.some((x) => /netherite/.test(x.p.item.id)) && nethLocked()) return fail(player, `Netherite armor is locked for §e${lockText()}§r more.`), false;
  for (const x of list) {
    const need = list.filter((y) => y.p.item.id === x.p.item.id).length;
    if (kitLimitLeft(player, x.p.item) < need) return fail(player, `You reached the buy limit for §e${x.p.item.name}§r.`), false;
  }
  if (freeSlots(player) < list.length) return fail(player, `You need §e${list.length}§r free inventory slots.`), false;
  const total = list.reduce((s, x) => s + x.p.now, 0);
  if (getMoney(player) < total) return fail(player, `You need ${fmt(total)}§r to buy that.`), false;
  const stacks = list.map((x) => makeStack(x.p, x.color));
  if (stacks.some((s) => !s)) return fail(player, "Those enchantments don't fit together."), false;
  if (!takeMoney(player, total)) return fail(player, "Not enough money."), false;
  const c = getContainer(player);
  for (const s of stacks) {
    const rest = c?.addItem(s);
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
  for (const x of list) kitLimitUse(player, x.p.item, 1);
  moneyFx(player, total, true);
  ok(player, `Bought §e${what}§r for ${fmt(total)}`);
  log("BUY", player.name, `bought ${what} for $${total}`);
  return true;
}

/** a yes / no page before spending a lot */
function confirm(player, { icon, name, lore, now, full, onYes, back }) {
  const f = new ChestForm("§8§lConfirm purchase");
  f.set(4, balanceItem(player));
  f.set(22, { icon, name, lore: [...lore, "", ...discountLore(player), `§fTotal: ${was(full, now)}`] });
  f.set(29, {
    icon: "textures/smp/pane_lime",
    name: "§a§lBUY",
    lore: [`§fTotal: ${was(full, now)}`, "", getMoney(player) >= now ? "§eClick to buy" : "§cNot enough money"],
    onClick: (p) => {
      onYes(p);
      back(p);
    },
  });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lCancel", onClick: (p) => back(p) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

// ============================== main page ==============================
//  Row 1: [Diamond kit]  [helmet] [chest] [legs] [boots]
//  Row 2: [Netherite kit][helmet] [chest] [legs] [boots]
//  Row 3:            [🎨 Colored Leather Armor]
export function openKits(player, goBack) {
  const f = new ChestForm("§8§lShop » Armor Kits");
  const back = (p) => openKits(p, goBack);
  f.set(4, balanceItem(player));
  [["diamond", 1], ["netherite", 2]].forEach(([mat, row]) => {
    const locked = mat === "netherite" && nethLocked();
    const ps = PARTS.map(([part]) => piece(player, mat, part));
    const okAll = ps.every(Boolean);
    const now = okAll ? ps.reduce((s, p) => s + p.now, 0) : 0, full = okAll ? ps.reduce((s, p) => s + p.full, 0) : 0;
    const kitLore = ["§7All 4 pieces, maxed:", "§dProtection IV, Unbreaking III,", "§dMending §7+ the best extras", "§7for each piece", ""];
    f.set(row * 9 + 1, {
      icon: getIcon(`minecraft:${mat}_chestplate`),
      green: true,
      name: `${MAT_NAME[mat]} Kit §7(Maxed)`,
      lore: locked ? [...kitLore, `§cLocked for §e${lockText()}`] : okAll ? [...kitLore, `§fPrice: ${was(full, now)}`, "", "§eClick to buy"] : ["§cNot sold right now"],
      onClick: (p) => {
        if (locked) return fail(p, `Netherite armor is locked for §e${lockText()}§r more.`), back(p);
        if (!okAll) return back(p);
        confirm(p, {
          icon: getIcon(`minecraft:${mat}_chestplate`),
          name: `${MAT_NAME[mat]} Kit §7(Maxed)`,
          lore: PARTS.map(([, n], i) => `§f${n}: ${fmt(ps[i].now)}`),
          now, full, back,
          onYes: (q) => buyPieces(q, PARTS.map(([part]) => ({ p: piece(q, mat, part) })), `Maxed ${mat} kit`),
        });
      },
    });
    PARTS.forEach(([part, pname], i) => {
      const p = ps[i];
      f.set(row * 9 + 3 + i + (i >= 2 ? 1 : 0), {
        icon: getIcon(`minecraft:${mat}_${part}`),
        name: `${MAT_NAME[mat]} ${pname} §7(Maxed)`,
        lore: !p ? ["§cNot sold right now"] : [...enchLines(p.sel), "", locked ? `§cLocked for §e${lockText()}` : `§fPrice: ${was(p.full, p.now)}`, "", "§eClick to buy"],
        onClick: (q) => {
          if (locked) return fail(q, `Netherite armor is locked for §e${lockText()}§r more.`), back(q);
          if (!p) return back(q);
          confirm(q, {
            icon: getIcon(`minecraft:${mat}_${part}`),
            name: `${MAT_NAME[mat]} ${pname} §7(Maxed)`,
            lore: [`${p.item.name}: ${fmt(buyPriceFor(q, p.item))}`, ...enchLines(p.sel)],
            now: p.now, full: p.full, back,
            onYes: (r) => buyPieces(r, [{ p: piece(r, mat, part) }], `Maxed ${mat} ${part}`),
          });
        },
      });
    });
  });
  f.set(31, {
    icon: getIcon("minecraft:leather_chestplate"),
    name: "§d§l🎨 Colored Armor",
    lore: ["Leather armor in ANY color:", "16 dye colors or your own", "§f#hex§7 / red-green-blue color.", "A different color for each", "piece, plain or maxed.", "", "§eClick to open"],
    onClick: (p) => openLeather(p, newState(), goBack),
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

// ============================== colored leather ==============================
//  Row 1: the 4 pieces (click = choose its color)
//  Row 2: buy that piece
//  Row 3: [Paint all]  [Maxed: ON/OFF]  [Buy full set]
const newState = () => ({ colors: [LEATHER_DEFAULT, LEATHER_DEFAULT, LEATHER_DEFAULT, LEATHER_DEFAULT], maxed: false });
const PIECE_COLS = [1, 3, 5, 7];

function openLeather(player, st, goBack) {
  const f = new ChestForm("§8§lArmor Kits » Colored Armor");
  const re = (p, s = st) => openLeather(p, s, goBack);
  f.set(4, balanceItem(player));
  const ps = PARTS.map(([part]) => piece(player, "leather", part, st.maxed));
  PARTS.forEach(([part, pname], i) => {
    const p = ps[i], c = st.colors[i];
    f.set(9 + PIECE_COLS[i], {
      icon: getIcon(`minecraft:leather_${part}`),
      green: st.maxed,
      name: `§f§l${pname}`,
      lore: [`§7Color: §f${colorName(c)} §8${hex(c)}`, ...(st.maxed && p ? enchLines(p.sel) : ["§7Plain (no enchantments)"]), "", "§eClick to choose its color"],
      onClick: (q) => openPicker(q, st, [i], goBack),
    });
    f.set(18 + PIECE_COLS[i], {
      icon: dyeIcon(c),
      name: `§a§lBuy ${pname}`,
      lore: !p ? ["§cNot sold right now"] : [`§7${colorName(c)}${st.maxed ? " §d(Maxed)" : ""}`, `§fPrice: ${was(p.full, p.now)}`, "", getMoney(player) >= p.now ? "§eClick to buy" : "§cNot enough money"],
      onClick: (q) => {
        buyPieces(q, [{ p: piece(q, "leather", part, st.maxed), color: c }], `${colorName(c)}${st.maxed ? " maxed" : ""} leather ${part}`);
        re(q);
      },
    });
  });
  f.set(29, {
    icon: getIcon("minecraft:magenta_dye"),
    name: "§d§lPaint All",
    lore: ["One color for all 4 pieces", "", "§eClick to choose"],
    onClick: (q) => openPicker(q, st, [0, 1, 2, 3], goBack),
  });
  f.set(31, {
    icon: getIcon("minecraft:enchanted_book"),
    green: st.maxed,
    name: `§d§lMaxed: ${st.maxed ? "§aON" : "§cOFF"}`,
    lore: ["ON: every piece comes with", "§dProtection IV, Unbreaking III,", "§dMending §7+ the best extras", "(enchantment shop prices)", "", "§eClick to switch"],
    onClick: (q) => re(q, { ...st, maxed: !st.maxed }),
  });
  const okAll = ps.every(Boolean);
  const now = okAll ? ps.reduce((s, p) => s + p.now, 0) : 0, full = okAll ? ps.reduce((s, p) => s + p.full, 0) : 0;
  f.set(33, {
    icon: "textures/smp/pane_lime",
    name: "§a§lBuy Full Set",
    lore: okAll ? [...PARTS.map(([, n], i) => `§7${n}: §f${colorName(st.colors[i])}`), "", ...discountLore(player), `§fTotal: ${was(full, now)}`, "", getMoney(player) >= now ? "§eClick to buy" : "§cNot enough money"] : ["§cNot sold right now"],
    onClick: (q) => {
      buyPieces(q, PARTS.map(([part], i) => ({ p: piece(q, "leather", part, st.maxed), color: st.colors[i] })), `colored${st.maxed ? " maxed" : ""} leather set`);
      re(q);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openKits(p, goBack) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

function openPicker(player, st, idx, goBack) {
  const what = idx.length > 1 ? "All Pieces" : PARTS[idx[0]][1];
  const f = new ChestForm(`§8§lColor » ${what}`);
  const set = (p, c) => {
    const colors = st.colors.slice();
    for (const i of idx) colors[i] = c;
    openLeather(p, { ...st, colors }, goBack);
  };
  const cur = st.colors[idx[0]];
  const slots = centerSlots(DYES.length, 1, 6, 3);
  DYES.forEach(([id, name, c], i) => {
    f.set(slots[i], {
      icon: getIcon(`minecraft:${id}_dye`),
      green: c === cur,
      name: `§f§l${name}`,
      lore: [`§8${hex(c)}`, "", "§eClick to pick"],
      onClick: (p) => set(p, c),
    });
  });
  f.set(39, {
    icon: getIcon("minecraft:name_tag"),
    name: "§b§lCustom Color (#hex)",
    lore: ["Type any color code,", "like §f#FF0000§7 or §f00FFAA", "", "§eClick to type"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Custom Color").textField("Color code (#RRGGBB)", "#FF0000", { defaultValue: hex(cur) }));
      if (!res || res.canceled) return openPicker(p, st, idx, goBack);
      const t = String(res.formValues[0] ?? "").trim().replace(/^#/, "");
      if (!/^[0-9a-fA-F]{6}$/.test(t)) return fail(p, "Use 6 letters/numbers like §e#FF0000§r."), openPicker(p, st, idx, goBack);
      set(p, parseInt(t, 16));
    },
  });
  f.set(41, {
    icon: getIcon("minecraft:red_dye"),
    name: "§c§lR §a§lG §9§lB §f§lSliders",
    lore: ["Mix your own color with", "red, green and blue", "", "§eClick to mix"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Mix a Color")
        .slider("§cRed", 0, 255, { valueStep: 5, defaultValue: (cur >> 16) & 255 })
        .slider("§aGreen", 0, 255, { valueStep: 5, defaultValue: (cur >> 8) & 255 })
        .slider("§9Blue", 0, 255, { valueStep: 5, defaultValue: cur & 255 }));
      if (!res || res.canceled) return openPicker(p, st, idx, goBack);
      const [r, g, b] = res.formValues.map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))));
      set(p, (r << 16) | (g << 8) | b);
    },
  });
  f.set(40, { icon: dyeIcon(cur), name: `§7Now: §f${colorName(cur)}`, lore: [`§8${hex(cur)}`] });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openLeather(p, st, goBack) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}
