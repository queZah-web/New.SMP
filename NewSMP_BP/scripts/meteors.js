import { world, system, ItemStack, MolangVariableMap } from "@minecraft/server";
import { ChestForm, showForced } from "./chestui.js";
import { ModalFormData } from "./i18n.js";
import { isStaff } from "./ranks.js";
import { ICON, CUSTOM_NAMES, fail, ok, giveItem } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { actionBar } from "./regen.js";
import { inSpawn, getZone } from "./spawnzone.js";
import { zonesAt } from "./zones.js";
import { claimNear, isClaimed } from "./claims.js";
import { inSumo } from "./sumo.js";
import { log } from "./logs.js";

// ======================================================================
//  ☄ METEORS + METEOR STONES (v3.47, from the "Infinity Zyther" meteor
//  add-on, made part of the SMP)
//   * 5 stones: red = Regeneration II, yellow = Strength II, green = never
//     hungry, black = Resistance II, blue = Speed II. A stone works while it
//     is in the INVENTORY (rows above the hotbar), not in the hotbar.
//   * the staff calls a meteor down (/opr → ☄ Meteors): at their position or
//     at coordinates; it explodes, leaves a crater and drops the stone.
//   * random meteors (off by default): about every N minutes near a random
//     player in the Overworld.
//   * never at the spawn or in a protected zone (/opr → Protected Zones).
//  Light on the server: 1 inventory check a second per player, the glow only
//  around players with an active stone and over stones dropped by a meteor.
// ======================================================================
export const STONES = [
  { key: "red", id: "modjs5h:meteor_stone_red", name: "§cRed Meteor Stone", detail: "Regeneration II", effect: "regeneration", amp: 1, icon: "textures/items/meteor_stone_red", color: { red: 1, green: 0.18, blue: 0.12 }, particle: "minecraft:basic_flame_particle" },
  { key: "yellow", id: "modjs5h:meteor_stone_yellow", name: "§eYellow Meteor Stone", detail: "Strength II", effect: "strength", amp: 1, icon: "textures/items/meteor_stone_yellow", color: { red: 1, green: 0.85, blue: 0.15 }, particle: "minecraft:electric_spark_particle" },
  { key: "green", id: "modjs5h:meteor_stone_green", name: "§aGreen Meteor Stone", detail: "Never hungry", effect: "saturation", amp: 1, icon: "textures/items/meteor_stone_green", color: { red: 0.25, green: 1, blue: 0.35 }, particle: "minecraft:villager_happy" },
  { key: "black", id: "modjs5h:meteor_stone_black", name: "§8Black Meteor Stone", detail: "Resistance II", effect: "resistance", amp: 1, icon: "textures/items/meteor_stone_black", color: { red: 0.55, green: 0.35, blue: 0.95 }, particle: "minecraft:basic_smoke_particle" },
  { key: "blue", id: "modjs5h:meteor_stone_blue", name: "§9Blue Meteor Stone", detail: "Speed II", effect: "speed", amp: 1, icon: "textures/items/meteor_stone_blue", color: { red: 0.15, green: 0.45, blue: 1 }, particle: "minecraft:blue_flame_particle" },
];
for (const s of STONES) CUSTOM_NAMES[s.id] = s.name.replace(/§./g, "");
const byId = (id) => STONES.find((s) => s.id === id);
export const isMeteorStone = (id) => !!byId(id);

export const meteorDefaults = { meteorRandom: false, meteorMinutes: 30, meteorRadius: 64, meteorStone: "random", meteorBreak: true };
const mcfg = () => ({ ...meteorDefaults, ...getSettings() });
const tag = "§8[§6☄ Meteor§8]§r ";

