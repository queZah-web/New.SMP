import { system, world } from "@minecraft/server";

// ======================================================================
//  NOTIFICATIONS — one line just above the hearts and the food bar
//  (sales "+$12.5K", purchases "-$300", teleport countdowns, auto sell,
//  combat, kills...), coloured, with a smooth fade out.
//
//  How it reaches the screen: the HUD can only read text the script sends.
//  The actionbar is used by the saturation bar (regen.js), so notifications
//  ride on the TITLE together with the dashboard (dashboard.js):
//     title = "QN" + kind + step + 40 characters of message (ASCII, centred)
//             + the dashboard part ("§s§b..." + server name)
//  The resource pack (tools/gen_hud.py) only CUTS the start of the title
//  ('%.44s'), which works for every text, and shows it in the colour of the
//  kind, more and more transparent while it fades (step 1..8).
// ======================================================================
export const NOTE_LEN = 40;
export const KINDS = { g: "green", r: "red", y: "gold", p: "purple", b: "aqua", w: "white" };
const SHOW_TICKS = 50; // fully visible for 2.5 s
const FADE_STEPS = 8; // then 8 fading frames, 2 ticks each (0.4 s)
const notes = new Map(); // playerId -> { text, kind, t0, sum, sale }
let redraw = () => {};
/** dashboard.js gives the function that sends the title */
export const setNoteRedraw = (fn) => (redraw = fn);

// "§aSold §e64x Iron§r for $1,234" -> "Sold 64x Iron for $1,234"
function ascii(t) {
  return String(t ?? "")
    .replace(/§./g, "")
    .replace(/\n/g, " - ")
    .replace(/[▮▰▱]/g, "|")
    .replace(/[✦★☆✔✘⚔☾🌍⚑👑💰🛒➜→»]/gu, (c) => ({ "✔": "+", "✘": "x", "→": ">", "➜": ">", "»": ">" })[c] ?? "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/QQ+|QN/g, "Q")
    .replace(/\s+/g, " ")
    .trim();
}
// the colour of a message from its first colour code
function kindOf(msg) {
  const m = /§([0-9a-fk-u])/.exec(String(msg));
  const c = m ? m[1] : "f";
  if (c === "c" || c === "4" || c === "m") return "r";
  if (c === "a" || c === "2" || c === "q") return "g";
  if (c === "e" || c === "6" || c === "g" || c === "p") return "y";
  if (c === "d" || c === "5" || c === "u") return "p";
  if (c === "b" || c === "3" || c === "s" || c === "9") return "b";
  return "w";
}

/** show a notification (kind: g r y p b w, or picked from the message colour) */
export function notify(player, msg, kind) {
  const text = ascii(msg).slice(0, NOTE_LEN);
  if (!text) {
    notes.delete(player.id);
  } else notes.set(player.id, { text, kind: KINDS[kind] ? kind : kindOf(msg), t0: system.currentTick });
  try {
    redraw(player);
  } catch {}
}

/** "+$565.94K" for a sale, "-$300" for a purchase; sales close together add up */
export function moneyFx(player, amount, buy = false) {
  amount = Math.floor(amount);
  if (!(amount > 0)) return;
  const prev = notes.get(player.id);
  const live = prev && prev.sale && prev.buy === buy && step(player) !== null;
  const sum = (live ? prev.sum : 0) + amount;
  notes.set(player.id, { text: (buy ? "-$" : "+$") + short(sum), kind: buy ? "r" : "g", t0: system.currentTick, sale: true, buy, sum });
  try {
    redraw(player);
  } catch {}
}
function short(n) {
  const U = [["T", 1e12], ["B", 1e9], ["M", 1e6], ["K", 1e3]];
  for (const [u, v] of U) if (n >= v) return String(Number((n / v).toFixed(2))) + u;
  return String(n);
}

/** 0 = fully visible, 1..8 = fading, null = nothing */
function step(player) {
  const n = notes.get(player.id);
  if (!n) return null;
  const age = system.currentTick - n.t0;
  if (age < SHOW_TICKS) return 0;
  const k = Math.floor((age - SHOW_TICKS) / 2) + 1;
  if (k > FADE_STEPS) {
    notes.delete(player.id);
    return null;
  }
  return k;
}

/** the 44 characters at the start of the title (always there, spaces when nothing shows) */
export function noteField(player) {
  const k = step(player);
  if (k === null) return "QNw0" + " ".repeat(NOTE_LEN);
  const n = notes.get(player.id);
  const t = n.text;
  const left = Math.floor((NOTE_LEN - t.length) / 2);
  return "QN" + n.kind + k + (" ".repeat(left) + t).padEnd(NOTE_LEN, " ");
}
/** is a notification on the screen now (it needs a title with a longer stay) */
export const hasNote = (player) => step(player) !== null;

// while a notification fades: a new frame every 2 ticks (the last one removes it)
system.runInterval(() => {
  if (!notes.size) return;
  for (const [id, n] of notes) {
    const age = system.currentTick - n.t0;
    if (age < SHOW_TICKS - 1) continue;
    const p = world.getAllPlayers().find((x) => x.id === id);
    if (!p) {
      notes.delete(id);
      continue;
    }
    try {
      redraw(p);
    } catch {}
  }
}, 2);
world.afterEvents.playerLeave.subscribe(({ playerId }) => notes.delete(playerId));
