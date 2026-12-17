import { system, world, ItemStack, GameMode } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced, INNER_SLOTS } from "./chestui.js";
import { balanceItem, getMoney, takeMoney } from "./economy.js";
import { ICON, ok, fail, fmt, getContainer, headIcon, CUSTOM_NAMES } from "./utils.js";
import { isStaff } from "./ranks.js";
import { notify } from "./notify.js";
import { getSettings, saveSettings } from "./settings.js";
import { getZone } from "./spawnzone.js";
import { getZones } from "./zones.js";
import { knownByName } from "./knownplayers.js";
import { log } from "./logs.js";
import { clanOf } from "./clans.js";

// ======================================================================
//  🛡 LAND CLAIMS (v3.50)
//  • /shop → 🛡 Land Claims: 2 Claim Rods for $10,000
//  • place rod 1 on one corner, rod 2 on the opposite corner: the land
//    between them is yours (any size up to 1000 x 1000, sky to bedrock)
//  • ONLY breaking and building are protected. Chests, doors, buttons...
//    stay open to everybody (stealing is allowed) and PvP works there.
//  • no buckets (lava, water...), fire or pistons/dispensers next to
//    somebody's land: nobody can pour lava on a house from above or the side
//  • explosions, pistons, the 3x3 hammer, the vein miner and timber
//    never break a claimed block or a rod
//  • only the owner can break a rod: the land is free again and BOTH
//    rods go back to who broke it. Members can build and break.
//  • hide the rods (build on their spot), or remove the land from the menu
//  • /claim — your lands
// ======================================================================
export const ROD = "claim:rod";
CUSTOM_NAMES[ROD] = "Claim Rod";
export const claimDefaults = { claimPrice: 10000, claimMaxSide: 1000, claimMaxPer: 10 };
const cfg = () => ({ ...claimDefaults, ...getSettings() });
const BUF_FIRE = 8; // lava flows 7 blocks: no buckets / fire this close to somebody's land
const BUF_PUSH = 13; // a piston pushes 12 blocks: no pistons / dispensers this close
const MAX_MEMBERS = 20;
const DIM_NAME = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };

// ---------------------------------------------------------------- data
const DATA_KEY = "claim:data";
const PAGE = 40;
let cache = null;
let byDim = new Map();
function index() {
  byDim = new Map();
  for (const c of cache) {
    if (!byDim.has(c.dim)) byDim.set(c.dim, []);
    byDim.get(c.dim).push(c);
  }
}
function all() {
  if (cache) return cache;
  let list = [];
  try {
    const pages = Number(world.getDynamicProperty(`${DATA_KEY}:pages`) ?? 0);
    for (let i = 0; i < pages; i++) list = list.concat(JSON.parse(world.getDynamicProperty(`${DATA_KEY}:${i}`) ?? "[]"));
  } catch {
    list = [];
  }
  cache = list;
  index();
  return cache;
}
function save() {
  const list = all();
  index();
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  for (let i = 0; i < pages; i++) world.setDynamicProperty(`${DATA_KEY}:${i}`, JSON.stringify(list.slice(i * PAGE, (i + 1) * PAGE)));
  const old = Number(world.getDynamicProperty(`${DATA_KEY}:pages`) ?? 0);
  for (let i = pages; i < old; i++) world.setDynamicProperty(`${DATA_KEY}:${i}`, undefined);
  world.setDynamicProperty(`${DATA_KEY}:pages`, pages);
}
export const getClaims = () => all();
const byId = (id) => all().find((c) => c.id === id);

// pending first rods: [{ ownerId, owner, dim, x, y, z }]
function pendings() {
  try {
    return JSON.parse(world.getDynamicProperty("claim:pending") ?? "[]");
  } catch {
    return [];
  }
}
const savePendings = (l) => world.setDynamicProperty("claim:pending", JSON.stringify(l));
const pendingOf = (pid) => pendings().find((p) => p.ownerId === pid);
// rods of removed lands in chunks that were not loaded: taken away later
function leftovers() {
  try {
    return JSON.parse(world.getDynamicProperty("claim:left") ?? "[]");
  } catch {
    return [];
  }
}
const saveLeftovers = (l) => world.setDynamicProperty("claim:left", l.length ? JSON.stringify(l) : undefined);

