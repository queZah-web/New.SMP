import { discounted, was } from "./playerranks.js";
import { ItemStack, system, world } from "@minecraft/server";
import { ChestForm, PAGE_SLOTS } from "./chestui.js";
import { SPAWNERS } from "./spawnerdata.js";
import { FARMS } from "./farmdata.js";
import { addMoney, getMoney, takeMoney } from "./economy.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, fmtSell, ok, prettyName, getContainer, CUSTOM_NAMES } from "./utils.js";
import { log } from "./logs.js";
import { shopItem } from "./shop.js";
import { getSettings } from "./settings.js";
import { sellXp } from "./auction.js";

// ======================================================================
//  GENERATORS = SPAWNERS + ONE-BLOCK FARMS
//  No mobs. While a player is near, every cycle each generator rolls its
//  loot table (level = number of rolls) and stores items + XP inside.
//  * Anyone can open it: take, sell, collect XP (repairs Mending first).
//  * Upgrades (level 1..max): more rolls per cycle and more storage.
//  * Farms with fuel (sugar cane farm): bone meal / bones / bone blocks
//    double the output while fuel lasts.
//  * Breaking it with anything (no Silk Touch needed) gives it back.
//  * Each one has a hologram switch in its menu (on/off).
//  * Admins can change every value in /opr → Edit → Spawners & Farms.
// ======================================================================
const BASE_DEFS = [
  ...SPAWNERS.map((s) => ({ ...s, kind: "spawner" })),
  ...FARMS.map((f) => ({ ...f, kind: "farm" })),
];
for (const d of BASE_DEFS) CUSTOM_NAMES[d.id] = d.name;

// ---------------------------------------------------------------- admin edits
export function getGenEdits() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:genedits") ?? "{}");
  } catch {
    return {};
  }
}
export function saveGenEdits(e) {
  world.setDynamicProperty("smp:genedits", JSON.stringify(e));
  defsCache = undefined;
}
let defsCache;
/** generator definitions with admin edits applied */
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
      enabled: o.enabled ?? true,
      boost: o.boost ?? d.boost,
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
    interval: s.genInterval ?? 30, range: s.genRange ?? 32, stacks: s.genStacks ?? 36,
    maxLevel: s.genMaxLevel ?? 5, upgradePct: s.genUpgradePct ?? 50, maxXp: 5000, maxFuel: 2000,
  };
};
const capacity = (level) => (cfg().stacks + 9 * (level - 1)) * 64;
export const upgradeCost = (def, level) => Math.round((def.price * cfg().upgradePct * level) / 100);

// ---------------------------------------------------------------- storage
const keyOf = (dim, l) => `${dim}|${l.x}|${l.y}|${l.z}`;
export const parseKey = (k) => {
  const [dim, x, y, z] = k.split("|");
  return { dim, x: +x, y: +y, z: +z };
};
export function registry() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:spawners") ?? "{}");
  } catch {
    return {};
  }
}
export function saveRegistry(r) {
  world.setDynamicProperty("smp:spawners", JSON.stringify(r));
}
function storage(key) {
  try {
    const s = JSON.parse(world.getDynamicProperty(`smp:sp:${key}`) ?? "{}");
    return { items: s.items ?? {}, xp: s.xp ?? 0, fuel: s.fuel ?? 0 };
  } catch {
    return { items: {}, xp: 0, fuel: 0 };
  }
}
function saveStorage(key, s) {
  world.setDynamicProperty(`smp:sp:${key}`, JSON.stringify(s));
}
const total = (s) => Object.values(s.items).reduce((a, b) => a + b, 0);
const levelOf = (key) => registry()[key]?.l ?? 1;

