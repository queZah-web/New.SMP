import { world, system, ItemStack, GameMode } from "@minecraft/server";
import { ChestForm, INNER_SLOTS, showForced } from "./chestui.js";
import { ModalFormData } from "./i18n.js";
import { isStaff } from "./ranks.js";
import { ICON, CUSTOM_NAMES, fail, ok } from "./utils.js";
import { balanceItem } from "./economy.js";
import { getIcon } from "./icons.js";
import { afterCountdown } from "./tpwait.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";
import { endOpen } from "./endlock.js";
import { openRtp, rtcfg } from "./rtp.js";
import { log } from "./logs.js";

// ======================================================================
//  WAYSTONES (v3.46, from the Waystones add-on, made part of the SMP)
//   * a waystone is 2 blocks tall: the bottom block + a "_top" block
//   * it can't be crafted: it is bought in /shop (Rare Items) or on /ah
//   * click a waystone the first time: it is "found" (added to your list);
//     then clicking it opens the list: click one to go there (the normal
//     teleport countdown, no teleport in combat, /back works)
//   * the owner names it and can break it; staff can make one public
//   * the SPAWN waystone (placed with the village) is the only one with
//     the RANDOM TELEPORT (see rtp.js) — there is no /rtp any more
//  No timers that scan the world: only a cheap "look at it" name every second
//  for players standing near a waystone.
// ======================================================================
const KEYS = ["stone", "mossy", "deepslate", "sandstone", "nether", "end"];
const BOTTOMS = KEYS.map((k) => `wayst:ws_${k}`);
export const WAYSTONE_ITEMS = KEYS.map((k) => (k === "stone" ? "wayst:waystone" : `wayst:waystone_${k}`));
const NAMES = { stone: "Waystone", mossy: "Mossy Waystone", deepslate: "Deepslate Waystone", sandstone: "Sandstone Waystone", nether: "Nether Waystone", end: "End Waystone" };
KEYS.forEach((k, i) => (CUSTOM_NAMES[WAYSTONE_ITEMS[i]] = NAMES[k]));
CUSTOM_NAMES["wayst:warp_stone"] = "Warp Stone";
const itemIdOf = (bottomId) => WAYSTONE_ITEMS[Math.max(0, BOTTOMS.indexOf(bottomId))];
const isBottom = (id) => !!id && BOTTOMS.includes(id);
const isTop = (id) => !!id && id.endsWith("_top") && BOTTOMS.includes(id.slice(0, -4));
export const isWayst = (id) => !!id && (isBottom(id) || isTop(id) || WAYSTONE_ITEMS.includes(id));
const bottomIdOf = (id) => (isTop(id) ? id.slice(0, -4) : id);
function baseLocOf(block) {
  if (isBottom(block.typeId)) return { x: block.x, y: block.y, z: block.z };
  if (isTop(block.typeId)) return { x: block.x, y: block.y - 1, z: block.z };
  return null;
}

const DATA_KEY = "wayst:data";
const FOUND_KEY = "wayst:found";
const SORT_KEY = "wayst:sort";
const TAB_KEY = "wayst:tab"; // v3.49: "mine" | "public"
const PAGE_SIZE = 80;
const MAX_NAME = 24;
const idOf = (dim, x, y, z) => `${dim}|${x},${y},${z}`;

// ---------------------------------------------------------------- storage
let cache = null;
function loadAll() {
  if (cache) return cache;
  let list = [];
  try {
    const pages = Number(world.getDynamicProperty(`${DATA_KEY}:pages`) ?? 0);
    for (let i = 0; i < pages; i++) list = list.concat(JSON.parse(world.getDynamicProperty(`${DATA_KEY}:${i}`) ?? "[]"));
  } catch {
    list = [];
  }
  return (cache = list);
}
function saveAll(list) {
  cache = list;
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  for (let i = 0; i < pages; i++) world.setDynamicProperty(`${DATA_KEY}:${i}`, JSON.stringify(list.slice(i * PAGE_SIZE, (i + 1) * PAGE_SIZE)));
  const old = Number(world.getDynamicProperty(`${DATA_KEY}:pages`) ?? 0);
  for (let i = pages; i < old; i++) world.setDynamicProperty(`${DATA_KEY}:${i}`, undefined);
  world.setDynamicProperty(`${DATA_KEY}:pages`, pages);
}
function found(player) {
  try {
    return JSON.parse(player.getDynamicProperty(FOUND_KEY) ?? "[]");
  } catch {
    return [];
  }
}
function markFound(player, id) {
  const f = found(player);
  if (f.includes(id)) return false;
  f.push(id);
  player.setDynamicProperty(FOUND_KEY, JSON.stringify(f));
  return true;
}
const visible = (player, w, f) => w.global || w.spawn || w.ownerId === player.id || f.includes(w.id);
const canManage = (player, w) => isStaff(player) || (!w.spawn && w.ownerId === player.id);
const isCreative = (p) => {
  try {
    return p.getGameMode() === GameMode.Creative || p.getGameMode() === "creative";
  } catch {
    return false;
  }
};

