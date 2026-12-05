import { ItemStack, system, world } from "@minecraft/server";
import { ChestForm, PAGE_SLOTS } from "./chestui.js";
import { SPAWNERS } from "./spawnerdata.js";
import { FARMS } from "./farmdata.js";
import { addMoney } from "./economy.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, fmtSell, ok, prettyName, getContainer, CUSTOM_NAMES, sameKind } from "./utils.js";
import { log } from "./logs.js";
import { shopItem } from "./shop.js";
import { getSettings } from "./settings.js";
import { sellXp } from "./auction.js";
import { isStaff } from "./ranks.js";

// ======================================================================
//  STACKED SPAWNERS + ONE-BLOCK FARMS  (v3.27, new system)
//  * New blocks (smp:sp_<mob>, smp:fm_<farm>) with the same look and the
//    same menu as before. They spawn nothing: the loot of the time that
//    passed is rolled when somebody opens / looks at it, so it keeps
//    working while the owner is offline, with no timers and no lag.
//  * Speed = kills (farm: cycles) per hour x how many are stacked inside.
//    Storage = N hours of loot; then it stops until someone collects.
//  * Breaking: the event is cancelled and done by the script in ONE place:
//    the data is deleted first, then everything goes into the inventory.
//    Nothing ever drops on the ground, so nothing can be duplicated.
//  * v3.28: the OLD spawners / farms (smp:spawner_*, smp:farm_*) are
//    REPLACED by the new ones (same mob, same owner, same number inside,
//    their stored loot kept): placed ones when a player comes near
//    (a few per 5 s, no lag), items in inventories when they are seen.
//  * No spawner can be sold (shop, auction house): only bought.
// ======================================================================
const ANIMALS = new Set(["cow", "pig", "chicken", "sheep", "squid", "glow_squid", "mooshroom", "rabbit"]);
const newId = (d) => (d.kind === "farm" ? d.id.replace("smp:farm_", "smp:fm_") : d.id.replace("smp:spawner_", "smp:sp_"));
const sortKey = (d) => (d.kind === "farm" ? 2e9 : ANIMALS.has(d.mob) ? 0 : 1e9) + d.price;
const BASE_DEFS = [
  ...SPAWNERS.map((s) => ({ ...s, kind: "spawner", animal: ANIMALS.has(s.mob) })),
  ...FARMS.map((f) => ({ ...f, kind: "farm" })),
]
  .map((d) => ({ ...d, old: d.id, id: newId(d) }))
  .sort((a, b) => sortKey(a) - sortKey(b)); // animals → monsters (cheap → premium) → farms
for (const d of BASE_DEFS) CUSTOM_NAMES[d.id] = d.name;

// ---------------------------------------------------------------- old (retired) blocks
export const isOldGenerator = (id) => /^smp:(spawner|farm)_/.test(id ?? "");
/** the new id for an old one (undefined = not an old one) */
export const newIdOf = (old) => {
  if (!isOldGenerator(old)) return undefined;
  const n = old.replace("smp:spawner_", "smp:sp_").replace("smp:farm_", "smp:fm_");
  return BASE_DEFS.some((d) => d.id === n) ? n : undefined;
};

// ---------------------------------------------------------------- admin edits
export function getGenEdits() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:genedits2") ?? "{}");
  } catch {
    return {};
  }
}
export function saveGenEdits(e) {
  world.setDynamicProperty("smp:genedits2", JSON.stringify(e));
  defsCache = undefined;
}
let defsCache;
/** definitions with the admin edits applied */
export function generatorDefs() {
  if (defsCache) return defsCache;
  const e = getGenEdits();
  defsCache = BASE_DEFS.map((d) => {
    const o = e[d.id] ?? {};
    return {
      ...d,
      base: d,
      price: o.price ?? d.price,
      xp: o.xp ?? d.xp,
      loot: o.loot ?? d.loot,
      rate: o.rate ?? null, // per-type speed (per hour, for ONE); null = the general one
      enabled: o.enabled ?? true,
      edited: !!e[d.id],
    };
  });
  return defsCache;
}
const defOf = (id) => generatorDefs().find((d) => d.id === id);
export const isGenerator = (id) => BASE_DEFS.some((d) => d.id === id);

