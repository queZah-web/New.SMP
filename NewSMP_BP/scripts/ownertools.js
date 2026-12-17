import { system, world, ItemStack, BlockTypes, GameMode, EquipmentSlot } from "@minecraft/server";
import { notify } from "./notify.js";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced } from "./chestui.js";
import { ICON, ok, fail, getContainer, CUSTOM_NAMES } from "./utils.js";
import { isOwner } from "./ranks.js";
import { drawBox } from "./selection.js";
import { log } from "./logs.js";

// ======================================================================
//  👑 OWNER TOOLS (v3.52) — /opr, only the server OWNER sees the button
//  1. 🚫 Barrier blocks: invisible walls (players can't see them or pass)
//  2. 🧱 Air Place: build in the air, 4 blocks in front of you (a frame
//     shows where the block goes), survival or creative
//  3. 🧨 Remover: 4 red points (or typed coordinates): everything in the
//     box between them is removed, a piece every tick (no lag)
// ======================================================================
export const MARK = "zy:remover_point";
CUSTOM_NAMES[MARK] = "Remover Point";
const AIR_KEY = "zy:airplace";
const PTS_KEY = "zy:remover_pts"; // [{ dim, x, y, z }] (max 4)
const REACH = 4;
const MAX_VOLUME = 10_000_000;

const isCreative = (p) => {
  try {
    const g = p.getGameMode();
    return g === GameMode.Creative || g === "creative" || g === "Creative";
  } catch {
    return false;
  }
};
function give(p, id, n) {
  try {
    const rest = getContainer(p)?.addItem(new ItemStack(id, n));
    if (rest) p.dimension.spawnItem(rest, p.location);
  } catch {}
}

// ---------------------------------------------------------------- 🧱 Air Place
const airOn = new Set(); // owner ids with Air Place on
const airPref = (p) => p.getDynamicProperty(AIR_KEY) === true;
function setAir(p, on) {
  p.setDynamicProperty(AIR_KEY, on || undefined);
  if (on) airOn.add(p.id);
  else airOn.delete(p.id);
}
const isBlockItem = (id) => {
  try {
    return !!id && !!BlockTypes.get(id);
  } catch {
    return false;
  }
};
function hand(p) {
  try {
    return p.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
  } catch {
    return undefined;
  }
}
/** where Air Place puts the block (only when you don't look at a block within reach) */
function airSpot(p) {
  try {
    const hit = p.getBlockFromViewDirection({ maxDistance: REACH + 0.5, includePassableBlocks: false, includeLiquidBlocks: false });
    if (hit?.block && !hit.block.isAir) return undefined; // normal placing against the block
    const e = p.getHeadLocation(), d = p.getViewDirection();
    const l = { x: Math.floor(e.x + d.x * REACH), y: Math.floor(e.y + d.y * REACH), z: Math.floor(e.z + d.z * REACH) };
    const b = p.dimension.getBlock(l);
    if (!b || !(b.isAir || b.isLiquid)) return undefined;
    return { b, l };
  } catch {
    return undefined;
  }
}
// the frame (only the owner sees it), while holding a block
system.runInterval(() => {
  if (!airOn.size) return;
  for (const p of world.getAllPlayers()) {
    if (!airOn.has(p.id)) continue;
    if (!isBlockItem(hand(p)?.typeId)) continue;
    const s = airSpot(p);
    if (!s) continue;
    const { x, y, z } = s.l;
    drawBox(p, x - 0.005, y - 0.005, z - 0.005, x + 1.005, y + 1.005, z + 1.005, [0.35, 0.9, 1], 0.02);
  }
}, 2);
world.beforeEvents.itemUse.subscribe((ev) => {
  const p = ev.source;
  if (!airOn.has(p?.id)) return;
  const id = ev.itemStack?.typeId;
  if (!isBlockItem(id)) return;
  system.run(() => {
    if (!isOwner(p)) return setAir(p, false);
    const s = airSpot(p);
    if (!s) return;
    try {
      s.b.setType(id);
    } catch {
      return;
    }
    try {
      p.playSound("dig.stone");
    } catch {}
    if (!isCreative(p)) {
      const eq = p.getComponent("minecraft:equippable");
      const it = eq?.getEquipment(EquipmentSlot.Mainhand);
      if (it?.typeId === id) {
        if (it.amount > 1) {
          it.amount -= 1;
          eq.setEquipment(EquipmentSlot.Mainhand, it);
        } else eq.setEquipment(EquipmentSlot.Mainhand, undefined);
      }
    }
  });
});

