import { isStaff } from "./ranks.js";
import { actionBar } from "./regen.js";
import { system, world, Player, StructureSaveMode } from "@minecraft/server";
import { addMoney } from "./economy.js";
import { fail, fmt, ok, getContainer } from "./utils.js";
import { log } from "./logs.js";
import { getSettings, saveSettings } from "./settings.js";
import { vaultItems, restoreItems, whenLoaded } from "./arenas.js";
import { heartsOf, setHearts, lsDefaults } from "./lifesteal.js";

// ======================================================================
//  EVENTS — DEATH FIGHT (last one standing)
//  * Admin sets an arena (50x50, 100x100 or custom) around where they stand,
//    a kit (a shulker box they look at — copied exactly with a structure),
//    countdown, time limit and prizes in /opr → Events.
//  * v3.24: players join with their items. At the start the items are kept
//    safe (a structure under the arena, like the Chaos arena) and come back
//    exactly the same after death (at the spawn), leaving, or the end.
//  * At start everyone is spread out (at least 7 blocks apart) with a kit
//    shulker under their feet; it disappears when it is empty.
//  * Arena border (visible particles) keeps players in; nobody can go more
//    than 7 blocks below the arena floor; no mobs; dropped loot is removed
//    after 30 s; no /back, /shop, /sell, /ah, /home, /spawn, /tpa... inside.
//  * Last alive wins (or, when time runs out, the alive player with the most
//    kills). Winner gets the winner prize, everyone else the join prize.
//  * Event items are removed when the event ends (or when a player who left
//    comes back).
// ======================================================================
export const dfDefaults = {
  dfArena: null, // { x, y, z, dim, size }
  dfSize: 50, dfCountdown: 10, dfMinutes: 10, dfJoinPrize: 40000, dfWinPrize: 150000,
  dfSpacing: 7, dfDepth: 7, dfMaxPlayers: 20, dfBorderVisible: true, dfKit: false, dfNoHeartLoss: true,
};
export const dcfg = () => ({ ...dfDefaults, ...getSettings() });
const KIT = "smp:df_kit";

// ---------------------------------------------------------------- state
// phase: idle | lobby | countdown | running
const S = { phase: "idle", players: new Map(), shulkers: [], endAt: 0, countdownEnd: 0, spots: new Map() };
// players: id -> { name, alive, kills, left }
export const eventState = () => S;
export const inEvent = (p) => S.phase !== "idle" && S.phase !== "lobby" && S.players.get(p.id)?.alive === true;
export const isJoined = (p) => S.phase !== "idle" && S.players.has(p.id);

function pending() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:event:pending") ?? "{}");
  } catch {
    return {};
  }
}
const savePending = (p) => world.setDynamicProperty("smp:event:pending", JSON.stringify(p));
function saveActive() {
  world.setDynamicProperty("smp:event:active", S.phase === "running" || S.phase === "countdown"
    ? JSON.stringify([...S.players.keys()]) : undefined);
}

const tell = (msg) => {
  for (const id of S.players.keys()) world.getAllPlayers().find((p) => p.id === id)?.sendMessage(msg);
};
const online = (id) => world.getAllPlayers().find((p) => p.id === id);
const arenaOf = () => dcfg().dfArena;
function bounds() {
  const a = arenaOf();
  if (!a) return null;
  const h = a.size / 2;
  return { minX: a.x - h, maxX: a.x + h, minZ: a.z - h, maxZ: a.z + h, floor: a.y, dim: a.dim };
}
const insideArena = (b, dimId, x, z, pad = 0) => b && dimId === b.dim && x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad;