function register(loc, player, extra = {}) {
  const list = loadAll();
  const id = idOf(loc.dim, loc.x, loc.y, loc.z);
  let w = list.find((e) => e.id === id);
  if (!w) {
    w = { id, name: player ? `${player.name}'s Waystone`.slice(0, MAX_NAME) : "Waystone", dim: loc.dim, x: loc.x, y: loc.y, z: loc.z, type: loc.type ?? BOTTOMS[0], owner: player ? player.name : "Server", ownerId: player ? player.id : "", global: false, ...extra };
    list.push(w);
    saveAll(list);
  }
  return w;
}
export const spawnWaystone = () => loadAll().find((w) => w.spawn);

/** the village puts the spawn waystone here (the only one with random teleport) */
export function placeSpawnWaystone(dim, loc) {
  const x = Math.floor(loc.x), y = Math.floor(loc.y), z = Math.floor(loc.z);
  const list = loadAll();
  for (const w of list.filter((e) => e.spawn && e.id !== idOf(dim.id, x, y, z))) {
    try {
      const d = world.getDimension(w.dim);
      if (isBottom(d.getBlock(w)?.typeId ?? "")) {
        d.getBlock({ x: w.x, y: w.y + 1, z: w.z })?.setType("minecraft:air");
        d.getBlock(w)?.setType("minecraft:air");
      }
    } catch {}
  }
  saveAll(list.filter((e) => !e.spawn || e.id === idOf(dim.id, x, y, z)));
  dim.getBlock({ x, y, z })?.setType("wayst:ws_stone");
  dim.getBlock({ x, y: y + 1, z })?.setType("wayst:ws_stone_top");
  const w = register({ dim: dim.id, x, y, z, type: "wayst:ws_stone" }, null, { spawn: true, global: true, name: "✦ Spawn" });
  Object.assign(w, { spawn: true, global: true, name: "✦ Spawn", owner: "Server", ownerId: "" });
  saveAll(loadAll());
}

