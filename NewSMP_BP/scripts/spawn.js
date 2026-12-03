import { notify } from "./notify.js";
import { system, world } from "@minecraft/server";
import { ChestForm, showForced } from "./chestui.js";
import { ModalFormData } from "@minecraft/server-ui";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";
import { isStaff } from "./ranks.js";
import { log } from "./logs.js";
import { afterCountdown, tpWaitSecs } from "./tpwait.js";
import { buildSpawn, isBuilding, PLAZA_H } from "./spawnbuild.js";
import { designSky, SKY_LAYOUT } from "./spawnsky.js";
import { placeCrate, clearCrateSpots } from "./crates.js";
import { getZone, setZone } from "./spawnzone.js";
import { setBoards, clearBoards } from "./leaderboards.js";
import { placeReviveBeacon } from "./lifesteal.js";
import { placeWheel } from "./roulette.js";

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
    icon: icon("minecraft:ender_eye"),
    name: "§5§l🏰 Build the Spawn",
    lore: ["§7Two designs to choose from:", "§b✦ Sky Sanctuary §7(floating island,", "§7  ~104x104, NEW) or §8the Watcher", "§7With everything: Revive Beacon,", "§7roulettes, crates, leaderboards,", "§7protection, spawn point.", "", "§7Stand on FLAT open ground.", "", isBuilding() ? "§eBuilding now..." : "§eClick to choose"],
    onClick: (p) => confirmBuild(p, reopen),
  });
  f.set(39, {
    icon: z?.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§a§l🛡 Spawn Protection: ${z?.on ? "§aON" : "§cOFF"}`,
    lore: [z ? `§7Around §f${z.x} ${z.z}§7, radius §f${z.r}` : "§7Not set yet", "§7No damage at all, no PvP,", "§7no building / breaking.", "", "§eClick to switch / change"],
    onClick: async (p) => {
      const cur = getZone();
      const res = await showForced(p, new ModalFormData().title("Spawn Protection").toggle("On", { defaultValue: cur?.on ?? true })
        .slider("Radius (blocks)", 10, 150, { valueStep: 5, defaultValue: cur?.r ?? 50 })
        .toggle("Centre = where I stand now", { defaultValue: !cur }));
      if (res && !res.canceled) {
        const [on, r, here] = res.formValues;
        const l = p.location;
        const base = here || !cur ? { dim: p.dimension.id, x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) } : cur;
        setZone({ ...base, r: Number(r), on: !!on });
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
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function confirmBuild(admin, back) {
  const f = new ChestForm("§5§lBuild the spawn here?");
  f.set(4, { icon: icon("minecraft:compass"), name: "§f§lChoose the design", lore: ["§7It is built around where you", "§7stand (you = the middle, on", "§7the ground). Blocks there are", "§7replaced. Stay close while", "§7it builds."] });
  f.set(20, {
    icon: icon("minecraft:light_blue_stained_glass"),
    name: "§b§l✦ Sky Sanctuary §r§a(new)",
    lore: ["§7A floating island 24 blocks up,", "§7~104 x 104 blocks:", "§f• §7white plaza with a crystal star", "§f• §7the Crystal Gate with wings", "§f• §75 crates in front of the gate", "§f• §7Revive Beacon, 2 roulette daises", "§f• §7Hall of Fame: 4 leaderboards", "§f• §74 spiral ramps down (no jumping)", "§f• §7cherry trees, crystal spires,", "§7  glass waterfalls, 4 mini islands", "", "§aNo water, no redstone: no lag", "§7~25,000 blocks, a few minutes", "", "§eClick to build"],
    onClick: (p) => {
      if (isBuilding()) return fail(p, "It is being built already.");
      buildSpawn(p, (o) => finishSky(p, o), designSky(), "§bthe Sky Sanctuary");
    },
  });
  f.set(24, {
    icon: icon("minecraft:ender_eye"),
    name: "§5§l🏰 The Watcher",
    lore: ["§7The old one: a dark creature", "§7with tentacles and a green eye.", "§7~88 x 88 blocks, ~40 high.", "", "§eClick to build"],
    onClick: (p) => {
      if (isBuilding()) return fail(p, "It is being built already.");
      buildSpawn(p, (o) => finishSpawn(p, o));
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
/** after the Sky Sanctuary: spawn point, protection, beacon, roulettes, crates, leaderboards */
function finishSky(admin, o) {
  const dim = world.getDimension(o.dim);
  const L = SKY_LAYOUT;
  const at = (p) => ({ x: o.x + p.x, y: o.y + p.y, z: o.z + p.z });
  const sp = at(L.spawn);
  world.setDynamicProperty("smp:spawn", JSON.stringify({ ...sp, dim: o.dim, rx: 0, ry: L.spawn.ry }));
  setZone({ dim: o.dim, x: o.x, y: o.y, z: o.z, r: L.zone, on: true });
  try {
    placeReviveBeacon(dim, o.x + L.beacon.x, o.y + L.beacon.y, o.z + L.beacon.z);
  } catch {}
  try {
    placeWheel("tools", dim, at(L.tools), L.tools.yaw);
    placeWheel("armor", dim, at(L.armor), L.armor.yaw);
  } catch {}
  try {
    clearCrateSpots();
    for (const c of L.crates) placeCrate(dim, o.x + c.x, o.y + c.y, o.z + c.z, c.k);
  } catch {}
  setBoards(L.boards.map((b) => ({ dim: o.dim, ...at(b), kind: b.kind })));
  try {
    if (admin.isValid) {
      admin.teleport(sp, { dimension: dim, rotation: { x: 0, y: L.spawn.ry } });
      admin.sendMessage("§b§l✦ Sky Sanctuary ready: §r§7spawn point, protection (60 blocks), Revive Beacon + 5 crates (north, at the gate), Tools Roulette (east), Armor Roulette (west), Hall of Fame leaderboards (south), 4 ramps down (corners).");
    }
  } catch {}
  log("ADMIN", admin.name ?? "?", "sky spawn setup done");
}
/** after the build: spawn point, protection, beacon, roulettes, leaderboards */
function finishSpawn(admin, o) {
  const dim = world.getDimension(o.dim);
  const py = o.y + PLAZA_H; // the plaza floor
  world.setDynamicProperty("smp:spawn", JSON.stringify({ x: o.x + 0.5, y: py + 1, z: o.z + 3.5, dim: o.dim, rx: 0, ry: 0 }));
  setZone({ dim: o.dim, x: o.x, y: o.y, z: o.z, r: 50, on: true });
  try {
    placeReviveBeacon(dim, o.x, py, o.z - 10);
  } catch {}
  try {
    placeWheel("tools", dim, { x: o.x + 10.5, y: py + 1, z: o.z + 0.5 }, 90);
    placeWheel("armor", dim, { x: o.x - 9.5, y: py + 1, z: o.z + 0.5 }, -90);
  } catch {}
  const at = (dx, dz, kind) => ({ dim: o.dim, x: o.x + dx + 0.5, y: py + 3.2, z: o.z + dz + 0.5, kind });
  setBoards([at(8, -8, "kills"), at(-8, -8, "hearts"), at(8, 8, "xp"), at(-8, 8, "money")]);
  try {
    if (admin.isValid) {
      admin.teleport({ x: o.x + 0.5, y: py + 1, z: o.z + 3.5 }, { dimension: dim });
      admin.sendMessage("§a§l🏰 Spawn ready: §r§7spawn point, protection (50 blocks), Revive Beacon (north), Tools Roulette (east), Armor Roulette (west), leaderboards (corners).");
    }
  } catch {}
  log("ADMIN", admin.name ?? "?", "spawn setup done");
}
