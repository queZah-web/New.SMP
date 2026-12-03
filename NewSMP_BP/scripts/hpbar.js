import { system, world, MolangVariableMap } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, ok } from "./utils.js";

// ======================================================================
//  HEALTH BARS — over players, monsters and animals (/healthbar, /settings)
//   Drawn with particles that ONLY YOU see (player.spawnParticle), so every
//   player picks their own look, or switches them off. Nothing is put on
//   the mobs (no name tags: they still despawn normally, no lag from that).
//   • a framed bar with a shine, coloured by health (green → yellow → red)
//     or one colour, with "87%" and a heart over it
//   • a white "damage" part that shrinks a moment after a hit
//   • the bar moves WITH the mob (the particle gets the mob's speed)
//   • styles: Bar + %, Segments + %, Bar + HP (14/20), Hearts only, Bar only
//   • show: players & mobs / players / mobs — always / only hurt / only the
//     one you look at — size, distance
//   • never over invisible players / mobs, never your own
//   Light: the closest 6 only, nearby mobs looked up twice a second.
// ======================================================================
export const HB_STYLE = ["Bar + %", "Segments + %", "Bar + HP", "Hearts only", "Bar only"];
export const HB_COLOR = [
  ["Health Colours", "minecraft:lime_dye", null, "§a"],
  ["Red", "minecraft:red_dye", [0.92, 0.16, 0.2], "§c"],
  ["Green", "minecraft:green_dye", [0.3, 0.86, 0.25], "§a"],
  ["Aqua", "minecraft:light_blue_dye", [0.25, 0.8, 1], "§b"],
  ["Gold", "minecraft:yellow_dye", [1, 0.76, 0.15], "§6"],
  ["Purple", "minecraft:purple_dye", [0.7, 0.35, 1], "§d"],
  ["Pink", "minecraft:pink_dye", [1, 0.45, 0.72], "§d"],
  ["White", "minecraft:white_dye", [0.95, 0.95, 0.95], "§f"],
];
export const HB_SHOW = ["Players & Mobs", "Only Players", "Only Mobs"];
export const HB_WHEN = ["Always", "Only when hurt", "Only what I look at"];
export const HB_SIZE = [["Small", 0.75], ["Normal", 1], ["Big", 1.3]];
export const HB_RANGE = [8, 12, 16, 24];
const DEF = { on: true, style: 0, color: 0, show: 0, when: 0, size: 1, range: 1 };
const KEY = "smp:hpbar";
const MAX = 6; // bars at the same time
const EVERY = 3; // ticks
const LIFE = 0.25; // s (longer than 3 ticks: no gap even when the server is slow; solid quads, so overlapping copies never blink)

const cache = new Map(); // player id -> pref
export function hbPref(p) {
  let o = cache.get(p.id);
  if (!o) {
    try {
      o = { ...DEF, ...JSON.parse(p.getDynamicProperty(KEY) ?? "{}") };
    } catch {
      o = { ...DEF };
    }
    cache.set(p.id, o);
  }
  return o;
}
function setPref(p, o) {
  cache.set(p.id, o);
  p.setDynamicProperty(KEY, JSON.stringify(o));
}
export function toggleHb(p) {
  const o = hbPref(p);
  setPref(p, { ...o, on: !o.on });
  ok(p, !o.on ? "Health bars: §aON" : "Health bars: §cOFF");
}
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  cache.delete(playerId);
  near.delete(playerId);
});