// ---------------------------------------------------------------- the players' own items
// kept in a vault under the middle of the arena (below where players can go), in a
// chunk kept loaded by a ticking area, so the items can come back from anywhere.
const VKEY = "smp:df_vault";
function vaultSpot() {
  const a = arenaOf(), c = dcfg();
  return { dim: a.dim, x: Math.floor(a.x) - 1, y: Math.max(-62, Math.floor(a.y) - c.dfDepth - 6), z: Math.floor(a.z) };
}
function keepLoaded(v) {
  try {
    world.getDimension(v.dim).runCommand(`tickingarea add circle ${v.x} ${v.y} ${v.z} 1 smp_df_vault true`);
  } catch {}
}
/** the player's own items back (exactly the same, same slots) */
// v3.26: everybody fights with 10 hearts; their own hearts come back after
// (+/- what they won / lost in the fight when heart loss is on)
const HKEY = "smp:df_hearts", NOLOSS = "smp:df_nohl";
const lsOnNow = () => ({ ...lsDefaults, ...getSettings() }).lsOn;
function fightHearts(p) {
  p.setDynamicProperty(NOLOSS, dcfg().dfNoHeartLoss ? true : undefined);
  if (!lsOnNow()) return;
  p.setDynamicProperty(HKEY, heartsOf(p));
  setHearts(p, 10);
  system.run(() => {
    try {
      p.getComponent("minecraft:health")?.resetToMaxValue();
    } catch {}
  });
}
function heartsBack(p) {
  p.setDynamicProperty(NOLOSS, undefined);
  const orig = p.getDynamicProperty(HKEY);
  if (typeof orig !== "number") return;
  p.setDynamicProperty(HKEY, undefined);
  const c = { ...lsDefaults, ...getSettings() };
  setHearts(p, Math.max(c.lsMin, orig + (heartsOf(p) - 10)));
}
function giveBack(player, tries = 0) {
  if (tries === 0) heartsBack(player);
  let v = null;
  try {
    v = JSON.parse(player.getDynamicProperty(VKEY) ?? "null");
  } catch {}
  if (!v) return;
  keepLoaded(v);
  whenLoaded(v.dim, v, () => {
    if (!player.isValid) return;
    if (restoreItems(player, v)) player.setDynamicProperty(VKEY, undefined);
    else player.sendMessage("§cYour items could not come back right now — they are safe. Rejoin the server.");
  }, () => {
    if (!player.isValid) return;
    if (tries < 3) return void system.runTimeout(() => giveBack(player, tries + 1), 100);
    player.sendMessage("§cYour items could not come back right now — they are safe. Rejoin the server.");
  });
}

// ---------------------------------------------------------------- empty inventory check / clear
function clearAll(p) {
  try {
    getContainer(p)?.clearAll();
  } catch {
    const c = getContainer(p);
    for (let i = 0; c && i < c.size; i++) c.setItem(i, undefined);
  }
  const eq = p.getComponent("minecraft:equippable");
  for (const s of ["Head", "Chest", "Legs", "Feet", "Offhand"]) try { eq?.setEquipment(s, undefined); } catch {}
  try {
    p.removeEffect("slowness");
  } catch {}
}

