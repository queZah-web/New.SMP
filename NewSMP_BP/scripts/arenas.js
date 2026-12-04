import { system, world, ItemStack, EquipmentSlot, EnchantmentTypes } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { getMoney, takeMoney, addMoney } from "./economy.js";
import { isStaff } from "./ranks.js";
import { notify, moneyFx } from "./notify.js";
import { log } from "./logs.js";
import { inCombat, untag, combatLeft } from "./combat.js";
import { afterCountdown, setTpGuard } from "./tpwait.js";
import { heartsOf, setHearts, dropHeart, lsDefaults, lossShield, markHeartLoss } from "./lifesteal.js";
import { inEvent } from "./events.js";
import { RF, OUTER_R, FIGHT_H, CONCOURSE_Y, buildArena, arenaBuilding } from "./arenabuild.js";

// ======================================================================
//  ARENAS — 3 fighting arenas (/arena, /menu → Arenas, admin: /opr → Arenas)
//
//   🌿 JUNGLE ARENA (money)  $10,000 to get in. Everything goes (fight, build).
//        Leave alive (/arena leave) = your $10,000 back. Die = your $10,000
//        goes to your killer. You keep your items.
//   💗 HEART SKY ARENA (hearts)  free. NO mace, wind charge, elytra (spears OK)
//        (they are never taken: you can't get in with them, and if one shows
//        up in your bag inside, you are sent out with it — no damage done
//        with it counts). Die = you lose 1 heart, it drops for the winner.
//        You keep your items.
//   🎪 CHAOS ARENA (chaos)  $5,000. Your items are kept safe (exactly as they
//        are) and you get a random kit — a king with a mace against a
//        peasant with a wooden sword... Leave or die = the kit is gone and
//        your own items come back in the same slots.
//
//  Every arena: the FIGHT FLOOR in the middle is the only place to fight
//  (an invisible wall + ceiling around it). The CONCOURSE (the walkway and
//  stands around it) has no damage at all. Blocks placed on the fight floor
//  are cleared every 30 seconds.
//
//  "Dying" in an arena is not a real death: the hit that would kill you is
//  cancelled, you are healed and put on the concourse. So nothing drops, no
//  item is ever lost or doubled. (A death the game does not tell us about
//  first — very rare — is caught too: your dropped items come back.)
//
//  Data: the arenas in world property smp:arenas; a player in an arena has
//  the player property smp:arena {a, paid, at, v} — leaving the game keeps
//  it, and coming back finishes it (money back / items back, or a loss when
//  they logged out in combat).
// ======================================================================
export const ARENAS = {
  money: {
    theme: "jungle", name: "§a§l🌿 Jungle Arena", plain: "Jungle Arena", price: 10000, icon: "minecraft:gold_block",
    rules: ["§7Everything is allowed:", "§7fight, build, any item.", "§7You §akeep your items§7.", "", "§aLeave alive §7= your money back", "§cDie §7= your money goes to", "§7your killer"],
  },
  hearts: {
    theme: "sky", name: "§d§l💗 Heart Sky Arena", plain: "Heart Sky Arena", price: 0, icon: "textures/items/smp_heart",
    rules: ["§cNo mace, wind charge", "§cor elytra.", "§7Building is allowed.", "§7You §akeep your items§7.", "", "§cDie §7= you lose §c1 heart§7,", "§7it drops for the winner"],
  },
  chaos: {
    theme: "chaos", name: "§6§l🎪 Chaos Arena", plain: "Chaos Arena", price: 5000, icon: "minecraft:tnt",
    rules: ["§7You get a §drandom kit§7:", "§7a king with a mace... or a", "§7peasant with a wooden sword!", "§7Your items are §akept safe", "§7and come back exactly the same."],
  },
};
const KEYS = ["money", "hearts", "chaos"];
const PROTECT_R = OUTER_R + 6; // the build + its ramps: protected, no damage
const EXIT_Z = -(RF + 9); // on the concourse, north (where the north ramp is)
const KIT_MARK = "§d§l✦ CHAOS KIT ✦";
const icon = (id) => (id.startsWith("textures/") ? id : getIcon(id) ?? UNKNOWN_ICON);
export const arenaDefaults = { arenaPvpOnly: false };
let pvpCache = { at: 0, v: false };
const pvpOnly = () => {
  if (Date.now() - pvpCache.at > 3000) pvpCache = { at: Date.now(), v: !!getSettings().arenaPvpOnly };
  return pvpCache.v;
};

// ---------------------------------------------------------------- saved arenas
let cache = null, cacheAt = 0;
export function arenas() {
  if (!cache || Date.now() - cacheAt > 5000) {
    try {
      cache = JSON.parse(world.getDynamicProperty("smp:arenas") ?? "{}");
    } catch {
      cache = {};
    }
    cacheAt = Date.now();
  }
  return cache;
}
function saveArenas(a) {
  world.setDynamicProperty("smp:arenas", JSON.stringify(a));
  cache = a;
  cacheAt = Date.now();
}
const priceOf = (key) => Math.max(0, Number(arenas()[key]?.price ?? ARENAS[key].price) | 0);

/** which arena is this place in (the whole build), or null */
function arenaAt(dimId, loc) {
  const all = arenas();
  for (const k of KEYS) {
    const a = all[k];
    if (!a || a.dim !== dimId) continue;
    const dx = loc.x - (a.x + 0.5), dz = loc.z - (a.z + 0.5);
    if (dx * dx + dz * dz <= PROTECT_R * PROTECT_R && loc.y >= a.y - 12 && loc.y < a.y + 45) return k;
  }
  return null;
}
/** inside the fight floor of this arena (between the floor and the invisible ceiling) */
function inFight(a, loc) {
  const dx = loc.x - (a.x + 0.5), dz = loc.z - (a.z + 0.5);
  return dx * dx + dz * dz <= (RF + 0.7) * (RF + 0.7) && loc.y >= a.y - 0.5 && loc.y < a.y + FIGHT_H;
}
const blockInFight = (a, b) => {
  const dx = b.x - a.x, dz = b.z - a.z;
  return dx * dx + dz * dz <= (RF + 0.5) * (RF + 0.5) && b.y >= a.y && b.y < a.y + FIGHT_H;
};
const exitOf = (a) => ({ x: a.x + 0.5, y: a.y + CONCOURSE_Y + 1, z: a.z + EXIT_Z + 0.5 });
const centerOf = (a) => ({ x: a.x + 0.5, y: a.y + 1, z: a.z + 0.5 });
const vaultOf = (a) => ({ dim: a.dim, x: a.x, y: a.y - 4, z: a.z });

// ---------------------------------------------------------------- players in arenas
const live = new Map(); // playerId -> session {a, paid, at, v}
const joining = new Set(); // between paying and standing on the floor
const dying = new Set(); // a "death" being handled this tick
const lastHit = new Map(); // victimId -> { id, name, t }

function readSession(p) {
  try {
    const s = JSON.parse(p.getDynamicProperty("smp:arena") ?? "null");
    return s && ARENAS[s.a] ? s : null;
  } catch {
    return null;
  }
}
function setSession(p, s) {
  if (s) {
    p.setDynamicProperty("smp:arena", JSON.stringify(s));
    live.set(p.id, s);
  } else {
    p.setDynamicProperty("smp:arena", undefined);
    live.delete(p.id);
  }
}
export const arenaOf = (p) => live.get(p.id)?.a ?? null;
export const inArena = (p) => live.has(p.id) || joining.has(p.id);