// ---------------------------------------------------------------- teleport
/** stand next to the pillar (never on top of it) */
function findSpot(w) {
  const spot = (dx, dz) => ({ x: w.x + dx + 0.5, y: w.y, z: w.z + dz + 0.5 });
  const free = (b) => b && (b.isAir || (b.isSolid === false && !b.isLiquid));
  try {
    const dim = world.getDimension(w.dim);
    let anyFree = null;
    for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const feet = dim.getBlock({ x: w.x + dx, y: w.y, z: w.z + dz });
      if (!feet) return spot(dx, dz); // not loaded: trust it
      const head = dim.getBlock({ x: w.x + dx, y: w.y + 1, z: w.z + dz });
      const floor = dim.getBlock({ x: w.x + dx, y: w.y - 1, z: w.z + dz });
      if (!free(feet) || !free(head)) continue;
      if (floor && !floor.isAir && !floor.isLiquid) return spot(dx, dz);
      anyFree ??= spot(dx, dz);
    }
    if (anyFree) return anyFree;
  } catch {}
  return spot(1, 0);
}
const STONE_CD = 30; // seconds between Warp Stone teleports
const stoneUsed = new Map();
const stoneLeft = (p) => (isStaff(p) ? 0 : Math.max(0, Math.ceil((STONE_CD * 1000 - (Date.now() - (stoneUsed.get(p.id) ?? 0))) / 1000)));
function goTo(player, w, viaStone = false) {
  if (w.dim === "minecraft:the_end" && !endOpen() && !isStaff(player)) return fail(player, "The End is closed.");
  if (blockedByCombat(player)) return;
  if (viaStone && stoneLeft(player) > 0) return fail(player, `Warp Stone: wait §e${stoneLeft(player)}s`);
  afterCountdown(player, `§d§l${w.name}`, () => {
    if (viaStone && stoneLeft(player) > 0) return fail(player, `Warp Stone: wait §e${stoneLeft(player)}s`);
    const now = loadAll().find((e) => e.id === w.id);
    if (!now) return fail(player, "That waystone is gone.");
    if (blockedByCombat(player)) return;
    try {
      const dim = world.getDimension(now.dim);
      const b = dim.getBlock(now);
      if (b && !isBottom(b.typeId)) {
        saveAll(loadAll().filter((e) => e.id !== now.id));
        return fail(player, "That waystone is gone.");
      }
      rememberBack(player, "teleport");
      const spot = findSpot(now);
      player.teleport(spot, { dimension: dim, facingLocation: { x: now.x + 0.5, y: now.y + 1.5, z: now.z + 0.5 } });
      if (viaStone) stoneUsed.set(player.id, Date.now());
      player.addEffect("slow_falling", 60, { showParticles: false });
      player.addEffect("resistance", 60, { amplifier: 4, showParticles: false });
      player.playSound("mob.endermen.portal");
      player.onScreenDisplay.setTitle(`§l§d${now.name}`, { subtitle: "§7🗿 Waystone", fadeInDuration: 5, stayDuration: 30, fadeOutDuration: 15 });
    } catch {
      fail(player, "Couldn't teleport there. Try again.");
    }
  });
}

// ---------------------------------------------------------------- menu
const DIM_ICON = { "minecraft:overworld": "textures/ui/wayst_overworld", "minecraft:nether": "textures/ui/wayst_nether", "minecraft:the_end": "textures/ui/wayst_end" };
const DIM_NAME = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };

const editMode = new Set(); // staff: clicking a waystone switches public / private instead of teleporting
function openMenu(player, hereId, page = 0) {
  const list = loadAll();
  const edit = isStaff(player) && editMode.has(player.id);
  // hereId null = opened with the Warp Stone (anywhere)
  const here = hereId ? list.find((e) => e.id === hereId) : { id: "", name: "Warp Stone", stone: true };
  if (!here) return;
  const f0 = found(player);
  const pos = player.location, dimId = player.dimension.id;
  const dist = (w) => (w.dim === dimId ? Math.round(Math.hypot(w.x - pos.x, w.z - pos.z)) : Infinity);
  const byDist = player.getDynamicProperty(SORT_KEY) === "dist";
  // v3.49: two tabs — 🏠 My Waystones (mine + the private ones I found) / 🌐 Public Waystones
  const isPub = (w) => !!(w.global || w.spawn);
  const isMine = (w) => w.ownerId === player.id || !isPub(w);
  const all = list.filter((w) => w.id !== here.id && visible(player, w, f0));
  const nMine = all.filter(isMine).length, nPub = all.filter(isPub).length;
  const tab = player.getDynamicProperty(TAB_KEY) === "public" ? "public" : "mine";
  const setTab = (p, t) => {
    p.setDynamicProperty(TAB_KEY, t);
    openMenu(p, hereId, 0);
  };
  const dests = all
    .filter(tab === "public" ? isPub : isMine)
    .sort((a, b) => Number(!!b.spawn) - Number(!!a.spawn) || (byDist ? dist(a) - dist(b) : Number(b.ownerId === player.id) - Number(a.ownerId === player.id) || Number(!!b.global) - Number(!!a.global) || a.name.localeCompare(b.name)));
  const pages = Math.max(1, Math.ceil(dests.length / INNER_SLOTS.length));
  page = Math.max(0, Math.min(pages - 1, page));

  const f = new ChestForm(`§8§l🗿 ${here.name}`);
  const info = [`§7Owner: §f${here.owner}`, `§7${DIM_NAME[here.dim] ?? here.dim}: §f${here.x} ${here.y} ${here.z}`, here.global || here.spawn ? "§6✦ Public: everyone sees it" : "§7Private: only who found it"];
  if (here.stone) f.set(4, { icon: "textures/items/wayst_warp_stone", name: "§d§lWarp Stone", green: true, lore: ["§7Go to any waystone in your", "§7list from anywhere.", `§7Wait between uses: §f${STONE_CD}s`, "", "§7Random teleport: only at the", "§7spawn waystone."] });
  else if (here.spawn) {
    const c = rtcfg();
    f.set(4, {
      icon: getIcon("minecraft:grass_block"),
      name: "§a§l🌍 Random Teleport",
      green: true,
      lore: c.rtpOn ? [`§7Pick how far you go (up to §f${c.rtpTop.toLocaleString()}§7).`, `§aThe first ${c.rtpFree} blocks are FREE.`, `§7Farther costs more (§e$${c.rtpTopPrice.toLocaleString()}§7 at the farthest).`, "", "§eClick"] : ["§cTurned off by the staff"],
      onClick: (p) => openRtp(p, { x: here.x, z: here.z }, (q) => openMenu(q, hereId)),
      // (v3.48: opens the random teleport page straight away)
    });
  } else f.set(4, { icon: "textures/ui/wayst_waystone", name: `§d§l${here.name}`, lore: info });

  f.set(2, {
    icon: "textures/items/bed_red",
    name: `§a§l🏠 My Waystones §r§7(${nMine})`,
    green: tab === "mine",
    amount: Math.max(1, Math.min(64, nMine)),
    lore: ["§7Yours, and the private ones", "§7you found in the world.", "", tab === "mine" ? "§a▶ Open now" : "§eClick to open"],
    onClick: (p) => setTab(p, "mine"),
  });
  f.set(6, {
    icon: "textures/ui/wayst_globe",
    name: `§6§l🌐 Public Waystones §r§7(${nPub})`,
    green: tab === "public",
    amount: Math.max(1, Math.min(64, nPub)),
    lore: ["§7Every player sees these:", "§7the spawn and the ones the", "§7staff made public.", "", tab === "public" ? "§a▶ Open now" : "§eClick to open"],
    onClick: (p) => setTab(p, "public"),
  });
  if (dests.length === 0)
    f.set(22, tab === "public"
      ? { icon: "textures/ui/wayst_globe", name: "§7§lNo public waystones yet", lore: ["§7The staff can make a waystone", "§7public for everybody."] }
      : { icon: "textures/ui/wayst_waystone", name: "§7§lNo waystones of yours yet", lore: ["§7Buy one in §e/shop§7 (🗿 Waystones)", "§7and place it, or click a", "§7waystone in the world once", "§7to add it here."] });
  dests.slice(page * INNER_SLOTS.length, (page + 1) * INNER_SLOTS.length).forEach((w, i) => {
    const d = dist(w);
    f.set(INNER_SLOTS[i], {
      icon: w.spawn ? getIcon("minecraft:beacon") : edit ? (w.global ? "textures/ui/wayst_globe" : "textures/ui/wayst_lock") : w.global ? "textures/ui/wayst_globe" : DIM_ICON[w.dim] ?? "textures/ui/wayst_waystone",
      name: `${w.spawn ? "§6" : w.ownerId === player.id ? "§a" : "§b"}§l${w.name}`,
      green: w.ownerId === player.id,
      lore: [`§7Owner: §f${w.owner}`, `§7${DIM_NAME[w.dim] ?? w.dim}${d !== Infinity ? ` §8| §f${d.toLocaleString()} §7blocks` : ""}`, ...(w.global || w.spawn ? ["§6✦ Public"] : ["§7🔒 Private"]), "", edit ? (w.spawn ? "§7The spawn one is always public" : w.global ? "§eClick: make it PRIVATE" : "§eClick: make it PUBLIC") : "§eClick to teleport"],
      onClick: edit
        ? (p) => {
          const x = loadAll().find((e) => e.id === w.id);
          if (x && !x.spawn) {
            x.global = !x.global;
            saveAll(loadAll());
            ok(p, `§e${x.name}§r is now ${x.global ? "§6PUBLIC" : "§7PRIVATE"}`);
          }
          openMenu(p, hereId, page);
        }
        : (p) => goTo(p, w, !!here.stone),
    });
  });

  f.set(45, balanceItem(player));
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§e« Previous page", onClick: (p) => openMenu(p, hereId, page - 1) });
  f.set(47, { icon: "textures/ui/wayst_sort", name: `§e§lSort: ${byDist ? "Closest first" : "By name"}`, lore: ["§eClick to change"], onClick: (p) => { p.setDynamicProperty(SORT_KEY, byDist ? "name" : "dist"); openMenu(p, hereId, 0); } });
  if (!here.stone && canManage(player, here) && !here.spawn) f.set(48, { icon: "textures/ui/wayst_pencil", name: "§b§lRename", lore: [`§7Now: §f${here.name}`, "", "§eClick"], onClick: (p) => rename(p, hereId) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  if (isStaff(player) && !here.spawn && !here.stone)
    f.set(50, { icon: here.global ? "textures/ui/wayst_globe" : "textures/ui/wayst_lock", name: here.global ? "§6§lThis one: Public" : "§7§lThis one: 🔒 Private", lore: ["§7Public: every player sees it", "§7in their list.", "", here.global ? "§eClick: make it PRIVATE" : "§eClick: make it PUBLIC"], onClick: (p) => { const w = loadAll().find((e) => e.id === hereId); if (w) { w.global = !w.global; saveAll(loadAll()); } openMenu(p, hereId, page); } });
  if (isStaff(player))
    f.set(51, { icon: edit ? "textures/ui/wayst_lock" : "textures/ui/wayst_globe", green: edit, name: edit ? "§6§l🔒 Public / Private: ON" : "§7§l🔒 Public / Private", lore: edit ? ["§7Now: click a waystone to make", "§7it public or private (no", "§7teleport).", "", "§eClick to go back to teleporting"] : ["§7Turn on, then click a waystone", "§7to make it public or private", "§7(staff).", "", "§eClick to turn on"], onClick: (p) => { if (editMode.has(p.id)) editMode.delete(p.id); else editMode.add(p.id); openMenu(p, hereId, page); } });
  if (page < pages - 1) f.set(52, { icon: ICON.next, name: "§eNext page »", onClick: (p) => openMenu(p, hereId, page + 1) });
  f.set(53, { icon: "textures/ui/wayst_waystone", name: `§7Page §f${page + 1}/${pages}`, lore: [`§7${dests.length} waystone${dests.length === 1 ? "" : "s"} in ${tab === "public" ? "Public" : "My Waystones"}`] });
  f.show(player);
}

async function rename(player, id) {
  const w = loadAll().find((e) => e.id === id);
  if (!w || !canManage(player, w)) return;
  const res = await showForced(player, new ModalFormData().title("Rename the waystone").textField("New name", w.name, { defaultValue: w.name }));
  if (res && !res.canceled) {
    const name = String(res.formValues[0] ?? "").replace(/§./g, "").trim().slice(0, MAX_NAME);
    if (name) {
      w.name = name;
      saveAll(loadAll());
      ok(player, `Waystone renamed to §e${name}`);
    }
  }
  openMenu(player, id);
}

// ---------------------------------------------------------------- events
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  let id = block.typeId;
  if (isTop(id)) return block.setType("minecraft:air"); // top halves are placed by the script only
  const i = WAYSTONE_ITEMS.indexOf(id);
  if (i < 0 && !isBottom(id)) return;
  const real = i >= 0 ? BOTTOMS[i] : id;
  const above = block.above();
  if (!above || !above.isAir) {
    block.setType("minecraft:air");
    if (!isCreative(player)) block.dimension.spawnItem(new ItemStack(itemIdOf(real), 1), { x: block.x + 0.5, y: block.y + 0.5, z: block.z + 0.5 });
    return fail(player, "A waystone needs 2 blocks of room.");
  }
  block.setType(real);
  above.setType(`${real}_top`);
  const w = register({ dim: block.dimension.id, x: block.x, y: block.y, z: block.z, type: real }, player);
  markFound(player, w.id);
  ok(player, `🗿 Waystone placed: §e${w.name}§r. Click it to open your list (rename it there).`);
  log("ITEM", player.name, `placed a waystone at ${block.x} ${block.y} ${block.z}`);
});