const cfg = () => {
  const s = getSettings();
  return {
    rate: s.spRate ?? 150, animalPct: s.spAnimalPct ?? 50, farmRate: s.spFarmRate ?? 120,
    hours: s.spHours ?? 12, stackMax: s.genStackMax ?? 64, anyoneBreak: !!s.spAnyoneBreak,
  };
};
export const generatorConfig = cfg;
/** kills (farm: cycles) per hour for ONE */
export function ratePerHour(def) {
  if (def.rate > 0) return def.rate;
  const c = cfg();
  if (def.kind === "farm") return c.farmRate;
  return def.animal ? Math.max(1, Math.round((c.rate * c.animalPct) / 100)) : c.rate;
}
const capKills = (def, n) => Math.floor(ratePerHour(def) * cfg().hours * n);

// ---------------------------------------------------------------- data
const keyOf = (dim, l) => `${dim}|${l.x}|${l.y}|${l.z}`;
export const parseKey = (k) => {
  const [dim, x, y, z] = k.split("|");
  return { dim, x: +x, y: +y, z: +z };
};
/** key -> { t: type, o: owner name, oid: owner id, n: how many inside, h: 0 = hologram off } */
export function registry() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:gen2") ?? "{}");
  } catch {
    return {};
  }
}
export function saveRegistry(r) {
  world.setDynamicProperty("smp:gen2", JSON.stringify(r));
}
/** { items, xp, t: last time, f: part of a kill, k: kills stored } */
function storage(key) {
  try {
    const s = JSON.parse(world.getDynamicProperty(`smp:g2:${key}`) ?? "{}");
    return { items: s.items ?? {}, xp: s.xp ?? 0, t: s.t ?? Date.now(), f: s.f ?? 0, k: s.k ?? 0 };
  } catch {
    return { items: {}, xp: 0, t: Date.now(), f: 0, k: 0 };
  }
}
function saveStorage(key, s) {
  world.setDynamicProperty(`smp:g2:${key}`, JSON.stringify(s));
}
const total = (s) => Object.values(s.items).reduce((a, b) => a + b, 0);
/** how full it is, in kills: items and XP count half each (so selling the items frees half) */
function weight(s, def) {
  const ipk = def ? def.loot.reduce((a, [, lo, hi, ch]) => a + ((lo + hi) / 2) * ch, 0) : 0;
  const it = ipk > 0 ? total(s) / ipk : 0, xp = def?.xp > 0 ? s.xp / def.xp : 0;
  return ipk > 0 && def?.xp > 0 ? (it + xp) / 2 : it + xp;
}
/** after a part was taken out: free the same share of the storage (so it makes loot again) */
function shrink(s, before, def) {
  const after = weight(s, def);
  if (before <= 0) return;
  s.k = after <= 0 ? 0 : Math.floor(s.k * Math.min(1, after / before));
}