// ---------------------------------------------------------------- stone effects
const active = new Map(); // player id -> Set of keys
const warned = new Map();
const inEvent = (p) => {
  try {
    return inSumo(p) || !!p.getDynamicProperty("smp:df_vault");
  } catch {
    return false;
  }
};
function scan(p) {
  const inv = new Set(), bar = [];
  const c = p.getComponent("minecraft:inventory")?.container;
  if (!c) return { inv, bar };
  for (let i = 0; i < Math.min(36, c.size); i++) {
    const s = byId(c.getItem(i)?.typeId);
    if (!s) continue;
    if (i < 9) bar.push(s);
    else inv.add(s.key);
  }
  return { inv, bar };
}
// the inventory is only read again when it changed (or every 5 s: the effects are topped up)
const invDirty = new Set();
try {
  world.afterEvents.playerInventoryItemChange.subscribe(({ player }) => invDirty.add(player.id));
} catch {}
let stoneRound = 0;
const wasEvent = new Set();
system.runInterval(() => {
  stoneRound++;
  for (const p of world.getAllPlayers()) {
    try {
      const ev = inEvent(p);
      if (!invDirty.has(p.id) && stoneRound % 5 && ev === wasEvent.has(p.id)) continue;
      invDirty.delete(p.id);
      if (ev) wasEvent.add(p.id);
      else wasEvent.delete(p.id);
      const { inv, bar } = ev ? { inv: new Set(), bar: [] } : scan(p);
      const had = active.get(p.id) ?? new Set();
      for (const s of STONES) {
        if (inv.has(s.key)) {
          const e = p.getEffect(s.effect);
          if (!e || e.amplifier !== s.amp || e.duration < 200) p.addEffect(s.effect, 400, { amplifier: s.amp, showParticles: false });
          if (!had.has(s.key)) p.sendMessage(`${tag}${s.name}§a is active: §f${s.detail}`);
        } else if (had.has(s.key)) {
          try {
            p.removeEffect(s.effect);
          } catch {}
          p.sendMessage(`${tag}${s.name}§c went quiet (it's not in your inventory).`);
        }
      }
      if (inv.size) active.set(p.id, inv);
      else active.delete(p.id);
      if (bar.length) {
        actionBar(p, `§e${bar[0].name.replace(/§./g, "")} §7is in your hotbar: §fmove it up into your inventory`);
        if (Date.now() - (warned.get(p.id) ?? 0) > 30000) {
          warned.set(p.id, Date.now());
          p.sendMessage(`${tag}§e${bar[0].name}§e works only in your inventory, not in the hotbar.`);
        }
      }
    } catch {}
  }
}, 20);
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  active.delete(playerId);
  warned.delete(playerId);
});

// ---------------------------------------------------------------- glow (light)
const COLORED = "minecraft:colored_flame_particle";
const tint = (s) => {
  try {
    const m = new MolangVariableMap();
    m.setColorRGB("variable.color", s.color);
    return m;
  } catch {
    return undefined;
  }
};
const flame = (dim, s, loc) => {
  try {
    dim.spawnParticle(COLORED, loc, tint(s));
  } catch {
    try {
      dim.spawnParticle(s.particle, loc);
    } catch {}
  }
};
const dropped = new Set(); // item entities of stones on the ground (tracked when they appear)
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (entity.typeId === "minecraft:item" && byId(entity.getComponent("minecraft:item")?.itemStack?.typeId)) dropped.add(entity.id);
  } catch {}
});
let glow = 0;
system.runInterval(() => {
  glow++;
  for (const p of world.getAllPlayers()) {
    const keys = active.get(p.id);
    if (!keys?.size) continue;
    const list = STONES.filter((s) => keys.has(s.key));
    const s = list[glow % list.length], l = p.location;
    for (let i = 0; i < 2; i++) {
      const a = Math.random() * Math.PI * 2;
      flame(p.dimension, s, { x: l.x + Math.cos(a) * 0.4, y: l.y + 0.1 + Math.random() * 1.2, z: l.z + Math.sin(a) * 0.4 });
    }
  }
  for (const id of [...dropped]) {
    const e = world.getEntity(id);
    if (!e?.isValid) {
      dropped.delete(id);
      continue;
    }
    try {
      const s = byId(e.getComponent("minecraft:item")?.itemStack?.typeId), l = e.location;
      if (!s) continue;
      for (let i = 0; i < 3; i++) flame(e.dimension, s, { x: l.x + (Math.random() - 0.5) * 0.15, y: l.y + 0.3 + i * 0.7, z: l.z + (Math.random() - 0.5) * 0.15 });
    } catch {}
  }
}, 8);