// ---------------------------------------------------------------- 🧨 Remover
function points(p) {
  try {
    return JSON.parse(p.getDynamicProperty(PTS_KEY) ?? "[]");
  } catch {
    return [];
  }
}
const savePoints = (p, l) => p.setDynamicProperty(PTS_KEY, l.length ? JSON.stringify(l) : undefined);
/** the box around all points (null with less than 2 in one world) */
function boxOf(pts) {
  if (pts.length < 2 || pts.some((q) => q.dim !== pts[0].dim)) return null;
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y), zs = pts.map((q) => q.z);
  return { dim: pts[0].dim, x1: Math.min(...xs), y1: Math.min(...ys), z1: Math.min(...zs), x2: Math.max(...xs), y2: Math.max(...ys), z2: Math.max(...zs) };
}
const volume = (b) => (b.x2 - b.x1 + 1) * (b.y2 - b.y1 + 1) * (b.z2 - b.z1 + 1);
const sizeText = (b) => `${b.x2 - b.x1 + 1} x ${b.y2 - b.y1 + 1} x ${b.z2 - b.z1 + 1}`;
const typed = new Map(); // owner id -> a box typed with coordinates (instead of the points)

world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (block.typeId !== MARK) return;
  if (!isOwner(player)) {
    try {
      block.setType("minecraft:air");
    } catch {}
    return;
  }
  const l = { dim: block.dimension.id, x: block.location.x, y: block.location.y, z: block.location.z };
  let pts = points(player).filter((q) => !(q.dim === l.dim && q.x === l.x && q.y === l.y && q.z === l.z));
  if (pts.length >= 4) {
    // the oldest point goes (only 4)
    const old = pts.shift();
    try {
      const b = world.getDimension(old.dim).getBlock(old);
      if (b?.typeId === MARK) b.setType("minecraft:air");
    } catch {}
  }
  pts.push(l);
  savePoints(player, pts);
  typed.delete(player.id);
  const b = boxOf(pts);
  ok(player, `§c🧨 Point ${pts.length}/4§r at §f${l.x} ${l.y} ${l.z}${b ? `§r · box §f${sizeText(b)}` : ""}`);
  if (pts.length === 4) player.sendMessage("§7All 4 points are set. §e/opr → 👑 Owner Tools → 🧨 Remover§7 to remove the box.");
});
world.afterEvents.playerBreakBlock.subscribe(({ block, player, brokenBlockPermutation }) => {
  if (brokenBlockPermutation.type.id !== MARK) return;
  const d = block.dimension.id, { x, y, z } = block.location;
  const pts = points(player);
  const left = pts.filter((q) => !(q.dim === d && q.x === x && q.y === y && q.z === z));
  if (left.length !== pts.length) savePoints(player, left);
});
// the red box (only the owner sees it)
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    const b = typed.get(p.id) ?? (p.getDynamicProperty(PTS_KEY) ? boxOf(points(p)) : null);
    if (!b) continue;
    try {
      if (p.dimension.id !== b.dim) continue;
    } catch {
      continue;
    }
    drawBox(p, b.x1, b.y1, b.z1, b.x2 + 1, b.y2 + 1, b.z2 + 1, [1, 0.15, 0.15], 0.05);
  }
}, 4);

let busy = false;
// v3.54: parts that are far away (not loaded) are loaded for a moment with a
// temporary ticking area (8×8 chunks at a time). Whatever still can't load
// waits in a saved queue and is removed by itself when somebody comes near
// (flies over it) — a few cheap checks a second, nothing when it's empty.
const QUEUE_KEY = "zy:remover_queue"; // [[dim, x1, y1, z1, x2, y2, z2], ...]
const AREA = "zy_rm";
const GROUP = 128; // blocks (8×8 = 64 chunks, the limit is 100)
const isLoaded = (dim, x1, y1, z1, x2, y2, z2) => {
  try {
    return !!dim.getBlock({ x: x1, y: y1, z: z1 }) && !!dim.getBlock({ x: x2, y: y2, z: z2 });
  } catch {
    return false;
  }
};
const clearPart = (dim, [x1, y1, z1, x2, y2, z2]) => {
  try {
    dim.runCommand(`fill ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} air`);
  } catch {} // "0 blocks" (it was air already) is fine
};
function readQueue() {
  try {
    return JSON.parse(world.getDynamicProperty(QUEUE_KEY) ?? "[]");
  } catch {
    return [];
  }
}
function saveQueue(q) {
  try {
    world.setDynamicProperty(QUEUE_KEY, q.length ? JSON.stringify(q.slice(0, 4000)) : undefined);
  } catch {}
}
export const removerQueueSize = () => readQueue().length;
const dropArea = (dim) => {
  try {
    dim.runCommand(`tickingarea remove ${AREA}`);
  } catch {}
};

