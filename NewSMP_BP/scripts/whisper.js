import { world } from "@minecraft/server";
import { fail } from "./utils.js";
import { isMuted } from "./punish.js";

// ======================================================================
//  WHISPERS: /whisper <player> <message> (= /dm), /r answers the last one.
//  Only the two players see it (v3.63: nothing is logged any more).
// ======================================================================
// ---------------------------------------------------------------- whispers
const lastFrom = new Map(); // playerId -> name of the last one who whispered to them (for /r)
export function whisper(p, target, msg) {
  if (isMuted(p)) return fail(p, "§6You are muted.");
  if (!target) return fail(p, "That player is not online.");
  if (target.id === p.id) return fail(p, "You can't whisper to yourself.");
  const text = String(msg ?? "").replace(/§./g, "").trim().slice(0, 200);
  if (!text) return fail(p, "Write a message: /whisper <player> <message>");
  p.sendMessage(`§d§l✉ §r§7You → §e${target.name}§7: §f${text}`);
  target.sendMessage(`§d§l✉ §r§e${p.name}§7 → You: §f${text} §8(/r to answer)`);
  try {
    target.playSound("random.orb", { pitch: 1.6, volume: 0.5 });
  } catch {}
  lastFrom.set(target.id, p.name);
  lastFrom.set(p.id, target.name); // /r also continues your own conversation
}
export function reply(p, msg, find) {
  const name = lastFrom.get(p.id);
  if (!name) return fail(p, "Nobody whispered to you yet.");
  const t = find(name);
  if (!t || t.name !== name) return fail(p, `§e${name}§r is not online.`);
  whisper(p, t, msg);
}
world.afterEvents.playerLeave.subscribe(({ playerId }) => lastFrom.delete(playerId));

