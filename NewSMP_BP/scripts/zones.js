import { system, world, ItemStack, BlockTypes } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, getContainer } from "./utils.js";
import { isStaff } from "./ranks.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  PROTECTED ZONES (/opr → 🛡 Protected Zones) — boxes the admin draws by
//  standing on point 1 and point 2 (or "around me" with a size), with a
//  height from / to. Each zone has its own switches:
//    No Breaking · No Placing · No Using Blocks (doors, chests, buttons...)
//    No Buckets & Fire · No PvP · No Damage · No Explosions · No Monsters
//    Max build height · Auto Clear: blocks players build there disappear
//    every 30s / 1 / 2 / 5 ... 60 minutes (warning 10s before) · Clear Now
//    Staff can build (ON = admins are not stopped, their blocks stay)
//  Cheap: a few number checks per event; one loop every second.
//  Saved in the world: smp:zones (the zones), smp:zoneblk:<id> (built blocks).
// ======================================================================
const KEY = "smp:zones";
const MAX_ZONES = 28, MAX_TRACK = 6000;
export const RULES = [
  ["brk", "No Breaking", "minecraft:diamond_pickaxe", ["Players can't break blocks"]],
  ["place", "No Placing", "minecraft:grass_block", ["Players can't place blocks"]],
  ["use", "No Using Blocks", "minecraft:oak_door", ["No doors, chests, buttons,", "levers, furnaces..."]],
  ["fluid", "No Buckets & Fire", "minecraft:lava_bucket", ["No water / lava buckets,", "flint and steel, fire charges"]],
  ["pvp", "No PvP", "minecraft:iron_sword", ["Players can't hit players"]],
  ["dmg", "No Damage", "minecraft:totem_of_undying", ["Players take no damage at all"]],
  ["boom", "No Explosions", "minecraft:tnt", ["Explosions don't break blocks"]],
  ["mobs", "No Monsters", "minecraft:zombie_head", ["Monsters don't spawn here"]],
];
export const CLEAR_STEPS = [0, 0.5, 1, 2, 3, 5, 10, 15, 30, 60]; // minutes (0 = off)
const DIM_NAME = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;

// ---------------------------------------------------------------- data
let zones = null;
function load() {
  if (zones) return zones;
  try {
    zones = JSON.parse(world.getDynamicProperty(KEY) ?? "[]");
    if (!Array.isArray(zones)) zones = [];
  } catch {
    zones = [];
  }
  return zones;
}
function save() {
  try {
    world.setDynamicProperty(KEY, JSON.stringify(zones ?? []));
  } catch {}
}
export const getZones = () => load();
const box = (z) => ({
  x1: Math.min(z.x1, z.x2), x2: Math.max(z.x1, z.x2),
  y1: Math.min(z.y1, z.y2), y2: Math.max(z.y1, z.y2),
  z1: Math.min(z.z1, z.z2), z2: Math.max(z.z1, z.z2),
});
const inBox = (z, x, y, zz) => {
  const b = box(z);
  return x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2 && zz >= b.z1 && zz <= b.z2;
};
/** the zones (switched on) at a spot */
export function zonesAt(dimId, loc) {
  const x = Math.floor(loc.x), y = Math.floor(loc.y), z = Math.floor(loc.z);
  return load().filter((zn) => zn.on && zn.dim === dimId && inBox(zn, x, y, z));
}
const ruleAt = (dimId, loc, rule) => zonesAt(dimId, loc).find((zn) => zn.rules?.[rule]);
const bypass = (p, zn) => zn.staff !== false && isStaff(p);
const sizeText = (z) => {
  const b = box(z);
  return `${b.x2 - b.x1 + 1} x ${b.z2 - b.z1 + 1} §7(height §f${b.y2 - b.y1 + 1}§7)`;
};

