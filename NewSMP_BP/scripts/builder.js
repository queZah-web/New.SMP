import { system, BlockPermutation } from "@minecraft/server";
import { notify } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  BUILDER — builds a design (Map "x|y|z" -> block id) at the admin's feet,
//  a little every tick (runJob), so it never lags. Used by the Sumo arena.
// ======================================================================
let building = false;
export const arenaBuilding = () => building;
/** build any design (Map "x|y|z" -> id) at the admin's feet, a little every tick */
export function buildFrom(admin, map, label, onDone) {
  if (building) return notify(admin, "§cSomething is being built already");
  building = true;
  const dim = admin.dimension;
  const o = { x: Math.floor(admin.location.x), y: Math.floor(admin.location.y), z: Math.floor(admin.location.z) };
  const blocks = [...map];
  try {
    dim.runCommand(`tickingarea add circle ${o.x} ${o.y} ${o.z} 4 smp_arena_build true`);
  } catch {}
  admin.sendMessage(`§d⚔ Building ${label}§d: §f${blocks.length.toLocaleString("en-US")}§d blocks. Stay close.`);
  const perms = new Map();
  const perm = (id) => {
    if (!perms.has(id)) {
      try {
        perms.set(id, BlockPermutation.resolve(id));
      } catch {
        perms.set(id, null);
      }
    }
    return perms.get(id);
  };
  let done = 0, failed = 0;
  function* job() {
    for (const [key, id] of blocks) {
      const [x, y, z] = key.split("|").map(Number);
      try {
        const b = dim.getBlock({ x: o.x + x, y: o.y + y, z: o.z + z });
        const p = perm(id);
        if (b && p) b.setPermutation(p);
        else failed++;
      } catch {
        failed++;
      }
      if (++done % 1500 === 0) {
        try {
          if (admin.isValid) notify(admin, `§dBuilding: ${Math.floor((done / blocks.length) * 100)}%`);
        } catch {}
      }
      yield;
    }
    building = false;
    try {
      dim.runCommand("tickingarea remove smp_arena_build");
    } catch {}
    log("ADMIN", admin.name ?? "?", `built ${label.replace(/§./g, "")} (${done - failed} blocks)`);
    onDone?.({ dim: dim.id, ...o });
  }
  system.runJob(job());
}
