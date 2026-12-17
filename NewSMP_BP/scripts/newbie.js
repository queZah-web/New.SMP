import { system, world } from "@minecraft/server";
import { playerStats } from "./dashboard.js";

// ======================================================================
//  NEW PLAYERS — what they get on their very first join
//   • 3 free /rtp (the price is skipped, one less each time; shown in /rtp)
//   • 1 hour of night vision (the /nv time: it stays after death, it shows
//     in /nv, it can be paused like bought time)
//   • kits: the Daily Kit at once, the 3-day kits after 1 hour of playing,
//     the 7-day kit after 2 hours of playing (then their normal waiting time)
//  A "new player" = a player who has never been on the server before this
//  version (less than a minute of playtime when they join).
// ======================================================================
export const NEW_RTP = 3;
export const NEW_NV_MIN = 60;
const FIRST = "smp:firstjoin"; // ms timestamp, only for players who were new
const CHECKED = "smp:newcheck";

/** was this player new (first join after this version)? */
export const isNewbie = (p) => !!p.getDynamicProperty(FIRST);
/** milliseconds this player has played (all sessions) */
export const playedMs = (p) => {
  try {
    return playerStats(p).p ?? 0;
  } catch {
    return 0;
  }
};

// ---------------------------------------------------------------- free rtp
export const freeRtps = (p) => Number(p.getDynamicProperty("smp:rtpfree") ?? 0);
export function useFreeRtp(p) {
  const n = freeRtps(p);
  if (n > 0) p.setDynamicProperty("smp:rtpfree", n - 1);
  return n - 1;
}

world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn || player.getDynamicProperty(CHECKED)) return;
  player.setDynamicProperty(CHECKED, true);
  // the stats of this join are made right now: an old player has playtime already
  if (playedMs(player) > 60000) return;
  player.setDynamicProperty(FIRST, Date.now());
  player.setDynamicProperty("smp:rtpfree", NEW_RTP);
  // night vision: added to the /nv time (extras.js reapplies it, also after death)
  let nv = {};
  try {
    nv = JSON.parse(player.getDynamicProperty("smp:nv") ?? "{}");
  } catch {}
  if (nv.until !== -1) {
    nv.until = Math.max(Date.now(), nv.until || 0) + NEW_NV_MIN * 60000;
    nv.on = true;
    player.setDynamicProperty("smp:nv", JSON.stringify(nv));
  }
  system.runTimeout(() => {
    if (!player.isValid) return;
    try {
      player.addEffect("night_vision", 600, { amplifier: 0, showParticles: false });
      player.sendMessage([
        "§6§l✦ Welcome to the server! §r§7A gift for you:",
        `§a • ${NEW_RTP} free random teleports §7(the §dwaystone§7 at §e/spawn§7)`,
        `§a • ${NEW_NV_MIN} minutes of Night Vision §7(§e/nv§7 to pause)`,
        "§a • the Daily Kit now §7— the 3-day kits after 1 hour of play, the weekly kit after 2 hours (§e/kit§7)",
      ].join("\n"));
      player.playSound("random.levelup");
    } catch {}
  }, 80);
});