world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  const { block, player } = ev;
  if (!isBottom(block.typeId) && !isTop(block.typeId)) return;
  if (player.isSneaking) return; // sneak + tap: place a block against it
  ev.cancel = true;
  if (!ev.isFirstEvent) return;
  const base = baseLocOf(block);
  const loc = { dim: block.dimension.id, ...base, type: bottomIdOf(block.typeId) };
  system.run(() => {
    const w = register(loc, null);
    if (!w.spawn && !w.global && w.ownerId !== player.id && markFound(player, w.id)) {
      try {
        player.playSound("beacon.activate");
        player.onScreenDisplay.setTitle("§l§b🗿 Waystone found!", { subtitle: `§7${w.name}`, fadeInDuration: 5, stayDuration: 30, fadeOutDuration: 15 });
      } catch {}
      return ok(player, `Waystone §e${w.name}§r added to your list. Click it again to travel.`);
    }
    openMenu(player, w.id);
  });
});

// only the owner (or staff) can break a waystone; the spawn one only staff
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  const { block, player } = ev;
  if (!isBottom(block.typeId) && !isTop(block.typeId)) return;
  const base = baseLocOf(block);
  const w = loadAll().find((e) => e.id === idOf(block.dimension.id, base.x, base.y, base.z));
  if (w && (w.ownerId || w.spawn) && !canManage(player, w)) {
    ev.cancel = true;
    system.run(() => fail(player, w.spawn ? "The spawn waystone can't be broken." : `Only §e${w.owner}§r can break this waystone.`));
  }
});
// breaking either half removes the other half (the bottom drops the waystone once)
world.afterEvents.playerBreakBlock.subscribe((ev) => {
  const id = ev.brokenBlockPermutation.type.id;
  if (!isBottom(id) && !isTop(id)) return;
  const dim = ev.block.dimension, x = ev.block.x, z = ev.block.z;
  const by = isTop(id) ? ev.block.y - 1 : ev.block.y;
  const bottom = bottomIdOf(id);
  saveAll(loadAll().filter((w) => w.id !== idOf(dim.id, x, by, z)));
  try {
    if (isTop(id)) {
      const b = dim.getBlock({ x, y: by, z });
      if (b?.typeId === bottom) {
        if (isCreative(ev.player)) b.setType("minecraft:air");
        else dim.runCommand(`setblock ${x} ${by} ${z} air destroy`);
      }
    } else {
      const top = dim.getBlock({ x, y: by + 1, z });
      if (top?.typeId === `${bottom}_top`) top.setType("minecraft:air");
    }
  } catch {}
});