// commands that work in an arena (everything else: "/arena leave first")
const ALLOWED = new Set(["arena", "settings", "dashboard", "board", "outline", "nv", "ranks", "crowns"].map((c) => "smp:" + c));
/** for main.js: a message when this command can't be used now */
export function arenaBlocks(p, cmdName) {
  if (!inArena(p) || ALLOWED.has(cmdName)) return null;
  return "§cYou are in an arena. §7Use §e/arena leave§7 first.";
}
setTpGuard((p) => {
  if (!inArena(p)) return false;
  try {
    p.sendMessage("§cYou are in an arena. §7Use §e/arena leave§7 first.");
    p.playSound("note.bass");
  } catch {}
  return true;
});

const tp = (p, a, loc, face) => {
  p.teleport(loc, { dimension: world.getDimension(a.dim), facingLocation: face ?? centerOf(a) });
};
function ringSpot(a) {
  const t = Math.random() * Math.PI * 2, r = 9 + Math.random() * 6;
  return { x: a.x + 0.5 + Math.cos(t) * r, y: a.y, z: a.z + 0.5 + Math.sin(t) * r };
}
function heal(p) {
  try {
    p.getComponent("minecraft:health")?.resetToMaxValue();
  } catch {}
  try {
    p.extinguishFire();
  } catch {}
  try {
    for (const e of p.getEffects()) p.removeEffect(e.typeId);
  } catch {}
}
/** a message for everybody inside / around this arena */
function tellArena(key, msg) {
  const a = arenas()[key];
  if (!a) return;
  for (const q of world.getAllPlayers()) {
    try {
      if (arenaAt(q.dimension.id, q.location) === key || live.get(q.id)?.a === key) q.sendMessage(msg);
    } catch {}
  }
}
const countIn = (key) => [...live.values()].filter((s) => s.a === key).length;

/** run fn when the block at loc can be used (chunk loaded); onFail after ~15 s */
export function whenLoaded(dimId, loc, fn, onFail, tries = 75) {
  let ok = false;
  try {
    ok = !!world.getDimension(dimId).getBlock(loc);
  } catch {}
  if (ok) return fn();
  if (tries <= 0) return onFail?.();
  system.runTimeout(() => whenLoaded(dimId, loc, fn, onFail, tries - 1), 4);
}

// ---------------------------------------------------------------- banned items (Heart Sky Arena)
// v3.10: only in the Heart Sky Arena: no mace, wind charge or elytra (spears and everything else OK)
const isBanned = (id) => id === "minecraft:mace" || id === "minecraft:wind_charge" || id === "minecraft:elytra";
const EQ = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];
function bannedItems(p) {
  const out = new Set();
  try {
    const inv = p.getComponent("minecraft:inventory")?.container;
    for (let i = 0; inv && i < inv.size; i++) {
      const id = inv.getItem(i)?.typeId;
      if (id && isBanned(id)) out.add(id);
    }
    const eq = p.getComponent("minecraft:equippable");
    for (const s of EQ) {
      const id = eq?.getEquipment(s)?.typeId;
      if (id && isBanned(id)) out.add(id);
    }
  } catch {}
  return [...out].map((id) => id.replace("minecraft:", "").replace(/_/g, " "));
}
const mainHandId = (p) => {
  try {
    return p.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand)?.typeId;
  } catch {
    return undefined;
  }
};
// blocks with an inventory: not placed in arenas (they'd be cleared with the items inside,
// or hide a mace / elytra in the Heart arena)
const isContainerItem = (id) => /shulker_box|chest|barrel|hopper|dropper|dispenser|crafter|furnace|smoker|bundle|brewing_stand|lectern|decorated_pot/.test(id ?? "");

// ---------------------------------------------------------------- joining
export function joinArena(player, key) {
  const def = ARENAS[key], a = arenas()[key];
  if (!def) return;
  if (!a) return fail(player, `${def.plain} is not built yet.`);
  if (!a.on) return fail(player, `${def.plain} is closed right now.`);
  if (inArena(player)) return fail(player, "You are already in an arena. §e/arena leave");
  if (inEvent(player)) return fail(player, "You are in an event.");
  if (inCombat(player)) return fail(player, `You are in combat! Wait §c${combatLeft(player)}s§r.`);
  const price = priceOf(key);
  if (getMoney(player) < price) return fail(player, `You need ${fmt(price)} to get in.`);
  if (key === "hearts") {
    const c = { ...lsDefaults, ...getSettings() };
    if (!c.lsOn) return fail(player, "Lifesteal is off, so the Heart arena is closed.");
    const low = (getSettings().lsMin ?? lsDefaults.lsMin) + 1;
    if (heartsOf(player) < low) return fail(player, `You need at least §c${low} hearts§r to fight for hearts.`);
    const bad = bannedItems(player);
    if (bad.length) return fail(player, `Not allowed in the Heart arena: §c${bad.join(", ")}§r. Put them in a chest first (they are never taken from you).`);
  }
  if (key === "chaos") {
    try {
      if (world.structureManager.get(vaultName(player))) {
        log("ADMIN", "Arenas", `${player.name}: an old chaos vault still exists`);
        return fail(player, "Your items from the last Chaos fight are still kept. Ask an admin.");
      }
    } catch {}
  }
  afterCountdown(player, def.name, () => enter(player, key));
}

function enter(player, key) {
  const def = ARENAS[key], a = arenas()[key];
  if (!player.isValid || !a || !a.on || inArena(player)) return;
  if (inCombat(player)) return fail(player, "You are in combat!");
  if (key === "hearts" && bannedItems(player).length) return fail(player, "You picked up a banned item. Put it away first.");
  const price = priceOf(key);
  if (getMoney(player) < price) return fail(player, `You need ${fmt(price)} to get in.`);
  const at = { dim: a.dim, x: a.x, y: a.y, z: a.z };
  if (key !== "chaos") {
    if (!takeMoney(player, price)) return fail(player, `You need ${fmt(price)} to get in.`);
    if (price > 0) moneyFx(player, price, true);
    setSession(player, { a: key, paid: price, at, t: Date.now() });
    tp(player, a, ringSpot(a));
    heal(player);
    welcome(player, key, price);
    return;
  }
  // chaos: first to the concourse, keep the items, give the kit, then onto the floor
  joining.add(player.id);
  tp(player, a, exitOf(a));
  const v = vaultOf(a);
  whenLoaded(a.dim, v, () => {
    joining.delete(player.id);
    if (!player.isValid) return;
    if (!takeMoney(player, price)) return fail(player, `You need ${fmt(price)} to get in.`);
    if (!vaultItems(player, v)) {
      addMoney(player, price);
      return fail(player, "Something went wrong keeping your items — nothing was taken, your money is back.");
    }
    if (price > 0) moneyFx(player, price, true);
    setSession(player, { a: key, paid: price, at, v, t: Date.now() });
    const kit = giveKit(player);
    tp(player, a, ringSpot(a));
    heal(player);
    welcome(player, key, price, kit);
  }, () => {
    joining.delete(player.id);
    if (player.isValid) fail(player, "The arena did not load in time. Try again.");
  });
}
function welcome(p, key, price, kit) {
  const def = ARENAS[key];
  try {
    p.onScreenDisplay.setTitle(def.name, { subtitle: kit ? `§7Your kit: ${kit}` : "§7Fight!", fadeInDuration: 5, stayDuration: 40, fadeOutDuration: 10 });
    p.playSound("raid.horn", { volume: 0.4 });
  } catch {}
  p.sendMessage(`${def.name}§r §7— you are in!${price ? ` §8(${fmt(price)} paid)` : ""}\n§7Leave with §e/arena leave§7${key === "money" ? " §7(alive = your money back)" : ""}.`);
  tellArena(key, `§7⚔ §f${p.name}§7 joined ${def.name}§r§7 (${countIn(key)} fighting)`);
  log("ADMIN", "Arenas", `${p.name} joined ${def.plain}${price ? ` (${price})` : ""}`);
}

