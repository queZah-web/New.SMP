import { world } from "@minecraft/server";
import { log } from "./logs.js";

// ======================================================================
//  Tracks every container a player places (chests, barrels, shulkers...)
//  so admins can see them in /opr → Player Chests.
//  world property "smp:chests:<playerId>" = [[x,y,z,dim,type], ...]
//  world property "smp:chestowners"       = { playerId: name }
// ======================================================================
const MAX_PER_PLAYER = 300;
export function isContainer(id) {
  const n = id.replace("minecraft:", "");
  return /^(chest|trapped_chest|barrel|hopper|dispenser|dropper|furnace|blast_furnace|smoker|crafter|brewing_stand)$/.test(n) ||
    n.endsWith("shulker_box") || n.endsWith("copper_chest");
}

export function getOwners() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:chestowners") ?? "{}");
  } catch {
    return {};
  }
}
export function getChests(ownerId) {
  try {
    return JSON.parse(world.getDynamicProperty(`smp:chests:${ownerId}`) ?? "[]");
  } catch {
    return [];
  }
}
export function setChests(ownerId, list) {
  world.setDynamicProperty(`smp:chests:${ownerId}`, JSON.stringify(list.slice(-MAX_PER_PLAYER)));
}
const same = (c, x, y, z, dim) => c[0] === x && c[1] === y && c[2] === z && c[3] === dim;

world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (!isContainer(block.typeId)) return;
  const { x, y, z } = block.location;
  const dim = block.dimension.id;
  const list = getChests(player.id).filter((c) => !same(c, x, y, z, dim));
  list.push([x, y, z, dim, block.typeId.replace("minecraft:", "")]);
  setChests(player.id, list);
  const owners = getOwners();
  if (owners[player.id] !== player.name) {
    owners[player.id] = player.name;
    world.setDynamicProperty("smp:chestowners", JSON.stringify(owners));
  }
  log("CHEST", player.name, `placed ${block.typeId.replace("minecraft:", "")} at ${x} ${y} ${z}`);
});

world.afterEvents.playerBreakBlock.subscribe(({ block, brokenBlockPermutation, player }) => {
  if (!isContainer(brokenBlockPermutation.type.id)) return;
  const { x, y, z } = block.location;
  const dim = block.dimension.id;
  removeChestAt(x, y, z, dim);
  log("CHEST", player.name, `broke ${brokenBlockPermutation.type.id.replace("minecraft:", "")} at ${x} ${y} ${z}`);
});

export function removeChestAt(x, y, z, dim) {
  for (const id of Object.keys(getOwners())) {
    const list = getChests(id);
    const next = list.filter((c) => !same(c, x, y, z, dim));
    if (next.length !== list.length) setChests(id, next);
  }
}