// ---------------------------------------------------------------- stacking (v3.7)
// Hold a spawner / farm of the SAME kind and click a placed one: it goes inside
// (sneak = the whole stack in your hand). Every spawner inside keeps its own
// level: entry.l = the first one, entry.x = [levels of the others].
// Speed = all their levels together, storage = all their storages together.
export const units = (e) => [e?.l ?? 1, ...(e?.x ?? [])];
const speedOf = (e) => units(e).reduce((a, b) => a + b, 0);
const capOf = (e) => units(e).reduce((a, l) => a + capacity(l), 0);
const stackMax = () => getSettings().genStackMax ?? 64;
function addToStack(player, key, type, all) {
  const r = registry();
  const e = r[key];
  if (!e || e.t !== type) return false;
  const c = getContainer(player);
  const slot = player.selectedSlotIndex;
  const it = c?.getItem(slot);
  if (!it || it.typeId !== type) return false;
  const room = stackMax() - units(e).length;
  const def = defOf(type);
  if (room <= 0) return fail(player, `This ${def.name} is full (${stackMax()} inside).`), true;
  const n = Math.min(room, all ? it.amount : 1);
  if (n >= it.amount) c.setItem(slot, undefined);
  else {
    it.amount -= n;
    c.setItem(slot, it);
  }
  e.x = [...(e.x ?? []), ...Array(n).fill(1)];
  saveRegistry(r);
  ok(player, `Added §e${n}× ${def.name}§r — now §e${units(e).length}§r inside (speed §ax${speedOf(e)}§r)`);
  try {
    player.playSound("random.anvil_use", { pitch: 1.4, volume: 0.6 });
  } catch {}
  const at = parseKey(key);
  log("SPAWNER", player.name, `stacked ${n} ${def.name} at ${at.x} ${at.y} ${at.z} (${units(e).length} inside)`);
  return true;
}

// ---------------------------------------------------------------- place / break
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (!isGenerator(block.typeId)) return;
  const r = registry();
  r[keyOf(block.dimension.id, block.location)] = { t: block.typeId, o: player.name, l: 1 };
  saveRegistry(r);
  log("SPAWNER", player.name, `placed ${defOf(block.typeId).name} at ${block.location.x} ${block.location.y} ${block.location.z}`);
});

function hasSilkPickaxe(item) {
  if (!item || !/^minecraft:(diamond|netherite)_pickaxe$/.test(item.typeId)) return false;
  try {
    return !!item.getComponent("minecraft:enchantable")?.hasEnchantment("silk_touch");
  } catch {
    return false;
  }
}

/** remove a generator: drops its items (and the block item if keep=true) */
export function removeGenerator(key, { player, keep = false, setAir = false } = {}) {
  const at = parseKey(key);
  const r = registry();
  const type = r[key]?.t;
  const dim = world.getDimension(at.dim);
  const st = storage(key);
  const drop = { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 };
  try {
    for (const [id, n] of Object.entries(st.items)) {
      let left = n;
      while (left > 0) {
        const it = new ItemStack(id, 1);
        const c = Math.min(left, it.maxAmount);
        it.amount = c;
        dim.spawnItem(it, drop);
        left -= c;
      }
    }
    if (keep && type) {
      // every spawner of the stack comes back
      let n = units(r[key]).length;
      while (n > 0) {
        const it = new ItemStack(type, 1);
        const k = Math.min(n, it.maxAmount);
        it.amount = k;
        dim.spawnItem(it, drop);
        n -= k;
      }
    }
    if (setAir) dim.getBlock(at)?.setType("minecraft:air");
  } catch {} // area not loaded
  if (st.xp > 0 && player) giveXp(player, st.xp);
  delete r[key];
  saveRegistry(r);
  world.setDynamicProperty(`smp:sp:${key}`, undefined);
  return type;
}

world.beforeEvents.playerBreakBlock.subscribe((e) => {
  const { block, player } = e;
  if (!isGenerator(block.typeId)) return;
  const key = keyOf(block.dimension.id, block.location);
  const silk = true; // no Silk Touch needed any more: it always comes back
  const { x, y, z } = block.location;
  const dim = block.dimension;
  const placedType = block.typeId;
  system.run(() => {
    // if something cancelled the break (border, protection...), the block is still there: do nothing (no dupe)
    try {
      if (dim.getBlock({ x, y, z })?.typeId === placedType) return;
    } catch {}
    const inside = units(registry()[key]).length;
    const type = removeGenerator(key, { player, keep: silk });
    const def = defOf(type ?? "") ?? { name: "Generator" };
    if (silk) {
      ok(player, `You picked up the §e${def.name}${inside > 1 ? ` ×${inside}` : ""}`);
      log("SPAWNER", player.name, `picked up ${def.name} at ${x} ${y} ${z}`);
    } else {
      fail(player, `The §e${def.name}${inside > 1 ? ` (×${inside})` : ""}§r broke! Use a §bSilk Touch§r diamond or netherite pickaxe to keep it.`);
      log("SPAWNER", player.name, `destroyed ${def.name} at ${x} ${y} ${z}`);
    }
  });
});