// ---------------------------------------------------------------- leaving alive
export function leaveArena(player, quiet = false) {
  const s = live.get(player.id);
  if (!s) return quiet ? null : fail(player, "You are not in an arena.");
  if (inCombat(player)) return fail(player, `You are in combat! You can leave in §c${combatLeft(player)}s§r.`);
  finish(player, s, "left");
}
/**
 * end a session: "left" (money back, items back), "died" (paid to the killer / heart
 * lost — handled before), "kicked" (an admin closed it: like left).
 */
function finish(player, s, how, dead = false) {
  setSession(player, null);
  joining.delete(player.id);
  if (dead) return; // a real death: the teleport and the items happen on respawn
  const a = arenas()[s.a] ?? s.at;
  try {
    if (a) tp(player, a, exitOf(a), centerOf(a));
  } catch {}
  heal(player);
  if (how !== "died" && s.paid > 0 && s.a === "money") {
    addMoney(player, s.paid);
    moneyFx(player, s.paid);
    player.sendMessage(`§a✔ You left ${ARENAS[s.a].name}§r§a alive: §6${fmt(s.paid)}§a back.`);
  } else if (how !== "died") player.sendMessage(`§a✔ You left ${ARENAS[s.a].name}§r§a.`);
  if (s.a === "chaos") giveBack(player, s, true);
}
/** chaos items back. wipe: everything in the bag came from the arena (the kit, blocks
 *  broken there, used buckets...) and goes; else only kit items go */
function giveBack(player, s, wipe) {
  if (wipe) clearBag(player);
  else removeKit(player);
  if (!s.v) return;
  whenLoaded(s.v.dim, s.v, () => {
    if (!player.isValid) return;
    if (!restoreItems(player, s.v)) {
      player.sendMessage("§cYour items could not come back right now — they are safe. Rejoin or ask an admin.");
      log("ADMIN", "Arenas", `${player.name}: chaos items NOT restored (kept in ${vaultName(player)})`);
    }
  }, () => {
    if (player.isValid) player.sendMessage("§cYour items could not come back right now — they are safe. Rejoin the server.");
    try {
      // try again on the next join
      player.setDynamicProperty("smp:arena_vault", JSON.stringify(s.v));
    } catch {}
  });
}

// ---------------------------------------------------------------- "dying" in an arena
function arenaDeath(victim, killer, dead = false) {
  const s = live.get(victim.id);
  if (!s) return;
  const def = ARENAS[s.a];
  // the killer: who hit last, if it was another fighter of this arena (also for falls, lava...)
  if (!killer || killer.id === victim.id || live.get(killer.id)?.a !== s.a) {
    const h = lastHit.get(victim.id);
    killer = h && Date.now() - h.t < 15000 ? world.getAllPlayers().find((q) => q.id === h.id && live.get(q.id)?.a === s.a) : undefined;
  }
  lastHit.delete(victim.id);
  const loc = { ...victim.location }, dim = victim.dimension;
  const vName = victim.name, kName = killer?.name;
  untag(victim);
  finish(victim, s, "died", dead);
  try {
    victim.onScreenDisplay.setTitle("§c§l☠ You died", { subtitle: killer ? `§7Killed by §f${killer.name}` : "§7Better luck next time", fadeInDuration: 3, stayDuration: 40, fadeOutDuration: 10 });
    victim.playSound("mob.player.hurt", { volume: 0.6 });
  } catch {}
  let extra = "";
  if (s.a === "money") {
    if (killer && s.paid > 0) {
      addMoney(killer, s.paid);
      moneyFx(killer, s.paid);
      killer.sendMessage(`§a§l⚔ You killed ${victim.name}! §r§6+${fmt(s.paid)}`);
      extra = ` §6(+${fmt(s.paid)})`;
    }
    victim.sendMessage(`§c☠ You died in ${def.name}§r§c. ${killer ? `§6${fmt(s.paid)}§c went to §f${killer.name}§c.` : "§7Your entry money is lost."}`);
  } else if (s.a === "hearts") {
    const n = heartsOf(victim);
    if (lossShield(victim) > 0) {
      victim.sendMessage("§a🛡 No heart lost: §7you lost one a short time ago.");
    } else if (n > (getSettings().lsMin ?? lsDefaults.lsMin)) {
      setHearts(victim, n - 1);
      if (getSettings().lsLossCd) markHeartLoss(victim);
      system.run(() => {
        try {
          dropHeart(dim, loc, vName, kName);
        } catch {}
      });
      victim.sendMessage(`§c☠ You lost a heart §7(${n - 1} left)§c — it dropped in the arena.`);
      extra = " §c(-1 ❤)";
    } else victim.sendMessage("§7You are at the lowest hearts: nothing was lost.");
  } else victim.sendMessage("§c☠ You died in the Chaos Arena. §7Your own items are back.");
  if (killer) {
    try {
      killer.playSound("random.levelup", { volume: 0.5 });
      notify(killer, `§aYou killed ${victim.name}`);
    } catch {}
  }
  tellArena(s.a, `§c☠ §f${victim.name}§7 was ${killer ? `killed by §f${killer.name}` : "killed"}${extra}`);
  log("ADMIN", "Arenas", `${victim.name} died in ${def.plain}${killer ? ` (killer ${killer.name})` : ""}`);
}