// ---------------------------------------------------------------- drawing
const SKIP = new Set(["minecraft:armor_stand", "minecraft:item", "minecraft:xp_orb", "minecraft:npc", "minecraft:arrow", "minecraft:ender_crystal"]);
const GLYPH = { "%": 10, "/": 11, h: 12 };
function hpOf(e) {
  try {
    const h = e.getComponent("minecraft:health");
    if (!h) return undefined;
    const max = h.effectiveMax ?? h.defaultValue ?? 20;
    if (!(max > 0)) return undefined;
    return { cur: Math.max(0, h.currentValue), max };
  } catch {
    return undefined;
  }
}
function hidden(e) {
  try {
    if (e.getEffect?.("invisibility")) return true;
    if (e.typeId === "minecraft:player" && e.getGameMode?.() === "Spectator") return true;
  } catch {}
  return false;
}
function gradient(f) {
  // red (0) → yellow (0.5) → green (1)
  return f > 0.5 ? [0.95 - (f - 0.5) * 1.3, 0.85, 0.2] : [0.95, 0.15 + f * 1.4, 0.18];
}
// the white "damage" part that follows the health a moment later
const ghost = new Map(); // entity id -> { g, f, t, at }
function ghostOf(e, f) {
  const now = system.currentTick;
  let s = ghost.get(e.id);
  if (!s) {
    s = { g: f, f, t: now, at: now };
    ghost.set(e.id, s);
    return f;
  }
  if (s.at === now) return s.g;
  s.at = now;
  if (f > s.f || f > s.g) s.g = f; // healed
  if (f < s.f) s.t = now; // hit: wait a moment, then shrink
  s.f = f;
  if (now - s.t > 8 && s.g > f) s.g = Math.max(f, s.g - 0.04);
  return s.g;
}
system.runInterval(() => {
  const now = system.currentTick;
  for (const [id, s] of ghost) if (now - s.at > 200) ghost.delete(id);
}, 200);

let vars; // reused
function quad(p, at, vel, sx, sy, u, v, uw, uh, rgb, a) {
  vars ??= new MolangVariableMap();
  vars.setFloat("variable.sx", sx);
  vars.setFloat("variable.sy", sy);
  vars.setFloat("variable.u", u);
  vars.setFloat("variable.v", v);
  vars.setFloat("variable.uw", uw);
  vars.setFloat("variable.uh", uh);
  vars.setFloat("variable.vx", vel.x);
  vars.setFloat("variable.vy", vel.y);
  vars.setFloat("variable.vz", vel.z);
  vars.setFloat("variable.life", LIFE);
  vars.setColorRGBA("variable.color", { red: rgb[0], green: rgb[1], blue: rgb[2], alpha: a });
  p.spawnParticle("smp:hp", at, vars);
}
const WHITE = [1, 1, 1];
const BLACK = [0.07, 0.07, 0.09];

