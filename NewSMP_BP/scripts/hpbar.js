import { system, world } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, ok, fail, HP_MARK, ownName } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { isStaff, setTagHealth, retag } from "./ranks.js";
import { log } from "./logs.js";

// ======================================================================
//  HEALTH BARS — over players, monsters and animals (/healthbar)
//   v2.9: drawn IN THE NAME TAG (one line under the name), not with
//   particles any more. The game draws a name tag stuck to its mob: it never
//   lags behind, never doubles, never blinks, is never cut — 100% stable.
//     §a▬▬▬▬▬▬▬§8▬▬▬ §f72%
//   • green → yellow → red with the health; a white part shows the hit
//   • players: under their name (always). Mobs: the ones near a player
//     (and their own name, if they have one, stays above it)
//   • the bar line is removed when no player is near: mobs still despawn
//     normally, the mob limit (mobcap.js) ignores it
//   • admin (/healthbar or /opr): on/off for players / mobs, the look,
//     how far. It is the same for everybody (a name tag is seen by all).
// ======================================================================
export const HB_STYLE = ["Bar + %", "Segments + %", "Bar + HP", "Hearts + HP"];
/** admin: health bars on / off for everybody */
export const hbOn = () => cfg().hbPlayers || cfg().hbMobs;
export const HB_RANGE = [12, 16, 24, 32];
export const hbDefaults = { hbPlayers: true, hbMobs: true, hbStyle: 3, hbRange: 1 }; // the hearts look (❤ 8/8) is the normal one
const cfg = () => ({ ...hbDefaults, ...getSettings() });
// (old per-player choices are not used any more)
export const hbPref = () => ({ on: cfg().hbPlayers || cfg().hbMobs });

const SKIP = new Set(["minecraft:armor_stand", "minecraft:item", "minecraft:xp_orb", "minecraft:npc", "minecraft:arrow", "minecraft:ender_crystal",
  "minecraft:ender_dragon", "minecraft:wither", "minecraft:villager", "minecraft:villager_v2", "minecraft:wandering_trader"]);
const MAX_PER_PLAYER = 30;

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
  } catch {}
  return false;
}

// the white part after a hit (for 1 second)
const hit = new Map(); // entity id -> { f (health before), until (tick) }
world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage }) => {
  try {
    const hp = hpOf(hurtEntity);
    if (!hp) return;
    const old = hit.get(hurtEntity.id);
    const before = Math.min(1, (hp.cur + Math.max(0, damage)) / hp.max);
    // several hits in a row: the white part starts from the first one
    hit.set(hurtEntity.id, { f: old && old.until > system.currentTick ? Math.max(old.f, before) : before, until: system.currentTick + 20 });
  } catch {}
});

/** the bar line for this entity ("" = none) */
export function hpLine(e, style = cfg().hbStyle) {
  const hp = hpOf(e);
  if (!hp) return "";
  const f = Math.max(0, Math.min(1, hp.cur / hp.max));
  const col = f > 0.6 ? "§a" : f > 0.3 ? "§e" : "§c";
  const h = hit.get(e.id);
  const was = h && h.until > system.currentTick ? Math.max(f, h.f) : f;
  const pct = `§f${Math.max(f > 0 ? 1 : 0, Math.round(f * 100))}%`;
  const hpTxt = `§f${Math.ceil(hp.cur)}§7/§f${Math.round(hp.max)}`;
  const bar = (n, ch, bold) => {
    const a = Math.round(f * n), b = Math.max(a, Math.round(was * n));
    const B = bold ? "§l" : "";
    return `${col}${B}${ch.repeat(a)}§r§f${B}${ch.repeat(b - a)}§r§8${B}${ch.repeat(n - b)}§r`;
  };
  let line;
  if (style === 1) line = `${bar(20, "|", true)} ${pct}`;
  else if (style === 2) line = `${bar(10, "▬")} ${hpTxt} §c❤`;
  else if (style === 3) line = `§c❤ ${hpTxt}`;
  else line = `${bar(10, "▬")} ${pct}`;
  return HP_MARK + line;
}

// ---------------------------------------------------------------- players: a line in their name tag (ranks.js)
setTagHealth((p) => (cfg().hbPlayers && !hidden(p) ? hpLine(p) : ""));