// the hit that would kill a fighter is cancelled: a fake death (nothing drops). The
// concourse: no damage at all. Damage is only between fighters of the same arena.
const TOTEM = "minecraft:totem_of_undying";
function holdsTotem(p) {
  try {
    const eq = p.getComponent("minecraft:equippable");
    return eq?.getEquipment(EquipmentSlot.Mainhand)?.typeId === TOTEM || eq?.getEquipment(EquipmentSlot.Offhand)?.typeId === TOTEM;
  } catch {
    return false;
  }
}
function absorption(p) {
  try {
    const e = p.getEffect("absorption");
    return e ? 4 * (e.amplifier + 1) : 0;
  } catch {
    return 0;
  }
}
world.beforeEvents.entityHurt.subscribe((ev) => {
  const t = ev.hurtEntity;
  if (t?.typeId !== "minecraft:player") return;
  const all = arenas();
  if (!all.money && !all.hearts && !all.chaos && !pvpOnly()) return;
  if (dying.has(t.id)) return void (ev.cancel = true);
  const src = ev.damageSource;
  const att = src?.damagingEntity?.typeId === "minecraft:player" ? src.damagingEntity : undefined;
  let tKey, aKey;
  try {
    tKey = arenaAt(t.dimension.id, t.location);
    aKey = att ? arenaAt(att.dimension.id, att.location) : null;
  } catch {
    return;
  }
  if (!tKey && !aKey) {
    // the world outside the arenas: player hits only when "PvP only in arenas" is off
    if (att && att.id !== t.id && pvpOnly() && !(inEvent(t) && inEvent(att)) && !(t.getDynamicProperty("smp:sumo") && att.getDynamicProperty?.("smp:sumo"))) ev.cancel = true;
    return;
  }
  if (src?.cause === "void" || src?.cause === "selfDestruct") return;
  const s = live.get(t.id);
  const a = tKey ? all[tKey] : null;
  // no damage on the concourse / stands, and nobody there hurts anybody
  if (!s || !a || s.a !== tKey || !inFight(a, t.location)) return void (ev.cancel = true);
  if (att && att.id !== t.id) {
    const sa = live.get(att.id);
    if (!sa || sa.a !== tKey || !inFight(a, att.location)) return void (ev.cancel = true);
    if (tKey === "hearts" && isBanned(mainHandId(att))) return void (ev.cancel = true);
  }
  // a hit that would kill: cancel it, it's an arena death
  let hp = 0;
  try {
    hp = t.getComponent("minecraft:health")?.currentValue ?? 0;
  } catch {}
  if (ev.damage >= hp + absorption(t) && !holdsTotem(t)) {
    ev.cancel = true;
    dying.add(t.id);
    system.run(() => {
      dying.delete(t.id);
      if (t.isValid) arenaDeath(t, att);
    });
  }
});
// who hit who (for falls / lava after a hit), between fighters
world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
  const att = damageSource?.damagingEntity;
  if (hurtEntity?.typeId !== "minecraft:player" || att?.typeId !== "minecraft:player" || att.id === hurtEntity.id) return;
  if (!live.has(hurtEntity.id)) return;
  lastHit.set(hurtEntity.id, { id: att.id, name: att.name, t: Date.now() });
});
// a real death in an arena (the game did not ask first): the dropped items come back
const giveLater = new Map(); // playerId -> ItemStack[]
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (deadEntity?.typeId !== "minecraft:player") return;
  const p = deadEntity;
  const s = live.get(p.id);
  if (!s) return;
  const loc = { ...p.location }, dim = p.dimension;
  const keep = [];
  try {
    for (const e of dim.getEntities({ type: "minecraft:item", location: loc, maxDistance: 5 })) {
      const st = e.getComponent("minecraft:item")?.itemStack;
      if (st && !hasKitMark(st) && s.a !== "chaos") keep.push(st);
      e.remove();
    }
  } catch {}
  if (keep.length) giveLater.set(p.id, keep);
  const killer = damageSource?.damagingEntity?.typeId === "minecraft:player" ? damageSource.damagingEntity : undefined;
  system.run(() => {
    // the payout now (the killer is here now); the rest when they respawn
    if (p.isValid) arenaDeathReal(p, killer);
  });
});
function arenaDeathReal(p, killer) {
  const s = live.get(p.id);
  if (!s) return;
  // same as an arena death, but the teleport happens on respawn
  p.setDynamicProperty("smp:arena_respawn", JSON.stringify(s));
  arenaDeath(p, killer, true);
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) return;
  const raw = player.getDynamicProperty("smp:arena_respawn");
  if (!raw) return;
  player.setDynamicProperty("smp:arena_respawn", undefined);
  system.runTimeout(() => {
    if (!player.isValid) return;
    let s;
    try {
      s = JSON.parse(raw);
    } catch {}
    const a = s ? arenas()[s.a] ?? s.at : null;
    try {
      if (a) tp(player, a, exitOf(a));
    } catch {}
    const inv = player.getComponent("minecraft:inventory")?.container;
    for (const st of giveLater.get(player.id) ?? []) {
      const left = inv?.addItem(st);
      if (left) player.dimension.spawnItem(left, player.location);
    }
    giveLater.delete(player.id);
    if (s?.a === "chaos") giveBack(player, s, true);
  }, 5);
});

// ---------------------------------------------------------------- logging out in an arena
// not in combat: comes back with the money / items back. In combat: counts as a death.
const QUIT = "smp:arena_quit";
const quits = () => {
  try {
    return JSON.parse(world.getDynamicProperty(QUIT) ?? "{}");
  } catch {
    return {};
  }
};
world.beforeEvents.playerLeave?.subscribe(({ player }) => {
  const s = live.get(player.id);
  if (!s) return;
  const fled = inCombat(player);
  const id = player.id, name = player.name;
  let loc, dimId;
  try {
    loc = { ...player.location };
    dimId = player.dimension.id;
  } catch {}
  const h = lastHit.get(id);
  system.run(() => {
    live.delete(id);
    lastHit.delete(id);
    const q = quits();
    q[id] = { fled, t: Date.now() };
    world.setDynamicProperty(QUIT, JSON.stringify(q));
    if (!fled) return;
    const killer = h && Date.now() - h.t < 30000 ? world.getAllPlayers().find((x) => x.id === h.id) : undefined;
    if (s.a === "money" && killer && s.paid > 0) {
      addMoney(killer, s.paid);
      moneyFx(killer, s.paid);
      killer.sendMessage(`§a§l⚔ ${name} logged out in combat! §r§6+${fmt(s.paid)}`);
    }
    if (s.a === "hearts" && loc && dimId) {
      try {
        dropHeart(world.getDimension(dimId), loc, name, killer?.name);
      } catch {}
    }
    tellArena(s.a, `§c☠ §f${name}§7 logged out in combat`);
    log("ADMIN", "Arenas", `${name} logged out in combat in ${ARENAS[s.a].plain}`);
  });
});
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    // items that could not come back last time
    const lost = player.getDynamicProperty("smp:arena_vault");
    const s = readSession(player);
    if (!s) {
      if (lost) {
        player.setDynamicProperty("smp:arena_vault", undefined);
        try {
          giveBack(player, { a: "chaos", v: JSON.parse(lost) }, false);
        } catch {}
      }
      return;
    }
    const q = quits();
    const rec = q[player.id];
    delete q[player.id];
    world.setDynamicProperty(QUIT, JSON.stringify(q));
    if (rec?.fled) {
      // logged out in combat = an arena death (the killer was paid / the heart dropped then)
      setSession(player, null);
      const a = arenas()[s.a] ?? s.at;
      try {
        if (a) tp(player, a, exitOf(a));
      } catch {}
      if (s.a === "hearts") {
        const n = heartsOf(player);
        if (n > 1) setHearts(player, n - 1);
      }
      player.sendMessage(`§c☠ You logged out in combat in ${ARENAS[s.a].name}§r§c: it counts as a death.${s.a === "money" ? " §7Your entry money is lost." : s.a === "hearts" ? " §7You lost a heart." : ""}`);
      if (s.a === "chaos") giveBack(player, s, true);
    } else {
      live.set(player.id, s);
      finish(player, s, "left"); // money back / items back
    }
  }, 10);
});