// ---------------------------------------------------------------- lookups
const inside = (c, x, z) => x >= c.x1 && x <= c.x2 && z >= c.z1 && z <= c.z2;
/** the land at a spot (or undefined) */
export function claimAt(dimId, loc) {
  all();
  const l = byDim.get(dimId);
  if (!l) return undefined;
  const x = Math.floor(loc.x), z = Math.floor(loc.z);
  return l.find((c) => inside(c, x, z));
}
export const isMember = (player, c) => c.ownerId === player.id || (c.members ?? []).some((m) => m.id === player.id);
const canEdit = (player, c) => isMember(player, c) || isStaff(player);
/** a land within `buf` blocks of a spot that this player may not change */
function foreignNear(player, dimId, loc, buf) {
  all();
  const l = byDim.get(dimId);
  if (!l) return undefined;
  const x = Math.floor(loc.x), z = Math.floor(loc.z);
  return l.find((c) => x >= c.x1 - buf && x <= c.x2 + buf && z >= c.z1 - buf && z <= c.z2 + buf && !canEdit(player, c));
}
const rodKey = (dim, l) => `${dim}|${l.x}|${l.y}|${l.z}`;
function rodAt(dimId, l) {
  const k = rodKey(dimId, l);
  for (const c of all()) if (!c.hidden && (rodKey(c.dim, c.a) === k || rodKey(c.dim, c.b) === k)) return { claim: c };
  const p = pendings().find((q) => rodKey(q.dim, q) === k);
  return p ? { pending: p } : undefined;
}
/** may this player break the block at this spot (land claims + rods) — the 3x3 hammer, vein miner, timber use it */
export function mayBreakClaim(player, dimId, loc, typeId) {
  if (typeId === ROD) return false; // rods: only by hand (the owner)
  const c = claimAt(dimId, loc);
  return !c || canEdit(player, c);
}
/** any land within `buf` blocks of a spot (meteors) */
export function claimNear(dimId, loc, buf) {
  all();
  const x = Math.floor(loc.x), z = Math.floor(loc.z);
  return (byDim.get(dimId) ?? []).find((c) => x >= c.x1 - buf && x <= c.x2 + buf && z >= c.z1 - buf && z <= c.z2 + buf);
}
/** a spot inside any land (meteors, explosions) */
export const isClaimed = (dimId, loc) => !!claimAt(dimId, loc);
const ownerName = (c) => c.owner;
const sizeOf = (c) => `${c.x2 - c.x1 + 1} x ${c.z2 - c.z1 + 1}`;

// ---------------------------------------------------------------- small helpers
const told = new Map();
function tell(p, msg) {
  const t = told.get(p.id) ?? 0;
  if (Date.now() - t < 1000) return;
  told.set(p.id, Date.now());
  system.run(() => {
    try {
      notify(p, msg, "r");
    } catch {}
  });
}
const isCreative = (p) => {
  try {
    const g = p.getGameMode();
    return g === GameMode.Creative || g === "creative" || g === "Creative";
  } catch {
    return false;
  }
};
function giveRods(player, n) {
  if (n <= 0) return;
  try {
    const rest = getContainer(player)?.addItem(new ItemStack(ROD, n));
    if (rest) player.dimension.spawnItem(rest, player.location);
  } catch {
    try {
      player.dimension.spawnItem(new ItemStack(ROD, n), player.location);
    } catch {}
  }
}
function setBlock(dimId, l, type) {
  try {
    const b = world.getDimension(dimId).getBlock(l);
    if (!b) return false;
    b.setType(type);
    return true;
  } catch {
    return false;
  }
}
const at = (l) => `§f${l.x} ${l.y} ${l.z}`;
/** the spawn square or a protected zone in this box */
function blockedArea(dimId, x1, z1, x2, z2) {
  const s = getZone();
  if (s?.on && s.dim === dimId) {
    const r = (s.sq ?? s.r) + 8;
    if (x2 >= s.x - r && x1 <= s.x + r && z2 >= s.z - r && z1 <= s.z + r) return "the spawn";
  }
  for (const zn of getZones()) {
    if (!zn.on || zn.dim !== dimId) continue;
    const a1 = Math.min(zn.x1, zn.x2), a2 = Math.max(zn.x1, zn.x2), b1 = Math.min(zn.z1, zn.z2), b2 = Math.max(zn.z1, zn.z2);
    if (x2 >= a1 && x1 <= a2 && z2 >= b1 && z1 <= b2) return `the protected area "${zn.name}"`;
  }
  return undefined;
}

