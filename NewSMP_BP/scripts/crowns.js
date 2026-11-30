import { ItemStack, ItemLockMode, system, world } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { CROWN_ITEMS } from "./crowndata.js";
import { topBalances } from "./economy.js";
import { allStats } from "./dashboard.js";
import { ICON, fail, ok, getContainer } from "./utils.js";
import { log } from "./logs.js";
import { getSettings, saveSettings } from "./settings.js";
import { isOwner, isStaff, ownerInfo, ownerCrownGiven } from "./ranks.js";
import { isJoined } from "./events.js";

// ======================================================================
//  CROWNS — worn in the OFF-HAND (shown on top of the head, above the
//  helmet) or in the helmet slot.
//  Title crowns move by themselves to the #1 player:
//    War = most kills, Wealth = richest, Death = most deaths.
//  Admin crowns (Owner / Admin / Mod) can only be kept by admins.
//  Each crown: effects + sell bonus % + buy discount % (admin edits all).
//  Only the rightful holder can keep a title crown: copies are removed.
// ======================================================================
export const EFFECTS = [
  ["strength", "Strength"], ["speed", "Speed"], ["haste", "Haste"], ["regeneration", "Regeneration"],
  ["resistance", "Resistance"], ["fire_resistance", "Fire Resistance"], ["jump_boost", "Jump Boost"],
  ["night_vision", "Night Vision"], ["absorption", "Absorption"], ["health_boost", "Health Boost"],
  ["water_breathing", "Water Breathing"], ["saturation", "Saturation"], ["slow_falling", "Slow Falling"],
  ["conduit_power", "Conduit Power"], ["village_hero", "Hero of the Village"], ["invisibility", "Invisibility"],
];
export const CROWN_DEFAULTS = {
  war: { title: "kills", on: true, effects: [], sell: 0, buy: 0 },
  wealth: { title: "money", on: true, effects: [], sell: 0, buy: 0 },
  death: { title: "deaths", on: true, effects: [], sell: 0, buy: 0 },
  owner: { title: "owner", on: true, effects: [], sell: 0, buy: 0 },
  admin: { title: "admin", on: true, effects: [], sell: 0, buy: 0 },
  mod: { title: "admin", on: true, effects: [], sell: 0, buy: 0 },
};
export const TITLE_TEXT = { kills: "Most kills", money: "Richest player", deaths: "Most deaths", admin: "Admins only", owner: "Server owner only" };
const ADMIN_TAG = "smp_admin";

// one time: crowns have no effects unless the admin adds them in /opr
system.runTimeout(() => {
  try {
    const st = getSettings();
    if (st.crownFxCleared) return;
    const crowns = { ...(st.crowns ?? {}) };
    for (const k of Object.keys(crowns)) crowns[k] = { ...crowns[k], effects: [] };
    saveSettings({ ...st, crowns, crownFxCleared: true });
  } catch {}
}, 40);

export function crownCfg(key) {
  const e = (getSettings().crowns ?? {})[key] ?? {};
  return { ...CROWN_DEFAULTS[key], ...e, ...CROWN_ITEMS[key], key };
}
export const crownKeys = () => Object.keys(CROWN_ITEMS);
export function saveCrown(key, change) {
  const s = getSettings();
  saveSettings({ ...s, crowns: { ...(s.crowns ?? {}), [key]: { ...((s.crowns ?? {})[key] ?? {}), ...change } } });
}
const keyOfItem = (id) => crownKeys().find((k) => CROWN_ITEMS[k].id === id);

// ---------------------------------------------------------------- holders
export function holders() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:crownholders") ?? "{}");
  } catch {
    return {};
  }
}
const saveHolders = (h) => world.setDynamicProperty("smp:crownholders", JSON.stringify(h));

function leaderFor(title) {
  if (title === "money") {
    const t = topBalances(1)[0];
    return t && t.money > 0 ? { name: t.name, value: t.money } : null;
  }
  const field = title === "kills" ? "k" : "d";
  let best = null;
  for (const r of Object.values(allStats())) if ((r[field] ?? 0) > 0 && (!best || r[field] > best.value)) best = { name: r.n, value: r[field] };
  return best;
}