world.beforeEvents.playerInteractWithBlock.subscribe((e) => {
  if (!isGenerator(e.block.typeId)) return;
  e.cancel = true;
  if (!e.isFirstEvent) return;
  const key = keyOf(e.block.dimension.id, e.block.location);
  const type = e.block.typeId;
  const player = e.player;
  const stacking = e.itemStack?.typeId === type;
  const all = player.isSneaking;
  system.run(() => {
    // generators placed before this version: register them now
    const r = registry();
    if (!r[key]) {
      r[key] = { t: type, o: player.name, l: 1 };
      saveRegistry(r);
    }
    if (stacking && addToStack(player, key, type, all)) return;
    openGenerator(player, key);
  });
});

// ---------------------------------------------------------------- production
function roll(loot) {
  const out = [];
  for (const [id, lo, hi, chance] of loot) {
    if (Math.random() >= chance) continue;
    const n = lo + Math.floor(Math.random() * (hi - lo + 1));
    if (n > 0) out.push([id, n]);
  }
  return out;
}

let ticks = 0;
system.runInterval(() => {
  const c = cfg();
  ticks += 20;
  if (ticks < c.interval * 20) return;
  ticks = 0;
  const r = registry();
  const keys = Object.keys(r);
  if (!keys.length) return;
  const players = world.getAllPlayers().map((p) => ({ dim: p.dimension.id, ...p.location }));
  if (!players.length) return;
  for (const key of keys) {
    const def = defOf(r[key].t);
    if (!def || !def.enabled) continue;
    const at = parseKey(key);
    const near = players.some((p) => p.dim === at.dim && Math.abs(p.x - at.x) <= c.range && Math.abs(p.z - at.z) <= c.range && Math.abs(p.y - at.y) <= c.range);
    if (!near) continue;
    const level = speedOf(r[key]); // all the spawners inside together
    const st = storage(key);
    let rolls = level;
    if (def.fuel && st.fuel > 0) {
      // every roll uses 1 fuel; each fuelled roll counts as `boost` rolls
      const use = Math.min(st.fuel, level);
      st.fuel -= use;
      const extra = use * (effectiveBoost(def) - 1);
      rolls += Math.floor(extra) + (Math.random() < extra % 1 ? 1 : 0);
    }
    let room = capOf(r[key]) - total(st);
    for (let i = 0; i < rolls && room > 0; i++) {
      for (const [id, n] of roll(def.loot)) {
        const add = Math.min(n, room);
        if (add <= 0) break;
        st.items[id] = (st.items[id] ?? 0) + add;
        room -= add;
      }
    }
    st.xp = Math.min(c.maxXp * units(r[key]).length, st.xp + def.xp * rolls);
    saveStorage(key, st);
  }
}, 20);

// ---------------------------------------------------------------- anti-exploit: fuel can never pay for itself
/** money one loot roll is worth when sold to the shop */
function rollValue(def) {
  return def.loot.reduce((s, [id, lo, hi, ch]) => s + ((lo + hi) / 2) * ch * (shopItem(id)?.sell ?? 0), 0);
}
/** cheapest shop price of one fuel unit (bone meal = 1 unit, bone = 2, bone block = 6) */
function cheapestFuelUnit(def) {
  let best = Infinity;
  for (const [id, units] of Object.entries(def.fuel ?? {})) {
    const b = shopItem(id)?.buy;
    if (b) best = Math.min(best, b / units);
  }
  return best;
}
/**
 * The boost the admin set, but capped so that the extra loot from 1 fuel is
 * always worth less than buying that fuel in the shop (no buy-fuel-for-profit loop).
 */