// ---------------------------------------------------------------- placing the rods
function rodPlaced(player, block) {
  const dimId = block.dimension.id, l = { x: block.location.x, y: block.location.y, z: block.location.z };
  const undo = (msg) => {
    setBlock(dimId, l, "minecraft:air");
    if (!isCreative(player)) giveRods(player, 1);
    fail(player, msg);
    try {
      player.playSound("note.bass");
    } catch {}
  };
  const here = claimAt(dimId, l);
  if (here) return undo(here.ownerId === player.id ? "§eThis land is protected already.§r Put the rod OUTSIDE your land (a new land can't be inside another one)." : `§eThis is §f${ownerName(here)}§e's land.§r Put your rod on free land.`);
  const bad = blockedArea(dimId, l.x, l.z, l.x, l.z);
  if (bad) return undo(`§eYou can't claim land at ${bad}.§r Go a bit farther away.`);
  let pend = pendingOf(player.id);
  // the first rod is gone (or in a world that is not loaded and changed): start again
  if (pend) {
    try {
      const b = world.getDimension(pend.dim).getBlock(pend);
      if (b && b.typeId !== ROD) {
        savePendings(pendings().filter((p) => p.ownerId !== player.id));
        pend = undefined;
      }
    } catch {}
  }
  if (!pend) {
    const mine = all().filter((c) => c.ownerId === player.id).length;
    if (mine >= cfg().claimMaxPer) return undo(`§eYou have §f${mine}§e lands already (most: ${cfg().claimMaxPer}).§r Remove one in §a/claim§r first.`);
    savePendings([...pendings().filter((p) => p.ownerId !== player.id), { ownerId: player.id, owner: player.name, dim: dimId, ...l }]);
    ok(player, `§a🛡 Rod 1 placed§r at ${at(l)}§r.`);
    player.sendMessage("§7Now walk to the §fOPPOSITE corner§7 of your land and place the §bsecond rod§7 there. Everything between the two rods (from the sky to the bottom of the world) becomes yours.");
    try {
      player.playSound("random.orb");
    } catch {}
    return;
  }
  // the second rod
  if (pend.dim !== dimId) return undo(`§eYour first rod is in §f${DIM_NAME[pend.dim] ?? pend.dim}§e (${pend.x} ${pend.y} ${pend.z}).§r Both rods must be in the same world.`);
  const x1 = Math.min(pend.x, l.x), x2 = Math.max(pend.x, l.x), z1 = Math.min(pend.z, l.z), z2 = Math.max(pend.z, l.z);
  const max = cfg().claimMaxSide;
  if (x2 - x1 + 1 > max || z2 - z1 + 1 > max)
    return undo(`§eToo big: §f${x2 - x1 + 1} x ${z2 - z1 + 1}§e. The most is §f${max} x ${max}§e.§r Put the second rod closer to the first one (${pend.x} ${pend.y} ${pend.z}).`);
  const other = (byDim.get(dimId) ?? []).find((c) => x2 >= c.x1 && x1 <= c.x2 && z2 >= c.z1 && z1 <= c.z2);
  if (other) return undo(`§eThis land would cover §f${ownerName(other)}§e's land (${other.x1} ${other.z1} → ${other.x2} ${other.z2}).§r Lands can't overlap: put the rod somewhere else.`);
  const bad2 = blockedArea(dimId, x1, z1, x2, z2);
  if (bad2) return undo(`§eThis land would cover ${bad2}.§r Put the rod somewhere else.`);
  const n = all().filter((c) => c.ownerId === player.id).length + 1;
  const c = {
    id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
    name: `${player.name}'s Land${n > 1 ? ` ${n}` : ""}`,
    owner: player.name, ownerId: player.id, dim: dimId,
    x1, z1, x2, z2,
    a: { x: pend.x, y: pend.y, z: pend.z }, b: l,
    members: [], hidden: false, t: Date.now(),
  };
  all().push(c);
  save();
  savePendings(pendings().filter((p) => p.ownerId !== player.id));
  ok(player, `§a§l🛡 Your land is protected!§r §f${sizeOf(c)}§7 blocks (${x1} ${z1} → ${x2} ${z2}).`);
  player.sendMessage("§7Only you (and the members you add) can break or build here. §e/claim§7 = members, hide the rods, remove the land.");
  try {
    player.playSound("random.levelup");
    player.onScreenDisplay.setTitle("§a§l🛡 Land Protected", { subtitle: `§f${sizeOf(c)} §7blocks`, fadeInDuration: 5, stayDuration: 40, fadeOutDuration: 10 });
  } catch {}
  showEdges(player, c);
  log("ITEM", player.name, `claimed land ${sizeOf(c)} at ${x1} ${z1} → ${x2} ${z2} (${dimId})`);
}

// ---------------------------------------------------------------- removing a land
/** removes a land; the rods (2) go to `to` */
function removeClaim(c, to, why) {
  const list = all();
  const i = list.findIndex((q) => q.id === c.id);
  if (i < 0) return;
  list.splice(i, 1);
  save();
  if (!c.hidden) {
    const left = leftovers();
    for (const r of [c.a, c.b]) {
      let done = false;
      try {
        const b = world.getDimension(c.dim).getBlock(r);
        if (b) {
          if (b.typeId === ROD) b.setType("minecraft:air");
          done = true;
        }
      } catch {}
      if (!done) left.push({ dim: c.dim, ...r });
    }
    saveLeftovers(left);
  }
  if (to) giveRods(to, 2);
  log("ITEM", to?.name ?? "server", `removed the land "${c.name}" of ${c.owner} (${why})`);
}

