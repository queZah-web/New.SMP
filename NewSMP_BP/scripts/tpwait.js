import { actionBar } from "./regen.js";
import { system, world } from "@minecraft/server";
import { getSettings } from "./settings.js";

// ======================================================================
//  TELEPORT COUNTDOWN — every teleport (/spawn, /home, /back, /rtp, /tpa,
//  clan home) waits a few seconds (default 5, /opr → Spawn → Teleport Wait).
//  Moving cancels it, but small things are fine:
//    • jumping, or falling up to 3 blocks
//    • moving up to 1 block away
//  Checked every 2 ticks: just a few number comparisons.
// ======================================================================
export const tpWaitDefaults = { tpWait: 5 };
export const tpWaitSecs = () => Math.max(0, Math.min(10, Number(getSettings().tpWait ?? tpWaitDefaults.tpWait) | 0));

const MOVE = 1.0; // blocks sideways
const UP = 1.6; // a jump
const DOWN = 3.5; // falling 3 blocks
const pending = new Map(); // playerId -> { id, label }

const bar = (left, total) => {
  const n = 10, full = Math.round(((total - left) / total) * n);
  return "§d" + "▮".repeat(full) + "§8" + "▮".repeat(n - full);
};

/**
 * Wait, then run done(). label: "Spawn", "home §ebase"...
 * Returns false when it started nothing (instant teleport ran right away).
 */
const guards = []; // (player) => true when the player may not teleport (the guard sends the message)
export const setTpGuard = (fn) => guards.push(fn);
const guard = (player) => guards.some((g) => g(player));
export function afterCountdown(player, label, done) {
  if (guard(player)) return false;
  const secs = tpWaitSecs();
  cancelCountdown(player, "§7Previous teleport cancelled.");
  if (secs <= 0) {
    done();
    return false;
  }
  const start = { ...player.location };
  const total = secs * 20;
  let left = total;
  const show = () => {
    try {
      actionBar(player, `§dTeleporting in ${Math.ceil(left / 20)}s - don't move!`);
    } catch {}
  };
  show();
  try {
    player.playSound("note.pling", { pitch: 1 });
  } catch {}
  const id = system.runInterval(() => {
    if (!player.isValid) return stop(player);
    const l = player.location;
    const side = Math.hypot(l.x - start.x, l.z - start.z);
    const dy = l.y - start.y;
    if (side > MOVE || dy > UP || dy < -DOWN) return cancelCountdown(player, "§c✘ You moved — teleport cancelled.");
    left -= 2;
    if (left <= 0) {
      stop(player);
      if (guard(player)) return;
      try {
        done();
      } catch {}
      return;
    }
    if (left % 20 === 0) {
      show();
      try {
        player.playSound("note.pling", { pitch: 1 + (total - left) / total });
      } catch {}
    } else if (left % 10 === 0) show();
  }, 2);
  pending.set(player.id, { id, label });
  return true;
}
function stop(player) {
  const w = pending.get(player.id);
  if (w) system.clearRun(w.id);
  pending.delete(player.id);
}
/** stop a waiting teleport (with a message on the action bar) */
export function cancelCountdown(player, msg) {
  if (!pending.has(player.id)) return;
  stop(player);
  if (!msg) return;
  try {
    actionBar(player, msg);
    player.playSound("note.bass");
  } catch {}
}
export const isWaiting = (player) => pending.has(player.id);
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  const w = pending.get(playerId);
  if (w) system.clearRun(w.id);
  pending.delete(playerId);
});
// getting hurt by a player also cancels it (no escaping a fight)
world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
  if (hurtEntity?.typeId !== "minecraft:player" || !pending.has(hurtEntity.id)) return;
  if (damageSource?.damagingEntity?.typeId === "minecraft:player") cancelCountdown(hurtEntity, "§c✘ You were hit — teleport cancelled.");
});