// ---------------------------------------------------------------- rolling (fast even for big stacks x many hours)
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
/** total dropped by `kills` kills: each drops lo..hi with chance p */
function sample(kills, p, lo, hi) {
  if (kills <= 0 || p <= 0) return 0;
  if (kills <= 48) {
    let t = 0;
    for (let i = 0; i < kills; i++) if (p >= 1 || Math.random() < p) t += lo + Math.floor(Math.random() * (hi - lo + 1));
    return t;
  }
  const mu = (lo + hi) / 2, varU = ((hi - lo + 1) ** 2 - 1) / 12, e = p * mu, v = Math.max(0, p * (varU + mu * mu) - e * e);
  return Math.max(0, Math.round(kills * e + Math.sqrt(kills * v) * gauss()));
}
function roll(def, kills, s) {
  for (const [id, lo, hi, ch] of def.loot) {
    const q = sample(kills, ch, lo, hi);
    if (q > 0) s.items[id] = (s.items[id] ?? 0) + q;
  }
  if (def.xp > 0) s.xp += def.xp * kills;
}
/** brings the storage up to date (call BEFORE the stack size changes). Returns the kills added. */
function settle(s, def, n, now = Date.now()) {
  const dt = Math.max(0, now - s.t);
  s.t = now;
  if (!def.enabled) {
    s.f = 0;
    return 0;
  }
  s.f += (dt / 3600000) * ratePerHour(def) * n;
  const whole = Math.floor(s.f), room = Math.max(0, capKills(def, n) - s.k), take = Math.min(whole, room);
  s.f = take < whole ? 0 : s.f - whole; // full: it stops (nothing is saved up in secret)
  if (take > 0) {
    roll(def, take, s);
    s.k += take;
  }
  return take;
}
/** the up-to-date storage of a placed one (saved when something changed) */
function fresh(key) {
  const e = registry()[key];
  const def = e && defOf(e.t);
  const s = storage(key);
  if (!def) return s;
  if (settle(s, def, e.n ?? 1) > 0 || !def.enabled || !world.getDynamicProperty(`smp:g2:${key}`)) saveStorage(key, s);
  return s;
}
/** is the block still there? (a menu can stay open after somebody broke it) */
function stillThere(key) {
  const e = registry()[key];
  if (!e) return false;
  const at = parseKey(key);
  try {
    const b = world.getDimension(at.dim).getBlock(at);
    return !b || b.typeId === e.t; // not loaded = trust the data
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------- inventory helpers
/** can ALL these [id, amount] go into the inventory at once? */
function fitsAll(player, list) {
  const c = getContainer(player);
  if (!c) return false;
  let empty = 0;
  const room = new Map();
  const protos = new Map();
  for (const [id] of list) {
    try {
      protos.set(id, new ItemStack(id, 1));
    } catch {}
  }
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    if (!it) {
      empty++;
      continue;
    }
    for (const [id, p] of protos) if (sameKind(it, p)) room.set(id, (room.get(id) ?? 0) + Math.max(0, p.maxAmount - it.amount));
  }
  let need = 0;
  for (const [id, n] of list) {
    const p = protos.get(id);
    if (!p) continue; // unknown item: skipped
    need += Math.ceil(Math.max(0, n - (room.get(id) ?? 0)) / p.maxAmount);
  }
  return need <= empty;
}
/** gives up to n; returns how many really went in (nothing is dropped) */
function giveUpTo(player, id, n) {
  const c = getContainer(player);
  let given = 0;
  while (c && given < n) {
    let it;
    try {
      it = new ItemStack(id, 1);
    } catch {
      return -1; // unknown item
    }
    const amount = Math.min(n - given, it.maxAmount);
    it.amount = amount;
    const rest = c.addItem(it);
    given += amount - (rest?.amount ?? 0);
    if (rest) break;
  }
  return given;
}

// ---------------------------------------------------------------- place
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  const t = block.typeId;
  if (isOldGenerator(t)) {
    // an old item: the block becomes the new one at once
    const dim = world.getDimension(block.dimension.id), at = { ...block.location };
    system.run(() => {
      const nt = newIdOf(t);
      try {
        const b = dim.getBlock(at);
        if (!nt || b?.typeId !== t) return;
        b.setType(nt);
        const key = keyOf(dim.id, at);
        const r = registry();
        r[key] = { t: nt, o: player.name, oid: player.id, n: 1 };
        saveRegistry(r);
        saveStorage(key, { items: {}, xp: 0, t: Date.now(), f: 0, k: 0 });
        ok(player, `§e${defOf(nt).name}§r placed. §7Click it to open, hold another one and click to stack.`);
        log("SPAWNER", player.name, `placed ${defOf(nt).name} at ${at.x} ${at.y} ${at.z}`);
      } catch {}
    });
    return;
  }
  if (!isGenerator(t)) return;
  const key = keyOf(block.dimension.id, block.location);
  const r = registry();
  r[key] = { t, o: player.name, oid: player.id, n: 1 };
  saveRegistry(r);
  saveStorage(key, { items: {}, xp: 0, t: Date.now(), f: 0, k: 0 });
  const def = defOf(t);
  ok(player, `§e${def.name}§r placed. §7Click it to open, hold another one and click to stack.`);
  log("SPAWNER", player.name, `placed ${def.name} at ${block.location.x} ${block.location.y} ${block.location.z}`);
});

// ---------------------------------------------------------------- stacking
function addToStack(player, key, type, all) {
  const r = registry();
  const e = r[key];
  if (!e || e.t !== type) return false;
  const c = getContainer(player);
  const slot = player.selectedSlotIndex;
  const it = c?.getItem(slot);
  if (!it || it.typeId !== type) return false;
  const def = defOf(type);
  const room = cfg().stackMax - (e.n ?? 1);
  if (room <= 0) return fail(player, `This ${def.name} is full (${cfg().stackMax} inside).`), true;
  const n = Math.min(room, all ? it.amount : 1);
  const s = storage(key);
  settle(s, def, e.n ?? 1); // loot made so far uses the OLD size
  if (n >= it.amount) c.setItem(slot, undefined);
  else {
    it.amount -= n;
    c.setItem(slot, it);
  }
  e.n = (e.n ?? 1) + n;
  saveRegistry(r);
  saveStorage(key, s);
  ok(player, `Added §e${n}× ${def.name}§r — now §e${e.n}§r inside (§a${ratePerHour(def) * e.n}/h§r)`);
  try {
    player.playSound("random.anvil_use", { pitch: 1.4, volume: 0.6 });
  } catch {}
  const at = parseKey(key);
  log("SPAWNER", player.name, `stacked ${n} ${def.name} at ${at.x} ${at.y} ${at.z} (${e.n} inside)`);
  return true;
}