// built blocks per zone: "x,y,z" -> block type
const built = new Map();
const dirty = new Set();
function blocksOf(id) {
  if (!built.has(id)) {
    let m = new Map();
    try {
      m = new Map(Object.entries(JSON.parse(world.getDynamicProperty("smp:zoneblk:" + id) ?? "{}")));
    } catch {}
    built.set(id, m);
  }
  return built.get(id);
}
system.runInterval(() => {
  for (const id of dirty) {
    try {
      const m = built.get(id);
      world.setDynamicProperty("smp:zoneblk:" + id, m && m.size ? JSON.stringify(Object.fromEntries(m)) : undefined);
    } catch {}
  }
  dirty.clear();
}, 200);

// "this area is protected" — at most once a second per player
const told = new Map();
function tell(p, msg) {
  const t = told.get(p.id) ?? 0;
  if (Date.now() - t < 1000) return;
  told.set(p.id, Date.now());
  system.run(() => {
    try {
      notify(p, msg);
    } catch {}
  });
}

// ---------------------------------------------------------------- the rules
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  const zn = ruleAt(ev.block.dimension.id, ev.block.location, "brk");
  if (!zn || bypass(ev.player, zn)) return;
  ev.cancel = true;
  tell(ev.player, `§c🛡 You can't break blocks here §7(${zn.name})`);
});
world.afterEvents.playerBreakBlock.subscribe(({ block }) => {
  const k = `${block.location.x},${block.location.y},${block.location.z}`;
  for (const zn of zonesAt(block.dimension.id, block.location)) {
    const m = blocksOf(zn.id);
    if (m.delete(k)) dirty.add(zn.id);
  }
});
const FLUID = /bucket$|^minecraft:(flint_and_steel|fire_charge)$/;
const USABLE = /door|gate|chest|barrel|shulker_box|button|lever|furnace|smoker|hopper|dispenser|dropper|anvil|crafting_table|crafter|enchanting_table|brewing_stand|_bed$|^minecraft:bed$|noteblock|note_block|repeater|comparator|daylight_detector|lectern|beacon|loom|grindstone|cartography_table|smithing_table|stonecutter|cake|cauldron|composter|jukebox|bell|campfire|decorated_pot|bookshelf|respawn_anchor|flower_pot|sign|frame|armor_stand|beehive|bee_nest|vault|trial_spawner|lodestone|copper_bulb|redstone_wire|candle/;
const isBlockItem = (id) => {
  try {
    return !!BlockTypes.get(id);
  } catch {
    return false;
  }
};
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const p = ev.player, b = ev.block, item = ev.itemStack?.typeId ?? "";
  const here = zonesAt(b.dimension.id, b.location);
  if (!here.length) return;
  if (FLUID.test(item) && item !== "minecraft:bucket") {
    const zn = here.find((z) => z.rules?.fluid);
    if (zn && !bypass(p, zn)) {
      ev.cancel = true;
      if (ev.isFirstEvent) tell(p, `§c🛡 No buckets or fire here §7(${zn.name})`);
      return;
    }
  }
  const zn = here.find((z) => z.rules?.use);
  if (!zn || bypass(p, zn)) return;
  // only blocks that DO something when used (doors, chests, buttons...); sneaking with a
  // block in the hand places it (the No Placing rule decides that)
  if (!USABLE.test(b.typeId)) return;
  if (p.isSneaking && item && isBlockItem(item)) return;
  ev.cancel = true;
  if (ev.isFirstEvent) tell(p, `§c🛡 You can't use blocks here §7(${zn.name})`);
});
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  const here = zonesAt(block.dimension.id, block.location);
  if (!here.length) return;
  const l = block.location;
  const noPlace = here.find((z) => z.rules?.place && !bypass(player, z));
  const tooHigh = here.find((z) => typeof z.buildY === "number" && l.y > z.buildY && !bypass(player, z));
  if (noPlace || tooHigh) {
    // put the block back in the hand
    let give;
    try {
      give = block.getItemStack(1);
    } catch {}
    try {
      block.setType("minecraft:air");
    } catch {}
    if (player.getGameMode?.() !== "creative" && player.getGameMode?.() !== "Creative") {
      try {
        if (!give) give = new ItemStack(block.typeId === "minecraft:air" ? "minecraft:dirt" : block.typeId, 1);
      } catch {}
      if (give) {
        const rest = getContainer(player)?.addItem(give);
        if (rest) player.dimension.spawnItem(rest, player.location);
      }
    }
    tell(player, noPlace ? `§c🛡 You can't place blocks here §7(${noPlace.name})` : `§c🛡 Max build height here: Y ${tooHigh.buildY}`);
    return;
  }
  // remember it for Auto Clear (staff blocks stay)
  for (const zn of here) {
    if (!(zn.clear > 0) || bypass(player, zn)) continue;
    const m = blocksOf(zn.id);
    if (m.size >= MAX_TRACK) continue;
    m.set(`${l.x},${l.y},${l.z}`, block.typeId);
    dirty.add(zn.id);
  }
});
world.beforeEvents.entityHurt.subscribe((ev) => {
  const t = ev.hurtEntity;
  if (t?.typeId !== "minecraft:player") return;
  const src = ev.damageSource;
  if (src?.cause === "void" || src?.cause === "selfDestruct") return;
  let here;
  try {
    here = zonesAt(t.dimension.id, t.location);
  } catch {
    return;
  }
  if (here.some((z) => z.rules?.dmg)) return void (ev.cancel = true);
  const a = src?.damagingEntity;
  if (a?.typeId !== "minecraft:player" || a.id === t.id) return;
  let aHere = [];
  try {
    aHere = zonesAt(a.dimension.id, a.location);
  } catch {}
  if ([...here, ...aHere].some((z) => z.rules?.pvp)) ev.cancel = true;
});
world.beforeEvents.explosion.subscribe((ev) => {
  const list = load().filter((z) => z.on && z.rules?.boom && z.dim === ev.dimension.id);
  if (!list.length) return;
  try {
    const keep = ev.getImpactedBlocks().filter((b) => !list.some((z) => inBox(z, b.location.x, b.location.y, b.location.z)));
    ev.setImpactedBlocks(keep);
  } catch {}
});
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (!load().some((z) => z.on && z.rules?.mobs)) return;
  try {
    if (entity.typeId === "minecraft:player" || !entity.matches({ families: ["monster"] })) return;
    if (ruleAt(entity.dimension.id, entity.location, "mobs")) entity.remove();
  } catch {}
});