/** recompute who should hold each title crown (keeps the current holder on a tie) */
export function updateHolders() {
  const h = holders();
  let changed = false;
  for (const key of crownKeys()) {
    const c = crownCfg(key);
    if (c.title === "admin" || c.title === "owner") continue;
    if (!c.on) {
      if (h[key]) { delete h[key]; changed = true; }
      continue;
    }
    const lead = leaderFor(c.title);
    const cur = h[key];
    if (cur?.locked) continue; // an admin gave it to someone on purpose
    if (!lead) continue;
    if (cur && cur.name !== lead.name) {
      const curVal = c.title === "money" ? (topBalances(200).find((t) => t.name === cur.name)?.money ?? null) : allStatsByName(cur.name, c.title);
      if (curVal !== null && curVal >= lead.value) continue; // tie: holder keeps it
    }
    if (!cur || cur.name !== lead.name) {
      h[key] = { name: lead.name, since: Date.now(), given: false };
      changed = true;
      world.sendMessage(`§6§l👑 ${lead.name}§r§6 is now the holder of the ${c.name}§r§6! §7(${TITLE_TEXT[c.title]})`);
      log("ADMIN", lead.name, `became holder of ${key} crown`);
    }
  }
  if (changed) saveHolders(h);
  return h;
}
function allStatsByName(name, title) {
  const field = title === "kills" ? "k" : "d";
  const r = Object.values(allStats()).find((x) => x.n === name);
  return r ? r[field] ?? 0 : 0;
}

// ---------------------------------------------------------------- items in players' hands
function crownSlots(player) {
  // [{ get, set, item }] for inventory, off-hand and helmet
  const out = [];
  const c = getContainer(player);
  for (let i = 0; c && i < c.size; i++) {
    const it = c.getItem(i);
    if (it && keyOfItem(it.typeId)) out.push({ item: it, clear: () => c.setItem(i, undefined), put: (x) => c.setItem(i, x) });
  }
  const eq = player.getComponent("minecraft:equippable");
  for (const slot of ["Offhand", "Head"]) {
    const it = eq?.getEquipment(slot);
    if (it && keyOfItem(it.typeId)) out.push({ item: it, clear: () => eq.setEquipment(slot, undefined), put: (x) => eq.setEquipment(slot, x), worn: true });
  }
  return out;
}
function mayHold(player, key, h) {
  const c = crownCfg(key);
  if (c.title === "owner") return isOwner(player);
  if (c.title === "admin") return isStaff(player);
  return h[key]?.name === player.name;
}
/** a crown never drops when you die and can't leave your inventory (no dropping, no chests) */
function lockCrown(it) {
  try {
    it.keepOnDeath = true;
  } catch {}
  try {
    it.lockMode = ItemLockMode.inventory;
  } catch {}
  return it;
}
const isLocked = (it) => {
  try {
    return it.keepOnDeath && it.lockMode === ItemLockMode.inventory;
  } catch {
    return true;
  }
};
// players can switch their crown off (/menu): it goes into the bag and gives nothing
export const crownOff = (p) => p.getDynamicProperty("smp:crownoff") === true;
export function toggleCrown(p) {
  const off = !crownOff(p);
  p.setDynamicProperty("smp:crownoff", off);
  const eq = p.getComponent("minecraft:equippable");
  const c = getContainer(p);
  if (off) {
    const it = eq?.getEquipment("Offhand");
    if (it && keyOfItem(it.typeId)) {
      p.setDynamicProperty("smp:crownwas", it.typeId); // to put the same one back
      eq.setEquipment("Offhand", undefined);
      const rest = c?.addItem(it);
      if (rest) eq.setEquipment("Offhand", rest); // no room in the bag: it stays, but is switched off
    }
    for (const [id] of (wornCrown(p)?.effects ?? [])) try { p.removeEffect(id); } catch {}
    worn.delete(p.id);
    ok(p, "👑 Crown §cOFF§r — it's in your bag and gives nothing.");
  } else {
    if (eq && !eq.getEquipment("Offhand")) {
      const was = p.getDynamicProperty("smp:crownwas");
      let slot = -1;
      for (let i = 0; c && i < c.size; i++) {
        const it = c.getItem(i);
        if (it && keyOfItem(it.typeId) && (slot < 0 || it.typeId === was)) slot = i;
      }
      const it = slot >= 0 ? c.getItem(slot) : undefined;
      if (it) {
        c.setItem(slot, undefined);
        eq.setEquipment("Offhand", it);
      }
    }
    ok(p, "👑 Crown §aON§r — it's on your head again.");
  }
}

function giveCrown(player, key) {
  const it = lockCrown(new ItemStack(CROWN_ITEMS[key].id, 1));
  const rest = getContainer(player)?.addItem(it);
  if (rest) player.dimension.spawnItem(rest, player.location);
}

