import { actionBar } from "./regen.js";
import { system, world, Player } from "@minecraft/server";
import { getSettings } from "./settings.js";

// ======================================================================
//  COMBAT TAG — hit a player (or get hit by one) and you can't teleport
//  for 20 seconds: /home, /spawn, /tpa, /back, /rtp, clan home, ender
//  pearls and chorus fruit. A timer shows above the hotbar.
//  Admin: /opr → Edit → World Rules → Combat Tag
// ======================================================================
export const combatDefaults = { ctOn: true, ctSeconds: 20 };
export const ccfg = () => ({ ...combatDefaults, ...getSettings() });

const tagged = new Map(); // playerId -> end time (ms)

export function inCombat(player) {
  if (!ccfg().ctOn) return false;
  return (tagged.get(player.id) ?? 0) > Date.now();
}
/** end the combat tag (arena "death") */
export const untag = (player) => tagged.delete(player.id);
export const combatLeft = (player) => Math.max(0, Math.ceil(((tagged.get(player.id) ?? 0) - Date.now()) / 1000));

/** true (and a message) when the player may not teleport right now */
export function blockedByCombat(player) {
  if (!inCombat(player)) return false;
  try {
    player.sendMessage(`§c⚔ You are in combat! §7You can teleport in §c${combatLeft(player)}s§7.`);
    player.playSound("note.bass");
  } catch {}
  return true;
}

function tag(p) {
  const was = inCombat(p);
  tagged.set(p.id, Date.now() + ccfg().ctSeconds * 1000);
  if (!was) {
    try {
      p.sendMessage("§c⚔ You are in combat! §7Don't log out — no teleports for §c" + ccfg().ctSeconds + "s§7.");
    } catch {}
  }
}

world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
  if (!ccfg().ctOn) return;
  const attacker = damageSource?.damagingEntity; // for arrows / tridents this is the shooter
  if (!(hurtEntity instanceof Player) || !(attacker instanceof Player) || attacker.id === hurtEntity.id) return;
  tag(hurtEntity);
  tag(attacker);
});

// the tag ends when you die
world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  if (deadEntity instanceof Player) tagged.delete(deadEntity.id);
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => tagged.delete(playerId));

// no ender pearls / chorus fruit in combat
world.beforeEvents.itemUse.subscribe((e) => {
  const id = e.itemStack?.typeId;
  if (id !== "minecraft:ender_pearl" && id !== "minecraft:chorus_fruit") return;
  if (!inCombat(e.source)) return;
  e.cancel = true;
  const p = e.source;
  system.run(() => blockedByCombat(p));
});

// timer above the hotbar
system.runInterval(() => {
  if (!ccfg().ctOn || !tagged.size) return;
  const now = Date.now();
  for (const p of world.getAllPlayers()) {
    const end = tagged.get(p.id);
    if (!end) continue;
    try {
      if (end <= now) {
        tagged.delete(p.id);
        actionBar(p, "§a⚔ You are out of combat");
        continue;
      }
      const left = Math.ceil((end - now) / 1000);
      const total = ccfg().ctSeconds;
      const bars = Math.round((left / total) * 10);
      actionBar(p, `§c⚔ Combat §f${left}s §8[§c${"|".repeat(bars)}§7${"|".repeat(10 - bars)}§8]`);
    } catch {}
  }
}, 10);