function runRemove(owner, b) {
  if (busy) return fail(owner, "A removal is running: wait for it.");
  const dim = world.getDimension(b.dim);
  const lo = dim.heightRange?.min ?? -64, hi = (dim.heightRange?.max ?? 320) - 1;
  const box = { ...b, y1: Math.max(lo, b.y1), y2: Math.min(hi, b.y2) };
  const parts = [];
  for (let x = box.x1; x <= box.x2; x += 32)
    for (let z = box.z1; z <= box.z2; z += 32)
      for (let y = box.y1; y <= box.y2; y += 32) parts.push([x, y, z, Math.min(box.x2, x + 31), Math.min(box.y2, y + 31), Math.min(box.z2, z + 31)]);
  busy = true;
  let i = 0;
  const far = []; // parts that weren't loaded in the first pass
  let groups = null, g = 0, wait = 0, areaOn = false;
  const total = parts.length;
  log("ADMIN", owner.name, `remover: ${sizeText(box)} at ${box.x1} ${box.y1} ${box.z1} → ${box.x2} ${box.y2} ${box.z2} (${box.dim})`);
  let lastBar = "";
  const bar = (txt) => {
    if (txt === lastBar) return;
    lastBar = txt;
    try {
      if (owner.isValid) notify(owner, txt, "r");
    } catch {}
  };
  const finish = () => {
    system.clearRun(run);
    if (areaOn) dropArea(dim);
    busy = false;
    const left = groups ? groups.flatMap((gr) => gr.parts) : far;
    if (left.length) saveQueue(readQueue().concat(left.map((pt) => [b.dim, ...pt])));
    try {
      if (!owner.isValid) return;
      if (left.length) ok(owner, `§a🧨 Removed most of it.§r §e${left.length}§r far part(s) couldn't load: they'll be removed §eby themselves§r when you fly near them.`);
      else ok(owner, `§a🧨 Removed:§r §f${sizeText(box)}§r (${volume(box).toLocaleString("en-US")} blocks).`);
      owner.playSound("random.explode", { volume: 0.5 });
    } catch {}
  };
  const run = system.runInterval(() => {
    const t = Date.now();
    // 1) the loaded parts: as many as fit in ~8 ms of this tick (no lag spike)
    if (i < total) {
      while (i < total && Date.now() - t < 8) {
        const pt = parts[i++];
        if (isLoaded(dim, ...pt)) clearPart(dim, pt);
        else far.push(pt);
      }
      bar(`§c🧨 Removing... §f${Math.floor((i / total) * 100)}%`);
      return;
    }
    if (!far.length) return finish();
    // 2) the far parts: load 128×128 blocks at a time with a temporary ticking area
    if (!groups) {
      const m = new Map();
      for (const pt of far) {
        const k = `${Math.floor(pt[0] / GROUP)},${Math.floor(pt[2] / GROUP)}`;
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(pt);
      }
      groups = [...m.values()].map((ps) => ({ parts: ps }));
    }
    if (g >= groups.length) return finish();
    const gr = groups[g];
    if (!areaOn) {
      const xs = gr.parts.flatMap((p) => [p[0], p[3]]), zs = gr.parts.flatMap((p) => [p[2], p[5]]);
      try {
        dim.runCommand(`tickingarea add ${Math.min(...xs)} ${box.y1} ${Math.min(...zs)} ${Math.max(...xs)} ${box.y2} ${Math.max(...zs)} ${AREA}`);
        areaOn = true;
        wait = 0;
      } catch {
        return finish(); // no free ticking area: the rest waits in the queue
      }
      return;
    }
    wait++;
    gr.parts = gr.parts.filter((pt) => {
      if (Date.now() - t > 8 || !isLoaded(dim, ...pt)) return true;
      clearPart(dim, pt);
      return false;
    });
    bar(`§c🧨 Loading far parts... §f${g + 1}/${groups.length}`);
    if (!gr.parts.length || wait > 200) {
      dropArea(dim);
      areaOn = false;
      if (!gr.parts.length) groups.splice(g, 1);
      else g++;
    }
  }, 1);
}

