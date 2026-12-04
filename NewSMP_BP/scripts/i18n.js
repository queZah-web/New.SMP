// ======================================================================
//  ARABIC (Fusha) FOR THE MENUS
//  Same method as the Arabic mod: nothing in the code changes, the finished
//  text is translated at the moment it is SHOWN, and only for players whose
//  language is Arabic (the default; English can be chosen in /settings).
//   * A text is cut at its colour codes (§a, §l...) and every piece is looked
//     up in i18ndict.js ({} = a value: a number, a name, a price...).
//   * Item names, rank names and player names are never translated (they are
//     not in the dictionary; item names are also removed from it on start).
//   * Arabic lines are shaped and written right-to-left with arText().
//   * Used by: every chest menu (ChestForm), every form (ModalFormData below)
//     and the ✔ / ✘ messages (ok / fail). Chat, ranks, holograms, the
//     dashboard and the action bar are NOT touched.
// ======================================================================
import { ItemTypes } from "@minecraft/server";
import { ModalFormData as RealModal } from "@minecraft/server-ui";
import { AR } from "./i18ndict.js";
import { arText } from "./arabic.js";

const HAS_AR = /[؀-ۿﭐ-﷿ﹰ-﻿]/;
const LANG_KEY = "smp:lang";

// ---------------------------------------------------------------- language of a player
const langCache = new Map();
/** "ar" (default) or "en" */
export function getLang(player) {
  if (!player) return "en";
  let l = langCache.get(player.id);
  if (l === undefined) {
    try {
      l = player.getDynamicProperty(LANG_KEY) === "en" ? "en" : "ar";
    } catch {
      l = "ar";
    }
    langCache.set(player.id, l);
  }
  return l;
}
export function setLang(player, lang) {
  const l = lang === "en" ? "en" : "ar";
  try {
    player.setDynamicProperty(LANG_KEY, l === "en" ? "en" : undefined);
  } catch {}
  langCache.set(player.id, l);
  return l;
}
export const isArabic = (player) => getLang(player) === "ar";

// ---------------------------------------------------------------- dictionary
const EXACT = new Map(); // text -> Arabic
const TEMPLATES = new Map(); // first letter of the text -> [{ re, ar }]
const FREE = []; // templates that start with a value
let ready = false;

function build() {
  ready = true;
  // never translate an item name (or a rank name) even if it looks like a menu word
  const keep = new Set(["SILVER", "GOLD", "EMERALD", "DIAMOND", "NETHERITE", "MASTER", "MASTER II", "MASTER III", "LEGEND"]);
  try {
    for (const t of ItemTypes.getAll()) {
      const id = t.id.replace(/^minecraft:/, "");
      keep.add(id.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" "));
      keep.add(id.split("_").map((w) => (["of", "the", "on", "a", "and"].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" "));
    }
  } catch {}
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const derived = [];
  for (const [en, ar] of Object.entries(AR)) {
    if (keep.has(en)) continue;
    if (!en.includes("{}")) {
      EXACT.set(en, ar);
      continue;
    }
    // "Cost: {}" also gives "Cost:" (the value often comes after its own colour code)
    const lit = en.replace(/\{\}/g, "").trim();
    if (/^\{\}/.test(en) !== /\{\}$/.test(en) && /[A-Za-z]{2}/.test(lit) && (en.match(/\{\}/g) ?? []).length === 1) {
      derived.push([lit, ar.replace("{}", "").replace(/\s+/g, " ").trim()]);
    }
    const parts = en.split("{}");
    const re = new RegExp("^" + parts.map(esc).join("(.+?)") + "$");
    const t = { re, ar };
    const first = parts[0].charAt(0);
    if (first) {
      if (!TEMPLATES.has(first)) TEMPLATES.set(first, []);
      TEMPLATES.get(first).push(t);
    } else FREE.push(t);
  }
  for (const [en, ar] of derived) if (!EXACT.has(en) && !keep.has(en)) EXACT.set(en, ar);
}