// ---------------------------------------------------------------- the rules
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  const { block, player } = ev;
  const dimId = block.dimension.id, l = block.location;
  if (block.typeId === ROD) {
    ev.cancel = true; // the script removes the rods (and gives them back)
    const r = rodAt(dimId, l);
    if (!r) {
      // an old rod without a land: just remove it (no item: it was given back already)
      system.run(() => setBlock(dimId, l, "minecraft:air"));
      return;
    }
    const owner = r.claim ? r.claim.ownerId : r.pending.ownerId;
    if (owner !== player.id && !isStaff(player)) return tell(player, `§c🛡 Only §f${r.claim?.owner ?? r.pending.owner}§c can break this rod`);
    system.run(() => {
      if (r.claim) {
        removeClaim(r.claim, player, "rod broken");
        ok(player, `§e🛡 The land is free now.§r You got your §b2 Claim Rods§r back.`);
      } else {
        savePendings(pendings().filter((p) => p.ownerId !== r.pending.ownerId));
        setBlock(dimId, l, "minecraft:air");
        giveRods(player, 1);
        ok(player, "§eRod 1 removed.§r You got it back.");
      }
      try {
        player.playSound("random.break");
      } catch {}
    });
    return;
  }
  const c = claimAt(dimId, l);
  if (c && !canEdit(player, c)) {
    ev.cancel = true;
    tell(player, `§c🛡 This is §f${ownerName(c)}§c's land: you can't break here`);
  }
});

const PUSHERS = /^minecraft:(piston|sticky_piston|dispenser)$/;
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  const id = block.typeId;
  if (id === ROD) return rodPlaced(player, block);
  const dimId = block.dimension.id, l = block.location;
  const c = claimAt(dimId, l);
  const bad = c && !canEdit(player, c) ? c : PUSHERS.test(id) ? foreignNear(player, dimId, l, BUF_PUSH) : undefined;
  if (!bad) return;
  let give;
  try {
    give = block.getItemStack(1);
  } catch {}
  try {
    block.setType("minecraft:air");
  } catch {}
  if (!isCreative(player)) {
    try {
      if (!give) give = new ItemStack(id, 1);
    } catch {}
    if (give) {
      const rest = getContainer(player)?.addItem(give);
      if (rest) player.dimension.spawnItem(rest, player.location);
    }
  }
  tell(player, c === bad ? `§c🛡 This is §f${ownerName(bad)}§c's land: you can't build here` : `§c🛡 No pistons or dispensers next to §f${ownerName(bad)}§c's land`);
});

// buckets (lava, water...), fire and block-changing tools
const FLUID = /bucket$|^minecraft:(flint_and_steel|fire_charge)$/;
const CHANGERS = /_hoe$|_axe$|_shovel$|^minecraft:(bone_meal|honeycomb|brush|shears)$/;
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const p = ev.player, b = ev.block, item = ev.itemStack?.typeId ?? "";
  const dimId = b.dimension.id;
  // click your rod: the land menu
  if (b.typeId === ROD && !p.isSneaking) {
    ev.cancel = true;
    if (!ev.isFirstEvent) return;
    const r = rodAt(dimId, b.location);
    system.run(() => {
      if (r?.claim && canEdit(p, r.claim)) return openClaim(p, r.claim.id);
      if (r?.pending && r.pending.ownerId === p.id) return notify(p, "§ePlace the second rod on the opposite corner", "y");
      if (r?.claim) {
        p.sendMessage(`§b§l🛡 ${r.claim.name}§r §7· Owner: §f${r.claim.owner}${r.claim.clan ? ` §7· Clan: ${r.claim.clan}` : ""}`);
        return notify(p, `§bOwner: ${r.claim.owner}`, "b");
      }
      notify(p, r ? `§b🛡 ${r.pending.owner}'s claim rod` : "§7A claim rod", "b");
    });
    return;
  }
  if (!item) return;
  if (FLUID.test(item)) {
    // an empty bucket only inside the land; full ones and fire also near it (lava flows in)
    const bad = item === "minecraft:bucket" ? (() => { const c = claimAt(dimId, b.location); return c && !canEdit(p, c) ? c : undefined; })() : foreignNear(p, dimId, b.location, BUF_FIRE);
    if (bad) {
      ev.cancel = true;
      if (ev.isFirstEvent) tell(p, `§c🛡 No buckets or fire on or next to §f${ownerName(bad)}§c's land`);
    }
    return;
  }
  if (CHANGERS.test(item)) {
    const c = claimAt(dimId, b.location);
    if (c && !canEdit(p, c)) {
      ev.cancel = true;
      if (ev.isFirstEvent) tell(p, `§c🛡 This is §f${ownerName(c)}§c's land: you can't change blocks here`);
    }
  }
});