// ---------------------------------------------------------------- auto clear
const nextAt = new Map(); // zone id -> time of the next clear
const warned = new Set();
/** remove the blocks players built in a zone; returns how many */
export function clearZone(zn) {
  const m = blocksOf(zn.id);
  if (!m.size) return 0;
  let dim;
  try {
    dim = world.getDimension(zn.dim);
  } catch {
    return 0;
  }
  let n = 0;
  const list = [...m.entries()];
  for (const [k, type] of list) {
    const [x, y, z] = k.split(",").map(Number);
    let b;
    try {
      b = dim.getBlock({ x, y, z });
    } catch {}
    if (!b) continue; // not loaded: next time
    try {
      if (b.typeId === type) {
        b.setType("minecraft:air");
        n++;
      }
    } catch {
      continue;
    }
    m.delete(k);
  }
  dirty.add(zn.id);
  return n;
}
system.runInterval(() => {
  const now = Date.now();
  for (const zn of load()) {
    if (!zn.on || !(zn.clear > 0)) {
      nextAt.delete(zn.id);
      continue;
    }
    const every = zn.clear * 60000;
    let t = nextAt.get(zn.id);
    if (!t || t > now + every) {
      t = now + every;
      nextAt.set(zn.id, t);
      warned.delete(zn.id);
    }
    const left = t - now;
    if (left <= 10000 && left > 0 && !warned.has(zn.id) && blocksOf(zn.id).size) {
      warned.add(zn.id);
      for (const p of world.getAllPlayers()) {
        try {
          if (p.dimension.id === zn.dim && inBox(zn, Math.floor(p.location.x), Math.floor(p.location.y), Math.floor(p.location.z)))
            p.sendMessage(`§e🛡 The blocks built in §f${zn.name}§e disappear in §c10s§e!`);
        } catch {}
      }
    }
    if (left <= 0) {
      nextAt.set(zn.id, now + every);
      warned.delete(zn.id);
      clearZone(zn);
    }
  }
}, 20);