export function effectiveBoost(def) {
  const want = def.boost ?? 1.5;
  const v = rollValue(def), cost = cheapestFuelUnit(def);
  if (!(v > 0) || !isFinite(cost)) return want;
  const maxExtra = (cost * 0.9) / v; // extra rolls one fuel unit may give
  return Math.max(1, Math.min(want, 1 + maxExtra));
}
const boostText = (def) => `x${Math.round(effectiveBoost(def) * 100) / 100}`;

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
const STARS = (l, max) => "§e" + "★".repeat(l) + "§8" + "★".repeat(Math.max(0, max - l));

export function openGenerator(player, key) {
  const r = registry();
  const entry = r[key];
  const def = entry && defOf(entry.t);
  if (!def) return fail(player, "This generator no longer exists.");
  const c = cfg();
  const level = entry.l ?? 1;
  const st = storage(key);
  const reopen = (p) => openGenerator(p, key);
  const f = new ChestForm(`§8§l${def.name} §r§8(Lv ${level})`);

  const stacks = [];
  for (const [id, n] of Object.entries(st.items)) {
    let max = 64;
    try {
      max = new ItemStack(id, 1).maxAmount;
    } catch {}
    for (let left = n; left > 0; left -= max) stacks.push([id, Math.min(max, left)]);
  }
  stacks.slice(0, def.fuel && def.xp > 0 ? 44 : 45).forEach(([id, n], i) => {
    const price = sellPriceOf(id);
    f.set(PAGE_SLOTS[i], {
      icon: getIcon(id) ?? UNKNOWN_ICON,
      amount: n,
      name: prettyName(id),
      lore: [price > 0 ? `§c§lSell §r${fmtSell(price)} §7each` : "§8Cannot be sold", "", "§eClick to take"],
      onClick: (p) => {
        takeItems(p, key, id, n);
        reopen(p);
      },
    });
  });
  if (!stacks.length) {
    f.set(22, { icon: getIcon("minecraft:hopper"), name: "§7Empty", lore: [`Makes loot every ${c.interval}s`, `while a player is within ${c.range} blocks`] });
  }

  const value = Object.entries(st.items).reduce((s, [id, n]) => s + n * sellPriceOf(id), 0);
  f.set(45, {
    icon: def.icon,
    name: `§e§l${def.name}`,
    lore: [
      `Level: ${STARS(level, c.maxLevel)}`,
      units(entry).length > 1 ? `Inside: §f${units(entry).length} ${def.kind === "farm" ? "farms" : "spawners"}` : "",
      `Speed: §f${speedOf(entry)}x${def.fuel && st.fuel > 0 ? ` §a(+boost ${boostText(def)})` : ""}`,
      `Stored: §f${total(st)}/${capOf(entry)}`,
      def.xp > 0 ? `XP: §f${st.xp}/${c.maxXp * units(entry).length}` : "",
      `Owner: §f${entry.o ?? "?"}`,
      "",
      `§7Works every ${c.interval}s while a player`,
      `§7is within ${c.range} blocks.`,
      def.enabled ? "" : "§c(Turned off by an admin)",
    ].filter((l) => l !== ""),
  });
  if (level < c.maxLevel) {
    const cost = discounted(player, upgradeCost(def, level));
    f.set(46, {
      icon: getIcon("minecraft:experience_bottle") ?? "textures/items/experience_bottle",
      name: `§d§lUpgrade to Lv ${level + 1}`,
      lore: [`Cost: ${was(upgradeCost(def, level), cost)}`, `Speed §f${level}x §7→ §a${level + 1}x`, `Storage §f${capacity(level)} §7→ §a${capacity(level + 1)}`, "",
        getMoney(player) >= cost ? "§eClick to upgrade" : "§cNot enough money"],
      onClick: (p) => {
        const rr = registry();
        const lv = rr[key]?.l ?? 1;
        const cc = discounted(p, upgradeCost(def, lv));
        if (lv >= cfg().maxLevel) fail(p, "Already max level.");
        else if (!takeMoney(p, cc)) fail(p, `You need ${fmt(cc)}`);
        else {
          rr[key].l = lv + 1;
          saveRegistry(rr);
          ok(p, `§e${def.name}§r upgraded to §dLevel ${lv + 1}`);
          log("BUY", p.name, `upgraded ${def.name} to level ${lv + 1} for $${cc}`);
        }
        reopen(p);
      },
    });
  } else {
    f.set(46, { icon: "textures/items/nether_star", name: "§d§lMax Level", lore: [STARS(level, c.maxLevel)] });
  }
  if (def.xp > 0) {
    f.set(47, {
      icon: "textures/smp/xp_orb",
      name: "§a§lCollect XP",
      lore: [`${st.xp} XP stored`, "§7Repairs your §dMending§7 items first", "", st.xp > 0 ? "§eClick to collect" : "§cNo XP yet"],
      onClick: (p) => {
        const s = storage(key);
        if (s.xp <= 0) fail(p, "No XP stored yet.");
        else {
          const res = giveXp(p, s.xp);
          s.xp = 0;
          saveStorage(key, s);
          ok(p, `Collected §a${res.used + res.gained} XP` + (res.repaired ? ` §7(${res.used} XP repaired ${res.repaired} Mending item${res.repaired > 1 ? "s" : ""})` : ""));
        }
        reopen(p);
      },
    });
  }
  if (def.xp > 0) {
    f.set(50, {
      icon: getIcon("minecraft:emerald") ?? "textures/items/emerald",
      name: "§6§lSell XP on the AH",
      lore: [`${st.xp} XP stored`, "§7List it on the auction house", "§7for other players (and buyers)", "", st.xp > 0 ? "§eClick to sell" : "§cNo XP yet"],
      onClick: (p) =>
        sellXp(p, storage(key).xp, (amount) => {
          const s = storage(key);
          if (s.xp < amount) return false;
          s.xp -= amount;
          saveStorage(key, s);
          return true;
        }, reopen),
    });
  }
  if (def.fuel) {
    const names = Object.keys(def.fuel).map((id) => prettyName(id)).join(", ");
    f.set(48, {
      icon: getIcon("minecraft:bone_meal") ?? "textures/items/dye_powder_white",
      name: "§f§lAdd Bone Meal",
      lore: [`Fuel: §f${st.fuel}/${c.maxFuel}`, `§7With fuel it makes §a${boostText(def)}`, `§7(uses 1 fuel per level each cycle)`, `§7Uses: ${names}`,
        ...Object.entries(def.fuel).map(([id, v]) => `§8 ${prettyName(id)} = ${v} fuel`), "", "§eClick to add from your inventory"],
      onClick: (p) => {
        addFuel(p, key, def);
        reopen(p);
      },
    });
  }
  f.set(49, {
    icon: getIcon("minecraft:chest"),
    name: "§b§lTake All",
    lore: ["Move everything to", "your inventory", "", "§eClick to take"],
    onClick: (p) => {
      for (const [id, n] of Object.entries(storage(key).items)) takeItems(p, key, id, n, true);
      reopen(p);
    },
  });
  f.set(51, {
    icon: getIcon("minecraft:gold_ingot"),
    name: "§6§lSell All",
    lore: [`Worth ${fmt(value)}`, "§7Items that can't be sold stay", "", value > 0 ? "§eClick to sell" : "§cNothing to sell"],
    onClick: (p) => {
      const s = storage(key);
      let earned = 0, count = 0;
      for (const [id, n] of Object.entries(s.items)) {
        const price = sellPriceOf(id);
        if (price <= 0) continue;
        earned += price * n;
        count += n;
        delete s.items[id];
      }
      saveStorage(key, s);
      if (earned > 0) {
        addMoney(p, earned);
        ok(p, `Sold §e${count}§r items for ${fmt(earned)}`);
        log("SELL", p.name, `sold ${count} items from a ${def.name} for $${earned}`);
      } else fail(p, "Nothing to sell.");
      reopen(p);
    },
  });
  f.set(52, {
    icon: def.icon,
    amount: Math.min(64, units(entry).length),
    green: units(entry).length > 1,
    name: `§b§l${def.kind === "farm" ? "Farms" : "Spawners"} Inside: §f${units(entry).length}`,
    lore: [...units(entry).slice(0, 6).map((l, i) => `§7#${i + 1} ${STARS(l, c.maxLevel)} §7${l === 1 ? "normal" : "speed x" + l}`), units(entry).length > 6 ? `§7... +${units(entry).length - 6} more` : "",
      "", "§7Add more: hold the same kind", "§7and click this one (sneak =", "§7the whole stack in your hand)", "", "§eClick to see / upgrade them"].filter((l) => l !== ""),
    onClick: (p) => openStack(p, key),
  });
  const holoOn = entry.h !== 0;
  f.set(!def.fuel ? 48 : !(def.xp > 0) ? 47 : 44, {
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
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  // click bone meal in your inventory to add it as fuel
  if (def.fuel) {
    f.inventory(
      (it) => (def.fuel[it.typeId] ? { lore: [`§a+${def.fuel[it.typeId] * it.amount} fuel`, "§eClick to add"] } : undefined),
      (p, slot, it) => {
        if (def.fuel[it.typeId]) addFuel(p, key, def, slot);
        reopen(p);
      }
    );
  }
  f.bottomBar().show(player);
}

/** the spawners inside one block: each with its level; click = upgrade it */
export function openStack(player, key) {
  const e = registry()[key];
  const def = e && defOf(e.t);
  if (!def) return fail(player, "This generator no longer exists.");
  const c = cfg();
  const list = units(e);
  const re = (p) => openStack(p, key);
  const word = def.kind === "farm" ? "Farm" : "Spawner";
  const f = new ChestForm(`§8§l${def.name} §r§8×${list.length}`);
  list.slice(0, 45).forEach((lv, i) => {
    const max = lv >= c.maxLevel;
    const cost = discounted(player, upgradeCost(def, lv));
    f.set(PAGE_SLOTS[i], {
      icon: def.icon,
      amount: lv,
      green: lv > 1,
      name: `§e§l${word} #${i + 1} ${lv > 1 ? "§a(upgraded)" : "§7(normal)"}`,
      lore: [`Level: ${STARS(lv, c.maxLevel)} §7(${lv}/${c.maxLevel})`, `Speed: §fx${lv}`, `Storage: §f${capacity(lv)}`, "",
        max ? "§dMax level" : `§7Upgrade: ${was(upgradeCost(def, lv), cost)}`, max ? "" : "§eClick to upgrade"].filter((l) => l !== ""),
      onClick: (p) => {
        if (max) return re(p);
        const rr = registry();
        const en = rr[key];
        if (!en) return;
        const u = units(en);
        const cur = u[i] ?? 1;
        const cc = discounted(p, upgradeCost(def, cur));
        if (cur >= cfg().maxLevel) fail(p, "Already max level.");
        else if (!takeMoney(p, cc)) fail(p, `You need ${fmt(cc)}`);
        else {
          if (i === 0) en.l = cur + 1;
          else en.x[i - 1] = cur + 1;
          saveRegistry(rr);
          ok(p, `${word} §e#${i + 1}§r upgraded to §dLevel ${cur + 1}`);
          log("BUY", p.name, `upgraded ${def.name} #${i + 1} to level ${cur + 1} for $${cc}`);
        }
        re(p);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openGenerator(p, key) });
  f.set(47, {
    icon: getIcon("minecraft:hopper") ?? UNKNOWN_ICON,
    name: `§f§l${word}s: §e${list.length}§7/${stackMax()}`,
    lore: [`§a${list.filter((l) => l > 1).length}§7 upgraded, §f${list.filter((l) => l === 1).length}§7 normal`, `§7Speed all together: §ax${speedOf(e)}`, "",
      "§7Add more: hold the same kind", "§7and click the block", "§7(sneak = the whole stack)"],
  });
  if (list.length > 1) {
    f.set(51, {
      icon: getIcon("minecraft:shears") ?? UNKNOWN_ICON,
      name: `§c§lTake One ${word} Out`,
      lore: ["§7The last one (it comes back", "§7as a normal item: its level", "§7stays here only if it's the", "§7normal one)", "", "§eClick to take"],
      onClick: (p) => {
        const rr = registry();
        const en = rr[key];
        if (!en || !(en.x ?? []).length) return re(p);
        const inv = getContainer(p);
        const it = new ItemStack(en.t, 1);
        if (inv?.addItem(it)) return fail(p, "Your inventory is full."), re(p);
        // take a normal one if there is one (the upgrades stay)
        const idx = en.x.lastIndexOf(1);
        en.x.splice(idx >= 0 ? idx : en.x.length - 1, 1);
        saveRegistry(rr);
        ok(p, `Took one §e${def.name}§r out (${units(en).length} inside).`);
        const at = parseKey(key);
        log("SPAWNER", p.name, `took 1 ${def.name} out at ${at.x} ${at.y} ${at.z}`);
        re(p);
      },
    });
  }
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

function addFuel(player, key, def, onlySlot) {
  const c = getContainer(player);
  const s = storage(key);
  const max = cfg().maxFuel;
  let added = 0;
  for (let i = 0; c && i < c.size; i++) {
    if (onlySlot !== undefined && i !== onlySlot) continue;
    const it = c.getItem(i);
    const v = it && def.fuel[it.typeId];
    if (!v) continue;
    const canTake = Math.min(it.amount, Math.floor((max - s.fuel) / v));
    if (canTake <= 0) break;
    s.fuel += canTake * v;
    added += canTake * v;
    if (canTake >= it.amount) c.setItem(i, undefined);
    else {
      it.amount -= canTake;
      c.setItem(i, it);
    }
  }
  saveStorage(key, s);
  if (added > 0) ok(player, `Added §a${added}§r fuel (${s.fuel}/${max})`);
  else fail(player, s.fuel >= max ? "Fuel is full." : "You have no bone meal, bones or bone blocks.");
}

function takeItems(player, key, id, n, quiet = false) {
  const s = storage(key);
  const have = s.items[id] ?? 0;
  n = Math.min(n, have);
  if (n <= 0) return;
  const c = getContainer(player);
  let given = 0;
  while (given < n) {
    const it = new ItemStack(id, 1);
    const amount = Math.min(n - given, it.maxAmount);
    it.amount = amount;
    const rest = c?.addItem(it);
    given += amount - (rest?.amount ?? 0);
    if (rest) break;
  }
  if (given <= 0) {
    if (!quiet) fail(player, "Your inventory is full.");
    return;
  }
  s.items[id] = have - given;
  if (s.items[id] <= 0) delete s.items[id];
  saveStorage(key, s);
}

/** text for the floating hologram above a spawner / farm */
export function hologramText(key) {
  const e = registry()[key];
  const def = e && defOf(e.t);
  if (!def || e.h === 0) return undefined; // hologram turned off for this one
  const c = cfg();
  const level = e.l ?? 1;
  const st = storage(key);
  const lines = [
    `§e§l${def.name}`,
    `§7Level ${STARS(level, c.maxLevel)} §7(${level}/${c.maxLevel})`,
    `§fStored: §a${total(st)}§7/${capOf(e)}`,
  ];
  if (units(e).length > 1) lines.splice(1, 0, `§b×${units(e).length} inside`);
  if (def.xp > 0) lines.push(`§fXP: §a${st.xp}§7/${c.maxXp}`);
  if (def.fuel) lines.push(`§fFuel: ${st.fuel > 0 ? `§a${st.fuel} §7(${boostText(def)})` : "§cempty"}`);
  lines.push(def.enabled ? `§7Every ${c.interval}s · Speed §fx${speedOf(e)}` : "§cTurned off by an admin");
  lines.push(`§8Owner: ${e.o ?? "?"}`);
  return lines.join("\n");
}

/** for the admin panel */
export function setGeneratorLevel(key, level) {
  const r = registry();
  if (!r[key]) return;
  r[key].l = Math.max(1, Math.min(cfg().maxLevel, level));
  saveRegistry(r);
}
export const generatorConfig = cfg;
