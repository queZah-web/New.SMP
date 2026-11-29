import { ItemStack, system, world } from "@minecraft/server";
import { ChestForm, PAGE_SLOTS } from "./chestui.js";
import { SPAWNERS } from "./spawnerdata.js";
import { addMoney } from "./economy.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, ok, prettyName, getContainer } from "./utils.js";
import { log } from "./logs.js";
import { shopItem } from "./shop.js";
import { CUSTOM_NAMES } from "./utils.js";
for (const s of SPAWNERS) CUSTOM_NAMES[s.id] = s.name;

// ======================================================================
//  SPAWNERS — no mobs are spawned. While a player is within 32 blocks,
//  every 30 seconds a spawner "kills" one mob and stores its loot + XP.
//  * Any player can open it (right click / tap): take items, sell them,
//    or collect the XP (XP first repairs your Mending items).
//  * Silk Touch diamond / netherite pickaxe → you get the spawner back.
//    Anything else → the spawner is destroyed. Stored items always drop.
// ======================================================================
const BY_ID = new Map(SPAWNERS.map((s) => [s.id, s]));
export const isSpawner = (id) => BY_ID.has(id);
export const spawnerDefs = () => SPAWNERS;

const INTERVAL_TICKS = 600; // 30 seconds
const ACTIVE_RANGE = 32;
const MAX_ITEMS = 2304; // 36 stacks
const MAX_XP = 5000;

const keyOf = (dim, l) => `${dim}|${l.x}|${l.y}|${l.z}`;
const parseKey = (k) => {
  const [dim, x, y, z] = k.split("|");
  return { dim, x: +x, y: +y, z: +z };
};

function registry() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:spawners") ?? "{}");
  } catch {
    return {};
  }
}
function saveRegistry(r) {
  world.setDynamicProperty("smp:spawners", JSON.stringify(r));
}
function storage(key) {
  try {
    const s = JSON.parse(world.getDynamicProperty(`smp:sp:${key}`) ?? "{}");
    return { items: s.items ?? {}, xp: s.xp ?? 0 };
  } catch {
    return { items: {}, xp: 0 };
  }
}
function saveStorage(key, s) {
  world.setDynamicProperty(`smp:sp:${key}`, JSON.stringify(s));
}
const total = (s) => Object.values(s.items).reduce((a, b) => a + b, 0);

// ---------------------------------------------------------------- place / break
world.afterEvents.playerPlaceBlock.subscribe(({ block, player }) => {
  if (!isSpawner(block.typeId)) return;
  const r = registry();
  r[keyOf(block.dimension.id, block.location)] = { t: block.typeId, o: player.name };
  saveRegistry(r);
  log("SPAWNER", player.name, `placed ${BY_ID.get(block.typeId).name} at ${block.location.x} ${block.location.y} ${block.location.z}`);
});

function hasSilkPickaxe(item) {
  if (!item || !/^minecraft:(diamond|netherite)_pickaxe$/.test(item.typeId)) return false;
  try {
    return !!item.getComponent("minecraft:enchantable")?.hasEnchantment("silk_touch");
  } catch {
    return false;
  }
}

world.beforeEvents.playerBreakBlock.subscribe((e) => {
  const { block, player } = e;
  if (!isSpawner(block.typeId)) return;
  const type = block.typeId;
  const dim = block.dimension;
  const loc = { ...block.location };
  const silk = hasSilkPickaxe(e.itemStack);
  system.run(() => {
    const key = keyOf(dim.id, loc);
    const st = storage(key);
    const drop = { x: loc.x + 0.5, y: loc.y + 0.5, z: loc.z + 0.5 };
    // stored items always drop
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
    if (st.xp > 0) giveXp(player, st.xp);
    const r = registry();
    delete r[key];
    saveRegistry(r);
    world.setDynamicProperty(`smp:sp:${key}`, undefined);
    const def = BY_ID.get(type);
    if (silk) {
      dim.spawnItem(new ItemStack(type, 1), drop);
      ok(player, `You picked up the §e${def.name}`);
      log("SPAWNER", player.name, `picked up ${def.name} (silk touch) at ${loc.x} ${loc.y} ${loc.z}`);
    } else {
      fail(player, `The §e${def.name}§r broke! Use a §bSilk Touch§r diamond or netherite pickaxe to keep it.`);
      log("SPAWNER", player.name, `destroyed ${def.name} at ${loc.x} ${loc.y} ${loc.z}`);
    }
  });
});

world.beforeEvents.playerInteractWithBlock.subscribe((e) => {
  if (!isSpawner(e.block.typeId)) return;
  e.cancel = true;
  if (!e.isFirstEvent) return;
  const key = keyOf(e.block.dimension.id, e.block.location);
  const type = e.block.typeId;
  const player = e.player;
  system.run(() => openSpawner(player, key, type));
});