function drawBar(viewer, e, o) {
  const hp = hpOf(e);
  if (!hp) return;
  const f = Math.max(0, Math.min(1, hp.cur / hp.max));
  if (o.when === 1 && f >= 0.999) return;
  const k = HB_SIZE[o.size]?.[1] ?? 1;
  // where: over the head (players: over their name tag lines)
  let top;
  try {
    top = e.getHeadLocation().y + 0.5;
  } catch {
    top = e.location.y + 2;
  }
  const tag = e.nameTag;
  if (tag) top += 0.27 * (String(tag).split("\n").length) + (e.typeId === "minecraft:player" ? 0.05 : 0.1);
  const l = e.location, vl = viewer.location;
  let tx = vl.x - l.x, tz = vl.z - l.z;
  const d = Math.hypot(tx, tz) || 1;
  tx /= d;
  tz /= d;
  const rx = tz, rz = -tx; // to the right on the viewer's screen
  let vel = { x: 0, y: 0, z: 0 };
  try {
    const v = e.getVelocity();
    vel = { x: v.x * 20, y: Math.abs(v.y) < 0.1 ? 0 : v.y * 20, z: v.z * 20 };
  } catch {}
  const at = (side, up, front = 0) => ({ x: l.x + rx * side + tx * front, y: top + up, z: l.z + rz * side + tz * front });
  const col = HB_COLOR[o.color]?.[2] ?? gradient(f);
  const W = 0.72 * k, H = 0.075 * k;
  const style = o.style;
  const hasBar = style !== 3;
  if (hasBar) {
    // frame
    quad(viewer, at(0, 0), vel, W / 2 + 0.03 * k, H / 2 + 0.03 * k, 0, 24, 4, 4, BLACK, 1);
    const v0 = style === 1 ? 20 : 16;
    // damage (white)
    const g = ghostOf(e, f);
    if (g > f + 0.005) quad(viewer, at(-W / 2 + (g * W) / 2, 0, 0.03), vel, (g * W) / 2, H / 2, 0, v0, Math.max(0.5, 40 * g), 4, [1, 0.95, 0.85], 1);
    // health
    if (f > 0.003) quad(viewer, at(-W / 2 + (f * W) / 2, 0, 0.06), vel, (f * W) / 2, H / 2, 0, v0, Math.max(0.5, 40 * f), 4, col, 1);
  } else ghostOf(e, f);
  if (style === 4) return;
  // text over the bar: "87%"  /  "14/20"  /  "14" + heart
  const text = style === 2 ? `${Math.ceil(hp.cur)}/${Math.round(hp.max)}` : style === 3 ? `${Math.ceil(hp.cur)}` : `${Math.round(f * 100)}%`;
  const gh = (style === 3 ? 0.2 : 0.15) * k, gw = gh * 0.8, step = gw * 0.82;
  const chars = [...text, "h"];
  const total = step * (chars.length - 1) + (step * 0.25);
  const y = hasBar ? H / 2 + 0.03 * k + gh / 2 + 0.02 : 0;
  const tint = HB_COLOR[o.color]?.[2] && style !== 3 ? WHITE : f < 0.25 ? [1, 0.6, 0.6] : WHITE;
  chars.forEach((ch, i) => {
    const idx = GLYPH[ch] ?? Number(ch);
    const x = -total / 2 + i * step + (ch === "h" ? step * 0.25 : 0);
    quad(viewer, at(x, y, 0.06), vel, gw / 2, gh / 2, idx * 8, 0, 8, 10, ch === "h" ? WHITE : tint, 1);
  });
}

// nearby things for each player (looked up every 12 ticks, drawn every 3)
const near = new Map(); // player id -> entities
let n = 0;
system.runInterval(() => {
  n += EVERY;
  const look = n % 12 === 0;
  for (const p of world.getAllPlayers()) {
    const o = hbPref(p);
    if (!o.on) continue;
    try {
      const range = HB_RANGE[o.range] ?? 12;
      if (look || !near.has(p.id)) {
        let list;
        if (o.when === 2) {
          list = p.getEntitiesFromViewDirection({ maxDistance: range }).map((h) => h.entity).slice(0, 1);
        } else {
          const q = { location: p.location, maxDistance: range, excludeFamilies: ["inanimate"], closest: MAX + 1 };
          if (o.show === 1) q.type = "minecraft:player";
          if (o.show === 2) q.excludeTypes = ["minecraft:player"];
          list = p.dimension.getEntities(q);
        }
        near.set(p.id, list.filter((e) => e.id !== p.id && !SKIP.has(e.typeId) && !e.typeId.startsWith("smp:") && (o.show !== 2 || e.typeId !== "minecraft:player")).slice(0, MAX));
      }
      for (const e of near.get(p.id)) {
        if (!e.isValid || hidden(e) || e.dimension.id !== p.dimension.id) continue;
        drawBar(p, e, o);
      }
    } catch {}
  }
}, EVERY);