/** which crown a player wears (off-hand or helmet) — undefined if none or not allowed */
const worn = new Map();
export function wornCrown(player) {
  const k = worn.get(player.id);
  return k ? crownCfg(k) : undefined;
}
/** shop perks of the worn crown */
export function crownPerks(player) {
  const c = wornCrown(player);
  return c && c.on ? { sell: Math.max(0, Math.min(50, c.sell ?? 0)), buy: Math.max(0, Math.min(30, c.buy ?? 0)), name: c.name } : { sell: 0, buy: 0 };
}

let tick = 0;
system.runInterval(() => {
  tick++;
  const h = tick % 30 === 1 ? updateHolders() : holders(); // leaders every 60 s
  for (const p of world.getAllPlayers()) {
    if (isJoined(p)) { worn.delete(p.id); continue; } // crowns are not part of events
    let wearing;
    const owned = {};
    for (const s of crownSlots(p)) {
      const key = keyOfItem(s.item.typeId);
      if (!mayHold(p, key, h)) {
        s.clear();
        const t = crownCfg(key).title;
        p.sendMessage(`§c✘ §rThe ${CROWN_ITEMS[key].name}§r was taken: it belongs to ${t === "admin" ? "admins only" : t === "owner" ? "the server owner" : `§e${h[key]?.name ?? "nobody"}`}.`);
        continue;
      }
      owned[key] = (owned[key] ?? 0) + 1;
      if (owned[key] > 1) { s.clear(); continue; } // only one copy each
      if (!isLocked(s.item)) {
        try {
          s.put(lockCrown(s.item)); // never drops on death, can't be thrown or put in a chest
        } catch {}
      }
      if (crownCfg(key).title === "admin" && !p.getDynamicProperty("smp:hadcrown:" + key)) p.setDynamicProperty("smp:hadcrown:" + key, true);
      if (s.worn && crownOff(p)) continue; // switched off in /menu: worn but gives nothing
      if (s.worn && !wearing) wearing = key;
    }
    // the title holder gets the crown once (and again with /crowns if lost)
    for (const key of crownKeys()) {
      const hk = h[key];
      if (hk && hk.name === p.name && !hk.given) {
        if (!owned[key]) giveCrown(p, key);
        hk.given = true;
        saveHolders(h);
        p.sendMessage(`§6§l👑 You received the ${CROWN_ITEMS[key].name}§r§6! §7Hold it in your off-hand to wear it on your head.`);
        p.playSound("random.levelup");
      }
    }
    // the owner gets the Owner Crown once
    if (isOwner(p) && !ownerInfo()?.crown) {
      if (!owned.owner) giveCrown(p, "owner");
      ownerCrownGiven();
      p.sendMessage("§6§l♛ You are the server owner! §r§6Here is your §lOwner Crown§r§6 — hold it in your off-hand.");
      p.playSound("random.levelup");
    }
    // effects while worn
    const prev = worn.get(p.id);
    if (wearing) worn.set(p.id, wearing);
    else worn.delete(p.id);
    if (prev && prev !== wearing) {
      for (const [id] of crownCfg(prev).effects ?? []) try { p.removeEffect(id); } catch {}
    }
    if (wearing) {
      const c = crownCfg(wearing);
      if (!c.on) continue;
      for (const [id, amp] of c.effects ?? []) {
        try {
          const e = p.getEffect(id);
          if (!e || e.duration < 220 || e.amplifier !== amp) p.addEffect(id, 400, { amplifier: amp, showParticles: false });
        } catch {}
      }
    }
  }
}, 40);

// ---------------------------------------------------------------- /crowns
const effText = (effects) => (effects ?? []).map(([id, a]) => `§a+ ${EFFECTS.find((e) => e[0] === id)?.[1] ?? id} ${["I", "II", "III", "IV", "V"][a] ?? a + 1}`);
export function crownLore(c, holder) {
  return [
    `§7${TITLE_TEXT[c.title]}`,
    c.title === "owner" ? `§7Owner: §f${ownerInfo()?.name ?? "nobody yet"}` : c.title !== "admin" ? `§7Holder: §f${holder ?? "nobody yet"}` : "",
    "",
    ...effText(c.effects),
    c.sell ? `§6+ ${c.sell}% shop sell price` : "",
    c.buy ? `§6- ${c.buy}% shop buy price` : "",
    c.on ? "" : "§c(turned off)",
  ].filter((l) => l !== "");
}