// the name when you look at a waystone (only players standing near one)
system.runInterval(() => {
  const list = loadAll();
  if (!list.length) return;
  for (const p of world.getAllPlayers()) {
    try {
      const l = p.location, d = p.dimension.id;
      if (!list.some((w) => w.dim === d && Math.abs(w.x - l.x) < 7 && Math.abs(w.z - l.z) < 7 && Math.abs(w.y - l.y) < 5)) continue;
      const b = p.getBlockFromViewDirection({ maxDistance: 6 })?.block;
      if (!b || (!isBottom(b.typeId) && !isTop(b.typeId))) continue;
      const base = baseLocOf(b);
      const w = list.find((e) => e.id === idOf(d, base.x, base.y, base.z));
      if (w) p.onScreenDisplay.setActionBar(w.spawn ? "§l§6🗿 Spawn Waystone§r  §7click: §aRandom Teleport§7 + your waystones" : `§l§d🗿 ${w.name}§r  §7click to open`);
    } catch {}
  }
}, 20);

// ---------------------------------------------------------------- Warp Stone (v3.48: just tap / right-click it)
world.afterEvents.itemUse.subscribe(({ itemStack, source }) => {
  if (itemStack?.typeId !== "wayst:warp_stone" || source?.typeId !== "minecraft:player") return;
  const left = stoneLeft(source);
  if (left > 0) return fail(source, `Warp Stone: wait §e${left}s`);
  try {
    source.playSound("beacon.power");
  } catch {}
  openMenu(source, null);
});