// ---------------------------------------------------------------- the settings page
export function openHealthBar(player, goBack) {
  const o = hbPref(player);
  const f = new ChestForm("§8§l❤ Health Bars");
  const re = (p) => openHealthBar(p, goBack);
  const change = (p, key, v) => {
    setPref(p, { ...hbPref(p), [key]: v });
    near.delete(p.id);
    re(p);
  };
  const I = (id) => getIcon(id) ?? UNKNOWN_ICON;
  const cyc = (list, i) => (i + 1) % list.length;
  const opts = (list, cur, name = (x) => x) => list.map((x, i) => (i === cur ? `§a▶ ${name(x)}` : `§7  ${name(x)}`));
  f.set(4, {
    icon: o.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: o.on,
    name: `§c§l❤ Health Bars: ${o.on ? "§aON" : "§cOFF"}`,
    lore: ["§7A health bar with % over", "§7players, monsters and animals.", "§7Only YOU see yours, in the", "§7look you choose here.", "", o.on ? "§cClick to switch off" : "§aClick to switch on"],
    onClick: (p) => change(p, "on", !o.on),
  });
  // row 1: style (one button each)
  const STYLE_ICON = ["minecraft:red_dye", "minecraft:redstone", "minecraft:golden_apple", "minecraft:apple", "minecraft:stick"];
  const STYLE_LOOK = ["§f87% §c❤\n§a▬▬▬▬▬▬▬§8▬▬", "§f87% §c❤\n§a▮▮▮▮▮▮▮▮§8▮▮", "§f14/20 §c❤\n§a▬▬▬▬▬▬§8▬▬▬", "§f14 §c❤", "§a▬▬▬▬▬▬▬§8▬▬"];
  HB_STYLE.forEach((s, i) => f.set([11, 12, 13, 14, 15][i], {
    icon: I(STYLE_ICON[i]),
    green: o.style === i,
    name: `§f§l${s}${o.style === i ? " §r§a✔" : ""}`,
    lore: ["§7Looks like:", ...STYLE_LOOK[i].split("\n"), "", o.style === i ? "§aChosen" : "§eClick to choose"],
    onClick: (p) => change(p, "style", i),
  }));
  // row 2-3: colour
  HB_COLOR.forEach(([name, icon, rgb, c], i) => f.set([19, 20, 21, 22, 23, 24, 25, 31][i], {
    icon: I(icon),
    green: o.color === i,
    name: `${c}§l${name}${o.color === i ? " §r§a✔" : ""}`,
    lore: rgb ? ["§7The bar in this colour", "", o.color === i ? "§aChosen" : "§eClick to choose"] : ["§aGreen §7when healthy,", "§eyellow §7at half,", "§cred §7when low", "", o.color === i ? "§aChosen" : "§eClick to choose"],
    onClick: (p) => change(p, "color", i),
  }));
  // row 4: show / when / size / distance (click = next)
  f.set(37, { icon: I("minecraft:zombie_head"), name: `§f§lShow: §e${HB_SHOW[o.show]}`, lore: [...opts(HB_SHOW, o.show), "", "§eClick for the next one"], onClick: (p) => change(p, "show", cyc(HB_SHOW, o.show)) });
  f.set(39, { icon: I("minecraft:spyglass"), name: `§f§lWhen: §e${HB_WHEN[o.when]}`, lore: [...opts(HB_WHEN, o.when), "", "§eClick for the next one"], onClick: (p) => change(p, "when", cyc(HB_WHEN, o.when)) });
  f.set(41, { icon: I("minecraft:item_frame"), name: `§f§lSize: §e${HB_SIZE[o.size][0]}`, lore: [...opts(HB_SIZE, o.size, (x) => x[0]), "", "§eClick for the next one"], onClick: (p) => change(p, "size", cyc(HB_SIZE, o.size)) });
  f.set(43, { icon: I("minecraft:compass"), name: `§f§lDistance: §e${HB_RANGE[o.range]} blocks`, lore: [...opts(HB_RANGE, o.range, (x) => `${x} blocks`), "", "§7The closest 6 get a bar", "", "§eClick for the next one"], onClick: (p) => change(p, "range", cyc(HB_RANGE, o.range)) });
  f.set(40, { icon: "textures/smp/pane_gray", name: "§7Reset to default", lore: ["§7Bar + %, health colours,", "§7players & mobs, always,", "§7normal, 12 blocks", "", "§eClick to reset"], onClick: (p) => (setPref(p, { ...DEF, on: hbPref(p).on }), re(p)) });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
