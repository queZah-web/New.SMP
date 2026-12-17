import { notify } from "./notify.js";
import { system, world, BlockTypes } from "@minecraft/server";
import { ChestForm, showForced } from "./chestui.js";
import { ModalFormData } from "./i18n.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";
import { isStaff } from "./ranks.js";
import { log } from "./logs.js";
import { afterCountdown, tpWaitSecs } from "./tpwait.js";
import { buildVillage, villageBusy, villageOffset, rebuildRegions } from "./villagebuild.js";
import { VILLAGE_LAYOUT } from "./village/village.js";
import { placeSpawnWaystone } from "./waystones.js";
import { placeCrate, clearCrateSpots } from "./crates.js";
import { getZone, setZone } from "./spawnzone.js";
import { setBoards, clearBoards } from "./leaderboards.js";
import { placeWheel } from "./roulette.js";
import { saveArenaFloor, afkCfg, setAfk } from "./spawnarena.js";

// ======================================================================
//  /spawn — teleport to the server spawn
//  * straight away (default) — or, if an admin turns "Instant /spawn" off,
//    a countdown like every teleport (tpwait.js); in a fight: no /spawn
//  * admins choose the place: /setspawn (where you stand), or /opr → Spawn →
//    Set Spawn Here / Type the Place (x y z, world, facing)
//  * the spawn keeps the direction the admin was looking
//  * new players can start at the spawn (on by default)
//  Admin: /opr → Spawn (set it where you stand, go there, wait time,
//  new players, remove), /setspawn, or /menu → Spawn Settings
// ======================================================================
export const spawnDefaults = { spawnFirstJoin: true, spawnInstant: true };
const cfg = () => ({ ...spawnDefaults, ...getSettings() });
const DIM = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;

export function getSpawn() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:spawn") ?? "null");
  } catch {
    return null;
  }
}
/** "Overworld 120 64 -35" */
export function spawnText() {
  const s = getSpawn();
  return s ? `${DIM[s.dim] ?? s.dim} §f${Math.floor(s.x)} ${Math.floor(s.y)} ${Math.floor(s.z)}` : "§7world spawn §8(not set)";
}

export function setSpawn(player) {
  const l = player.location;
  const r = player.getRotation();
  const s = { x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5, dim: player.dimension.id, rx: 0, ry: Math.round(r.y / 45) * 45 };
  world.setDynamicProperty("smp:spawn", JSON.stringify(s));
  ok(player, `Server spawn set! §7(${spawnText()}§7)`);
  try {
    player.playSound("random.levelup");
  } catch {}
  log("ADMIN", player.name, `set the spawn to ${s.x} ${s.y} ${s.z} (${s.dim})`);
}

function jump(player, s) {
  try {
    rememberBack(player, "teleport");
    player.teleport({ x: s.x, y: s.y, z: s.z }, { dimension: world.getDimension(s.dim), rotation: { x: s.rx ?? 0, y: s.ry ?? 0 } });
    try {
      player.playSound("mob.endermen.portal");
    } catch {}
    notify(player, "§dWelcome to Spawn!");
    return true;
  } catch {
    fail(player, "Teleport failed.");
    return false;
  }
}