// ---------------------------------------------------------------- break (always by the script, never by the game)
const canBreak = (player, e) => !e || e.oid === player.id || e.o === player.name || isStaff(player) || cfg().anyoneBreak;
const busy = new Set();
function breakGenerator(player, key, type) {
  if (busy.has(key)) return;
  const at = parseKey(key);
  const dim = world.getDimension(at.dim);
  let block;
  try {
    block = dim.getBlock(at);
  } catch {}
  if (!block || block.typeId !== type) return; // already gone
  const r = registry();
  const e = r[key];
  const def = defOf(type);
  if (!canBreak(player, e)) return fail(player, `Only the owner (§e${e.o}§r) can pick up this ${def.name}.`);
  const n = e?.n ?? 1;
  const s = e ? fresh(key) : { items: {}, xp: 0 };
  const list = [...Object.entries(s.items).filter(([, q]) => q > 0), [type, n]];
  if (!fitsAll(player, list)) return fail(player, "Not enough room: collect / sell the loot or empty your inventory first.");
  busy.add(key);
  try {
    // 1. the data goes first, 2. the block, 3. then the player gets everything
    delete r[key];
    saveRegistry(r);
    world.setDynamicProperty(`smp:g2:${key}`, undefined);
    block.setType("minecraft:air");
    for (const [id, q] of list) giveUpTo(player, id, q);
    if (s.xp > 0) giveXp(player, s.xp);
  } finally {
    busy.delete(key);
  }
  ok(player, `You picked up the §e${def.name}${n > 1 ? ` ×${n}` : ""}§r${total(s) ? ` and §e${total(s)}§r items` : ""}.`);
  try {
    player.playSound("random.pop", { pitch: 0.9, volume: 0.8 });
  } catch {}
  log("SPAWNER", player.name, `picked up ${def.name} ×${n} at ${at.x} ${at.y} ${at.z}${e && e.o !== player.name ? ` (owner ${e.o})` : ""}`);
}

world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  const t = ev.block.typeId;
  if (isOldGenerator(t)) {
    // an old one: replaced by the new one first, then picked up like any new one
    ev.cancel = true;
    const key = keyOf(ev.block.dimension.id, ev.block.location);
    const player = ev.player;
    system.run(() => {
      const nt = convertOld(key, player);
      if (nt) breakGenerator(player, key, nt);
    });
    return;
  }
  if (!isGenerator(t)) return;
  ev.cancel = true;
  const key = keyOf(ev.block.dimension.id, ev.block.location);
  const player = ev.player;
  system.run(() => breakGenerator(player, key, t));
});

world.beforeEvents.playerInteractWithBlock.subscribe((e) => {
  const t = e.block.typeId;
  if (isOldGenerator(t)) {
    e.cancel = true;
    if (!e.isFirstEvent) return;
    const p = e.player;
    const key = keyOf(e.block.dimension.id, e.block.location);
    system.run(() => {
      if (convertOld(key, p)) openGenerator(p, key);
    });
    return;
  }
  if (!isGenerator(t)) return;
  const player = e.player;
  if (player.isSneaking && e.itemStack && e.itemStack.typeId !== t) return; // sneak + a block = build next to it
  e.cancel = true;
  if (!e.isFirstEvent) return;
  const key = keyOf(e.block.dimension.id, e.block.location);
  const stacking = e.itemStack?.typeId === t;
  const all = player.isSneaking;
  system.run(() => {
    const r = registry();
    if (!r[key]) {
      // a block with no data (creative / moved): it starts empty, for the one who opens it
      r[key] = { t, o: player.name, oid: player.id, n: 1 };
      saveRegistry(r);
      saveStorage(key, { items: {}, xp: 0, t: Date.now(), f: 0, k: 0 });
    }
    if (stacking && addToStack(player, key, t, all)) return;
    openGenerator(player, key);
  });
});