// ---------------------------------------------------------------- the Chaos vault
// the items go into 2 chests in the closed room under the arena, saved as a structure
// (exactly as they are: enchantments, names, shulker contents, everything), then the
// chests are cleared. Coming back: the structure is placed, the items go to the same
// slots, the chests are cleared, the structure is deleted.
const vaultName = (p) => "smpvault:p" + String(p.id).replace(/[^0-9a-z]/gi, "_");
const EQ_ORDER = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];
function vaultBlocks(v) {
  const dim = world.getDimension(v.dim);
  return [0, 1, 2].map((dx) => dim.getBlock({ x: v.x + dx, y: v.y, z: v.z }));
}
function chestContainers(blocks) {
  return [blocks[0], blocks[2]].map((b) => b.getComponent("minecraft:inventory")?.container);
}
function resetVault(blocks, before) {
  for (const [i, b] of blocks.entries()) {
    try {
      b.getComponent("minecraft:inventory")?.container?.clearAll();
    } catch {}
    try {
      b.setPermutation(before[i]);
    } catch {}
  }
}
export function vaultItems(player, v) {
  const id = vaultName(player);
  let blocks, before, made = false;
  try {
    if (world.structureManager.get(id)) return false;
    blocks = vaultBlocks(v);
    if (blocks.some((b) => !b)) return false;
    before = blocks.map((b) => b.permutation);
    blocks[0].setType("minecraft:chest");
    blocks[2].setType("minecraft:chest");
    const [c1, c2] = chestContainers(blocks);
    const inv = player.getComponent("minecraft:inventory")?.container;
    const eq = player.getComponent("minecraft:equippable");
    if (!c1 || !c2 || !inv || !eq) throw new Error("no container");
    // 0-26 → chest 1, 27-35 → chest 2 (0-8), armor + offhand → chest 2 (9-13)
    for (let i = 0; i < 36; i++) {
      const st = inv.getItem(i);
      if (st) (i < 27 ? c1 : c2).setItem(i < 27 ? i : i - 27, st);
    }
    EQ_ORDER.forEach((s, k) => {
      const st = eq.getEquipment(s);
      if (st) c2.setItem(9 + k, st);
    });
    world.structureManager.createFromWorld(id, world.getDimension(v.dim), { x: v.x, y: v.y, z: v.z }, { x: v.x + 2, y: v.y, z: v.z }, { includeEntities: false, includeBlocks: true });
    made = true;
    if (!world.structureManager.get(id)) throw new Error("not saved");
    // saved: now (and only now) the player's items are taken
    inv.clearAll();
    for (const s of EQ_ORDER) eq.setEquipment(s, undefined);
    resetVault(blocks, before);
    log("ADMIN", "Arenas", `${player.name}: items kept for the Chaos Arena`);
    return true;
  } catch {
    if (blocks && before) resetVault(blocks, before);
    if (made) {
      try {
        world.structureManager.delete(id);
      } catch {}
    }
    return false;
  }
}
export function restoreItems(player, v) {
  const id = vaultName(player);
  let blocks, before;
  try {
    if (!world.structureManager.get(id)) return true; // nothing kept (already back)
    blocks = vaultBlocks(v);
    if (blocks.some((b) => !b)) return false;
    before = blocks.map((b) => b.permutation);
    world.structureManager.place(id, world.getDimension(v.dim), { x: v.x, y: v.y, z: v.z }, { includeEntities: false });
    const [c1, c2] = chestContainers(blocks);
    const inv = player.getComponent("minecraft:inventory")?.container;
    const eq = player.getComponent("minecraft:equippable");
    if (!c1 || !c2 || !inv || !eq) throw new Error("no container");
    const extra = [];
    for (let i = 0; i < 36; i++) {
      const st = i < 27 ? c1.getItem(i) : c2.getItem(i - 27);
      if (!st) continue;
      if (!inv.getItem(i)) inv.setItem(i, st);
      else extra.push(st);
    }
    EQ_ORDER.forEach((s, k) => {
      const st = c2.getItem(9 + k);
      if (!st) return;
      if (!eq.getEquipment(s)) eq.setEquipment(s, st);
      else extra.push(st);
    });
    for (const st of extra) {
      const left = inv.addItem(st);
      if (left) player.dimension.spawnItem(left, player.location);
    }
    resetVault(blocks, before);
    world.structureManager.delete(id);
    try {
      player.playSound("random.orb");
    } catch {}
    player.sendMessage("§a✔ Your own items are back, in the same slots.");
    return true;
  } catch {
    if (blocks && before) resetVault(blocks, before);
    return false;
  }
}