// ---------------------------------------------------------------- admin menus
const floor = (l) => ({ x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) });
function update(admin, zn, change, msg) {
  Object.assign(zn, change);
  save();
  if (msg) ok(admin, msg);
  log("ADMIN", admin.name, `zone ${zn.name}: ${msg ?? JSON.stringify(change)}`);
}

export function openZones(admin, goBack) {
  if (!isStaff(admin)) return;
  const list = load();
  const f = new ChestForm("§8§l🛡 Protected Zones");
  f.set(4, {
    icon: icon("minecraft:shield"),
    name: "§b§l🛡 Protected Zones",
    lore: [`§7Zones: §f${list.length}`, "§7Draw a box with point 1 and", "§7point 2, then switch the rules", "§7(no breaking, no placing,", "§7no PvP, auto clear...)"],
  });
  list.slice(0, MAX_ZONES).forEach((zn, i) => {
    const on = Object.entries(zn.rules ?? {}).filter(([, v]) => v).map(([k]) => RULES.find((r) => r[0] === k)?.[1]).filter(Boolean);
    f.set(10 + Math.floor(i / 7) * 9 + (i % 7), {
      icon: icon(zn.on ? "minecraft:shield" : "minecraft:barrier"),
      green: zn.on,
      name: `${zn.on ? "§a" : "§c"}§l${zn.name}`,
      lore: [`§7${DIM_NAME[zn.dim] ?? zn.dim} · §f${sizeText(zn)}`, ...(on.length ? on.map((r) => `§c✖ §7${r}`) : ["§8No rules yet"]),
        zn.clear > 0 ? `§e⟳ Auto clear every ${zn.clear < 1 ? zn.clear * 60 + "s" : zn.clear + " min"}` : "", "", "§eClick to edit"].filter((x) => x !== ""),
      onClick: (p) => openZone(p, zn.id, goBack),
    });
  });
  f.set(49, {
    icon: "textures/smp/pane_lime",
    name: "§a§l+ New Zone Here",
    lore: ["§7A 21 x 21 box around you", "§7(5 down, 20 up). Then set", "§7point 1 / point 2 or the size.", "", list.length >= MAX_ZONES ? "§cToo many zones" : "§eClick to create"],
    onClick: async (p) => {
      if (load().length >= MAX_ZONES) return fail(p, "Too many zones."), openZones(p, goBack);
      const res = await showForced(p, new ModalFormData().title("New Zone").textField("Zone name", "Arena", { defaultValue: `Zone ${load().length + 1}` }));
      if (!res || res.canceled) return openZones(p, goBack);
      const name = String(res.formValues[0] ?? "").replace(/§./g, "").trim().slice(0, 24) || `Zone ${load().length + 1}`;
      const l = floor(p.location);
      const zn = { id: Date.now().toString(36), name, dim: p.dimension.id, x1: l.x - 10, y1: l.y - 5, z1: l.z - 10, x2: l.x + 10, y2: l.y + 20, z2: l.z + 10, on: true, staff: true, clear: 0, rules: { brk: true, place: false, use: false, fluid: true, pvp: false, dmg: false, boom: true, mobs: false } };
      load().push(zn);
      save();
      log("ADMIN", p.name, `created zone ${name}`);
      ok(p, `Zone §e${name}§r created around you.`);
      showEdges(p, zn);
      openZone(p, zn.id, goBack);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}

const delAsk = new Map();
export function openZone(admin, id, goBack) {
  const zn = load().find((z) => z.id === id);
  if (!zn) return openZones(admin, goBack);
  const re = (p) => openZone(p, id, goBack);
  const b = box(zn);
  const f = new ChestForm(`§8§l🛡 ${zn.name}`);
  f.set(4, {
    icon: icon(zn.on ? "minecraft:shield" : "minecraft:barrier"),
    green: zn.on,
    name: `§b§l${zn.name}`,
    lore: [`§7${DIM_NAME[zn.dim] ?? zn.dim}`, `§7Point 1: §f${zn.x1} ${zn.y1} ${zn.z1}`, `§7Point 2: §f${zn.x2} ${zn.y2} ${zn.z2}`, `§7Size: §f${sizeText(zn)}`,
      `§7Height: §fY ${b.y1} → ${b.y2}`, typeof zn.buildY === "number" ? `§7Max build height: §fY ${zn.buildY}` : "§7Max build height: §8none", `§7Built blocks tracked: §f${blocksOf(zn.id).size}`],
  });
  // ---- row 1: where
  const setPoint = (n) => (p) => {
    if (p.dimension.id !== zn.dim) return fail(p, `Go to the ${DIM_NAME[zn.dim] ?? zn.dim} first.`), re(p);
    const l = floor(p.location);
    update(p, zn, n === 1 ? { x1: l.x, y1: l.y, z1: l.z } : { x2: l.x, y2: l.y, z2: l.z }, `Point ${n} set to §e${l.x} ${l.y} ${l.z}`);
    showEdges(p, zn);
    re(p);
  };
  f.set(10, { icon: icon("minecraft:red_dye"), name: "§c§lSet Point 1 Here", lore: [`§7Now: §f${zn.x1} ${zn.y1} ${zn.z1}`, "§7Stand on one corner", "", "§eClick to set"], onClick: setPoint(1) });
  f.set(11, { icon: icon("minecraft:blue_dye"), name: "§9§lSet Point 2 Here", lore: [`§7Now: §f${zn.x2} ${zn.y2} ${zn.z2}`, "§7Stand on the other corner", "", "§eClick to set"], onClick: setPoint(2) });
  f.set(12, {
    icon: icon("minecraft:map"),
    name: "§e§lSize Around Me",
    lore: ["§7A square around where you", "§7stand: how far each side,", "§7how far down and up", "", "§eClick to choose"],
    onClick: async (p) => {
      if (p.dimension.id !== zn.dim) return fail(p, `Go to the ${DIM_NAME[zn.dim] ?? zn.dim} first.`), re(p);
      const half = Math.max(1, Math.round((b.x2 - b.x1) / 2));
      const res = await showForced(p, new ModalFormData().title("Size Around Me")
        .slider("Blocks each side", 1, 250, { valueStep: 1, defaultValue: Math.min(250, half) })
        .slider("Blocks down", 0, 128, { valueStep: 1, defaultValue: 5 })
        .slider("Blocks up", 1, 320, { valueStep: 1, defaultValue: 20 }));
      if (res && !res.canceled) {
        const [r, d, u] = res.formValues.map(Number);
        const l = floor(p.location);
        update(p, zn, { x1: l.x - r, z1: l.z - r, x2: l.x + r, z2: l.z + r, y1: l.y - d, y2: l.y + u }, `Size: §e${r * 2 + 1} x ${r * 2 + 1}§r, height §e${d + u + 1}`);
        showEdges(p, zn);
      }
      re(p);
    },
  });
  f.set(13, {
    icon: icon("minecraft:ladder"),
    name: "§e§lHeight",
    lore: [`§7Now: §fY ${b.y1} → ${b.y2}`, "§7From which Y to which Y", "§7the zone goes", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Zone Height")
        .textField("From Y (bottom)", "-64", { defaultValue: String(b.y1) })
        .textField("To Y (top)", "320", { defaultValue: String(b.y2) }));
      if (res && !res.canceled) {
        const lo = Math.floor(Number(res.formValues[0])), hi = Math.floor(Number(res.formValues[1]));
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < -64 || hi > 320 || lo > hi) fail(p, "Use numbers from -64 to 320 (bottom ≤ top).");
        else update(p, zn, { y1: lo, y2: hi }, `Height: §eY ${lo} → ${hi}`);
      }
      re(p);
    },
  });
  f.set(14, {
    icon: icon("minecraft:scaffolding"),
    name: "§e§lMax Build Height",
    lore: [typeof zn.buildY === "number" ? `§7Now: §fY ${zn.buildY}` : "§7Now: §8none", "§7Players can't place blocks", "§7higher than this Y here", "§7(empty = no limit)", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Max Build Height")
        .textField("Highest Y to build (empty = none)", String(floor(p.location).y + 5), { defaultValue: typeof zn.buildY === "number" ? String(zn.buildY) : "" }));
      if (res && !res.canceled) {
        const t = String(res.formValues[0] ?? "").trim();
        if (!t) update(p, zn, { buildY: null }, "Max build height: §enone");
        else {
          const y = Math.floor(Number(t));
          if (!Number.isFinite(y) || y < -64 || y > 320) fail(p, "Use a number from -64 to 320.");
          else update(p, zn, { buildY: y }, `Max build height: §eY ${y}`);
        }
      }
      re(p);
    },
  });
  f.set(15, { icon: icon("minecraft:glowstone_dust"), name: "§a§lShow Edges", lore: ["§7Particles on the edges", "§7for 10 seconds (only you)", "", "§eClick to show"], onClick: (p) => (showEdges(p, zn), re(p)) });
  f.set(16, {
    icon: icon("minecraft:ender_pearl"),
    name: "§d§lGo There",
    lore: ["§eClick to teleport to the middle"],
    onClick: (p) => {
      try {
        p.teleport({ x: (b.x1 + b.x2) / 2 + 0.5, y: b.y2 + 1, z: (b.z1 + b.z2) / 2 + 0.5 }, { dimension: world.getDimension(zn.dim) });
      } catch {}
    },
  });
  // ---- row 2 + 3: the rules
  RULES.forEach(([k, name, ic, lore], i) => {
    const on = !!zn.rules?.[k];
    f.set([19, 20, 21, 22, 23, 24, 25, 28][i], {
      icon: icon(ic),
      green: on,
      name: `${on ? "§a" : "§c"}§l${name}: ${on ? "ON" : "OFF"}`,
      lore: [...lore.map((x) => "§7" + x), "", "§eClick to switch"],
      onClick: (p) => {
        update(p, zn, { rules: { ...(zn.rules ?? {}), [k]: !on } }, `${name}: ${!on ? "§aON" : "§cOFF"}`);
        re(p);
      },
    });
  });
  const ct = zn.clear > 0 ? (zn.clear < 1 ? `${zn.clear * 60}s` : `${zn.clear} min`) : "OFF";
  f.set(30, {
    icon: icon("minecraft:clock"),
    green: zn.clear > 0,
    name: `§e§l⟳ Auto Clear: ${zn.clear > 0 ? "§a" + ct : "§cOFF"}`,
    lore: ["§7Blocks players build here", "§7disappear every few minutes", "§7(a warning 10s before).", "§7Staff blocks stay.", `§7Tracked now: §f${blocksOf(zn.id).size}`, "", "§eClick to choose"],
    onClick: async (p) => {
      const names = CLEAR_STEPS.map((m) => (m === 0 ? "Off" : m < 1 ? `Every ${m * 60} seconds` : `Every ${m} minute${m > 1 ? "s" : ""}`));
      const res = await showForced(p, new ModalFormData().title("Auto Clear").dropdown("Clear built blocks", names, { defaultValueIndex: Math.max(0, CLEAR_STEPS.indexOf(zn.clear ?? 0)) }));
      if (res && !res.canceled) {
        const m = CLEAR_STEPS[Number(res.formValues[0])] ?? 0;
        nextAt.delete(zn.id);
        update(p, zn, { clear: m }, `Auto clear: §e${names[CLEAR_STEPS.indexOf(m)]}`);
      }
      re(p);
    },
  });
  f.set(31, {
    icon: icon("minecraft:tnt"),
    name: "§c§lClear Now",
    lore: ["§7Remove the blocks players", "§7built here right now", `§7Tracked: §f${blocksOf(zn.id).size}`, "", "§eClick to clear"],
    onClick: (p) => {
      const n = clearZone(zn);
      ok(p, `Removed §e${n}§r built blocks in §e${zn.name}§r.`);
      log("ADMIN", p.name, `cleared zone ${zn.name} (${n})`);
      re(p);
    },
  });
  f.set(32, {
    icon: icon("minecraft:name_tag"),
    name: "§f§lRename",
    lore: [`§7Now: §f${zn.name}`, "", "§eClick to rename"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Rename Zone").textField("Zone name", "Arena", { defaultValue: zn.name }));
      if (res && !res.canceled) {
        const name = String(res.formValues[0] ?? "").replace(/§./g, "").trim().slice(0, 24);
        if (name) update(p, zn, { name }, `Renamed to §e${name}`);
      }
      re(p);
    },
  });
  f.set(33, {
    icon: icon("minecraft:golden_helmet"),
    green: zn.staff !== false,
    name: `§6§lStaff Can Build: ${zn.staff !== false ? "§aON" : "§cOFF"}`,
    lore: ["§7ON: admins / staff are not", "§7stopped here and their", "§7blocks are never cleared", "", "§eClick to switch"],
    onClick: (p) => {
      update(p, zn, { staff: zn.staff === false }, `Staff can build: ${zn.staff === false ? "§aON" : "§cOFF"}`);
      re(p);
    },
  });
  f.set(34, {
    icon: zn.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: zn.on,
    name: `§l${zn.on ? "§aZone ON" : "§cZone OFF"}`,
    lore: ["§7OFF = no rules here", "", "§eClick to switch"],
    onClick: (p) => {
      update(p, zn, { on: !zn.on }, `Zone ${!zn.on ? "§aON" : "§cOFF"}`);
      re(p);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openZones(p, goBack) });
  const asked = Date.now() - (delAsk.get(admin.id + zn.id) ?? 0) < 10000;
  f.set(49, {
    icon: icon("minecraft:barrier"),
    name: asked ? "§4§lClick AGAIN to delete" : "§4§lDelete Zone",
    lore: ["§7Removes the zone (the blocks", "§7stay as they are)", "", asked ? "§cClick again to delete" : "§cClick to delete"],
    onClick: (p) => {
      if (!asked) {
        delAsk.set(p.id + zn.id, Date.now());
        return re(p);
      }
      delAsk.delete(p.id + zn.id);
      zones = load().filter((z) => z.id !== zn.id);
      save();
      built.delete(zn.id);
      try {
        world.setDynamicProperty("smp:zoneblk:" + zn.id, undefined);
      } catch {}
      ok(p, `Zone §e${zn.name}§r deleted.`);
      log("ADMIN", p.name, `deleted zone ${zn.name}`);
      openZones(p, goBack);
    },
  });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}

/** particles on the 12 edges of the box for 10 seconds (only near the admin) */
function showEdges(p, zn) {
  const b = box(zn);
  let n = 0;
  const run = system.runInterval(() => {
    if (++n > 10 || !p.isValid) return system.clearRun(run);
    let dim;
    try {
      dim = p.dimension;
      if (dim.id !== zn.dim) return;
    } catch {
      return;
    }
    const pts = [];
    const lx = b.x2 + 1 - b.x1, lz = b.z2 + 1 - b.z1, ly = b.y2 + 1 - b.y1;
    const step = Math.max(1, Math.ceil((lx + lz) * 4 / 300));
    for (const y of [b.y1, b.y2 + 1]) {
      for (let x = b.x1; x <= b.x2 + 1; x += step) pts.push([x, y, b.z1], [x, y, b.z2 + 1]);
      for (let z = b.z1; z <= b.z2 + 1; z += step) pts.push([b.x1, y, z], [b.x2 + 1, y, z]);
    }
    const ys = Math.max(1, Math.ceil(ly / 30));
    for (let y = b.y1; y <= b.y2 + 1; y += ys) for (const [x, z] of [[b.x1, b.z1], [b.x2 + 1, b.z1], [b.x1, b.z2 + 1], [b.x2 + 1, b.z2 + 1]]) pts.push([x, y, z]);
    const pl = p.location;
    for (const [x, y, z] of pts) {
      if (Math.abs(x - pl.x) > 64 || Math.abs(z - pl.z) > 64 || Math.abs(y - pl.y) > 48) continue;
      try {
        p.spawnParticle("minecraft:villager_happy", { x, y, z });
      } catch {}
    }
  }, 20);
}