// ---------------------------------------------------------------- join / leave
export function joinEvent(player) {
  const c = dcfg();
  if (S.phase !== "lobby" || S.starting) return fail(player, S.phase === "idle" ? "No event is open right now." : "The event already started.");
  if (S.players.has(player.id)) return fail(player, "You already joined. §7(/event leave to leave)");
  if (S.players.size >= c.dfMaxPlayers) return fail(player, "The event is full.");
  S.players.set(player.id, { name: player.name, alive: true, kills: 0, left: false });
  ok(player, `You joined §c§lDeath Fight§r! §7(${S.players.size} players) — your items are kept safe and come back after the fight.`);
  world.sendMessage(`§c⚔ §e${player.name}§7 joined Death Fight §8(${S.players.size}/${c.dfMaxPlayers}) §7— §e/event join`);
}
export function leaveEvent(player) {
  if (!S.players.has(player.id)) return fail(player, "You are not in the event.");
  if (S.phase === "lobby") {
    S.players.delete(player.id);
    return ok(player, "You left the event.");
  }
  eliminate(player.id, "gave up");
  clearAll(player);
  sendHome(player);
  giveBack(player);
}
export function adminAdd(target) {
  const before = S.phase;
  if (S.phase === "idle") S.phase = "lobby";
  if (S.phase !== "lobby" || S.starting) return "The event already started.";
  if (S.players.has(target.id)) return "Already joined.";
  if (S.players.size >= dcfg().dfMaxPlayers) {
    if (before === "idle") S.phase = before;
    return "The event is full.";
  }
  S.players.set(target.id, { name: target.name, alive: true, kills: 0, left: false });
  target.sendMessage("§c⚔ §rAn admin added you to §c§lDeath Fight§r! Your items are kept safe and come back after the fight.");
  return null;
}
/** every online player who is not in it yet (noStaff: not the owner / OPs); returns how many were added */
export function adminAddAll(noStaff = false) {
  let n = 0;
  for (const p of world.getAllPlayers()) if (!S.players.has(p.id) && !(noStaff && isStaff(p)) && !adminAdd(p)) n++;
  return n;
}

// before the fight starts (lobby, countdown): players in Death Fight can't hurt / be hurt by players
world.beforeEvents.entityHurt.subscribe((e) => {
  if (S.phase !== "lobby" && S.phase !== "countdown") return;
  const a = e.damageSource?.damagingEntity, v = e.hurtEntity;
  if (!(a instanceof Player) || !(v instanceof Player)) return;
  if (S.players.has(v.id) || S.players.has(a.id)) e.cancel = true;
});
export function adminRemove(id) {
  const r = S.players.get(id);
  if (!r) return;
  if (S.phase === "lobby") return void S.players.delete(id);
  eliminate(id, "was removed by an admin");
  const p = online(id);
  if (p) {
    clearAll(p);
    sendHome(p);
    giveBack(p);
  }
}
export function openLobby(admin) {
  if (S.phase !== "idle" && S.phase !== "lobby") return "An event is running.";
  S.phase = "lobby";
  world.sendMessage("§c§l⚔ DEATH FIGHT §r§7is open! Type §e/event join§7 (your items are kept safe and come back)");
  return null;
}
export function closeLobby() {
  if (S.phase !== "lobby") return;
  S.phase = "idle";
  S.players.clear();
  world.sendMessage("§c⚔ §7Death Fight joining was closed.");
}

// ---------------------------------------------------------------- kit
/** save the shulker box the admin is looking at as the kit (exact copy) */
export function saveKitFromView(admin) {
  let hit;
  try {
    hit = admin.getBlockFromViewDirection({ maxDistance: 8 });
  } catch {}
  const b = hit?.block;
  if (!b || !b.typeId.endsWith("shulker_box")) return "Look at a placed shulker box (within 8 blocks).";
  const c = b.getComponent("minecraft:inventory")?.container;
  let n = 0;
  for (let i = 0; c && i < c.size; i++) if (c.getItem(i)) n++;
  if (!n) return "That shulker box is empty — put the kit items in it first.";
  try {
    try { world.structureManager.delete(KIT); } catch {}
    world.structureManager.createFromWorld(KIT, b.dimension, b.location, b.location,
      { includeBlocks: true, includeEntities: false, saveMode: StructureSaveMode.World });
  } catch (e) {
    return `Could not save the kit: ${e}`;
  }
  saveSettings({ ...getSettings(), dfKit: true, dfKitInfo: { items: n, type: b.typeId } });
  return null;
}

