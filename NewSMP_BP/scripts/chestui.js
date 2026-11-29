import { system } from "@minecraft/server";
import { ActionFormData, FormCancelationReason } from "@minecraft/server-ui";

// This flag in the form title tells the resource pack to draw a chest instead of a normal form.
const CHEST_FLAG = "§c§h§e§s§t";
export const SIZE = 54; // 6 rows x 9 columns (double chest)
export const GLASS = "textures/blocks/glass_gray";

// 28 inner slots (rows 1-4, columns 1-7) used for content
export const INNER_SLOTS = [];
for (let r = 1; r <= 4; r++) for (let c = 1; c <= 7; c++) INNER_SLOTS.push(r * 9 + c);

/**
 * Show a form, retrying while the player has another screen open (e.g. chat after typing a command).
 */
export async function showForced(player, form, tries = 200) {
  for (let i = 0; i < tries; i++) {
    if (!player.isValid) return undefined;
    const res = await form.show(player);
    if (res.cancelationReason !== FormCancelationReason.UserBusy) return res;
    await system.waitTicks(5);
  }
  return undefined;
}

/**
 * Java-style chest menu.
 * Slot item: { icon, name, lore: string[], amount, onClick(player) }
 */
export class ChestForm {
  constructor(title) {
    this.title = title;
    this.slots = new Array(SIZE).fill(undefined);
  }

  set(slot, item) {
    if (slot >= 0 && slot < SIZE) this.slots[slot] = item;
    return this;
  }

  /** Fill every empty slot on the outer edge with glass panes. */
  border(icon = GLASS) {
    for (let i = 0; i < SIZE; i++) {
      const r = Math.floor(i / 9), c = i % 9;
      const edge = r === 0 || r === 5 || c === 0 || c === 8;
      if (edge && !this.slots[i]) this.slots[i] = { icon, name: "" };
    }
    return this;
  }

  /** Fill every empty slot with glass panes. */
  fill(icon = GLASS) {
    for (let i = 0; i < SIZE; i++) if (!this.slots[i]) this.slots[i] = { icon, name: "" };
    return this;
  }

  async show(player) {
    const form = new ActionFormData().title(CHEST_FLAG + this.title);
    for (const s of this.slots) form.button(encode(s), s?.icon || undefined);
    const res = await showForced(player, form);
    if (!res || res.canceled || res.selection === undefined) return false;
    const slot = this.slots[res.selection];
    if (slot?.onClick) await slot.onClick(player);
    return true;
  }
}

// Button text layout read by the resource pack: 2 chars stack count + "~" + tooltip text
function encode(s) {
  if (!s) return "  ~";
  const amount = s.amount && s.amount > 1 ? String(Math.min(s.amount, 99)).padStart(2, " ") : "  ";
  let text = s.name ?? "";
  if (s.lore && s.lore.length) text += "\n" + s.lore.map((l) => "§r§7" + l).join("\n");
  return amount + "~" + text;
}