/** one piece of text (no colour codes inside) */
function piece(s, deep = 0) {
  const ex = EXACT.get(s);
  if (ex !== undefined) return ex;
  if (!/[A-Za-z]{2}/.test(s)) return s;
  const list = TEMPLATES.get(s.charAt(0));
  for (const lists of [list, FREE]) {
    if (!lists) continue;
    for (const t of lists) {
      const m = t.re.exec(s);
      if (!m) continue;
      let i = 1;
      return t.ar.replace(/\{\}/g, () => {
        const v = m[i++] ?? "";
        return deep < 1 ? piece(v, deep + 1) : v;
      });
    }
  }
  return s;
}

// "5m" -> "5د" ... only on lines that became Arabic
const UNITS = { d: "ي", h: "س", m: "د", s: "ث" };
function units(line) {
  return line.replace(/(?<![\w.$§])(\d+)([dhms])(?![A-Za-z])/g, (_, n, u) => n + UNITS[u]);
}

/** one line: every piece between colour codes */
function line1(line) {
  if (!line || HAS_AR.test(line)) return line; // already Arabic
  let changed = false;
  const out = line.split(/(§.)/).map((p, i) => {
    if (i % 2 === 1 || !p) return p;
    const m = /^(\s*)(.*?)(\s*)$/s.exec(p);
    if (!m[2]) return p;
    const tr = piece(m[2]);
    if (tr === m[2]) return p;
    changed = true;
    return m[1] + tr + m[3];
  }).join("");
  return changed ? units(out) : line;
}

const cache = new Map();
/** the Arabic of a text (several lines allowed), ready to be shown; max = letters per line before it is cut */
export function arabic(text, max = 30) {
  if (typeof text !== "string" || !text) return text;
  if (!ready) build();
  const key = max + "\u0000" + text;
  const c = cache.get(key);
  if (c !== undefined) return c;
  let res = text;
  try {
    res = text.split("\n").map((ln) => {
      const tr = line1(ln);
      return tr !== ln ? arText(tr, max) : ln;
    }).join("\n");
  } catch {
    res = text;
  }
  if (cache.size > 6000) cache.clear();
  cache.set(key, res);
  return res;
}

/** translate for this player (unchanged for English players) */
export function T(player, text, max = 30) {
  return isArabic(player) ? arabic(text, max) : text;
}

// ---------------------------------------------------------------- forms
// Use like the normal ModalFormData: the calls are kept and the real form is
// made in show(player), translated for that player. Typed values (defaultValue)
// are never translated.
const TR_ARGS = { title: [0], label: [0], header: [0], textField: [0, 1], dropdown: [0, 1], slider: [0], toggle: [0], submitButton: [0] };
export class ModalFormData {
  constructor() {
    this.calls = [];
  }
  show(player) {
    const f = new RealModal();
    const ar = isArabic(player);
    const tr = (v, max) => (typeof v === "string" ? arabic(v, max) : Array.isArray(v) ? v.map((x) => tr(x, 40)) : v);
    for (const [m, a] of this.calls) {
      let args = a;
      if (ar && TR_ARGS[m]) {
        args = a.map((v, i) => (TR_ARGS[m].includes(i) ? tr(v, m === "title" ? 60 : 40) : v));
        // a tooltip in the options
        const o = args[args.length - 1];
        if (o && typeof o === "object" && !Array.isArray(o) && typeof o.tooltip === "string") args[args.length - 1] = { ...o, tooltip: arabic(o.tooltip, 40) };
      }
      f[m](...args);
    }
    return f.show(player);
  }
}
for (const m of ["title", "label", "header", "divider", "textField", "dropdown", "slider", "toggle", "submitButton"]) {
  ModalFormData.prototype[m] = function (...a) {
    this.calls.push([m, a]);
    return this;
  };
}