// ---------------------------------------------------------------- the Chaos kits
export function clearBag(player) {
  try {
    player.getComponent("minecraft:inventory")?.container?.clearAll();
    const eq = player.getComponent("minecraft:equippable");
    for (const s of EQ_ORDER) eq?.setEquipment(s, undefined);
  } catch {}
}
function hasKitMark(st) {
  try {
    return st.getLore().includes(KIT_MARK);
  } catch {
    return false;
  }
}
function removeKit(player) {
  try {
    const inv = player.getComponent("minecraft:inventory")?.container;
    for (let i = 0; inv && i < inv.size; i++) {
      const st = inv.getItem(i);
      if (st && hasKitMark(st)) inv.setItem(i, undefined);
    }
    const eq = player.getComponent("minecraft:equippable");
    for (const s of EQ_ORDER) {
      const st = eq?.getEquipment(s);
      if (st && hasKitMark(st)) eq.setEquipment(s, undefined);
    }
  } catch {}
}
function item(id, n = 1, ench = {}, name) {
  let st;
  try {
    st = new ItemStack(id, n);
  } catch {
    return null;
  }
  try {
    const e = st.getComponent("minecraft:enchantable");
    for (const [k, lv] of Object.entries(ench)) {
      try {
        const type = EnchantmentTypes.get(k);
        if (e && type) e.addEnchantment({ type, level: Math.min(lv, type.maxLevel ?? lv) });
      } catch {}
    }
  } catch {}
  try {
    if (name) st.nameTag = name;
    st.setLore([KIT_MARK]);
  } catch {}
  return st;
}
const r = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const ARMOR = ["helmet", "chestplate", "leggings", "boots"];
const armor = (mat, ench = {}) => ARMOR.map((p) => `minecraft:${mat}_${p}`).map((id) => [id, ench]);
// the kits: [name, weight, armor (4 pieces), items]
const KITS = [
  ["§6§l👑 The King", 4, () => armor("netherite", { protection: 4, unbreaking: 3 }), () => [
    item("minecraft:netherite_sword", 1, { sharpness: 5, fire_aspect: 2 }, "§6Royal Blade"),
    item("minecraft:mace", 1, { density: 5, wind_burst: 1 }, "§6The Crown Smasher"), item("minecraft:wind_charge", 16),
    item("minecraft:enchanted_golden_apple", 2), item("minecraft:golden_apple", 6), item("minecraft:totem_of_undying", 1)]],
  ["§a§l🥔 The Peasant", 10, () => armor("leather"), () => [
    item("minecraft:wooden_sword", 1, {}, "§7A Stick, Basically"), item("minecraft:baked_potato", 16, {}, "§eLucky Potatoes"),
    item("minecraft:dirt", 32, {}, "§6My Only Land"), item("minecraft:egg", 16)]],
  ["§4§l🔨 Mace Lord", 6, () => armor("diamond", { protection: 2 }), () => [
    item("minecraft:mace", 1, { density: 4, breach: 3 }), item("minecraft:wind_charge", 24),
    item("minecraft:golden_apple", 4), item("minecraft:stone_sword", 1, { sharpness: 2 })]],
  ["§c§l🔥 Pyro", 8, () => armor("iron", { fire_protection: 4 }), () => [
    item("minecraft:iron_sword", 1, { fire_aspect: 2, sharpness: 2 }, "§cHot Stuff"), item("minecraft:lava_bucket", 1), item("minecraft:lava_bucket", 1),
    item("minecraft:flint_and_steel", 1), item("minecraft:fire_charge", 8), item("minecraft:golden_apple", 3)]],
  ["§b§l🏹 Sniper", 8, () => armor("chainmail", { projectile_protection: 3 }), () => [
    item("minecraft:bow", 1, { power: 5, punch: 2, infinity: 1 }, "§bThe Long Arm"), item("minecraft:arrow", 1),
    item("minecraft:crossbow", 1, { quick_charge: 3, multishot: 1 }), item("minecraft:arrow", 32), item("minecraft:stone_sword", 1), item("minecraft:golden_apple", 2)]],
  ["§9§l🔱 Poseidon", 6, () => [["minecraft:turtle_helmet", { protection: 3 }], ...armor("diamond", { protection: 1 }).slice(1)], () => [
    item("minecraft:trident", 1, { loyalty: 3, impaling: 5, sharpness: 5 }, "§9Fork of the Sea"), item("minecraft:water_bucket", 1), item("minecraft:water_bucket", 1),
    item("minecraft:cod", 1, { knockback: 2 }, "§bSlappy Fish"), item("minecraft:golden_apple", 3)]],
  ["§5§l⚡ Ninja", 8, () => armor("golden", { protection: 4, feather_falling: 4 }), () => [
    item("minecraft:diamond_sword", 1, { sharpness: 3 }, "§5Shadow Blade"), item("minecraft:ender_pearl", 8),
    item("minecraft:snowball", 16), item("minecraft:cobweb", 6), item("minecraft:golden_apple", 3)]],
  ["§e§l🍗 The Glutton", 8, () => armor("chainmail"), () => [
    item("minecraft:wooden_sword", 1, { sharpness: 5, knockback: 2 }, "§eDrumstick"), item("minecraft:golden_apple", 12),
    item("minecraft:enchanted_golden_apple", 1), item("minecraft:cake", 1), item("minecraft:cooked_beef", 32)]],
  ["§7§l🧱 The Builder", 8, () => armor("iron", { protection: 1 }), () => [
    item("minecraft:stone_sword", 1, { sharpness: 1 }), item("minecraft:cobblestone", 64), item("minecraft:oak_planks", 64),
    item("minecraft:water_bucket", 1), item("minecraft:iron_pickaxe", 1, { efficiency: 3 }), item("minecraft:golden_apple", 2)]],
  ["§f§l❄ The Snowman", 8, () => [["minecraft:carved_pumpkin", {}], ...armor("leather", { protection: 4 }).slice(1)], () => [
    item("minecraft:snowball", 16), item("minecraft:snowball", 16), item("minecraft:snowball", 16),
    item("minecraft:iron_shovel", 1, { sharpness: 3, knockback: 2 }, "§fSnow Shovel"), item("minecraft:powder_snow_bucket", 1), item("minecraft:golden_apple", 2)]],
  ["§d§l🐔 Chicken Man", 6, () => [["minecraft:leather_helmet", {}], ["minecraft:leather_chestplate", {}], ["minecraft:leather_leggings", {}], ["minecraft:diamond_boots", { feather_falling: 4, protection: 4 }]], () => [
    item("minecraft:egg", 16), item("minecraft:egg", 16), item("minecraft:feather", 1, {}, "§dChicken Power"),
    item("minecraft:golden_sword", 1, { sharpness: 5, knockback: 2 }, "§dBawk Bawk"), item("minecraft:cooked_chicken", 16), item("minecraft:golden_apple", 4)]],
  ["§3§l🛡 The Tank", 6, () => armor("diamond", { protection: 4, thorns: 3 }), () => [
    item("minecraft:shield", 1, { unbreaking: 3 }), item("minecraft:wooden_axe", 1, {}, "§3Tiny Axe"), item("minecraft:golden_apple", 5)]],
  ["§2§l⚔ The Knight", 8, () => armor("iron", { protection: 3 }), () => [
    item("minecraft:diamond_sword", 1, { sharpness: 4 }), item("minecraft:shield", 1), item("minecraft:bow", 1, { power: 2 }), item("minecraft:arrow", 16), item("minecraft:golden_apple", 4)]],
];
function giveKit(player) {
  const total = KITS.reduce((s, k) => s + k[1], 0);
  let roll = Math.random() * total, kit = KITS[0];
  for (const k of KITS) {
    roll -= k[1];
    if (roll < 0) {
      kit = k;
      break;
    }
  }
  const [name, , arm, items] = kit;
  const inv = player.getComponent("minecraft:inventory")?.container;
  const eq = player.getComponent("minecraft:equippable");
  try {
    arm().forEach(([id, ench], i) => {
      const st = item(id, 1, ench);
      if (st) eq?.setEquipment(EQ_ORDER[i], st);
    });
  } catch {}
  for (const st of [...items(), item("minecraft:cooked_beef", r(8, 16))]) if (st) inv?.addItem(st);
  return name;
}

// ---------------------------------------------------------------- the rules of the place
// blocks: fighters can build / break ONLY player blocks on the fight floor; the rest is protected
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  const key = arenaAt(ev.block.dimension.id, ev.block.location);
  if (!key || isStaff(ev.player)) return;
  const s = live.get(ev.player.id), a = arenas()[key];
  if (s?.a === key && blockInFight(a, ev.block.location)) return;
  ev.cancel = true;
  system.run(() => notify(ev.player, "§cThe arena is protected"));
});
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const key = arenaAt(ev.block.dimension.id, ev.block.location);
  if (!key || isStaff(ev.player)) return;
  const s = live.get(ev.player.id), a = arenas()[key];
  const held = ev.itemStack?.typeId;
  if (s?.a === key && inFight(a, ev.player.location) && !isContainerItem(held) && !(key === "hearts" && isBanned(held))) return;
  ev.cancel = true;
  if (ev.isFirstEvent) system.run(() => notify(ev.player, s ? "§cYou can't place that here" : "§cBuild only on the fight floor"));
});
world.beforeEvents.itemUse.subscribe((ev) => {
  const s = live.get(ev.source?.id);
  if (!s) return;
  const id = ev.itemStack?.typeId;
  if (id === "minecraft:chorus_fruit" || (s.a === "hearts" && isBanned(id))) {
    ev.cancel = true;
    const p = ev.source;
    system.run(() => notify(p, "§cNot in this arena"));
  }
});
// explosions only break player blocks on the fight floor
world.beforeEvents.explosion.subscribe((ev) => {
  const all = arenas();
  if (!all.money && !all.hearts && !all.chaos) return;
  try {
    const dimId = ev.dimension.id;
    const keep = ev.getImpactedBlocks().filter((b) => {
      const key = arenaAt(dimId, b.location);
      return !key || blockInFight(all[key], b.location);
    });
    ev.setImpactedBlocks(keep);
  } catch {}
});
// no monsters in or around the arenas
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  const all = arenas();
  if (!all.money && !all.hearts && !all.chaos) return;
  try {
    if (entity.typeId === "minecraft:player" || !entity.matches({ families: ["monster"] })) return;
    if (arenaAt(entity.dimension.id, entity.location)) entity.remove();
  } catch {}
});