// explosions (TNT, creepers, crystals, beds...) never break a claimed block
world.beforeEvents.explosion.subscribe((ev) => {
  all();
  const l = byDim.get(ev.dimension.id);
  if (!l?.length) return;
  try {
    const list = ev.getImpactedBlocks();
    const keep = list.filter((b) => b.typeId !== ROD && !l.some((c) => inside(c, b.location.x, b.location.z)));
    if (keep.length !== list.length) ev.setImpactedBlocks(keep);
  } catch {}
});

// the rods stay where they are: if anything moved or removed one, it comes back
system.runInterval(() => {
  const check = (dim, r) => {
    try {
      const b = world.getDimension(dim).getBlock(r);
      if (b && b.typeId !== ROD) b.setType(ROD);
    } catch {}
  };
  for (const c of all()) if (!c.hidden) {
    check(c.dim, c.a);
    check(c.dim, c.b);
  }
  for (const p of pendings()) check(p.dim, p);
  const left = leftovers();
  if (left.length) {
    const keep = left.filter((r) => {
      try {
        const b = world.getDimension(r.dim).getBlock(r);
        if (!b) return true;
        if (b.typeId === ROD) b.setType("minecraft:air");
        return false;
      } catch {
        return true;
      }
    });
    if (keep.length !== left.length) saveLeftovers(keep);
  }
}, 100);

// "entering X's land" above the hotbar
const where = new Map();
system.runInterval(() => {
  if (!all().length) return;
  for (const p of world.getAllPlayers()) {
    let c;
    try {
      c = claimAt(p.dimension.id, p.location);
    } catch {
      continue;
    }
    const was = where.get(p.id);
    if ((c?.id ?? "") === (was ?? "")) continue;
    where.set(p.id, c?.id ?? "");
    if (c) {
      const nm = /[A-Za-z0-9]/.test(c.name) ? c.name : `${c.owner}'s land`; // (the line is ASCII only)
      notify(p, c.ownerId === p.id ? `§aYour land: ${nm}` : `§bLand: ${nm}`, c.ownerId === p.id ? "g" : "b");
      // v3.54: then the owner and the clan (the actionbar is never drawn — notifications)
      if (c.ownerId !== p.id)
        system.runTimeout(() => {
          try {
            if (p.isValid && where.get(p.id) === c.id) notify(p, `§bOwner: ${c.owner}${c.clan ? ` - Clan ${c.clan}` : ""}`, "b");
          } catch {}
        }, 50);
    } else if (was) notify(p, "§7🛡 You left the land", "w");
  }
}, 20);
// the owner's clan, shown on their lands (kept up to date while the owner is online)
system.runInterval(() => {
  let changed = false;
  for (const p of world.getAllPlayers()) {
    let tag = "";
    try {
      const k = clanOf(p);
      tag = k ? `${k.color}[${k.tag}] ${k.name}` : "";
    } catch {}
    for (const c of all()) if (c.ownerId === p.id && (c.clan ?? "") !== tag) {
      c.clan = tag || undefined;
      changed = true;
    }
  }
  if (changed) save();
}, 200);
world.afterEvents.playerLeave.subscribe(({ playerId }) => where.delete(playerId));

// ---------------------------------------------------------------- the edges (particles, 10 s)
function showEdges(p, c) {
  let n = 0;
  const run = system.runInterval(() => {
    if (++n > 10 || !p.isValid) return system.clearRun(run);
    try {
      if (p.dimension.id !== c.dim) return;
    } catch {
      return;
    }
    const pl = p.location;
    const y = Math.floor(pl.y) + 1;
    const lx = c.x2 + 1 - c.x1, lz = c.z2 + 1 - c.z1;
    const step = Math.max(1, Math.ceil((lx + lz) * 2 / 240));
    const pts = [];
    for (let x = c.x1; x <= c.x2 + 1; x += step) pts.push([x, c.z1], [x, c.z2 + 1]);
    for (let z = c.z1; z <= c.z2 + 1; z += step) pts.push([c.x1, z], [c.x2 + 1, z]);
    for (const [x, z] of pts) {
      if (Math.abs(x - pl.x) > 64 || Math.abs(z - pl.z) > 64) continue;
      for (const dy of [0, 2]) {
        try {
          p.spawnParticle("minecraft:villager_happy", { x, y: y + dy, z });
        } catch {}
      }
    }
  }, 20);
}