// ---------------------------------------------------------------- the meteor
/** a reason it can't land here, or "" */
function blockedAt(dim, t) {
  try {
    if (inSpawn(dim.id, t)) return "the spawn";
    const z = getZone();
    if (z?.on && z.dim === dim.id && Math.hypot(t.x - z.x, t.z - z.z) < (z.sq ?? z.r ?? 60) + 20) return "near the spawn";
    for (const [dx, dz] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]]) if (zonesAt(dim.id, { x: t.x + dx, y: t.y, z: t.z + dz }).length) return "a protected zone";
    const cl = claimNear(dim.id, t, 12); // v3.50: never on (or next to) a player's land
    if (cl) return `${cl.owner}'s land`;
  } catch {}
  return "";
}
const setB = (dim, l, t) => {
  try {
    dim.setBlockType(l, t);
  } catch {}
};
const DEBRIS = ["minecraft:magma", "minecraft:blackstone", "minecraft:cobblestone", "minecraft:obsidian", "minecraft:air"];
function crater(dim, t) {
  const cx = Math.floor(t.x), cy = Math.floor(t.y), cz = Math.floor(t.z), R = 5;
  const cells = [];
  for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) for (let dy = -3; dy <= 3; dy++) {
    const d = Math.sqrt(dx * dx + dz * dz + dy * dy * 1.8);
    if (d <= R) cells.push([dx, dy, dz, d]);
  }
  system.runJob((function* () {
    let n = 0;
    for (const [dx, dy, dz, d] of cells) {
      const l = { x: cx + dx, y: cy + dy, z: cz + dz };
      try {
        if (dim.getBlock(l)?.typeId === "minecraft:bedrock" || isClaimed(dim.id, l)) continue;
      } catch {}
      if (d <= 2.4) setB(dim, l, "minecraft:air");
      else if (Math.random() < 0.75) setB(dim, l, DEBRIS[Math.floor(Math.random() * DEBRIS.length)]);
      if (++n % 60 === 0) yield;
    }
    for (let i = 0; i < 6; i++) setB(dim, { x: cx + Math.floor((Math.random() - 0.5) * 7), y: cy - 2, z: cz + Math.floor((Math.random() - 0.5) * 7) }, "minecraft:magma");
  })());
}
function impact(dim, t, stone) {
  const c = mcfg();
  try {
    dim.playSound("random.explode", t, { volume: 3, pitch: 0.5 });
    dim.playSound("ambient.weather.thunder", t, { volume: 3, pitch: 0.6 });
  } catch {}
  for (let i = 0; i < 6; i++) {
    try {
      dim.spawnParticle("minecraft:huge_explosion_emitter", { x: t.x + (Math.random() - 0.5) * 5, y: t.y + Math.random() * 2, z: t.z + (Math.random() - 0.5) * 5 });
    } catch {}
  }
  try {
    dim.createExplosion(t, 4, { breaksBlocks: !!c.meteorBreak, causesFire: !!c.meteorBreak });
  } catch {}
  if (c.meteorBreak) crater(dim, t);
  // hurts players and mobs close to it (not items, not the server's own entities)
  try {
    for (const e of dim.getEntities({ location: t, maxDistance: 7 })) {
      if (e.typeId === "minecraft:item" || e.typeId === "minecraft:xp_orb" || e.typeId.startsWith("smp:")) continue;
      try {
        e.applyDamage(12);
      } catch {}
    }
  } catch {}
  try {
    dim.spawnEntity("minecraft:lightning_bolt", { x: t.x + (Math.random() - 0.5) * 6, y: t.y, z: t.z + (Math.random() - 0.5) * 6 });
  } catch {}
  if (stone)
    system.runTimeout(() => {
      try {
        dim.spawnItem(new ItemStack(stone.id, 1), { x: t.x + 0.5, y: t.y + 1.5, z: t.z + 0.5 });
        dim.playSound("random.orb", t, { volume: 2, pitch: 0.8 });
      } catch {}
    }, 12);
  const where = `§f${Math.floor(t.x)}, ${Math.floor(t.y)}, ${Math.floor(t.z)}`;
  world.sendMessage(stone ? `${tag}§eA ${stone.name}§e meteor landed at ${where}§e. §7Go grab the stone!` : `${tag}§eA meteor crashed at ${where}§e.`);
}
/** the meteor falls (about 2 seconds), then hits */
export function launchMeteor(dim, t, stone) {
  const why = blockedAt(dim, t);
  if (why) return why;
  const top = Math.min(t.y + 45, 315), steps = 45;
  world.sendMessage(`${tag}§c☄ A ${stone ? stone.name + "§c " : ""}meteor is falling! §7Impact at §f${Math.floor(t.x)}, ${Math.floor(t.y)}, ${Math.floor(t.z)}`);
  let k = 0;
  const job = system.runInterval(() => {
    k++;
    const y = top + (t.y - top) * (k / steps) ** 2;
    try {
      dim.spawnParticle("minecraft:basic_flame_particle", { x: t.x + (Math.random() - 0.5) * 1.5, y, z: t.z + (Math.random() - 0.5) * 1.5 });
      dim.spawnParticle("minecraft:basic_smoke_particle", { x: t.x + (Math.random() - 0.5) * 2, y: y + 0.5, z: t.z + (Math.random() - 0.5) * 2 });
      dim.spawnParticle("minecraft:lava_particle", { x: t.x, y: y - 0.3, z: t.z });
      if (k % 9 === 0) dim.playSound("mob.wither.shoot", { x: t.x, y, z: t.z }, { volume: 1.4, pitch: 0.5 });
    } catch {}
    if (k >= steps) {
      system.clearRun(job);
      impact(dim, t, stone);
    }
  }, 1);
  log("ADMIN", "meteor", `${stone ? stone.key : "no stone"} at ${Math.floor(t.x)} ${Math.floor(t.y)} ${Math.floor(t.z)} (${dim.id})`);
  return "";
}