// the checks: every 5 ticks the Heart arena items; every second who is where
let tick = 0;
const dirty = {};
system.runInterval(() => {
  const all = arenas();
  if (!all.money && !all.hearts && !all.chaos) return;
  tick++;
  const players = world.getAllPlayers();
  for (const p of players) {
    const s = live.get(p.id);
    try {
      if (s?.a === "hearts") {
        const bad = bannedItems(p);
        if (bad.length) {
          // never taken away: the player is sent out with it. In a fight that counts as a death
          // (no escaping a lost fight with a mace from a bundle)
          if (inCombat(p)) {
            arenaDeath(p, undefined);
            p.sendMessage(`§c✘ You took out §f${bad.join(", ")}§c in a fight — not allowed here. It counts as a death §7(the item is still yours)§c.`);
          } else {
            finish(p, s, "kicked");
            p.sendMessage(`§c✘ You had §f${bad.join(", ")}§c in the Heart arena — not allowed. §7You were sent out (nothing lost).`);
          }
          continue;
        }
      }
      if (tick % 4) continue;
      const key = arenaAt(p.dimension.id, p.location);
      if (s) {
        if (joining.has(p.id)) continue;
        const a = all[s.a];
        if (!a) {
          finish(p, s, "kicked");
          continue;
        }
        dirty[s.a] = true;
        if (key === s.a && inFight(a, p.location)) continue;
        // a fighter outside the floor: back in (close by), or out of the arena (far away)
        if (key === s.a && p.location.y > a.y - 12) tp(p, a, ringSpot(a));
        else if (inCombat(p)) {
          if (p.dimension.id === a.dim) tp(p, a, ringSpot(a));
          else arenaDeath(p, undefined);
        } else finish(p, s, "left");
      } else if (key && !isStaff(p)) {
        const a = all[key];
        if (inFight(a, p.location) && String(p.getGameMode?.() ?? "").toLowerCase() !== "spectator") {
          tp(p, a, exitOf(a));
          notify(p, `§cPay to fight: §e/arena`);
        }
      }
    } catch {}
  }
  // chaos: dropped kit items vanish
  if (tick % 8 === 0 && all.chaos) {
    try {
      const a = all.chaos;
      for (const e of world.getDimension(a.dim).getEntities({ type: "minecraft:item", location: centerOf(a), maxDistance: RF + 3 })) {
        if (inFight(a, e.location)) e.remove();
      }
    } catch {}
  }
  // every 30 s: blocks, liquids, fire and things placed on the fight floor are cleared
  if (tick % 120 === 0) for (const k of KEYS) if (all[k] && dirty[k]) clearFloor(k);
}, 5);

function clearFloor(key) {
  const a = arenas()[key];
  if (!a) return;
  const dim = world.getDimension(a.dim);
  try {
    if (!dim.getBlock({ x: a.x, y: a.y, z: a.z })) return; // not loaded: nobody there
  } catch {
    return;
  }
  for (let dx = -RF; dx <= RF; dx++) {
    const half = Math.floor(Math.sqrt((RF + 0.5) ** 2 - dx * dx));
    try {
      dim.runCommand(`fill ${a.x + dx} ${a.y} ${a.z - half} ${a.x + dx} ${a.y + FIGHT_H - 1} ${a.z + half} air`);
    } catch {}
  }
  // boats, minecarts, armor stands, end crystals... (not players, not items)
  try {
    for (const e of dim.getEntities({ location: centerOf(a), maxDistance: RF + 3 })) {
      if (e.typeId === "minecraft:player" || e.typeId === "minecraft:item" || e.typeId === "smp:hologram") continue;
      if (inFight(a, e.location)) e.remove();
    }
  } catch {}
  if (!countIn(key)) dirty[key] = false;
}

// kit items that got out somehow (never kept outside the Chaos Arena)
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    if (live.get(p.id)?.a === "chaos" || joining.has(p.id)) continue;
    removeKit(p);
  }
}, 200);

// the script reloaded (/reload): players already in arenas
system.run(() => {
  for (const p of world.getAllPlayers()) {
    const s = readSession(p);
    if (s) live.set(p.id, s);
  }
});