// ---------------------------------------------------------------- shop page
export function openClaimShop(player, goBack) {
  const c = cfg();
  const f = new ChestForm("§8§l🛡 Land Claims");
  f.set(4, balanceItem(player));
  f.set(13, {
    icon: "textures/blocks/end_rod",
    name: "§b§l🛡 2 Claim Rods",
    amount: 2,
    green: true,
    lore: [`§7Price: §a${fmt(c.claimPrice)}`, "", "§7Protect your land from", "§7breaking and building.", "", getMoney(player) >= c.claimPrice ? "§eClick to buy" : "§cNot enough money"],
    onClick: (p) => {
      const price = cfg().claimPrice;
      if (!takeMoney(p, price)) return fail(p, "Not enough money."), openClaimShop(p, goBack);
      giveRods(p, 2);
      ok(p, `§aBought §b2 Claim Rods§r for ${fmt(price)}. Place one on each corner of your land.`);
      log("BUY", p.name, `bought 2 claim rods for $${price}`);
      try {
        p.playSound("random.levelup");
      } catch {}
      openClaimShop(p, goBack);
    },
  });
  f.set(29, {
    icon: "textures/items/book_writable",
    name: "§e§lHow it works",
    lore: [
      "§f1. §7Place the §bfirst rod§7 on one",
      "§7   corner of your land.",
      "§f2. §7Place the §bsecond rod§7 on the",
      "§7   opposite corner.",
      `§f3. §7Done: up to §f${c.claimMaxSide} x ${c.claimMaxSide}§7,`,
      "§7   from the sky to the bottom.",
      "",
      "§a✔ §7Nobody can break or build",
      "§a✔ §7No lava / water / fire on it",
      "§a✔ §7TNT, pistons and the 3x3",
      "§7   hammer can't break it",
      "§c✘ §7Chests and doors stay open",
      "§c✘ §7PvP still works there",
      "",
      "§7Break a rod = the land is free",
      "§7and you get both rods back.",
    ],
  });
  f.set(33, { icon: getIconSafe("minecraft:grass_block"), name: "§a§l🛡 My Lands", lore: ["§7Members, hide the rods,", "§7remove a land: §e/claim", "", "§eClick to open"], onClick: (p) => openClaims(p, (q) => openClaimShop(q, goBack)) });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}
const getIconSafe = (id) => (id === "minecraft:grass_block" ? "textures/blocks/grass_side_carried" : "textures/blocks/end_rod");