// ---------------------------------------------------------------- XP + mending
/** gives XP; it first repairs damaged items that have Mending (2 durability per XP, like vanilla) */
export function giveXp(player, xp) {
  let left = Math.floor(xp);
  let repaired = 0;
  const fix = (item) => {
    if (!item || left <= 0) return false;
    try {
      if (!item.getComponent("minecraft:enchantable")?.hasEnchantment("mending")) return false;
      const d = item.getComponent("minecraft:durability");
      if (!d || d.damage <= 0) return false;
      const amount = Math.min(d.damage, left * 2);
      d.damage -= amount;
      left -= Math.ceil(amount / 2);
      repaired++;
      return true;
    } catch {
      return false;
    }
  };
  try {
    const eq = player.getComponent("minecraft:equippable");
    for (const slot of ["Head", "Chest", "Legs", "Feet", "Offhand"]) {
      const it = eq?.getEquipment(slot);
      if (fix(it)) eq.setEquipment(slot, it);
    }
  } catch {}
  const c = getContainer(player);
  for (let i = 0; c && i < c.size && left > 0; i++) {
    const it = c.getItem(i);
    if (fix(it)) c.setItem(i, it);
  }
  if (left > 0) player.addExperience(left);
  return { repaired, used: Math.floor(xp) - left, gained: left };
}

// ---------------------------------------------------------------- menu
const sellPriceOf = (id) => shopItem(id)?.sell ?? 0;
const pct = (s, def, n) => Math.min(100, Math.floor((s.k / Math.max(1, capKills(def, n))) * 100));
function timeLeft(s, def, n) {
  const left = capKills(def, n) - s.k;
  if (left <= 0) return "§cFull — collect to restart";
  const h = left / (ratePerHour(def) * n);
  return h >= 1 ? `§7Full in §f${Math.floor(h)}h ${Math.round((h % 1) * 60)}m` : `§7Full in §f${Math.max(1, Math.round(h * 60))}m`;
}

