import { system, world } from "@minecraft/server";
import { getSettings, saveSettings } from "./settings.js";
import { getSpawn } from "./spawn.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  THE END LOCK — the End is CLOSED until an admin opens it
//   (/opr → The End, or /endlock)
//   While it is closed nobody gets in — not even admins:
//   • eyes of ender can't be put into an end portal frame
//   • walking into an end portal (or a /tp, a home, a warp, joining while
//     inside...) sends the player straight back to the spawn
//   • every second: anybody in the End is sent out
//   Opening it tells the whole server. Closing it sends everybody inside
//   back to the spawn (they keep everything).
// ======================================================================
export const endDefaults = { endOpen: false };
export const endOpen = () => !!({ ...endDefaults, ...getSettings() }).endOpen;
const END = "minecraft:the_end";
const MSG = "§5§l🔒 The End is closed! §r§7An admin will open it soon.";

/** the server spawn, else the player's bed, else the world spawn (on the ground) */
function sendOut(p) {
  try {
    const s = getSpawn();
    if (s && s.dim !== END) {
      p.teleport({ x: s.x, y: s.y, z: s.z }, { dimension: world.getDimension(s.dim), rotation: { x: 0, y: s.ry ?? 0 } });
    } else {
      const bed = p.getSpawnPoint?.();
      if (bed && bed.dimension?.id !== END) p.teleport({ x: bed.x + 0.5, y: bed.y, z: bed.z + 0.5 }, { dimension: bed.dimension });
      else {
        const d = world.getDefaultSpawnLocation();
        const ow = world.getDimension("minecraft:overworld");
        // the world spawn may be far and not loaded: high up + slow falling, it lands safely
        p.teleport({ x: d.x + 0.5, y: d.y > -64 && d.y < 320 ? d.y : 200, z: d.z + 0.5 }, { dimension: ow });
        if (!(d.y > -64 && d.y < 320)) p.addEffect("slow_falling", 600, { showParticles: false });
      }
    }
    p.addEffect("resistance", 100, { amplifier: 4, showParticles: false });
    p.sendMessage(MSG);
    notify(p, "THE END IS CLOSED", "p");
    p.playSound("mob.endermen.portal", { pitch: 0.6 });
  } catch {}
}

// went into the End (portal, /tp, ...)
world.afterEvents.playerDimensionChange.subscribe(({ player, toDimension }) => {
  if (toDimension?.id !== END || endOpen()) return;
  system.runTimeout(() => player.isValid && player.dimension.id === END && !endOpen() && sendOut(player), 2);
});
// the check every second (joined while inside, any other way in)
system.runInterval(() => {
  if (endOpen()) return;
  for (const p of world.getAllPlayers()) if (p.dimension.id === END) sendOut(p);
}, 20);
// no eyes of ender into the portal frames
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  if (ev.block?.typeId !== "minecraft:end_portal_frame" || endOpen()) return;
  if (ev.itemStack?.typeId !== "minecraft:ender_eye") return;
  ev.cancel = true;
  if (!ev.isFirstEvent) return;
  const p = ev.player;
  system.run(() => p.isValid && p.sendMessage(MSG));
});

/** admin: open / close the End */
export function setEndOpen(admin, open) {
  saveSettings({ ...getSettings(), endOpen: !!open });
  log("ADMIN", admin.name, open ? "opened the End" : "closed the End");
  if (open) {
    world.sendMessage("§5§l✦ THE END IS OPEN! §r§dThe portal works now — good luck with the dragon!");
    for (const p of world.getAllPlayers()) {
      try {
        p.playSound("mob.enderdragon.growl", { volume: 0.6 });
        notify(p, "THE END IS OPEN!", "p");
      } catch {}
    }
  } else {
    world.sendMessage("§5§l🔒 The End is closed now. §r§7Players inside go back to the spawn.");
    for (const p of world.getAllPlayers()) if (p.dimension.id === END) sendOut(p);
  }
}