// ---------------------------------------------------------------- random meteors
const randomStone = () => {
  const k = mcfg().meteorStone;
  if (k === "none") return null;
  return k === "random" ? STONES[Math.floor(Math.random() * STONES.length)] : STONES.find((s) => s.key === k) ?? STONES[0];
};
function randomMeteor() {
  const c = mcfg();
  const list = world.getAllPlayers().filter((p) => p.dimension.id === "minecraft:overworld");
  if (!list.length) return false;
  const p = list[Math.floor(Math.random() * list.length)], dim = p.dimension, l = p.location;
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * Math.PI * 2, d = 16 + Math.random() * Math.max(0, c.meteorRadius - 16);
    const x = Math.floor(l.x + Math.cos(a) * d), z = Math.floor(l.z + Math.sin(a) * d);
    let y;
    try {
      y = dim.getTopmostBlock({ x, z })?.location.y;
    } catch {}
    if (y === undefined || y < -60 || y > 300) continue;
    if (!launchMeteor(dim, { x, y: y + 1, z }, randomStone())) return true;
  }
  return false;
}
let nextAt = 0;
const delay = () => Math.round(mcfg().meteorMinutes * 60 * (0.6 + Math.random() * 0.8)) * 1000;
system.runInterval(() => {
  if (!mcfg().meteorRandom) return (nextAt = 0);
  if (!nextAt) nextAt = Date.now() + delay();
  if (Date.now() < nextAt) return;
  nextAt = randomMeteor() ? Date.now() + delay() : Date.now() + 30000;
}, 20);