export function openGenerator(player, key) {
  const e = registry()[key];
  const def = e && defOf(e.t);
  if (!def || !stillThere(key)) return fail(player, "This spawner no longer exists.");
  const n = e.n ?? 1;
  const s = fresh(key);
  const reopen = (p) => openGenerator(p, key);
  const word = def.kind === "farm" ? "farm" : "spawner";
  const f = new ChestForm(`§8§l${def.name}${n > 1 ? ` §r§8×${n}` : ""}`);

  const stacks = [];
  for (const [id, q] of Object.entries(s.items)) {
    let max = 64;
    try {
      max = new ItemStack(id, 1).maxAmount;
    } catch {}
    for (let left = q; left > 0; left -= max) stacks.push([id, Math.min(max, left)]);
  }
  stacks.slice(0, 45).forEach(([id, q], i) => {
    const price = sellPriceOf(id);
    f.set(PAGE_SLOTS[i], {
      icon: getIcon(id) ?? UNKNOWN_ICON,
      amount: q,
      name: prettyName(id),
      lore: [price > 0 ? `§c§lSell §r${fmtSell(price)} §7each` : "§8Cannot be sold", "", "§eClick to take"],
      onClick: (p) => {
        takeItems(p, key, id, q);
        reopen(p);
      },
    });
  });
  if (!stacks.length) {
    f.set(22, { icon: getIcon("minecraft:hopper"), name: "§7Empty for now", lore: [`Makes §f${ratePerHour(def) * n}§7 ${def.kind === "farm" ? "cycles" : "kills"} per hour`, "§7(also while you are offline)"] });
  }

  const value = Object.entries(s.items).reduce((a, [id, q]) => a + q * sellPriceOf(id), 0);
  f.set(45, {
    icon: def.icon,
    name: `§e§l${def.name}`,
    lore: [
      `Inside: §f${n}§7/${cfg().stackMax}`,
      `Speed: §f${ratePerHour(def) * n}§7 ${def.kind === "farm" ? "cycles" : "kills"}/hour`,
      `Storage: §f${pct(s, def, n)}%§7 (${cfg().hours}h of loot)`,
      timeLeft(s, def, n),
      `Owner: §f${e.o ?? "?"}`,
      "",
      "§7Works all the time, even while",
      "§7you are offline. When it is full",
      "§7it stops until you collect.",
      def.enabled ? "" : "§c(Turned off by an admin)",
    ].filter((l) => l !== ""),
  });
  const holoOn = e.h !== 0;
  f.set(46, {
    icon: getIcon(holoOn ? "minecraft:name_tag" : "minecraft:paper") ?? "textures/items/name_tag",
    green: holoOn,
    name: holoOn ? "§a§lHologram: ON" : "§c§lHologram: OFF",
    lore: ["§7The floating text above", "§7this block", "", holoOn ? "§eClick to turn it off" : "§eClick to turn it on"],
    onClick: (p) => {
      const rr = registry();
      if (rr[key]) {
        if (rr[key].h === 0) delete rr[key].h;
        else rr[key].h = 0;
        saveRegistry(rr);
      }
      reopen(p);
    },
  });
  if (def.xp > 0) {
    f.set(47, {
      icon: "textures/smp/xp_orb",
      name: "§a§lCollect XP",
      lore: [`${s.xp} XP stored`, "§7Repairs your §dMending§7 items first", "", s.xp > 0 ? "§eClick to collect" : "§cNo XP yet"],
      onClick: (p) => {
        if (!stillThere(key)) return;
        const st = fresh(key);
        if (st.xp <= 0) fail(p, "No XP stored yet.");
        else {
          const w0 = weight(st, def);
          const res = giveXp(p, st.xp);
          st.xp = 0;
          shrink(st, w0, def);
          saveStorage(key, st);
          ok(p, `Collected §a${res.used + res.gained} XP` + (res.repaired ? ` §7(${res.used} XP repaired ${res.repaired} Mending item${res.repaired > 1 ? "s" : ""})` : ""));
        }
        reopen(p);
      },
    });
    f.set(50, {
      icon: getIcon("minecraft:emerald") ?? "textures/items/emerald",
      name: "§6§lSell XP on the AH",
      lore: [`${s.xp} XP stored`, "§7List it on the auction house", "§7for other players", "", s.xp > 0 ? "§eClick to sell" : "§cNo XP yet"],
      onClick: (p) =>
        sellXp(p, fresh(key).xp, (amount) => {
          if (!stillThere(key)) return false;
          const st = fresh(key);
          if (st.xp < amount) return false;
          const w0 = weight(st, def);
          st.xp -= amount;
          shrink(st, w0, def);
          saveStorage(key, st);
          return true;
        }, reopen),
    });
  }
  if (n > 1) {
    f.set(48, {
      icon: getIcon("minecraft:shears") ?? UNKNOWN_ICON,
      name: `§c§lTake One ${def.kind === "farm" ? "Farm" : "Spawner"} Out`,
      lore: [`§7${n} inside → ${n - 1}`, "§7It goes to your inventory", "", "§eClick to take"],
      onClick: (p) => {
        takeOneOut(p, key);
        reopen(p);
      },
    });
  }
  f.set(49, {
    icon: getIcon("minecraft:chest"),
    name: "§b§lTake All",
    lore: ["Move everything to", "your inventory", "§7(what doesn't fit stays here)", "", "§eClick to take"],
    onClick: (p) => {
      for (const [id, q] of Object.entries(fresh(key).items)) takeItems(p, key, id, q, true);
      reopen(p);
    },
  });
  f.set(51, {
    icon: getIcon("minecraft:gold_ingot"),
    name: "§6§lSell All",
    lore: [`Worth ${fmt(value)}`, "§7Items that can't be sold stay", "", value > 0 ? "§eClick to sell" : "§cNothing to sell"],
    onClick: (p) => {
      sellAll(p, key);
      reopen(p);
    },
  });
  f.set(52, {
    icon: def.icon,
    amount: Math.min(64, n),
    green: n > 1,
    name: `§b§l${def.kind === "farm" ? "Farms" : "Spawners"} Inside: §f${n}`,
    lore: [`§7Each one: §f${ratePerHour(def)}/h`, `§7All together: §a${ratePerHour(def) * n}/h`, "", `§7Add more: hold the same ${word}`, "§7and click this one (sneak =", "§7the whole stack in your hand)"],
  });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(player);
}

function takeOneOut(player, key) {
  if (!stillThere(key)) return;
  const r = registry();
  const e = r[key];
  if (!e || (e.n ?? 1) <= 1) return;
  if (!canBreak(player, e)) return fail(player, `Only the owner (§e${e.o}§r) can take one out.`);
  const def = defOf(e.t);
  const s = storage(key);
  settle(s, def, e.n);
  if (giveUpTo(player, e.t, 1) !== 1) return fail(player, "Your inventory is full.");
  e.n -= 1;
  saveRegistry(r);
  saveStorage(key, s);
  ok(player, `Took one §e${def.name}§r out (${e.n} inside).`);
  const at = parseKey(key);
  log("SPAWNER", player.name, `took 1 ${def.name} out at ${at.x} ${at.y} ${at.z} (${e.n} inside)`);
}