// ---------------------------------------------------------------- /claim
export function openClaims(player, goBack, page = 0, staffAll = false) {
  const list = all().filter((c) => (staffAll && isStaff(player)) || isMember(player, c));
  const pages = Math.max(1, Math.ceil(list.length / INNER_SLOTS.length));
  page = Math.max(0, Math.min(pages - 1, page));
  const f = new ChestForm(staffAll ? "§8§l🛡 All Lands (staff)" : "§8§l🛡 My Lands");
  const pend = pendingOf(player.id);
  f.set(4, pend
    ? { icon: "textures/blocks/end_rod", name: "§e§lRod 1 is waiting", green: true, lore: [`§7At §f${pend.x} ${pend.y} ${pend.z}`, "§7Place the second rod on the", "§7opposite corner.", "", "§7(Break rod 1 to cancel)"] }
    : { icon: "textures/blocks/end_rod", name: "§b§l🛡 Land Claims", lore: ["§7Buy 2 rods in §e/shop§7, place", "§7them on two opposite corners.", "", `§7Your lands: §f${all().filter((c) => c.ownerId === player.id).length}§7 / ${cfg().claimMaxPer}`] });
  if (!list.length) f.set(22, { icon: "textures/smp/pane_gray", name: "§7§lNo lands yet", lore: ["§7Buy §b2 Claim Rods§7 in", "§e/shop §7→ 🛡 Land Claims"] });
  list.slice(page * INNER_SLOTS.length, (page + 1) * INNER_SLOTS.length).forEach((c, i) => {
    f.set(INNER_SLOTS[i], {
      icon: c.ownerId === player.id ? "textures/blocks/grass_side_carried" : headIcon(c.owner),
      name: `${c.ownerId === player.id ? "§a" : "§b"}§l${c.name}`,
      green: c.ownerId === player.id,
      lore: [`§7Owner: §f${c.owner}`, `§7Size: §f${sizeOf(c)}`, `§7${DIM_NAME[c.dim] ?? c.dim}: §f${c.x1} ${c.z1} §7→ §f${c.x2} ${c.z2}`, `§7Members: §f${(c.members ?? []).length}`, c.hidden ? "§8Rods hidden" : "", "", "§eClick to manage"].filter(Boolean),
      onClick: (p) => openClaim(p, c.id, (q) => openClaims(q, goBack, page, staffAll)),
    });
  });
  f.set(45, balanceItem(player));
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§e« Previous page", onClick: (p) => openClaims(p, goBack, page - 1, staffAll) });
  if (goBack) f.set(48, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  if (isStaff(player)) f.set(50, { icon: "textures/smp/pane_orange", name: staffAll ? "§6§lStaff: all lands §aON" : "§6§lStaff: all lands", lore: ["§7See every player's land", "(remove one that breaks", "the rules).", "", "§eClick"], onClick: (p) => openClaims(p, goBack, 0, !staffAll) });
  if (page < pages - 1) f.set(52, { icon: ICON.next, name: "§eNext page »", onClick: (p) => openClaims(p, goBack, page + 1, staffAll) });
  f.show(player);
}

function openClaim(player, id, goBack) {
  const c = byId(id);
  if (!c) return fail(player, "This land doesn't exist any more.");
  const owner = c.ownerId === player.id || isStaff(player);
  const reopen = (p) => openClaim(p, id, goBack);
  const f = new ChestForm(`§8§l🛡 ${c.name}`);
  f.set(4, {
    icon: "textures/blocks/grass_side_carried",
    name: `§a§l${c.name}`,
    lore: [`§7Owner: §f${c.owner}`, ...(c.clan ? [`§7Clan: ${c.clan}`] : []), `§7Size: §f${sizeOf(c)}§7 blocks`, `§7${DIM_NAME[c.dim] ?? c.dim}: §f${c.x1} ${c.z1} §7→ §f${c.x2} ${c.z2}`, `§7Rods: §f${c.a.x} ${c.a.y} ${c.a.z}§7 and §f${c.b.x} ${c.b.y} ${c.b.z}`, c.hidden ? "§8(hidden)" : ""].filter(Boolean),
  });
  f.set(20, { icon: headIcon(player.name), name: "§b§l👥 Members", amount: Math.max(1, (c.members ?? []).length), lore: ["§7Members can break and build", "§7here like you.", "", ...(c.members ?? []).slice(0, 6).map((m) => `§f• ${m.name}`), "", "§eClick to manage"], onClick: (p) => openMembers(p, id, reopen) });
  f.set(22, { icon: "textures/items/spyglass", name: "§a§l✨ Show the Edges", lore: ["§7Green sparks on the border", "§7for 10 seconds.", "", "§eClick"], onClick: (p) => { showEdges(p, c); ok(p, "Look around: the green sparks are the edges."); } });
  if (owner) {
    f.set(24, {
      icon: c.hidden ? "textures/smp/pane_gray" : "textures/blocks/end_rod",
      name: c.hidden ? "§7§lRods: Hidden" : "§b§lRods: Shown",
      lore: c.hidden ? ["§7The land is still protected.", "§7Show them again: they come", "§7back on their places.", "", "§eClick to show"] : ["§7Hide the 2 rods: the land", "§7stays protected and you can", "§7build on their spots.", "", "§eClick to hide"],
      onClick: (p) => {
        const x = byId(id);
        if (!x) return;
        if (!x.hidden) {
          for (const r of [x.a, x.b]) {
            try {
              const b = world.getDimension(x.dim).getBlock(r);
              if (!b) return fail(p, "Go closer to your land first (it isn't loaded).");
            } catch {
              return fail(p, "Go closer to your land first (it isn't loaded).");
            }
          }
          for (const r of [x.a, x.b]) setBlock(x.dim, r, "minecraft:air");
          x.hidden = true;
          save();
          ok(p, "The rods are hidden. Your land is still protected.");
        } else {
          const dim = world.getDimension(x.dim);
          for (const r of [x.a, x.b]) {
            let b;
            try {
              b = dim.getBlock(r);
            } catch {}
            if (!b) return fail(p, "Go closer to your land first (it isn't loaded).");
            if (!b.isAir && !b.isLiquid) return fail(p, `Something is built on the rod's spot (${r.x} ${r.y} ${r.z}): break it first.`);
          }
          x.hidden = false;
          save();
          for (const r of [x.a, x.b]) setBlock(x.dim, r, ROD);
          ok(p, "The rods are back.");
        }
        reopen(p);
      },
    });
    f.set(29, {
      icon: "textures/items/name_tag",
      name: "§e§lRename",
      lore: [`§7Now: §f${c.name}`, "", "§eClick"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title("Rename the land").textField("Name", c.name, { defaultValue: c.name }));
        const x = byId(id);
        if (x && res && !res.canceled) {
          const name = String(res.formValues[0] ?? "").replace(/§./g, "").trim().slice(0, 24);
          if (name) {
            x.name = name;
            save();
          }
        }
        reopen(p);
      },
    });
    f.set(33, {
      icon: "textures/smp/pane_red",
      name: "§c§l✖ Remove the Land",
      lore: ["§7The protection goes and", "§7the 2 rods come back to you.", "", "§eClick (asks again)"],
      onClick: (p) => confirmRemove(p, id, reopen, goBack),
    });
  }
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  else f.set(45, { icon: ICON.back, name: "§eMy Lands", onClick: (p) => openClaims(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function confirmRemove(player, id, back, after) {
  const c = byId(id);
  if (!c) return;
  const f = new ChestForm("§4§lRemove the land?");
  f.set(13, { icon: "textures/blocks/grass_side_carried", name: `§c§l${c.name}`, lore: [`§7Size: §f${sizeOf(c)}`, "", "§7Anybody can break and build", "§7there after this."] });
  f.set(29, {
    icon: "textures/smp/pane_red",
    name: "§c§lYES, remove it",
    lore: ["§7You get the §b2 Claim Rods§7 back."],
    onClick: (p) => {
      const x = byId(id);
      if (!x || (x.ownerId !== p.id && !isStaff(p))) return;
      removeClaim(x, p, "removed from the menu");
      ok(p, "§eThe land is removed.§r You got the §b2 Claim Rods§r back.");
      if (after) after(p);
      else openClaims(p);
    },
  });
  f.set(33, { icon: "textures/smp/pane_lime", name: "§a§lNo, keep it", onClick: back });
  f.show(player);
}

function openMembers(player, id, back) {
  const c = byId(id);
  if (!c) return;
  const owner = c.ownerId === player.id || isStaff(player);
  const reopen = (p) => openMembers(p, id, back);
  const f = new ChestForm("§8§l👥 Members");
  f.set(4, { icon: headIcon(c.owner), name: `§a§l${c.name}`, lore: ["§7Members can break and build", "§7on this land.", owner ? "§7Click a member to remove them." : ""].filter(Boolean) });
  (c.members ?? []).slice(0, INNER_SLOTS.length).forEach((m, i) => {
    f.set(INNER_SLOTS[i], {
      icon: headIcon(m.name),
      name: `§b§l${m.name}`,
      lore: owner ? ["§eClick to remove"] : [],
      onClick: owner ? (p) => {
        const x = byId(id);
        if (!x) return;
        x.members = (x.members ?? []).filter((q) => q.id !== m.id);
        save();
        ok(p, `§e${m.name}§r is not a member any more.`);
        reopen(p);
      } : undefined,
    });
  });
  if (owner) {
    f.set(47, { icon: "textures/smp/pane_lime", name: "§a§l+ Add an Online Player", lore: ["§eClick to pick"], onClick: (p) => pickOnline(p, id, reopen) });
    f.set(51, {
      icon: "textures/items/name_tag",
      name: "§a§l+ Add by Name",
      lore: ["§7Players who joined before", "§7(online or not).", "", "§eClick to type"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title("Add a member").textField("Player name", "Steve"));
        if (res && !res.canceled) {
          const k = knownByName(String(res.formValues[0] ?? "").trim());
          if (!k) fail(p, "Nobody with this name joined the server.");
          else addMember(p, id, k.id, k.name);
        }
        reopen(p);
      },
    });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}
function addMember(p, id, pid, name) {
  const x = byId(id);
  if (!x) return;
  x.members ??= [];
  if (pid === x.ownerId) return fail(p, "That's the owner.");
  if (x.members.some((m) => m.id === pid)) return fail(p, `§e${name}§r is a member already.`);
  if (x.members.length >= MAX_MEMBERS) return fail(p, `Most members: ${MAX_MEMBERS}.`);
  x.members.push({ id: pid, name });
  save();
  ok(p, `§e${name}§r can build and break on §a${x.name}§r now.`);
  log("ITEM", p.name, `added ${name} to the land "${x.name}"`);
}
function pickOnline(player, id, back) {
  const c = byId(id);
  if (!c) return;
  const others = world.getAllPlayers().filter((q) => q.id !== c.ownerId && !(c.members ?? []).some((m) => m.id === q.id));
  const f = new ChestForm("§8§l+ Add a Member");
  if (!others.length) f.set(22, { icon: "textures/smp/pane_gray", name: "§7§lNobody else online" });
  others.slice(0, INNER_SLOTS.length).forEach((q, i) => {
    f.set(INNER_SLOTS[i], {
      icon: headIcon(q.name),
      name: `§b§l${q.name}`,
      lore: ["§eClick to add"],
      onClick: (p) => {
        addMember(p, id, q.id, q.name);
        try {
          if (q.isValid) notify(q, `§a🛡 ${p.name} added you to their land`, "g");
        } catch {}
        back(p);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

/** admin: price + limits */
export function setClaimCfg(price, side, per) {
  saveSettings({ ...getSettings(), claimPrice: price, claimMaxSide: side, claimMaxPer: per });
}