// ---------------------------------------------------------------- spots
function makeSpots(n) {
  const c = dcfg(), b = bounds();
  const inner = b.maxX - b.minX - 8;
  const step = Math.max(c.dfSpacing, 7);
  const cand = [];
  for (let x = b.minX + 4; x <= b.minX + 4 + inner; x += step)
    for (let z = b.minZ + 4; z <= b.minZ + 4 + inner; z += step) cand.push({ x: Math.floor(x) + 0.5, z: Math.floor(z) + 0.5 });
  if (cand.length < n) return null;
  // farthest-point sampling: spread players as far apart as possible
  const out = [cand.splice(Math.floor(Math.random() * cand.length), 1)[0]];
  while (out.length < n) {
    let best = 0, bi = 0;
    cand.forEach((p, i) => {
      const d = Math.min(...out.map((q) => Math.hypot(p.x - q.x, p.z - q.z)));
      if (d > best) { best = d; bi = i; }
    });
    out.push(cand.splice(bi, 1)[0]);
  }
  return out;
}

// ---------------------------------------------------------------- start
export function startEvent() {
  const c = dcfg(), b = bounds();
  if (S.phase !== "lobby") return "Open joining first (or add players).";
  if (!b) return "Set the arena first.";
  if (!c.dfKit) return "Save a kit first (look at a filled shulker box).";
  for (const [id] of [...S.players]) if (!online(id)) S.players.delete(id);
  if (S.players.size < 2) return "At least 2 players are needed.";
  if (!makeSpots(S.players.size)) return `The arena is too small for ${S.players.size} players ${c.dfSpacing} blocks apart. Use a bigger arena.`;
  if (S.starting) return "The event already started.";
  // the players' own items go into the vault under the arena first (kept exactly the same)
  const v = vaultSpot();
  keepLoaded(v);
  S.starting = true;
  whenLoaded(v.dim, v, () => {
    S.starting = false;
    if (S.phase !== "lobby") return;
    for (const [id] of [...S.players]) {
      const p = online(id);
      if (!p) {
        S.players.delete(id);
        continue;
      }
      if (vaultItems(p, v)) {
        p.setDynamicProperty(VKEY, JSON.stringify(v));
        fightHearts(p);
      }
      else {
        S.players.delete(id);
        p.sendMessage("§c✘ §rYour items could not be kept safe — you are not in Death Fight this time.");
      }
    }
    const err = begin();
    if (err) {
      // could not start after all: everybody gets their items back
      for (const [id] of S.players) {
        const p = online(id);
        if (p) giveBack(p);
      }
      tell(`§c✘ §r${err}`);
    }
  }, () => {
    S.starting = false;
    tell("§c✘ §rThe arena did not load in time. Try again.");
  });
  return null;
}

function begin() {
  const c = dcfg(), b = bounds();
  if (S.players.size < 2) return "At least 2 players are needed.";
  const spots = makeSpots(S.players.size);
  if (!spots) return `The arena is too small for ${S.players.size} players ${c.dfSpacing} blocks apart. Use a bigger arena.`;
  const dim = world.getDimension(b.dim);
  // clear mobs already in the arena
  try {
    for (const e of dim.getEntities({ location: { x: (b.minX + b.maxX) / 2, y: b.floor, z: (b.minZ + b.maxZ) / 2 }, maxDistance: c.dfSize })) {
      if (!(e instanceof Player) && e.getComponent("minecraft:health") && insideArena(b, b.dim, e.location.x, e.location.z)) e.remove();
    }
  } catch {}
  S.shulkers = [];
  S.spots.clear();
  let i = 0;
  for (const [id] of S.players) {
    const p = online(id);
    const s = spots[i++];
    let y = b.floor;
    try {
      const top = dim.getTopmostBlock({ x: s.x, z: s.z });
      if (top) y = Math.max(b.floor - c.dfDepth + 1, top.location.y + 1);
    } catch {}
    const at = { x: Math.floor(s.x), y, z: Math.floor(s.z) };
    try {
      world.structureManager.place(KIT, dim, at);
      S.shulkers.push(at);
    } catch (e) {
      console.warn(`[Death Fight] could not place kit: ${e}`);
    }
    const spot = { x: at.x + 0.5, y: at.y + 1, z: at.z + 0.5 };
    S.spots.set(id, spot);
    p.teleport(spot, { dimension: dim });
    try {
      p.removeEffect("slowness"); // v3.25: no slowness (it made the screen small); moving just puts them back
    } catch {}
  }
  S.phase = "countdown";
  S.countdownEnd = Date.now() + c.dfCountdown * 1000;
  saveActive();
  world.sendMessage(`§c§l⚔ DEATH FIGHT §r§7starts in §e${c.dfCountdown}s§7 with §e${S.players.size}§7 players!`);
  log("ADMIN", "event", `Death Fight started with ${S.players.size} players`);
  return null;
}