// ---------------------------------------------------------------- mobs
const tagged = new Map(); // id -> entity
function setMob(e) {
  const line = hpLine(e);
  const base = ownName(e);
  const t = line ? (base ? `${base}\n${line}` : line) : base;
  if (e.nameTag !== t) e.nameTag = t;
  tagged.set(e.id, e);
}
function clearMob(e) {
  tagged.delete(e.id);
  try {
    if (!e.isValid) return;
    const base = ownName(e);
    if (e.nameTag !== base) e.nameTag = base;
  } catch {}
}
const ok2 = (e) => !SKIP.has(e.typeId) && !e.typeId.startsWith("smp:") && e.typeId !== "minecraft:player";
// health changed: at once
world.afterEvents.entityHealthChanged.subscribe(({ entity }) => {
  try {
    if (!entity?.isValid) return;
    if (entity.typeId === "minecraft:player") {
      if (cfg().hbPlayers) retag(entity);
    } else if (tagged.has(entity.id)) setMob(entity);
  } catch {}
});
// which mobs are near a player: every player is looked at once a second (half of
// them each run, so the work is spread out); the white part going away twice a second
const seen = new Map(); // mob id -> last tick a player was near it
let run = 0;
system.runInterval(() => {
  const c = cfg();
  const now = system.currentTick;
  run++;
  const range = HB_RANGE[c.hbRange] ?? 16;
  const players = world.getAllPlayers();
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    // players: the white part goes away after a hit
    const h = hit.get(p.id);
    if (h && h.until <= now && h.until > now - 12) retag(p);
    if (!c.hbMobs || (i + run) % 2) continue;
    let list = [];
    try {
      list = p.dimension.getEntities({ location: p.location, maxDistance: range + 16, excludeFamilies: ["inanimate"], excludeTypes: ["minecraft:player", "minecraft:item"] });
    } catch {}
    let n = 0;
    for (const e of list) {
      try {
        if (!ok2(e)) continue;
        const near = n < MAX_PER_PLAYER && !hidden(e) && Math.hypot(e.location.x - p.location.x, e.location.y - p.location.y, e.location.z - p.location.z) <= range;
        if (near) {
          n++;
          seen.set(e.id, now);
          setMob(e);
        } else if (!tagged.has(e.id) && (e.nameTag ?? "").includes(HP_MARK)) clearMob(e); // old lines left after a restart
      } catch {}
    }
  }
  // not near anybody for a while (or the lines are off): back to the plain name
  for (const [id, e] of tagged)
    if (!c.hbMobs || (seen.get(id) ?? 0) < now - 25) {
      seen.delete(id);
      clearMob(e);
    }
  if (seen.size > tagged.size + 200) for (const id of seen.keys()) if (!tagged.has(id)) seen.delete(id);
  for (const [id, h] of hit) if (h.until < now - 40) hit.delete(id);
}, 10);
world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  try {
    tagged.delete(deadEntity.id);
    hit.delete(deadEntity.id);
  } catch {}
});

// ---------------------------------------------------------------- the page
export function toggleHb(p) {
  if (!isStaff(p)) return fail(p, "The health bars are the same for everybody — only admins can change them.");
  const on = !(cfg().hbPlayers || cfg().hbMobs);
  saveSettings({ ...getSettings(), hbPlayers: on, hbMobs: on });
  ok(p, on ? "Health bars: §aON" : "Health bars: §cOFF");
}
export function openHealthBar(player, goBack) {
  const c = cfg();
  const admin = isStaff(player);
  const f = new ChestForm("§8§l❤ Health Bars");
  const re = (p) => openHealthBar(p, goBack);
  const set = (p, k, v) => {
    if (!isStaff(p)) return re(p);
    saveSettings({ ...getSettings(), [k]: v });
    log("ADMIN", p.name, `health bars: ${k} = ${v}`);
    re(p);
  };
  const I = (id) => getIcon(id) ?? UNKNOWN_ICON;
  const look = (s) => hpLineDemo(s);
  f.set(4, {
    icon: "textures/items/smp_heart",
    green: hbOn(),
    onClick: (p) => (isStaff(p) ? (toggleHb(p), re(p)) : re(p)),
    name: `§c§l❤ Health Bars: ${hbOn() ? "§aON" : "§cOFF"}`,
    lore: ["§7A health bar under the name", "§7of players, monsters and", "§7animals — stuck to them,", "§7never shaking or blinking.", "", "§7Now:", look(c.hbStyle), "", admin ? `§eAdmin: click to switch ${hbOn() ? "OFF" : "ON"} for everybody` : "§7Set by the admins (the same", admin ? "" : "§7for everybody)."].filter((x) => x !== ""),
  });
  const can = admin ? "§eClick to switch" : "§8(admins only)";
  f.set(20, { icon: c.hbPlayers ? "textures/smp/pane_lime" : "textures/smp/pane_red", green: c.hbPlayers, name: `§f§lOver Players: ${c.hbPlayers ? "§aON" : "§cOFF"}`, lore: [can], onClick: (p) => set(p, "hbPlayers", !c.hbPlayers) });
  f.set(24, { icon: c.hbMobs ? "textures/smp/pane_lime" : "textures/smp/pane_red", green: c.hbMobs, name: `§f§lOver Mobs: ${c.hbMobs ? "§aON" : "§cOFF"}`, lore: ["§7Monsters and animals near", "§7a player", "", can], onClick: (p) => set(p, "hbMobs", !c.hbMobs) });
  HB_STYLE.forEach((s, i) => f.set([29, 30, 32, 33][i], {
    icon: I(["minecraft:red_dye", "minecraft:redstone", "minecraft:golden_apple", "minecraft:apple"][i]),
    green: c.hbStyle === i,
    name: `§f§l${s}${c.hbStyle === i ? " §r§a✔" : ""}`,
    lore: ["§7Looks like:", look(i), "", c.hbStyle === i ? "§aChosen" : admin ? "§eClick to choose" : "§8(admins only)"],
    onClick: (p) => set(p, "hbStyle", i),
  }));
  f.set(40, {
    icon: I("minecraft:compass"),
    name: `§f§lMobs within: §e${HB_RANGE[c.hbRange]} blocks`,
    lore: [...HB_RANGE.map((r, i) => (i === c.hbRange ? `§a▶ ${r} blocks` : `§7  ${r} blocks`)), "", admin ? "§eClick for the next one" : "§8(admins only)"],
    onClick: (p) => set(p, "hbRange", (c.hbRange + 1) % HB_RANGE.length),
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
function hpLineDemo(style) {
  const fake = { id: "demo", getComponent: () => ({ currentValue: 14, effectiveMax: 20 }) };
  const s = hpLine(fake, style).slice(HP_MARK.length);
  return s;
}