// ---------------------------------------------------------------- generation
function roll(loot) {
  const out = [];
  for (const [id, lo, hi, chance] of loot) {
    if (Math.random() >= chance) continue;
    const n = lo + Math.floor(Math.random() * (hi - lo + 1));
    if (n > 0) out.push([id, n]);
  }
  return out;
}

system.runInterval(() => {
  const r = registry();
  const keys = Object.keys(r);
  if (!keys.length) return;
  const players = world.getAllPlayers().map((p) => ({ dim: p.dimension.id, ...p.location }));
  if (!players.length) return;
  for (const key of keys) {
    const def = BY_ID.get(r[key].t);
    if (!def) continue;
    const at = parseKey(key);
    const near = players.some((p) => p.dim === at.dim && Math.abs(p.x - at.x) <= ACTIVE_RANGE && Math.abs(p.z - at.z) <= ACTIVE_RANGE && Math.abs(p.y - at.y) <= ACTIVE_RANGE);
    if (!near) continue;
    const st = storage(key);
    let room = MAX_ITEMS - total(st);
    for (const [id, n] of roll(def.loot)) {
      const add = Math.min(n, room);
      if (add <= 0) break;
      st.items[id] = (st.items[id] ?? 0) + add;
      room -= add;
    }
    st.xp = Math.min(MAX_XP, st.xp + def.xp);
    saveStorage(key, st);
  }
}, INTERVAL_TICKS);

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

function openSpawner(player, key, type) {
  const def = BY_ID.get(type);
  if (!def) return;
  const st = storage(key);
  const reopen = (p) => openSpawner(p, key, type);
  const f = new ChestForm(`§8§l${def.name}`);

  // stored items, one stack per slot
  const stacks = [];
  for (const [id, n] of Object.entries(st.items)) {
    let max = 64;
    try {
      max = new ItemStack(id, 1).maxAmount;
    } catch {}
    for (let left = n; left > 0; left -= max) stacks.push([id, Math.min(max, left)]);
  }
  stacks.slice(0, 45).forEach(([id, n], i) => {
    const price = sellPriceOf(id);
    f.set(PAGE_SLOTS[i], {
      icon: getIcon(id) ?? UNKNOWN_ICON,
      amount: n,
      name: prettyName(id),
      lore: [price > 0 ? `Sell: ${fmt(price)} §7each` : "§8Cannot be sold", "", "§eClick to take"],
      onClick: (p) => {
        takeItems(p, key, id, n);
        reopen(p);
      },
    });
  });
  if (!stacks.length) f.set(22, { icon: getIcon("minecraft:hopper"), name: "§7Empty", lore: ["Loot is collected every 30s", "while a player is near"] });

  const value = Object.entries(st.items).reduce((s, [id, n]) => s + n * sellPriceOf(id), 0);
  f.set(45, {
    icon: def.icon,
    name: `§e§l${def.name}`,
    lore: [
      `Stored: §f${total(st)}/${MAX_ITEMS}`,
      `XP: §f${st.xp}/${MAX_XP}`,
      "",
      "§7Makes loot every 30 seconds",
      `§7while a player is within ${ACTIVE_RANGE} blocks.`,
      "§7Pick up with a §bSilk Touch",
      "§7diamond/netherite pickaxe.",
    ],
  });
  f.set(47, {
    icon: "textures/items/experience_bottle",
    name: "§a§lCollect XP",
    lore: [`${st.xp} XP stored`, "§7Repairs your §dMending§7 items first", "", st.xp > 0 ? "§eClick to collect" : "§cNo XP yet"],
    onClick: (p) => {
      const s = storage(key);
      if (s.xp <= 0) fail(p, "No XP stored yet.");
      else {
        const r = giveXp(p, s.xp);
        s.xp = 0;
        saveStorage(key, s);
        ok(p, `Collected §a${r.used + r.gained} XP` + (r.repaired ? ` §7(${r.used} XP repaired ${r.repaired} Mending item${r.repaired > 1 ? "s" : ""})` : ""));
      }
      reopen(p);
    },
  });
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
        ok(p, `Sold §e${count}§r spawner items for ${fmt(earned)}`);
        log("SELL", p.name, `sold ${count} items from a ${def.name} for $${earned}`);
      } else fail(p, "Nothing to sell.");
      reopen(p);
    },
  });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.bottomBar().show(player);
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
    if (rest) break; // inventory full
  }
  if (given <= 0) {
    if (!quiet) fail(player, "Your inventory is full.");
    return;
  }
  s.items[id] = have - given;
  if (s.items[id] <= 0) delete s.items[id];
  saveStorage(key, s);
}