// ---------------------------------------------------------------- end
function sendHome(p) {
  try {
    const raw = world.getDynamicProperty("smp:spawn");
    if (raw) {
      const s = JSON.parse(raw);
      return p.teleport({ x: s.x, y: s.y, z: s.z }, { dimension: world.getDimension(s.dim) });
    }
    const d = world.getDefaultSpawnLocation();
    const ov = world.getDimension("overworld");
    const top = ov.getTopmostBlock({ x: d.x, z: d.z });
    p.teleport({ x: d.x + 0.5, y: (top?.location.y ?? 64) + 1, z: d.z + 0.5 }, { dimension: ov });
  } catch {}
}

function eliminate(id, how) {
  const r = S.players.get(id);
  if (!r || !r.alive) return;
  r.alive = false;
  const alive = [...S.players.values()].filter((x) => x.alive).length;
  tell(`§c☠ §e${r.name}§7 ${how}. §8(${alive} left)`);
  checkWinner();
}

export function endEvent(reason, giveRewards = true) {
  if (S.phase === "idle" || S.phase === "lobby") return;
  const c = dcfg();
  const alive = [...S.players.entries()].filter(([, r]) => r.alive);
  let winnerId = null;
  if (giveRewards && alive.length) {
    alive.sort((a, b) => b[1].kills - a[1].kills);
    winnerId = alive[0][0];
  }
  const pend = pending();
  for (const [id, r] of S.players) {
    const prize = !giveRewards ? 0 : id === winnerId ? c.dfWinPrize : c.dfJoinPrize;
    const p = online(id);
    if (p) {
      if (!r.died) {
        clearAll(p); // event items are gone when the event ends
        sendHome(p);
        giveBack(p); // their own items come back
      }
      if (prize > 0) {
        addMoney(p, prize);
        ok(p, id === winnerId ? `§6§lYou won Death Fight! §r§a+${fmt(prize).replace("§a", "")}` : `Thanks for playing! §a+${fmt(prize).replace("§a", "")}`);
      }
    } else {
      pend[id] = { clear: true, money: (pend[id]?.money ?? 0) + prize };
    }
  }
  savePending(pend);
  // remove the kit shulkers that are still there
  const b = bounds();
  if (b) {
    const dim = world.getDimension(b.dim);
    for (const at of S.shulkers) try { if (dim.getBlock(at)?.typeId.endsWith("shulker_box")) dim.getBlock(at).setType("minecraft:air"); } catch {}
  }
  const w = winnerId && S.players.get(winnerId);
  world.sendMessage(w ? `§6§l👑 ${w.name}§r§6 won Death Fight with §c${w.kills}§6 kills! §7(${reason})` : `§c⚔ §7Death Fight ended — ${reason}.`);
  log("ADMIN", "event", `Death Fight ended (${reason})${w ? `, winner ${w.name}` : ""}`);
  S.phase = "idle";
  S.players.clear();
  S.shulkers = [];
  S.spots.clear();
  saveActive();
}

function checkWinner() {
  if (S.phase !== "running") return;
  const alive = [...S.players.values()].filter((r) => r.alive);
  if (alive.length <= 1) endEvent("last one standing");
}