function sellAll(player, key) {
  if (!stillThere(key)) return;
  const e = registry()[key];
  const def = defOf(e.t);
  const s = fresh(key);
  const w0 = weight(s, def);
  let earned = 0, count = 0;
  for (const [id, q] of Object.entries(s.items)) {
    const price = sellPriceOf(id);
    if (price <= 0 || q <= 0) continue;
    earned += price * q;
    count += q;
    delete s.items[id];
  }
  if (earned <= 0) return fail(player, "Nothing to sell.");
  shrink(s, w0, def);
  saveStorage(key, s);
  addMoney(player, earned);
  ok(player, `Sold §e${count}§r items for ${fmt(earned)}`);
  const at = parseKey(key);
  log("SELL", player.name, `sold ${count} items from ${def.name} x${e.n ?? 1} at ${at.x} ${at.y} ${at.z}${e.o !== player.name ? ` (owner ${e.o})` : ""} for $${earned}`);
}

function takeItems(player, key, id, n, quiet = false) {
  if (!stillThere(key)) return;
  const s = fresh(key);
  const def = defOf(registry()[key]?.t);
  const have = s.items[id] ?? 0;
  n = Math.min(n, have);
  if (n <= 0) return;
  const w0 = weight(s, def);
  const given = giveUpTo(player, id, n);
  if (given < 0) {
    delete s.items[id]; // an item this game version doesn't know: it can never block the storage
  } else if (given <= 0) {
    if (!quiet) fail(player, "Your inventory is full.");
    return;
  } else {
    s.items[id] = have - given;
    if (s.items[id] <= 0) delete s.items[id];
  }
  shrink(s, w0, def);
  saveStorage(key, s);
}

