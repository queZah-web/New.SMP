import { system, world, EquipmentSlot } from "@minecraft/server";
import { getSettings } from "./settings.js";
import { notify } from "./notify.js";

// ======================================================================
//  ELYTRA COOLDOWN (v3.64): who takes the elytra off must wait 25 s
//  (admin can change it / turn it off: /opr → Edit → World Rules) before
//  wearing it again. Put on too early = it goes back into the inventory.
//  Light: only players who wear an elytra, wait, or just moved one in
//  their inventory are looked at (twice a second); everybody every 5 s.
// ======================================================================
export const elyOn = () => getSettings().elyOn !== false;
export const elySecs = () => Math.max(5, Math.min(120, Number(getSettings().elySecs ?? 25)));

const ELY = "minecraft:elytra";
const worn = new Set(); // players wearing one (last check)
const until = new Map(); // player id -> time they may wear it again
const watch = new Set(); // look at these next time

const chestOf = (p) => {
  try {
    return p.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Chest);
  } catch {
    return undefined;
  }
};
try {
  world.afterEvents.playerInventoryItemChange.subscribe(({ player, itemStack, beforeItemStack }) => {
    if (itemStack?.typeId === ELY || beforeItemStack?.typeId === ELY) watch.add(player.id);
  });
} catch {}
world.afterEvents.playerSpawn.subscribe(({ player }) => watch.add(player.id));
// dying is not "taking it off"
world.afterEvents.entityDie.subscribe(({ deadEntity }) => worn.delete(deadEntity.id), { entityTypes: ["minecraft:player"] });
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  worn.delete(playerId);
  watch.delete(playerId);
});

function check(p, now) {
  const has = chestOf(p)?.typeId === ELY;
  const wait = until.get(p.id) ?? 0;
  if (has && wait > now) {
    // too early: back into the inventory (or on the ground if it is full)
    try {
      const eq = p.getComponent("minecraft:equippable");
      const it = eq.getEquipment(EquipmentSlot.Chest);
      eq.setEquipment(EquipmentSlot.Chest, undefined);
      const left = p.getComponent("minecraft:inventory")?.container?.addItem(it);
      if (left) p.dimension.spawnItem(left, p.location);
      p.playSound("note.bass");
    } catch {}
    notify(p, `Elytra: wait ${Math.ceil((wait - now) / 1000)}s`, "r");
    worn.delete(p.id);
    return;
  }
  if (has) worn.add(p.id);
  else if (worn.has(p.id)) {
    worn.delete(p.id);
    let alive = true;
    try {
      alive = (p.getComponent("minecraft:health")?.currentValue ?? 1) > 0;
    } catch {}
    if (alive) until.set(p.id, now + elySecs() * 1000);
  }
}

let round = 0;
system.runInterval(() => {
  if (!elyOn()) {
    worn.clear();
    until.clear();
    watch.clear();
    return;
  }
  round++;
  const now = Date.now();
  for (const [id, t] of until) if (t <= now) until.delete(id);
  const all = round % 10 === 0;
  if (!all && !worn.size && !until.size && !watch.size) return;
  for (const p of world.getAllPlayers()) {
    if (!all && !worn.has(p.id) && !until.has(p.id) && !watch.has(p.id)) continue;
    watch.delete(p.id);
    check(p, now);
  }
}, 10);