// ---------------------------------------------------------------- deaths, leaving, rejoining
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (!(deadEntity instanceof Player)) return;
  const r = S.players.get(deadEntity.id);
  if (!r || !r.alive || (S.phase !== "running" && S.phase !== "countdown")) return;
  const killer = damageSource?.damagingEntity;
  const kr = killer instanceof Player ? S.players.get(killer.id) : null;
  if (kr && kr.alive && killer.id !== deadEntity.id) kr.kills++;
  r.died = true; // items come back when they respawn (at the spawn)
  // keepInventory on: drop the items ourselves so loot still falls
  try {
    if (world.gameRules.keepInventory) {
      const c = getContainer(deadEntity);
      for (let i = 0; c && i < c.size; i++) {
        const it = c.getItem(i);
        if (it) deadEntity.dimension.spawnItem(it, deadEntity.location);
      }
      clearAll(deadEntity);
    }
  } catch {}
  eliminate(deadEntity.id, kr ? `was killed by §e${killer.name}` : "died");
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  const r = S.players.get(playerId);
  if (!r) return;
  if (S.phase === "lobby") return void S.players.delete(playerId);
  if (r.alive) {
    r.left = true;
    const pend = pending();
    pend[playerId] = { clear: true, money: pend[playerId]?.money ?? 0 };
    savePending(pend);
    eliminate(playerId, "left the game");
  }
});

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    const pend = pending();
    const e = pend[player.id];
    if (!e) {
      if (player.getDynamicProperty(VKEY) && !S.players.get(player.id)?.alive) giveBack(player);
      return;
    }
    if (e.clear) {
      clearAll(player); // event items vanish when they come back
      sendHome(player);
      player.sendMessage("§7Your Death Fight items were removed.");
    }
    if (e.money > 0) {
      addMoney(player, e.money);
      ok(player, `Death Fight prize: ${fmt(e.money)}`);
    }
    delete pend[player.id];
    savePending(pend);
    if (player.getDynamicProperty(VKEY)) giveBack(player);
  }, 30);
});

// died in the fight: back at the spawn with their own items
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn || !player.getDynamicProperty(VKEY)) return;
  const r = S.players.get(player.id);
  if (r?.alive && (S.phase === "running" || S.phase === "countdown")) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    sendHome(player);
    giveBack(player);
  }, 5);
});

// an event that was running when the world closed is cancelled
world.afterEvents.worldLoad.subscribe(() => {
  system.runTimeout(() => {
    try {
      const ids = JSON.parse(world.getDynamicProperty("smp:event:active") ?? "null");
      if (!ids) return;
      const pend = pending();
      for (const id of ids) pend[id] = { clear: true, money: pend[id]?.money ?? 0 };
      savePending(pend);
      world.setDynamicProperty("smp:event:active", undefined);
    } catch {}
  }, 40);
});

// ---------------------------------------------------------------- rules inside the arena
world.beforeEvents.playerBreakBlock.subscribe((e) => {
  if (S.phase !== "running" && S.phase !== "countdown") return;
  const b = bounds();
  const { x, y, z } = e.block.location;
  if (!insideArena(b, e.block.dimension.id, x, z, 1)) return;
  if (S.shulkers.some((s) => s.x === x && s.y === y && s.z === z)) {
    e.cancel = true; // kit shulkers can't be broken (they vanish when empty)
    return;
  }
  if (y < b.floor - dcfg().dfDepth) e.cancel = true; // no digging more than 7 blocks down
});
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (S.phase !== "running" || !S.players.has(player.id)) return;
  const b = bounds();
  if (!insideArena(b, block.dimension.id, block.location.x, block.location.z)) {
    try {
      const it = block.getItemStack?.(1);
      block.setType("minecraft:air");
      if (it) getContainer(player)?.addItem(it);
    } catch {}
  }
});
world.beforeEvents.playerInteractWithBlock.subscribe((e) => {
  // no ender chests during the event (no smuggling event items out)
  if (e.block.typeId === "minecraft:ender_chest" && inEvent(e.player)) {
    e.cancel = true;
    system.run(() => actionBar(e.player, "§cEnder chests are locked during Death Fight"));
  }
});
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (S.phase !== "running" && S.phase !== "countdown") return;
  try {
    const b = bounds();
    if (!insideArena(b, entity.dimension.id, entity.location.x, entity.location.z, 10)) return;
    if (entity.typeId === "minecraft:item") {
      // dropped loot disappears after 30 seconds if nobody picks it up
      system.runTimeout(() => { try { if (entity.isValid) entity.remove(); } catch {} }, 600);
    } else if (!(entity instanceof Player) && entity.typeId !== "smp:hologram" && entity.getComponent("minecraft:health")) {
      entity.remove(); // no mobs
    }
  } catch {}
});