// ---------------------------------------------------------------- /opr → ☄ Meteors
export function openMeteors(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = mcfg();
  const f = new ChestForm("§8§l☄ Meteors");
  f.set(4, { icon: "textures/items/fireball", name: "§6§l☄ Meteor Stones", lore: ["§7Click a stone: call a meteor", "§7down with it, or take one.", "", "§7A stone works in the inventory", "§7(not the hotbar). Never at the", "§7spawn or in a protected zone."] });
  STONES.forEach((s, i) => f.set(20 + i, { icon: s.icon, name: `${s.name}`, lore: [`§f${s.detail}`, "", "§eClick"], onClick: (p) => openStone(p, s, goBack) }));
  f.set(30, { icon: c.meteorRandom ? "textures/smp/pane_lime" : "textures/smp/pane_red", green: c.meteorRandom, name: `§6§lRandom Meteors: ${c.meteorRandom ? "§aON" : "§cOFF"}`, lore: [`§7About every §f${c.meteorMinutes} min§7, up to §f${c.meteorRadius}§7`, "§7blocks from a random player", "§7(Overworld).", `§7Stone: §f${c.meteorStone}`, "", "§eClick to edit"], onClick: (p) => randomForm(p, goBack) });
  f.set(32, { icon: c.meteorBreak ? "textures/blocks/tnt_side" : "textures/blocks/barrier", name: `§c§lCrater: ${c.meteorBreak ? "§aON" : "§cOFF"}`, lore: ["§7ON: the meteor breaks blocks,", "§7leaves a crater and fire.", "§7OFF: only the blast + the stone.", "", "§eClick to switch"], onClick: (p) => { saveSettings({ ...getSettings(), meteorBreak: !c.meteorBreak }); openMeteors(p, goBack); } });
  f.set(40, { icon: "textures/items/fireball", name: "§c§l☄ A random meteor now", lore: ["§7Near a random player", "§7in the Overworld.", "", "§eClick"], onClick: (p) => { if (!randomMeteor()) fail(p, "No place found (a player must be in the Overworld, away from the spawn)."); } });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
function openStone(admin, s, goBack) {
  const f = new ChestForm(`§8§l☄ ${s.name.replace(/§./g, "")}`);
  f.set(4, { icon: s.icon, name: s.name, lore: [`§f${s.detail}`] });
  f.set(20, { icon: "textures/items/fireball", name: "§c§l☄ Meteor on me", lore: ["§7It falls where you stand.", "", "§eClick"], onClick: (p) => { const why = launchMeteor(p.dimension, { x: Math.floor(p.location.x), y: Math.floor(p.location.y), z: Math.floor(p.location.z) }, s); if (why) fail(p, `No meteors at ${why}.`); } });
  f.set(22, { icon: "textures/items/map_filled", name: "§6§l☄ Meteor at coordinates", lore: ["§7Type X Y Z and the dimension.", "", "§eClick"], onClick: (p) => coordsForm(p, s, goBack) });
  f.set(24, { icon: s.icon, name: "§a§lGive me the stone", lore: ["§7Straight into your inventory.", "", "§eClick"], onClick: (p) => { giveItem(p, s.id, 1); ok(p, `You got the ${s.name}§r.`); log("ADMIN", p.name, `took a ${s.key} meteor stone`); } });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openMeteors(p, goBack) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
async function coordsForm(admin, s, goBack) {
  const l = admin.location;
  const res = await showForced(admin, new ModalFormData().title(`☄ ${s.name.replace(/§./g, "")}`)
    .textField("X", "120", { defaultValue: String(Math.round(l.x)) })
    .textField("Y", "70", { defaultValue: String(Math.round(l.y)) })
    .textField("Z", "-40", { defaultValue: String(Math.round(l.z)) })
    .dropdown("Dimension", ["Overworld", "Nether", "The End"], { defaultValueIndex: 0 }));
  if (!res || res.canceled) return openStone(admin, s, goBack);
  const [x, y, z, d] = res.formValues;
  const t = { x: Math.floor(Number(x)), y: Math.floor(Number(y)), z: Math.floor(Number(z)) };
  if (![t.x, t.y, t.z].every(Number.isFinite) || t.y < -64 || t.y > 315) return fail(admin, "Wrong coordinates (Y must be -64 to 315).");
  const why = launchMeteor(world.getDimension(["overworld", "nether", "the_end"][Number(d) || 0]), t, s);
  if (why) fail(admin, `No meteors at ${why}.`);
}
async function randomForm(admin, goBack) {
  const c = mcfg();
  const keys = [...STONES.map((s) => s.key), "random", "none"];
  const names = [...STONES.map((s) => s.name), "§dRandom stone", "§7No stone"];
  const res = await showForced(admin, new ModalFormData().title("☄ Random Meteors")
    .toggle("Random meteors on", { defaultValue: c.meteorRandom })
    .slider("Average minutes between meteors", 5, 180, { valueStep: 5, defaultValue: Math.max(5, Math.min(180, c.meteorMinutes)) })
    .slider("Max distance from a player (blocks)", 24, 160, { valueStep: 8, defaultValue: Math.max(24, Math.min(160, c.meteorRadius)) })
    .dropdown("Stone that falls with it", names, { defaultValueIndex: Math.max(0, keys.indexOf(c.meteorStone)) }));
  if (res && !res.canceled) {
    const [on, mins, rad, st] = res.formValues;
    saveSettings({ ...getSettings(), meteorRandom: !!on, meteorMinutes: Number(mins), meteorRadius: Number(rad), meteorStone: keys[Number(st)] ?? "random" });
    nextAt = 0;
    log("ADMIN", admin.name, `random meteors ${on ? "on" : "off"}`);
  }
  openMeteors(admin, goBack);
}
