import { system } from "@minecraft/server";
import { ActionFormData, FormCancelationReason } from "@minecraft/server-ui";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { prettyName } from "./utils.js";
import { T, isArabic } from "./i18n.js";

// This flag in the form title tells the resource pack to draw a double chest instead of a normal form.
const CHEST_FLAG = "§c§h§e§s§t";

// Layout (same as a Java double chest):
//   buttons  0-53  → the chest (6 rows x 9)
//   buttons 54-62  → invisible gap row with the "Inventory" label
//   buttons 63-89  → player inventory (container slots 9-35)
//   buttons 90-98  → player hotbar   (container slots 0-8)
export const SIZE = 54;
const GAP = "x   #"; // gap row between chest and inventory (the pack draws nothing there)
const INV_START = 63;
const INV_ORDER = [];
for (let i = 9; i < 36; i++) INV_ORDER.push(i);
for (let i = 0; i < 9; i++) INV_ORDER.push(i);

export const GLASS = "textures/smp/pane_gray";
export const GLASS_DARK = "textures/smp/pane_black";

// 45 slots (rows 0-4) used for item lists; row 5 holds the buttons
export const PAGE_SLOTS = [];
for (let i = 0; i < 45; i++) PAGE_SLOTS.push(i);

// 28 inner slots (rows 1-4, columns 1-7) used for content
export const INNER_SLOTS = [];
for (let r = 1; r <= 4; r++) for (let c = 1; c <= 7; c++) INNER_SLOTS.push(r * 9 + c);

/** Show a form, retrying while the player has another screen open (e.g. chat after typing a command). */
export async function showForced(player, form, tries = 200) {
  for (let i = 0; i < tries; i++) {
    if (!player.isValid) return undefined;
    const res = await form.show(player);
    if (res.cancelationReason !== FormCancelationReason.UserBusy) return res;
    await system.waitTicks(5);
  }
  return undefined;
}

// item info shown when you hover / hold an item of your inventory in any menu
// (the shop registers the price part, see shop.js)
let priceInfo = () => [];
export const setPriceInfo = (fn) => (priceInfo = fn);
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
function itemInfo(player, item) {
  const out = [];
  try {
    for (const e of item.getComponent("minecraft:enchantable")?.getEnchantments() ?? []) {
      const id = e.type.id.replace("minecraft:", "");
      out.push(`§d${id.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase())} ${ROMAN[e.level] ?? e.level}`);
    }
  } catch {}
  try {
    const d = item.getComponent("minecraft:durability");
    if (d && d.damage > 0) out.push(`§7Durability: §f${d.maxDurability - d.damage}§7/${d.maxDurability}`);
  } catch {}
  return [...out, ...priceInfo(player, item)];
}

/** columns for k things in one row, exactly centered (an even number leaves the middle column free) */
export function rowCols(k) {
  if (k >= 9) return [0, 1, 2, 3, 4, 5, 6, 7, 8];
  if (k % 2) return Array.from({ length: k }, (_, i) => 4 - (k - 1) / 2 + i);
  const half = k / 2;
  return [...Array.from({ length: half }, (_, i) => 4 - half + i), ...Array.from({ length: half }, (_, i) => 5 + i)];
}
/** slots for n things, centered in rows of `perRow` starting at `firstRow` */
export function centerSlots(n, firstRow = 1, perRow = 7, rows = 4) {
  const out = [];
  for (let r = 0; r < rows && out.length < n; r++) {
    const k = Math.min(perRow, n - out.length);
    for (const col of rowCols(k)) out.push((firstRow + r) * 9 + col);
  }
  return out;
}

export function itemName(item) {
  if (item.nameTag) return "§o" + item.nameTag;
  return prettyName(item.typeId.startsWith("minecraft:") ? item.typeId : item.typeId.replace(/^[^:]*:/, ""));
}

/**
 * Java-style double chest.
 *  slot item: { icon, name, lore: string[], amount, roman ("III"), green (green slot), onClick(player), close: true }
 *  inventory(info, click): info(item) → { lore, icon? }, click(player, slotIndex, item)
 */
export class ChestForm {
  constructor(title) {
    this.title = title;
    this.slots = new Array(SIZE).fill(undefined);
    this.invInfo = undefined;
    this.invClick = undefined;
  }