// ---------------------------------------------------------------- countdown: nobody moves (checked every tick, only then)
system.runInterval(() => {
  if (S.phase !== "countdown") return;
  for (const [id, spot] of S.spots) {
    const p = online(id);
    if (!p) continue;
    const l = p.location;
    if (Math.hypot(l.x - spot.x, l.z - spot.z) > 0.4 || Math.abs(l.y - spot.y) > 1.6) {
      try {
        p.teleport(spot, { dimension: p.dimension, keepVelocity: false });
        p.clearVelocity();
      } catch {}
    }
  }
}, 1);

// ---------------------------------------------------------------- tick: countdown, border, timer
function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function showBorder(p, b) {
  const { x, y, z } = p.location;
  const near = 14, span = 10;
  const pts = [];
  const line = (fx, fz) => { for (let a = -span; a <= span; a += 2) for (let h = -1; h <= 4; h += 2) pts.push(fx(a, h)); };
  if (Math.abs(x - b.minX) < near && z > b.minZ - near && z < b.maxZ + near) line((a, h) => ({ x: b.minX, y: y + h, z: z + a }));
  if (Math.abs(x - b.maxX) < near && z > b.minZ - near && z < b.maxZ + near) line((a, h) => ({ x: b.maxX, y: y + h, z: z + a }));
  if (Math.abs(z - b.minZ) < near && x > b.minX - near && x < b.maxX + near) line((a, h) => ({ x: x + a, y: y + h, z: b.minZ }));
  if (Math.abs(z - b.maxZ) < near && x > b.minX - near && x < b.maxX + near) line((a, h) => ({ x: x + a, y: y + h, z: b.maxZ }));
  for (const pt of pts) {
    if (pt.x < b.minX - 0.1 || pt.x > b.maxX + 0.1 || pt.z < b.minZ - 0.1 || pt.z > b.maxZ + 0.1) continue;
    try { p.dimension.spawnParticle("minecraft:basic_flame_particle", pt); } catch {}
  }
}
function pushInside(p, b) {
  const l = p.location;
  const x = Math.min(Math.max(l.x, b.minX + 1.5), b.maxX - 1.5), z = Math.min(Math.max(l.z, b.minZ + 1.5), b.maxZ - 1.5);
  let y = l.y;
  try { const top = p.dimension.getTopmostBlock({ x, z }); if (top && l.y < top.location.y - 1) y = top.location.y + 1; } catch {}
  p.teleport({ x, y, z }, { dimension: p.dimension });
  actionBar(p, "§cYou can't leave the arena!");
}