// the saved queue: a few parts a second, removed as soon as they're loaded
let qi = 0;
system.runInterval(() => {
  if (busy) return;
  const q = readQueue();
  if (!q.length) return;
  let changed = false, done = 0;
  for (let n = 0; n < Math.min(48, q.length); n++) {
    qi = (qi + 1) % q.length;
    const [d, ...pt] = q[qi];
    let dim;
    try {
      dim = world.getDimension(d);
    } catch {
      continue;
    }
    if (!isLoaded(dim, ...pt)) continue;
    clearPart(dim, pt);
    q.splice(qi, 1);
    qi--;
    changed = true;
    done++;
    if (!q.length) break;
  }
  if (!changed) return;
  saveQueue(q);
  for (const p of world.getPlayers()) {
    if (!isOwner(p)) continue;
    try {
      notify(p, q.length ? `§cRemoved ${done} far parts - ${q.length} left` : "§aAll far parts removed!");
    } catch {}
  }
}, 20);

// ---------------------------------------------------------------- the pages
export function openOwnerTools(player, back) {
  if (!isOwner(player)) return fail(player, "Only the server owner can use this.");
  const reopen = (p) => openOwnerTools(p, back);
  const f = new ChestForm("§6§l👑 Owner Tools");
  f.set(4, { icon: "textures/items/nether_star", name: "§6§l👑 Owner Tools", lore: ["§7Only you (the owner) see this."] });
  f.set(20, {
    icon: "textures/blocks/barrier",
    name: "§c§l🚫 Barrier Blocks",
    lore: ["§7Invisible walls: players can't", "§7see them and can't pass.", "§7(Only somebody holding a barrier", "§7sees them.)", "", "§8Break them in creative.", "", "§eClick: get 64"],
    onClick: (p) => {
      give(p, "minecraft:barrier", 64);
      ok(p, "You got §e64 Barrier Blocks§r.");
      log("ADMIN", p.name, "took 64 barrier blocks");
      reopen(p);
    },
  });
  const on = airPref(player);
  f.set(22, {
    icon: "textures/blocks/glass",
    green: on,
    name: `§b§l🧱 Air Place: ${on ? "§aON" : "§cOFF"}`,
    lore: ["§7Build in the air: hold a block,", `§7look where it goes (§f${REACH} blocks§7 in`, "§7front of you) and tap / use it.", "§7A §bblue frame§7 shows the spot.", "§7Survival or creative.", "", on ? "§cClick to switch OFF" : "§eClick to switch ON"],
    onClick: (p) => {
      setAir(p, !airPref(p));
      ok(p, `Air Place: ${airPref(p) ? "§aON" : "§cOFF"}`);
      reopen(p);
    },
  });
  f.set(24, {
    icon: "textures/blocks/tnt_side",
    name: "§c§l🧨 Remover",
    lore: ["§7Remove buildings / blocks:", "§7put the 4 red points (or type", "§7the coordinates), then remove", "§7everything between them.", "", "§eClick to open"],
    onClick: (p) => openRemover(p, reopen),
  });
  if (back) f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function openRemover(player, back) {
  if (!isOwner(player)) return;
  const reopen = (p) => openRemover(p, back);
  const pts = points(player);
  const b = typed.get(player.id) ?? boxOf(pts);
  const f = new ChestForm("§4§l🧨 Remover");
  f.set(4, {
    icon: "textures/blocks/tnt_side",
    name: "§c§l🧨 Remover",
    lore: [
      "§f1. §7Take the 4 red points and put",
      "§7   them on the corners: length,",
      "§7   width, the TOP and the BOTTOM.",
      "§f2. §7A §cred frame§7 shows the box.",
      "§f3. §7Click §cRemove§7: everything in it",
      "§7   goes (the points too).",
      "",
      "§7Or type the coordinates.",
    ],
  });
  f.set(19, {
    icon: "textures/blocks/zy_remover_point",
    name: "§c§lGet the 4 Red Points",
    amount: 4,
    lore: ["§7Place them like blocks.", "§7A 5th one replaces the oldest.", "", "§eClick to get them"],
    onClick: (p) => {
      give(p, MARK, 4);
      ok(p, "You got §c4 Remover Points§r. Put them on the corners.");
      reopen(p);
    },
  });
  f.set(21, {
    icon: "textures/items/map_filled",
    name: "§e§lType the Coordinates",
    lore: ["§7From X Y Z to X Y Z", "§7(the height too).", "", "§eClick to type"],
    onClick: (p) => typeBox(p, reopen),
  });
  f.set(23, {
    icon: b ? "textures/smp/pane_orange" : "textures/smp/pane_gray",
    name: b ? `§6§lThe Box: §f${sizeText(b)}` : "§7§lNo box yet",
    lore: b
      ? [`§7From §f${b.x1} ${b.y1} ${b.z1}`, `§7To §f${b.x2} ${b.y2} ${b.z2}`, `§7Blocks: §f${volume(b).toLocaleString("en-US")}`, typed.has(player.id) ? "§8(typed)" : `§8(${pts.length} point${pts.length === 1 ? "" : "s"})`]
      : [`§7Points: §f${pts.length}§7/4 (at least 2)`],
  });
  f.set(25, {
    icon: "textures/smp/pane_gray",
    name: "§7§lClear the Points",
    lore: ["§7Takes the red points away", "§7(nothing else is removed).", "", "§eClick"],
    onClick: (p) => {
      for (const q of points(p)) {
        try {
          const bl = world.getDimension(q.dim).getBlock(q);
          if (bl?.typeId === MARK) bl.setType("minecraft:air");
        } catch {}
      }
      savePoints(p, []);
      typed.delete(p.id);
      ok(p, "The points are cleared.");
      reopen(p);
    },
  });
  if (b) {
    const big = volume(b) > MAX_VOLUME;
    f.set(31, {
      icon: big ? "textures/blocks/barrier" : "textures/smp/pane_red",
      name: big ? "§c§lToo big" : "§c§l🧨 REMOVE EVERYTHING",
      lore: big ? [`§7Most: §f${MAX_VOLUME.toLocaleString("en-US")}§7 blocks at a time.`] : [`§f${sizeText(b)} §7= §f${volume(b).toLocaleString("en-US")}§7 blocks`, "§cThis can't be undone!", "", "§eClick (asks again)"],
      onClick: big ? undefined : (p) => confirmRemove(p, b, reopen),
    });
  }
  const qn = readQueue().length;
  if (qn)
    f.set(40, {
      icon: "textures/items/elytra",
      name: `§e§l⏳ Far Parts Waiting: §f${qn}`,
      lore: ["§7These were too far to load.", "§7They're removed §eby themselves§7", "§7when you (or anybody) fly near.", "", "§cClick: forget them (keep the blocks)"],
      onClick: (p) => {
        saveQueue([]);
        ok(p, "The waiting far parts are forgotten.");
        reopen(p);
      },
    });
  if (back) f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

async function typeBox(player, back) {
  const pts = points(player);
  const b = typed.get(player.id) ?? boxOf(pts);
  const l = player.location;
  const here = `${Math.floor(l.x)} ${Math.floor(l.y)} ${Math.floor(l.z)}`;
  const res = await showForced(player, new ModalFormData().title("Remover: coordinates")
    .textField("From: X Y Z", here, { defaultValue: b ? `${b.x1} ${b.y1} ${b.z1}` : here })
    .textField("To: X Y Z", here, { defaultValue: b ? `${b.x2} ${b.y2} ${b.z2}` : "" }));
  if (!res || res.canceled) return back(player);
  const read = (s) => {
    const n = String(s ?? "").trim().split(/[\s,]+/).map(Number);
    return n.length === 3 && n.every(Number.isFinite) ? n.map(Math.floor) : null;
  };
  const a = read(res.formValues[0]), c = read(res.formValues[1]);
  if (!a || !c) {
    fail(player, "Type 3 numbers each: X Y Z (like §e100 64 -200§r).");
    return back(player);
  }
  typed.set(player.id, { dim: player.dimension.id, x1: Math.min(a[0], c[0]), y1: Math.min(a[1], c[1]), z1: Math.min(a[2], c[2]), x2: Math.max(a[0], c[0]), y2: Math.max(a[1], c[1]), z2: Math.max(a[2], c[2]) });
  ok(player, "Box set: the §cred frame§r shows it.");
  back(player);
}

function confirmRemove(player, b, back) {
  const f = new ChestForm("§4§lRemove everything?");
  f.set(13, { icon: "textures/blocks/tnt_side", name: `§c§l${sizeText(b)}`, lore: [`§7From §f${b.x1} ${b.y1} ${b.z1}`, `§7To §f${b.x2} ${b.y2} ${b.z2}`, `§7${volume(b).toLocaleString("en-US")} blocks`, "", "§cThis can't be undone!"] });
  f.set(29, {
    icon: "textures/smp/pane_red",
    name: "§c§lYES, remove it all",
    onClick: (p) => {
      if (!isOwner(p)) return;
      savePoints(p, []);
      typed.delete(p.id);
      runRemove(p, b);
    },
  });
  f.set(33, { icon: "textures/smp/pane_lime", name: "§a§lNo", onClick: back });
  f.show(player);
}

// who had Air Place on (after a restart)
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn && airPref(player)) {
    if (isOwner(player)) airOn.add(player.id);
    else setAir(player, false);
  }
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  airOn.delete(playerId);
  typed.delete(playerId);
});
system.run(() => {
  for (const p of world.getAllPlayers()) if (airPref(p) && isOwner(p)) airOn.add(p.id);
});