  set(slot, item) {
    if (slot >= 0 && slot < SIZE) this.slots[slot] = item;
    return this;
  }

  inventory(info, click) {
    this.invInfo = info;
    this.invClick = click;
    return this;
  }

  /** (kept for old calls) the gray / black glass filler is gone: empty slots stay empty. */
  bottomBar() {
    return this;
  }
  border() {
    return this;
  }

  /** fill every empty slot with gray stained glass (like a Java server menu) */
  fillGlass(icon = "textures/blocks/glass_gray") {
    for (let i = 0; i < this.slots.length; i++) if (!this.slots[i]) this.slots[i] = { icon, name: "" };
    return this;
  }

  async show(player) {
    if (!player.isValid) return;
    // Arabic players: the texts are translated here (item names stay as they are)
    const tr = isArabic(player) ? (t, max) => T(player, t, max) : undefined;
    const form = new ActionFormData().title(CHEST_FLAG + (tr ? tr(this.title, 60) : this.title));
    // chest slots: the info box opens downwards; your inventory below: upwards
    for (const s of this.slots) form.button(encode(s, false, tr), s?.icon || undefined);
    for (let i = 0; i < 9; i++) form.button(GAP);

    const container = player.getComponent("minecraft:inventory")?.container;
    const invItems = INV_ORDER.map((slot) => container?.getItem(slot));
    for (const item of invItems) {
      if (!item) {
        form.button(encode(undefined, true));
        continue;
      }
      const info = this.invInfo?.(item) ?? {};
      const icon = info.icon ?? getIcon(item.typeId) ?? UNKNOWN_ICON;
      // our own item info: enchantments, durability, sell price each + for this stack, then the menu's lines
      let base = [];
      try {
        base = itemInfo(player, item);
      } catch {}
      const extra = (info.lore ?? []).filter((l) => l !== undefined);
      const lore = [...base, ...(base.length && extra.length ? [""] : []), ...extra];
      form.button(encode({ name: itemName(item), lore, amount: item.amount, keepName: true }, true, tr), icon);
    }

    const res = await showForced(player, form);
    if (!res || res.canceled || res.selection === undefined) return;
    const sel = res.selection;

    try {
      if (sel < SIZE) {
        const slot = this.slots[sel];
        if (slot?.close) return;
        if (slot?.onClick) return void (await slot.onClick(player));
      } else if (sel >= INV_START) {
        const item = invItems[sel - INV_START];
        const slotIndex = INV_ORDER[sel - INV_START];
        if (item && this.invClick) return void (await this.invClick(player, slotIndex, item));
      }
    } catch (e) {
      console.error(`[New SMP] menu error: ${e}\n${e?.stack ?? ""}`);
      player.sendMessage(T(player, "§cSomething went wrong. Please try again.", 46));
      return;
    }
    // Clicked glass / info / empty slot → keep the chest open, like Java
    return this.show(player);
  }
}

// Button text read by the resource pack (tools/gen_ui.py):
//   zone (1 char: "c" normal slot, "g" green slot — "d" / "h" the same in the lower rows,
//         where the info box opens upwards — "x" no slot)
//   + count (3 chars: a number or I / II / III / IV / V)
//   + "~" and the info text, or "#" when there is no info box.
// The text must NOT start with a digit: Minecraft's UI would read it as a number.
function encode(s, lower = false, tr) {
  if (!s) return (lower ? "d" : "c") + "   #";
  const zone = s.green ? (lower ? "h" : "g") : lower ? "d" : "c";
  const count = s.roman ? String(s.roman).slice(0, 3).padStart(3, " ") : s.amount && s.amount > 1 ? String(Math.min(s.amount, 99)).padStart(3, " ") : "   ";
  if (!s.name && !(s.lore && s.lore.length)) return zone + count + "#";
  let text = (tr && !s.keepName ? tr(s.name ?? "", 30) : s.name ?? "").replace(/~/g, "-");
  if (s.lore && s.lore.length) text += "\n" + s.lore.map((l) => "§r§7" + (tr ? tr(String(l), 30) : String(l)).replace(/~/g, "-")).join("\n");
  return zone + count + "~" + text;
}