// ---------------------------------------------------------------- the /arena menu
export function openArenas(player, goBack) {
  const all = arenas();
  const s = live.get(player.id);
  const f = new ChestForm("§8§l⚔ Arenas");
  f.set(4, { icon: icon("minecraft:iron_sword"), name: "§c§l⚔ Fighting Arenas", lore: ["§7Fight only on the §cfight floor§7.", "§7The walkway around it (the", "§7concourse) is §asafe§7: no damage.", "", "§7Blocks placed on the floor are", "§7cleared every 30 seconds."] });
  [20, 22, 24].forEach((slot, i) => {
    const key = KEYS[i], def = ARENAS[key], a = all[key], price = priceOf(key);
    const state = !a ? "§8Not built yet" : !a.on ? "§cClosed" : `§a${countIn(key)} fighting`;
    f.set(slot, {
      icon: icon(def.icon),
      name: def.name,
      green: s?.a === key,
      lore: [`§7Entry: ${price ? `§6${fmt(price)}` : "§aFREE"}`, state, "", ...def.rules, "", s?.a === key ? "§aYou are here" : a?.on ? "§eClick to join" : "§8Can't join now"],
      onClick: (p) => (a?.on && !s ? joinArena(p, key) : openArenas(p, goBack)),
    });
  });
  if (s) {
    f.set(40, {
      icon: "textures/smp/pane_red",
      name: "§c§lLeave the Arena",
      lore: [inCombat(player) ? `§cIn combat: wait ${combatLeft(player)}s` : "§7Not in combat: you can leave", s.a === "money" && s.paid ? `§7You get §6${fmt(s.paid)}§7 back` : s.a === "chaos" ? "§7Your own items come back" : "", "", "§eClick to leave"],
      onClick: (p) => leaveArena(p),
    });
  }
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

// ---------------------------------------------------------------- admin (/opr → Arenas)
export function openArenaAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const all = arenas();
  const f = new ChestForm("§4§l⚔ Arenas");
  f.set(4, { icon: icon("minecraft:iron_sword"), name: "§c§lArenas", lore: ["§7Build each arena where you stand", "§7(~64 x 64, about 12,000 blocks,", "§7built a little every tick).", "", "§7Players: §e/arena §7or §e/menu"] });
  [20, 22, 24].forEach((slot, i) => {
    const key = KEYS[i], def = ARENAS[key], a = all[key];
    f.set(slot, {
      icon: icon(def.icon),
      name: def.name,
      lore: [a ? `§7At §f${a.x} ${a.y} ${a.z}` : "§8Not built", a ? (a.on ? "§aOPEN" : "§cCLOSED") : "", `§7Entry: §6${fmt(priceOf(key))}`, `§7Fighting: §f${countIn(key)}`, "", "§eClick to open"],
      onClick: (p) => openOneAdmin(p, key, goBack),
    });
  });
  const pvp = !!getSettings().arenaPvpOnly;
  f.set(40, {
    icon: icon(pvp ? "minecraft:shield" : "minecraft:diamond_sword"),
    name: `§c§lPvP only in arenas: ${pvp ? "§aON" : "§cOFF"}`,
    lore: ["§7ON: players can hurt players", "§7ONLY on an arena fight floor", "§7(nowhere else in the world).", "§7OFF: normal PvP everywhere,", "§7the arenas keep their rules.", "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), arenaPvpOnly: !pvp });
      pvpCache.at = 0;
      log("ADMIN", p.name, `PvP only in arenas ${!pvp ? "on" : "off"}`);
      openArenaAdmin(p, goBack);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
function openOneAdmin(admin, key, goBack) {
  if (!isStaff(admin)) return;
  const def = ARENAS[key], a = arenas()[key];
  const back = (p) => openOneAdmin(p, key, goBack);
  const f = new ChestForm(`§4§l${def.plain}`);
  f.set(4, { icon: icon(def.icon), name: def.name, lore: [a ? `§7At §f${a.x} ${a.y} ${a.z}` : "§8Not built", ...def.rules] });
  f.set(20, {
    icon: icon("minecraft:bricks"),
    name: a ? "§e§lBuild it Again Here" : "§a§lBuild it Here",
    lore: ["§7Builds the arena at your feet", "§7(your feet = the fight floor).", "§7Needs ~70 x 70 of free space.", a ? "§cThe old build stays as blocks." : "", "", "§eClick to build"],
    onClick: (p) => confirmBuild(p, key, goBack),
  });
  if (a) {
    f.set(22, {
      icon: a.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
      name: `§l${a.on ? "§aOPEN" : "§cCLOSED"}`,
      lore: ["§7Closing sends everybody out", "§7(money / items back).", "", "§eClick to switch"],
      onClick: (p) => {
        const all = arenas();
        all[key] = { ...all[key], on: !a.on };
        saveArenas(all);
        if (a.on) kickAll(key);
        log("ADMIN", p.name, `${def.plain} ${a.on ? "closed" : "opened"}`);
        back(p);
      },
    });
    f.set(24, {
      icon: icon("minecraft:gold_ingot"),
      name: `§6§lEntry: ${fmt(priceOf(key))}`,
      lore: key === "money" ? ["§7The killer gets the loser's", "§7entry money.", "", "§eClick to change"] : ["", "§eClick to change"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title(`${def.plain}: entry price`).textField("Entry price ($, 0 = free)", String(ARENAS[key].price), { defaultValue: String(priceOf(key)) }));
        if (res && !res.canceled) {
          const n = Math.floor(Number(String(res.formValues[0]).replace(/[^0-9.]/g, "")));
          if (Number.isFinite(n) && n >= 0 && n <= 1e9) {
            const all = arenas();
            all[key] = { ...all[key], price: n };
            saveArenas(all);
            log("ADMIN", p.name, `${def.plain} entry ${n}`);
          }
        }
        back(p);
      },
    });
    f.set(30, {
      icon: icon("minecraft:ender_pearl"),
      name: "§d§lGo There",
      lore: ["§7To the concourse", "", "§eClick to teleport"],
      onClick: (p) => {
        if (inArena(p)) return fail(p, "Leave the arena first.");
        tp(p, a, exitOf(a));
      },
    });
    f.set(32, {
      icon: icon("minecraft:iron_door"),
      name: "§c§lSend Everybody Out",
      lore: [`§7${countIn(key)} fighting now.`, "§7Money / items go back.", "", "§eClick to do it"],
      onClick: (p) => {
        kickAll(key);
        back(p);
      },
    });
    f.set(34, {
      icon: icon("minecraft:barrier"),
      name: "§4§lRemove the Arena",
      lore: ["§7Forgets this arena (the blocks", "§7stay; break them yourself).", "§7Everybody is sent out first.", "", "§cClick to remove"],
      onClick: (p) => {
        kickAll(key);
        const all = arenas();
        removeSign(all[key]);
        delete all[key];
        saveArenas(all);
        log("ADMIN", p.name, `${def.plain} removed`);
        back(p);
      },
    });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openArenaAdmin(p, goBack) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
function kickAll(key) {
  for (const p of world.getAllPlayers()) {
    const s = live.get(p.id);
    if (s?.a !== key) continue;
    try {
      finish(p, s, "kicked");
      p.sendMessage("§eThe arena was closed by an admin.");
    } catch {}
  }
}
function confirmBuild(admin, key, goBack) {
  if (arenaBuilding()) return fail(admin, "Something is being built already.");
  const def = ARENAS[key];
  const f = new ChestForm(`§4§lBuild ${def.plain}?`);
  f.set(13, { icon: icon(def.icon), name: def.name, lore: ["§7Built at your feet.", "§cBlocks in ~70 x 70 around", "§cyou are replaced.", "", "§7Stay close while it builds."] });
  f.set(29, {
    icon: "textures/smp/pane_lime",
    name: "§a§lBuild",
    onClick: (p) => {
      if (!isStaff(p)) return;
      buildArena(p, def.theme, def.name, (o) => {
        const all = arenas();
        removeSign(all[key]);
        all[key] = { ...o, on: true, price: all[key]?.price ?? ARENAS[key].price };
        saveArenas(all);
        placeSign(key);
        try {
          ok(p, `${def.name}§r is ready! Players: §e/arena`);
        } catch {}
      });
    },
  });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lCancel", onClick: (p) => openOneAdmin(p, key, goBack) });
  f.fillGlass();
  f.show(admin);
}

// the floating sign over the entrance
const signAt = (a) => ({ x: a.x + 0.5, y: a.y + CONCOURSE_Y + 3.2, z: a.z + EXIT_Z + 0.5 });
function signText(key) {
  const def = ARENAS[key], price = priceOf(key);
  return `${def.name}\n§7Entry: ${price ? `§6${fmt(price)}` : "§aFREE"}\n§e/arena`;
}
function removeSign(a) {
  if (!a) return;
  try {
    for (const e of world.getDimension(a.dim).getEntities({ type: "smp:hologram", tags: ["smp_arena"], location: signAt(a), maxDistance: 3 })) e.remove();
  } catch {}
}
function placeSign(key) {
  const a = arenas()[key];
  if (!a) return;
  try {
    const dim = world.getDimension(a.dim);
    let e = dim.getEntities({ type: "smp:hologram", tags: ["smp_arena"], location: signAt(a), maxDistance: 3 })[0];
    if (!e) {
      e = dim.spawnEntity("smp:hologram", signAt(a));
      e.addTag("smp_arena");
    }
    e.nameTag = signText(key);
  } catch {}
}
// keep the signs right (price changes, after a restart) when somebody is near
system.runInterval(() => {
  const all = arenas();
  for (const k of KEYS) {
    const a = all[k];
    if (!a) continue;
    try {
      if (world.getDimension(a.dim).getPlayers({ location: centerOf(a), maxDistance: 80 }).length) placeSign(k);
    } catch {}
  }
}, 600);