export function goSpawn(player) {
  if (blockedByCombat(player)) return;
  const go = () => {
    if (blockedByCombat(player)) return;
    const s = getSpawn();
    if (s) return jump(player, s);
    worldSpawn(player);
  };
  if (cfg().spawnInstant) return go(); // straight to the spawn
  afterCountdown(player, "§d§lSpawn", go);
}
/** /setspawn — admins only: the spawn = where you stand, the way you look */
export function setSpawnCmd(player) {
  if (!isStaff(player)) return fail(player, "Only admins can set the spawn.");
  setSpawn(player);
}
const FACING = ["South", "South-West", "West", "North-West", "North", "North-East", "East", "South-East"];
/** an admin types the place: x y z, the world, the way players look */
async function typeSpawn(player, back) {
  if (!isStaff(player)) return;
  const s = getSpawn();
  const l = s ?? player.location;
  const dims = Object.keys(DIM);
  const res = await showForced(player, new ModalFormData().title("Spawn: type the place")
    .textField("X", "0", { defaultValue: String(Math.floor(l.x)) })
    .textField("Y", "64", { defaultValue: String(Math.floor(l.y)) })
    .textField("Z", "0", { defaultValue: String(Math.floor(l.z)) })
    .dropdown("World", dims.map((d) => DIM[d]), { defaultValueIndex: Math.max(0, dims.indexOf(s?.dim ?? player.dimension.id)) })
    .dropdown("Players look to", FACING, { defaultValueIndex: ((((s?.ry ?? 0) / 45) % 8) + 8) % 8 }));
  if (!res || res.canceled) return back(player);
  const [x, y, z] = res.formValues.slice(0, 3).map((v) => Math.floor(Number(String(v).trim())));
  if (![x, y, z].every(Number.isFinite) || Math.abs(x) > 29999984 || Math.abs(z) > 29999984 || y < -64 || y > 319) {
    fail(player, "Enter whole numbers: X and Z, and Y from -64 to 319.");
    return back(player);
  }
  const sp = { x: x + 0.5, y, z: z + 0.5, dim: dims[Number(res.formValues[3])] ?? "minecraft:overworld", rx: 0, ry: Number(res.formValues[4]) * 45 };
  world.setDynamicProperty("smp:spawn", JSON.stringify(sp));
  ok(player, `Server spawn set! §7(${spawnText()}§7)`);
  log("ADMIN", player.name, `set the spawn to ${sp.x} ${sp.y} ${sp.z} (${sp.dim}) by typing`);
  back(player);
}
/** no spawn set by an admin: the middle of the spawn zone, else the world spawn, on the ground */
function worldSpawn(player) {
  const z = getZone();
  let x, y, zz, dim = "minecraft:overworld";
  if (z) {
    x = z.x;
    y = z.y;
    zz = z.z;
    dim = z.dim;
  } else {
    const d = world.getDefaultSpawnLocation();
    x = d.x;
    y = d.y;
    zz = d.z;
  }
  const ow = world.getDimension(dim);
  const top = () => {
    try {
      const b = ow.getTopmostBlock({ x: Math.floor(x), z: Math.floor(zz) });
      return b ? b.location.y + 1 : undefined;
    } catch {
      return undefined;
    }
  };
  const ground = y > -64 && y < 320 && z ? y : top();
  if (ground !== undefined) return jump(player, { x: Math.floor(x) + 0.5, y: ground, z: Math.floor(zz) + 0.5, dim });
  // far away and not loaded: wait high up (no fall damage), then down on the ground
  try {
    rememberBack(player, "teleport");
    player.teleport({ x: Math.floor(x) + 0.5, y: 300, z: Math.floor(zz) + 0.5 }, { dimension: ow });
    player.addEffect("slow_falling", 400, { showParticles: false });
    player.addEffect("resistance", 400, { amplifier: 4, showParticles: false });
  } catch {
    return fail(player, "Teleport failed.");
  }
  let t = 0;
  const id = system.runInterval(() => {
    const g = top();
    if (!player.isValid || g !== undefined || ++t > 60) {
      system.clearRun(id);
      if (player.isValid && g !== undefined) jump(player, { x: Math.floor(x) + 0.5, y: g, z: Math.floor(zz) + 0.5, dim });
    }
  }, 5);
}

// new players start at the spawn
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn || !cfg().spawnFirstJoin) return;
  if (player.getDynamicProperty("smp:seenSpawn")) return;
  player.setDynamicProperty("smp:seenSpawn", true);
  const s = getSpawn();
  if (s) system.runTimeout(() => player.isValid && jump(player, s), 10);
});

