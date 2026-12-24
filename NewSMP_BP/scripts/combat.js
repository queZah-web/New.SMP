import { actionBar } from "./regen.js";
import { system, world, Player } from "@minecraft/server";
import { getSettings } from "./settings.js";
import { notify } from "./notify.js";

// ======================================================================
//  COMBAT TAG — hit a player (or get hit by one) and you can't teleport
//  for 20 seconds: /home, /spawn, /tpa, /back, /rtp, clan home and
//  chorus fruit (ender pearls stay allowed). v3.65: no firework rockets
//  either (no elytra boost to fly away). A timer shows above the hotbar.
//  Admin: /opr → Edit → World Rules → Combat Tag
// ======================================================================
export const combatDefaults = { ctOn: true, ctSeconds: 20, ctFireworks: true }; // v3.65: no fireworks in combat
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

// no chorus fruit in combat (ender pearls are allowed)
const ROCKET = "minecraft:firework_rocket";
function noRocket(p) {
  try {
    p.sendMessage(`§c⚔ No fireworks in combat! §7Wait §c${combatLeft(p)}s§7.`);
    p.playSound("note.bass");
  } catch {}
  notify(p, `No fireworks in combat: ${combatLeft(p)}s`, "r");
}
world.beforeEvents.itemUse.subscribe((e) => {
  const id = e.itemStack?.typeId;
  if (id !== "minecraft:chorus_fruit" && id !== ROCKET) return;
  if (!inCombat(e.source)) return;
  if (id === ROCKET && !ccfg().ctFireworks) return;
  e.cancel = true;
  const p = e.source;
  system.run(() => (id === ROCKET ? noRocket(p) : blockedByCombat(p)));
});
// a rocket used on a block (it would fly up from there) — not in combat either
world.beforeEvents.playerInteractWithBlock.subscribe((e) => {
  if (e.itemStack?.typeId !== ROCKET || !ccfg().ctFireworks || !inCombat(e.player)) return;
  e.cancel = true;
  if (!e.isFirstEvent) return;
  const p = e.player;
  system.run(() => noRocket(p));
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