/** text for the floating hologram above a spawner / farm */
export function hologramText(key) {
  const e = registry()[key];
  const def = e && defOf(e.t);
  if (!def || e.h === 0) return undefined; // hologram turned off for this one
  const n = e.n ?? 1;
  const s = fresh(key);
  const lines = [`§e§l${def.name}${n > 1 ? ` §bx${n}` : ""}`, `§fStorage: §a${pct(s, def, n)}%§7 · ${total(s)} items`];
  if (def.xp > 0) lines.push(`§fXP: §a${s.xp}`);
  lines.push(def.enabled ? `§7${ratePerHour(def) * n}/hour` : "§cTurned off by an admin");
  lines.push(`§8Owner: ${e.o ?? "?"}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------- for the admin panel
export function setStack(key, n) {
  const r = registry();
  const e = r[key];
  if (!e) return;
  const s = storage(key);
  settle(s, defOf(e.t), e.n ?? 1);
  e.n = Math.max(1, Math.min(cfg().stackMax, Math.floor(n)));
  saveRegistry(r);
  saveStorage(key, s);
}
/** admin removal: the block and its data go, nothing drops */
export function removeGenerator(key, { setAir = false } = {}) {
  const r = registry();
  const at = parseKey(key);
  const type = r[key]?.t;
  delete r[key];
  saveRegistry(r);
  world.setDynamicProperty(`smp:g2:${key}`, undefined);
  if (setAir) {
    try {
      const b = world.getDimension(at.dim).getBlock(at);
      if (b && b.typeId === type) b.setType("minecraft:air");
    } catch {}
  }
  return type;
}
/** what a placed one holds now (admin view) */
export function generatorInfo(key) {
  const e = registry()[key];
  const def = e && defOf(e.t);
  if (!def) return null;
  const s = fresh(key);
  return { def, n: e.n ?? 1, items: total(s), xp: s.xp, pct: pct(s, def, e.n ?? 1) };
}

// ======================================================================
//  v3.28: OLD → NEW (the old spawners are replaced, not switched off)
// ======================================================================
const OLD_REG = "smp:spawners";
let oldCache;
const oldReg = () => {
  if (oldCache) return oldCache;
  try {
    oldCache = JSON.parse(world.getDynamicProperty(OLD_REG) ?? "{}");
  } catch {
    oldCache = {};
  }
  return oldCache;
};
const saveOldReg = () => world.setDynamicProperty(OLD_REG, Object.keys(oldCache).length ? JSON.stringify(oldCache) : undefined);
/**
 * Replaces the old block at `key` by the new one: same owner, same number
 * inside (the old upgrades count as one each), its stored items and XP.
 * Returns the new type (undefined = nothing there to replace).
 */
export function convertOld(key, player) {
  const at = parseKey(key);
  let b;
  try {
    b = world.getDimension(at.dim).getBlock(at);
  } catch {}
  if (!b) return undefined; // not loaded
  const old = oldReg()[key];
  if (!isOldGenerator(b.typeId)) {
    if (old) {
      delete oldCache[key]; // the block is gone: forget it
      saveOldReg();
      world.setDynamicProperty(`smp:sp:${key}`, undefined);
    }
    return isGenerator(b.typeId) ? b.typeId : undefined;
  }
  const nt = newIdOf(b.typeId);
  if (!nt) return undefined;
  const def = defOf(nt);
  let items = {}, xp = 0;
  try {
    const st = JSON.parse(world.getDynamicProperty(`smp:sp:${key}`) ?? "{}");
    items = st.items ?? {};
    xp = Math.floor(st.xp ?? 0);
  } catch {}
  const n = Math.max(1, Math.min(cfg().stackMax, 1 + (old?.x?.length ?? 0)));
  const s = { items, xp, t: Date.now(), f: 0, k: 0 };
  s.k = Math.min(capKills(def, n), Math.round(weight(s, def)));
  const r = registry();
  r[key] = old?.o ? { t: nt, o: old.o, n } : { t: nt, o: player?.name ?? "?", oid: player?.id, n };
  if (old?.h === 0) r[key].h = 0;
  try {
    b.setType(nt);
  } catch {
    return undefined;
  }
  saveRegistry(r);
  saveStorage(key, s);
  if (old) {
    delete oldCache[key];
    saveOldReg();
  }
  world.setDynamicProperty(`smp:sp:${key}`, undefined);
  log("SPAWNER", r[key].o, `old ${def.name} x${n} at ${at.x} ${at.y} ${at.z} replaced by the new one`);
  return nt;
}
/** the owner id is filled in the first time the owner is seen (old ones only had the name) */
function fillOwnerIds(p) {
  const r = registry();
  let changed = false;
  for (const e of Object.values(r)) if (!e.oid && e.o === p.name) (e.oid = p.id), (changed = true);
  if (changed) saveRegistry(r);
}

// placed old ones: a few per 5 s, only where a player is near (the chunk is loaded) — no lag
system.runInterval(() => {
  const keys = Object.keys(oldReg());
  if (!keys.length) return;
  const players = world.getAllPlayers().map((p) => ({ dim: p.dimension.id, x: p.location.x, z: p.location.z }));
  if (!players.length) return;
  let done = 0;
  for (const key of keys) {
    if (done >= 8) break;
    const at = parseKey(key);
    if (!players.some((p) => p.dim === at.dim && Math.abs(p.x - at.x) < 64 && Math.abs(p.z - at.z) < 64)) continue;
    done++;
    try {
      convertOld(key);
    } catch {}
  }
}, 100);

// old items in inventories: one player every 2 s (36 slots), and when they join
function convertInventory(p) {
  const c = getContainer(p);
  if (!c) return;
  let n = 0;
  for (let i = 0; i < c.size; i++) {
    const it = c.getItem(i);
    const nt = it && newIdOf(it.typeId);
    if (!nt) continue;
    try {
      c.setItem(i, new ItemStack(nt, it.amount));
      n += it.amount;
    } catch {}
  }
  if (n) {
    p.sendMessage(`§a✔ §7Your §e${n}§7 old spawner${n > 1 ? "s were" : " was"} replaced by the new ones (same kind).`);
    log("SPAWNER", p.name, `${n} old spawner items replaced by the new ones`);
  }
}
let turn = 0;
system.runInterval(() => {
  const all = world.getAllPlayers();
  if (!all.length) return;
  const p = all[turn++ % all.length];
  try {
    convertInventory(p);
  } catch {}
}, 40);
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (!player.isValid) return;
    try {
      convertInventory(player);
      fillOwnerIds(player);
    } catch {}
  }, 60);
});

/** every placed one, grouped by who placed it (admin / monitoring) */
export function placedByOwner() {
  const m = new Map();
  for (const [key, e] of Object.entries(registry())) {
    const o = e.o ?? "?";
    if (!m.has(o)) m.set(o, []);
    m.get(o).push([key, e]);
  }
  for (const [key, e] of Object.entries(oldReg())) {
    const o = e.o ?? "?";
    if (!m.has(o)) m.set(o, []);
    m.get(o).push([key, { t: e.t, o, n: 1 + (e.x?.length ?? 0), old: true }]);
  }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
}