export function openCrowns(player) {
  const h = updateHolders();
  const f = new ChestForm("§8§l👑 Crowns");
  const slots = { war: 20, wealth: 22, death: 24, owner: 38, admin: 40, mod: 42 };
  for (const key of crownKeys()) {
    const c = crownCfg(key);
    const mine = c.title === "owner" ? isOwner(player) : c.title === "admin" ? isStaff(player) : h[key]?.name === player.name;
    const has = crownSlots(player).some((s) => keyOfItem(s.item.typeId) === key);
    f.set(slots[key] ?? 31, {
      icon: c.icon,
      name: c.name,
      lore: [...crownLore(c, h[key]?.name), "", mine ? (has ? "§aYou hold this crown" : "§eClick to get it back") : ""].filter(Boolean),
      onClick: (p) => {
        if (mine && !has) {
          giveCrown(p, key);
          ok(p, `You got your ${c.name}§r back.`);
        }
        openCrowns(p);
      },
    });
  }
  f.set(4, { icon: CROWN_ITEMS.wealth.icon, name: "§6§l👑 Crowns", lore: ["§7Hold a crown in your §foff-hand", "§7to wear it on top of your head", "§7(it shows above your helmet).", "", "§7Title crowns move to the", "§7#1 player automatically."] });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

// ---------------------------------------------------------------- admin helpers
export function adminTag(player) {
  try {
    player.addTag(ADMIN_TAG);
  } catch {}
}
export function giveAdminCrown(target, key) {
  if (crownCfg(key).title === "admin") adminTag(target);
  giveCrown(target, key);
}
export function resetHolder(key) {
  const h = holders();
  delete h[key];
  saveHolders(h);
}
export function setHolder(key, name) {
  const h = holders();
  h[key] = { name, since: Date.now(), given: false, locked: true };
  saveHolders(h);
  world.sendMessage(`§6§l👑 ${name}§r§6 was given the ${CROWN_ITEMS[key].name}§r§6 by an admin!`);
}

// crowns are worn in the OFF-HAND only (they show above the helmet). A crown
// left in the helmet slot from an older version is moved back.
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    try {
      const eq = p.getComponent("minecraft:equippable");
      const it = eq?.getEquipment("Head");
      if (!it || !keyOfItem(it.typeId)) continue;
      eq.setEquipment("Head", undefined);
      if (!eq.getEquipment("Offhand")) eq.setEquipment("Offhand", it);
      else giveCrown(p, keyOfItem(it.typeId));
      p.sendMessage("§e👑 Crowns go in your §loff-hand§r§e — they show on top of your helmet.");
    } catch {}
  }
}, 40);

// ---------------------------------------------------------------- crowns never drop
// A crown stays with its holder when they die (keepOnDeath). If one ever lands on
// the ground anyway it is removed, and the holder gets it back when they respawn.
// A crown only moves to another player when that player does BETTER than the
// holder (more kills / more money / more deaths) — a tie keeps it with the holder.
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  try {
    if (entity.typeId !== "minecraft:item") return;
    const it = entity.getComponent("minecraft:item")?.itemStack;
    const key = it && keyOfItem(it.typeId);
    if (!key) return;
    entity.remove();
    // back to its holder (if they don't have it any more)
    system.run(() => {
      try {
        const h = holders();
        for (const p of world.getAllPlayers()) {
          if (!mayHold(p, key, h) || crownSlots(p).some((x) => keyOfItem(x.item.typeId) === key)) continue;
          if (crownCfg(key).title === "admin" && !p.getDynamicProperty("smp:hadcrown:" + key)) continue;
          giveCrown(p, key);
          p.sendMessage(`§6👑 Your ${CROWN_ITEMS[key].name}§r§6 can't be thrown away — it's back in your bag.`);
          break;
        }
      } catch {}
    });
  } catch {}
});
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn) return;
  system.runTimeout(() => {
    try {
      if (isJoined(player)) return;
      const h = holders();
      const have = new Set(crownSlots(player).map((s) => keyOfItem(s.item.typeId)));
      for (const key of crownKeys()) {
        const c = crownCfg(key);
        if (!c.on || have.has(key)) continue;
        const mine = c.title === "owner" ? isOwner(player) : c.title === "admin" ? false : h[key]?.name === player.name && h[key]?.given;
        if (!mine) continue;
        // put it back in the off-hand if that's free, else in the inventory
        const it = lockCrown(new ItemStack(CROWN_ITEMS[key].id, 1));
        const eq = player.getComponent("minecraft:equippable");
        if (eq && !eq.getEquipment("Offhand")) eq.setEquipment("Offhand", it);
        else giveCrown(player, key);
        player.sendMessage(`§6👑 Your ${CROWN_ITEMS[key].name}§r§6 stayed with you.`);
      }
    } catch {}
  }, 10);
});