let t = 0;
system.runInterval(() => {
  t++;
  const c = dcfg();
  const b = bounds();
  if (S.phase === "idle" || S.phase === "lobby" || !b) return;
  const now = Date.now();
  if (S.phase === "countdown") {
    const left = Math.ceil((S.countdownEnd - now) / 1000);
    for (const [id] of S.players) {
      const p = online(id);
      if (!p) continue;
      const spot = S.spots.get(id);
      // countdown: they can look around, but moving puts them back on their spot
      if (spot && (Math.hypot(p.location.x - spot.x, p.location.z - spot.z) > 0.4 || Math.abs(p.location.y - spot.y) > 1.6)) {
        try {
          p.teleport(spot, { dimension: p.dimension, keepVelocity: false });
          p.clearVelocity();
        } catch {}
      }
      if (t % 4 === 0) {
        actionBar(p, left > 0 ? `§c§l⚔ Death Fight §r§7starts in §e§l${left}` : "§a§lFIGHT!");
        if (left > 0 && left <= 5) p.playSound("random.click");
      }
    }
    if (now >= S.countdownEnd) {
      S.phase = "running";
      S.endAt = now + c.dfMinutes * 60000;
      for (const [id] of S.players) {
        const p = online(id);
        try { p?.removeEffect("slowness"); p?.playSound("mob.wither.spawn"); } catch {}
      }
      tell("§c§l⚔ FIGHT! §r§7Last one standing wins.");
    }
    return;
  }
  // running
  const kitDim = world.getDimension(b.dim);
  if (t % 4 === 0) {
    // empty kit shulkers disappear
    S.shulkers = S.shulkers.filter((at) => {
      try {
        const blk = kitDim.getBlock(at);
        if (!blk || !blk.typeId.endsWith("shulker_box")) return false;
        const cont = blk.getComponent("minecraft:inventory")?.container;
        for (let i = 0; cont && i < cont.size; i++) if (cont.getItem(i)) return true;
        blk.setType("minecraft:air");
        return false;
      } catch {
        return true;
      }
    });
  }
  const alive = [...S.players.values()].filter((r) => r.alive).length;
  for (const p of world.getAllPlayers()) {
    const r = S.players.get(p.id);
    const inside = insideArena(b, p.dimension.id, p.location.x, p.location.z);
    if (r?.alive) {
      if (!inside) pushInside(p, b);
      else if (p.location.y < b.floor - c.dfDepth - 1) {
        try { const top = p.dimension.getTopmostBlock({ x: p.location.x, z: p.location.z }); p.teleport({ ...p.location, y: (top?.location.y ?? b.floor) + 1 }, { dimension: p.dimension }); } catch {}
      }
      if (t % 4 === 0) actionBar(p, `§c⚔ §fAlive: §c${alive} §8| §fKills: §c${r.kills} §8| §fTime: §e${clock(S.endAt - now)}`);
    } else if (inside && !isStaff(p)) {
      // spectators / dead players are kept out of the arena
      const l = p.location;
      const dx = Math.min(Math.abs(l.x - b.minX), Math.abs(l.x - b.maxX)), dz = Math.min(Math.abs(l.z - b.minZ), Math.abs(l.z - b.maxZ));
      const out = dx < dz
        ? { x: Math.abs(l.x - b.minX) < Math.abs(l.x - b.maxX) ? b.minX - 3 : b.maxX + 3, z: l.z }
        : { x: l.x, z: Math.abs(l.z - b.minZ) < Math.abs(l.z - b.maxZ) ? b.minZ - 3 : b.maxZ + 3 };
      try { const top = p.dimension.getTopmostBlock(out); p.teleport({ ...out, y: (top?.location.y ?? l.y) + 1 }, { dimension: p.dimension }); } catch {}
      actionBar(p, "§7Death Fight is running — the arena is closed");
    }
    if (c.dfBorderVisible && t % 2 === 0 && p.dimension.id === b.dim) showBorder(p, b);
  }
  if (now >= S.endAt) endEvent("time is up");
}, 5);

/** commands that are blocked for players alive in the event */
export const BLOCKED_IN_EVENT = new Set(["shop", "sell", "ah", "autosell", "back", "home", "homes", "sethome", "spawn", "tpa",
  "tpaccept", "pay", "nv", "menu", "crowns", "rtp", "kit", "daily", "clan", "tools", "mining", "auto", "as", "upgrade", "settings", "warp", "warps", "crates", "bounty"].map((c) => "smp:" + c));