// ---------------------------------------------------------------- admin page
export function openSpawnAdmin(player, goBack) {
  if (!isStaff(player)) return fail(player, "Only admins can change the spawn.");
  const c = cfg();
  const s = getSpawn();
  const f = new ChestForm("§8§l✦ Spawn Settings");
  const reopen = (p) => openSpawnAdmin(p, goBack);
  f.set(13, {
    icon: icon("minecraft:beacon"),
    name: "§d§l✦ Server Spawn",
    lore: [`§7Where: ${spawnText()}`, s ? `§7Facing: §f${FACING[(((s.ry ?? 0) / 45) % 8 + 8) % 8]}` : "", "", "§7Players go there with §e/spawn", "§7Admins: §e/setspawn §7= here"].filter(Boolean),
  });
  f.set(20, {
    icon: c.spawnInstant ? "textures/smp/pane_lime" : "textures/smp/pane_yellow",
    name: `§d§l/spawn: ${c.spawnInstant ? "§aInstant" : "§eWith countdown"}`,
    lore: [...(c.spawnInstant ? ["§7Players go to the spawn", "§7straight away (not in a fight)."] : ["§7Players wait the teleport", "§7countdown (and stand still)."]), "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), spawnInstant: !cfg().spawnInstant });
      log("ADMIN", p.name, `instant /spawn ${cfg().spawnInstant ? "on" : "off"}`);
      reopen(p);
    },
  });
  f.set(24, {
    icon: icon("minecraft:compass"),
    name: "§b§lType the Place",
    lore: ["§7Set the spawn anywhere:", "§7X, Y, Z, the world and the", "§7way players look.", "", "§eClick to type"],
    onClick: (p) => typeSpawn(p, reopen),
  });
  f.set(28, {
    icon: "textures/smp/pane_lime",
    name: "§a§lSet Spawn Here",
    lore: ["§7Your place and the way", "§7you look now become", "§7the server spawn.", "", "§eClick to set"],
    onClick: (p) => {
      setSpawn(p);
      reopen(p);
    },
  });
  f.set(30, {
    icon: icon("minecraft:ender_pearl"),
    name: "§d§lGo to Spawn",
    lore: s ? ["§7Teleport there", "", "§eClick to go"] : ["§7Not set: goes to the world spawn", "", "§eClick to go"],
    onClick: (p) => goSpawn(p),
  });
  const w = tpWaitSecs();
  f.set(32, {
    icon: icon("minecraft:clock"),
    name: "§e§lTeleport Wait",
    lore: [`§7Now: §f${w === 0 ? "none (instant)" : w + " seconds"}`, "§7For EVERY teleport: /spawn,", "§7/home, /back, /rtp, /tpa,", "§7clan home.", "§7Moving more than 1 block", "§7(or getting hit) cancels it.", "§7Jumping / falling 3 blocks is ok.", "", "§eClick: 0 → 3 → 5 → 10 s"],
    amount: Math.max(1, w),
    onClick: (p) => {
      const next = { 0: 3, 3: 5, 5: 10 }[w] ?? 0;
      saveSettings({ ...getSettings(), tpWait: next });
      log("ADMIN", p.name, `teleport wait ${next}s`);
      reopen(p);
    },
  });
  f.set(34, {
    icon: c.spawnFirstJoin ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§b§lNew Players: ${c.spawnFirstJoin ? "§aAt Spawn" : "§cNormal"}`,
    lore: ["§7Players who join for the", "§7first time start at the spawn.", "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), spawnFirstJoin: !c.spawnFirstJoin });
      reopen(p);
    },
  });
  if (s) {
    f.set(22, {
      icon: icon("minecraft:barrier"),
      name: "§c§lRemove Spawn",
      lore: ["§7/spawn stops working until", "§7a new spawn is set.", "", "§eClick to remove"],
      onClick: (p) => {
        world.setDynamicProperty("smp:spawn", undefined);
        ok(p, "Spawn removed.");
        log("ADMIN", p.name, "removed the spawn");
        reopen(p);
      },
    });
  }
  // the spawn build, protection, leaderboards
  const z = getZone();
  f.set(37, {
    icon: icon("minecraft:bell"),
    name: "§2§l🏘 Build the Village Spawn",
    lore: ["§7A 200 x 200 medieval village with", "§7the ⚔ Arena, crates, roulettes,", "§7leaderboards, protection and the", "§7spawn point. The old spawn goes.", "", villageBusy() ? "§eBuilding now..." : "§eClick to choose"],
    onClick: (p) => confirmBuild(p, reopen),
  });
  f.set(39, {
    icon: z?.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§a§l🛡 Spawn Protection: ${z?.on ? "§aON" : "§cOFF"}`,
    lore: [z ? `§7Around §f${z.x} ${z.z}§7, ${z.sq ? `square §f${z.sq * 2} x ${z.sq * 2}` : `radius §f${z.r}`}` : "§7Not set yet", "§7No damage, no PvP (only in the", "§7arena circle), no building /", "§7breaking, no water / lava,", "§7no monsters, keep inventory.", "", "§eClick to switch / change"],
    onClick: async (p) => {
      const cur = getZone();
      const res = await showForced(p, new ModalFormData().title("Spawn Protection").toggle("On", { defaultValue: cur?.on ?? true })
        .slider(cur?.sq ? "Half size (blocks from the middle)" : "Radius (blocks)", 10, 150, { valueStep: 5, defaultValue: cur?.sq ?? cur?.r ?? 50 })
        .toggle("Centre = where I stand now", { defaultValue: !cur }));
      if (res && !res.canceled) {
        const [on, r, here] = res.formValues;
        const l = p.location;
        const base = here || !cur ? { dim: p.dimension.id, x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) } : cur;
        setZone({ ...base, r: Number(r), ...(base.sq ? { sq: Number(r) } : {}), on: !!on });
        log("ADMIN", p.name, `spawn protection ${on ? "on" : "off"}, radius ${r}`);
      }
      reopen(p);
    },
  });
  f.set(41, {
    icon: icon("minecraft:oak_sign"),
    name: "§e§l📊 Leaderboards",
    lore: ["§7Top kills, hearts, XP, money", "§7floating at the spawn.", "", "§eClick: put them around you", "§7(or remove them)"],
    onClick: (p) => {
      const l = p.location;
      const y = Math.floor(l.y) + 2;
      const at = (dx, dz, kind) => ({ dim: p.dimension.id, x: Math.floor(l.x) + dx + 0.5, y, z: Math.floor(l.z) + dz + 0.5, kind });
      const cur = getZone();
      void cur;
      setBoards([at(6, -6, "kills"), at(-6, -6, "hearts"), at(6, 6, "xp"), at(-6, 6, "money")]);
      ok(p, "Leaderboards placed around you (they show in a moment).");
      reopen(p);
    },
  });
  f.set(43, {
    icon: icon("minecraft:barrier"),
    name: "§c§lRemove Leaderboards",
    onClick: (p) => {
      clearBoards();
      ok(p, "Leaderboards removed.");
      reopen(p);
    },
  });
  f.set(25, {
    icon: icon("minecraft:chest"),
    name: "§6§l🎰 Prize Arc + Arena",
    lore: ["§7Rebuilds (the same design) the", "§7south half of the square with", "§7the 5 crates, the 2 roulettes,", "§7the leaderboards, and the arena.", "§7Nothing else is touched.", "§8(A village from before v3.58", "§8gets it once by itself.)", "", villageBusy() ? "§eWorking..." : "§eClick to rebuild"],
    onClick: (p) => {
      rebuildParts(p, [PLAZA_PART, ARENA_PART]);
      reopen(p);
    },
  });
  f.set(23, {
    icon: icon("minecraft:glowstone"),
    name: "§e§l💡 Add Hidden Light",
    lore: ["§7For a village built with v3.43:", "§7puts the invisible light blocks", "§7in (no rebuild): the game spawns", "§7no monsters there at all = less", "§7work for the server.", "§7(A new build has them already.)", "", villageBusy() ? "§eWorking..." : "§eClick to add"],
    onClick: (p) => {
      const z = getZone();
      if (!z?.arena) return fail(p, "Build the village spawn first.");
      if (villageBusy()) return fail(p, "Busy: wait a moment.");
      ok(p, "Adding the hidden light... (about a minute)");
      log("ADMIN", p.name, "added the hidden light to the village");
      buildVillage(p, z.dim, { x: z.x, y: z.y - 65, z: z.z }, null, () => saveArenaFloor(), true);
    },
  });
  const a = afkCfg();
  f.set(47, {
    icon: a.afkOn ? icon("minecraft:clock") : "textures/smp/pane_red",
    name: `§a§l💤 AFK Money: ${a.afkOn ? "§aON" : "§cOFF"}`,
    lore: [`§7Every §f${a.afkSecs}s§7 in the spawn`, `§7(the arena too): §a$${a.afkMoney.toLocaleString("en-US")}`, "§7A notification shows it.", "", "§eClick to change"],
    onClick: async (p) => {
      const c = afkCfg();
      const res = await showForced(p, new ModalFormData().title("AFK Money at Spawn").toggle("On", { defaultValue: c.afkOn })
        .textField("Money each time", "150", { defaultValue: String(c.afkMoney) })
        .slider("Every ... seconds", 10, 600, { valueStep: 10, defaultValue: Math.min(600, Math.max(10, c.afkSecs)) }));
      if (res && !res.canceled) {
        const [on, m, sec] = res.formValues;
        const money = Math.floor(Number(String(m).replace(/[^0-9]/g, "")));
        if (!Number.isFinite(money) || money < 0 || money > 1e9) fail(p, "Type a number.");
        else setAfk(p, on, money, Number(sec));
      }
      reopen(p);
    },
  });
  const pc = afkCfg().pitClear;
  f.set(51, {
    icon: icon("minecraft:iron_sword"),
    name: "§c§l⚔ Arena Blocks",
    lore: ["§7Players may only BUILD in the", "§7arena circle (no breaking).", `§7Their blocks go every §f${pc}s§7.`, "", "§eClick: 15 → 30 → 60 → 120 s"],
    amount: Math.min(64, pc),
    onClick: (p) => {
      const next = { 15: 30, 30: 60, 60: 120 }[pc] ?? 15;
      saveSettings({ ...getSettings(), pitClear: next });
      log("ADMIN", p.name, `arena blocks cleared every ${next}s`);
      reopen(p);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function confirmBuild(admin, back) {
  const f = new ChestForm("§2§l🏘 Build the Village Spawn?");
  const old = getZone();
  f.set(4, {
    icon: icon("minecraft:bell"),
    name: "§a§l🏘 The Medieval Village",
    lore: ["§7200 x 200 blocks:", "§f• §7the spawn square with a beacon,", "§7  5 crates, 2 roulettes, 4 leaderboards", "§f• §7the ⚔ Arena (PvP only in its circle,", "§7  you keep your items there) §e/arena", "§f• §7houses, a market, a river, a farm,", "§7  a windmill, mountains + waterfalls", "§f• §7full protection, no monsters,", "§7  §a$150 every minute (AFK)", "", "§cThe old spawn is removed.", "§7Takes a few minutes. Players there", "§7wait on a glass platform."],
  });
  if (old) {
    f.set(20, {
      icon: "textures/smp/pane_lime",
      name: "§a§lBuild it where the old spawn is",
      lore: [`§7Centre: §f${old.x} ${old.y} ${old.z}`, "§7The old spawn is replaced", "§7completely.", "", "§eClick to build"],
      onClick: (p) => startVillage(p, old.dim, villageOffset(world.getDimension(old.dim), old.x, old.y, old.z), old),
    });
  }
  f.set(old ? 24 : 22, {
    icon: icon("minecraft:compass"),
    name: "§b§lBuild it around me",
    lore: ["§7You = the middle of the spawn", "§7square, your feet = the ground.", old ? "§7The old spawn is removed too." : "", "", "§eClick to build"].filter((l) => l !== ""),
    onClick: (p) => startVillage(p, p.dimension.id, villageOffset(p.dimension, p.location.x, p.location.y, p.location.z), old),
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
function startVillage(admin, dimId, o, old) {
  if (villageBusy()) return fail(admin, "It is being built already.");
  log("ADMIN", admin.name, `building the village spawn at ${o.x} ${o.y + 65} ${o.z}`);
  ok(admin, "Building the village spawn... (a few minutes)");
  buildVillage(admin, dimId, o, old, (dim, at) => finishVillage(admin, dim, at));
}
/** the crates, the 2 roulettes, the leaderboards and the signs of the village (o = its offset) */
// v3.58: no prize terrace any more: the crates, roulettes and leaderboards stand
// on the ground of the square (the prize arc is part of the village design)
function placePrizes(dim, o) {
  placePrizesNow(dim, o);
}
function placePrizesNow(dim, o) {
  const L = VILLAGE_LAYOUT;
  const at = (p) => ({ x: o.x + p.x, y: o.y + p.y, z: o.z + p.z });
  // every wheel around the square goes first (also old ones from an older layout)
  try {
    for (const e of dim.getEntities({ type: "smp:roulette", location: { x: o.x + 0.5, y: o.y + 68, z: o.z + 0.5 }, maxDistance: 40 })) e.remove();
  } catch {}
  try {
    placeWheel("tools", dim, at(L.tools), L.tools.yaw);
    placeWheel("armor", dim, at(L.armor), L.armor.yaw);
  } catch {}
  try {
    clearCrateSpots();
    for (const c of L.crates) placeCrate(dim, o.x + c.x, o.y + c.y, o.z + c.z, c.k);
  } catch {}
  try {
    placeSpawnWaystone(dim, at(L.waystone));
  } catch {}
  placeBoardsNow(dim, o);
}
function placeBoardsNow(dim, o) {
  const L = VILLAGE_LAYOUT;
  const at = (p) => ({ x: o.x + p.x, y: o.y + p.y, z: o.z + p.z });
  clearBoards();
  setBoards([...L.boards.map((b) => ({ dim: dim.id, ...at(b), kind: b.kind })), ...L.signs.map((b) => ({ dim: dim.id, ...at(b), kind: "text", text: b.text }))]);
}
// v3.54: a spawn that is built already gets the tidier signs / boards once
// (as soon as the spawn is loaded), no rebuild needed
const TIDY = "smp:tidy54";
const tidyRun = system.runInterval(() => {
  if (world.getDynamicProperty(TIDY)) return system.clearRun(tidyRun);
  const z = getZone();
  if (!z?.arena) return;
  try {
    const dim = world.getDimension(z.dim);
    const o = { x: z.x, y: z.y - 65, z: z.z };
    if (!dim.getBlock({ x: o.x, y: o.y + 66, z: o.z }) || !dim.getBlock({ x: o.x, y: o.y + 70, z: o.z + 18 })) return;
    // the old big sign over the stairs + the old waystone sign
    for (const e of dim.getEntities({ type: "smp:hologram", location: { x: o.x, y: o.y + 70, z: o.z + 6 }, maxDistance: 26 }))
      if (e.hasTag("smp_lb")) e.remove();
    placeBoardsNow(dim, o);
    world.setDynamicProperty(TIDY, true);
  } catch {}
}, 200);
// v3.58: the parts of the village that changed: the south half of the square
// (the old prize terrace goes, the prize arc comes) and the arena (wider circle)
const ARENA_PART = (() => {
  const A = VILLAGE_LAYOUT.arena;
  return [A.x - 38, A.z - 38, A.x + 38, A.z + 38];
})();
const PLAZA_PART = [-20, -1, 20, 20];
function afterRebuild(dim, o) {
  const A = VILLAGE_LAYOUT.arena;
  const z = getZone();
  if (z) setZone({ ...z, arena: { x: o.x + A.x, y: o.y + A.y, z: o.z + A.z, r: A.pit, h: A.wall } });
  try {
    // old wheels / texts / items in the rebuilt parts
    for (const e of dim.getEntities({ location: { x: o.x, y: o.y + 70, z: o.z + 8 }, maxDistance: 30 }))
      if (e.typeId === "minecraft:item" || (e.typeId === "smp:hologram" && e.hasTag("smp_lb"))) e.remove();
  } catch {}
  placePrizesNow(dim, o);
  saveArenaFloor();
  world.setDynamicProperty("smp:spawn58", true);
}
function rebuildParts(admin, parts) {
  const z = getZone();
  if (!z?.arena) return fail(admin, "Build the village spawn first.");
  if (villageBusy()) return fail(admin, "Busy: wait a moment.");
  ok(admin, "Rebuilding... (about a minute, the parts load by themselves)");
  log("ADMIN", admin.name, "rebuilt the prize arc + the arena");
  rebuildRegions(z.dim, { x: z.x, y: z.y - 65, z: z.z }, parts, (dim, o) => {
    afterRebuild(dim, o);
    try {
      if (admin.isValid) ok(admin, "§aDone:§r the prize arc and the arena are rebuilt.");
    } catch {}
  });
}
// a village built before v3.58: rebuilt once by itself (only these 2 parts)
const R58 = system.runInterval(() => {
  if (world.getDynamicProperty("smp:spawn58")) return system.clearRun(R58);
  const z = getZone();
  if (!z?.arena || villageBusy() || !world.getAllPlayers().length) return;
  world.setDynamicProperty("smp:spawn58", true); // (once, even if it is cut off)
  log("SYSTEM", "server", "rebuilding the prize arc + the arena (v3.58)");
  rebuildRegions(z.dim, { x: z.x, y: z.y - 65, z: z.z }, [PLAZA_PART, ARENA_PART], afterRebuild).then((done) => {
    if (!done) world.setDynamicProperty("smp:spawn58", undefined); // try again later
  });
}, 600);
/** after the village: spawn point, protection, crates, roulettes, leaderboards, arena */
function finishVillage(admin, dim, o) {
  const L = VILLAGE_LAYOUT;
  const at = (p) => ({ x: o.x + p.x, y: o.y + p.y, z: o.z + p.z });
  const sp = at(L.spawn);
  world.setDynamicProperty("smp:spawn", JSON.stringify({ ...sp, dim: dim.id, rx: 0, ry: L.spawn.ry }));
  const A = L.arena;
  setZone({
    dim: dim.id, x: o.x, y: o.y + 65, z: o.z, r: 100, sq: 100, on: true,
    arena: { x: o.x + A.x, y: o.y + A.y, z: o.z + A.z, r: A.pit, h: A.wall },
    gate: { ...at(L.gate), ry: L.gate.ry },
  });
  try {
    dim.runCommand(`setworldspawn ${Math.floor(sp.x)} ${Math.floor(sp.y)} ${Math.floor(sp.z)}`);
    dim.runCommand("gamerule spawnradius 0");
  } catch {}
  placePrizes(dim, o);
  world.setDynamicProperty("smp:pitgrass", true); // a new build has the grass floor already
  world.setDynamicProperty(TIDY, true);
  world.setDynamicProperty("smp:spawn58", true);
  saveArenaFloor();
  for (const p of world.getAllPlayers()) {
    try {
      if (p.dimension.id === dim.id && Math.abs(p.location.x - o.x) < 108 && Math.abs(p.location.z - o.z) < 108) p.teleport(sp, { dimension: dim, rotation: { x: 0, y: L.spawn.ry } });
    } catch {}
  }
  try {
    if (admin.isValid) admin.sendMessage("§a§l🏘 The village spawn is ready: §r§7spawn point, protection (200 x 200), the prize arc (crates, roulettes, leaderboards — in front of the spawn), the 🗿 spawn waystone (random teleport), the ⚔ Arena (south-west, §e/arena§7).");
  } catch {}
  log("ADMIN", admin.name ?? "?", "village spawn setup done");
}
