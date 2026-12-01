import { system, world } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";
import { isStaff } from "./ranks.js";
import { log } from "./logs.js";
import { afterCountdown, tpWaitSecs } from "./tpwait.js";

// ======================================================================
//  /spawn — teleport to the server spawn
//  * a countdown like every teleport (tpwait.js); moving or a fight cancels it
//  * the spawn keeps the direction the admin was looking
//  * new players can start at the spawn (on by default)
//  Admin: /opr → Spawn (set it where you stand, go there, wait time,
//  new players, remove), /setspawn, or /menu → Spawn Settings
// ======================================================================
export const spawnDefaults = { spawnFirstJoin: true };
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
  return s ? `${DIM[s.dim] ?? s.dim} §f${Math.floor(s.x)} ${Math.floor(s.y)} ${Math.floor(s.z)}` : "§cnot set";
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
    player.onScreenDisplay.setTitle("§d§l✦ SPAWN ✦", { subtitle: "§7Welcome back!", fadeInDuration: 4, stayDuration: 30, fadeOutDuration: 10 });
    return true;
  } catch {
    fail(player, "Teleport failed.");
    return false;
  }
}

export function goSpawn(player) {
  if (!getSpawn()) return fail(player, "Spawn is not set yet. An admin can set it in §e/opr → Spawn");
  if (blockedByCombat(player)) return;
  afterCountdown(player, "§d§lSpawn", () => {
    const s = getSpawn();
    if (s && !blockedByCombat(player)) jump(player, s);
  });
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
    lore: [`§7Where: ${spawnText()}`, s ? `§7Facing: §f${["South", "South-West", "West", "North-West", "North", "North-East", "East", "South-East"][(((s.ry ?? 0) / 45) % 8 + 8) % 8]}` : "", "", "§7Players go there with §e/spawn"].filter(Boolean),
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
    lore: s ? ["§7Teleport there", "", "§eClick to go"] : ["§cSpawn is not set"],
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
    f.set(40, {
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
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}
