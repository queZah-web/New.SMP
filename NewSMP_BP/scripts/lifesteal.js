import { noteHearts } from "./leaderboards.js";
import { system, world, ItemStack } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt, headIcon } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { getMoney, takeMoney } from "./economy.js";
import { isStaff } from "./ranks.js";
import { notify, moneyFx } from "./notify.js";
import { log } from "./logs.js";
import { systemBan, systemUnban } from "./punish.js";
import { isOwner } from "./ranks.js";

// ======================================================================
//  LIFESTEAL — hearts
//   • everybody starts with 10 hearts
//   • dying (killed by a player, a mob, falling, lava...) takes 1 heart, and
//     a Heart item drops where you died (with a little show).
//   • ELIMINATION (on by default): losing the LAST heart = banned. Friends can
//     bring them back at the Revive Beacon at spawn ($1,000,000, they come
//     back with 10 hearts = a full row). Elimination off: nobody goes under the minimum.
//   • the Heart item: hold use (like eating) = +1 heart (up to the maximum,
//     default 40). Anybody can pick it up. Sells for $100,000 in /sell, or
//     any price on /ah.
//   • /shop → ❤ Hearts: the first heart $500,000, every next one +$250,000,
//     up to $4,000,000 (then it stays). 3 a day.
//   • hearts are max health: entity events smp:hp_N (tools/gen_lifesteal.py),
//     put back on every join / respawn without healing anybody.
//   • the health bar shows 2 rows at most; more hearts = a small number next
//     to them (tools/gen_hud.py), hardcore-style hearts.
//  Admin: /opr → Lifesteal.
// ======================================================================
export const HEART = "smp:heart";
export const lsDefaults = { lsElim: true, reviveOn: true, revivePrice: 1000000, reviveHearts: 10, lsOn: true, lsStart: 10, lsMin: 3, lsMax: 40, lsGrow: false, lsGrowStart: 10, lsGrowStep: 1, lsGrowEvery: 24, lsGrowAt: 0, lsEatCd: 0, lsLossCd: 0, lsSell: 100000, lsPrice: 500000, lsStep: 250000, lsCap: 4000000, lsDaily: 3, lsShop: true };
const cfg = () => ({ ...lsDefaults, ...getSettings() });

// ---------------------------------------------------------------- limits & timers (v3.20)
//  • HEART LIMIT: the most hearts (up to 40). It can GROW: it starts at
//    lsGrowStart and opens +lsGrowStep every lsGrowEvery hours, up to lsMax.
//  • EAT WAIT: after eating a heart, wait lsEatCd minutes for the next one.
//  • LOSS SHIELD: after losing a heart on death, the next deaths for
//    lsLossCd minutes take NO heart (the death itself is normal).
//  /opr → Lifesteal → Limits & Timers
const HARD_MAX = 40;
export const EVERY_H = [0.5, 1, 2, 3, 6, 12, 24, 48];
export const CD_MIN = [0, 10, 30, 60, 120, 180, 360, 720, 1440];
const cdName = (m) => (!m ? "Off" : m < 60 ? `${m} min` : `${m / 60} h`);
const hName = (h) => (h < 1 ? `${h * 60} min` : `${h} h`);
/** the most hearts anybody can have RIGHT NOW */
export function heartCap() {
  const c = cfg();
  const max = Math.max(1, Math.min(HARD_MAX, c.lsMax));
  if (!c.lsGrow) return max;
  const steps = Math.floor(Math.max(0, Date.now() - (c.lsGrowAt || Date.now())) / (Math.max(0.5, c.lsGrowEvery) * 3600000));
  return Math.max(1, Math.min(max, c.lsGrowStart + steps * Math.max(1, c.lsGrowStep)));
}
/** ms until the limit opens again (0 = not growing / already at the top) */
function nextOpen() {
  const c = cfg();
  if (!c.lsGrow || heartCap() >= Math.min(HARD_MAX, c.lsMax)) return 0;
  const every = Math.max(0.5, c.lsGrowEvery) * 3600000;
  const t = Math.max(0, Date.now() - (c.lsGrowAt || Date.now()));
  return every - (t % every);
}
const waitText = (ms) => {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;
};
// tell everybody when the limit opens
let lastCap = null;
system.runInterval(() => {
  try {
    const cap = heartCap();
    if (lastCap !== null && cap > lastCap) {
      world.sendMessage(`§c§l❤ The heart limit is now §f${cap}§c! §r§7You can have more hearts.`);
      for (const q of world.getAllPlayers()) q.playSound("random.levelup", { pitch: 1.4 });
    }
    lastCap = cap;
  } catch {}
}, 1200);
/** ms this player still has to wait to eat a heart (0 = can eat) */
function eatWait(p) {
  const cd = cfg().lsEatCd;
  if (!cd) return 0;
  const t = p.getDynamicProperty("smp:heart_eat");
  return typeof t === "number" ? Math.max(0, t + cd * 60000 - Date.now()) : 0;
}
/** ms this player is still shielded from losing a heart (0 = not) */
export function lossShield(p) {
  const cd = cfg().lsLossCd;
  if (!cd) return 0;
  const t = p.getDynamicProperty("smp:heart_loss");
  return typeof t === "number" ? Math.max(0, t + cd * 60000 - Date.now()) : 0;
}
export const markHeartLoss = (p) => p.setDynamicProperty("smp:heart_loss", Date.now());
world.beforeEvents.itemUse.subscribe((ev) => {
  if (ev.itemStack?.typeId !== HEART) return;
  const p = ev.source;
  const w = eatWait(p);
  if (w > 0) {
    ev.cancel = true;
    system.run(() => fail(p, `§cYou can eat the next heart in §e${waitText(w)}§c.`));
    return;
  }
  if (heartsOf(p) >= heartCap()) {
    ev.cancel = true;
    const o = nextOpen();
    system.run(() => fail(p, `§cYou have the most hearts now (§f${heartCap()}§c).${o ? ` §7The limit opens in §e${waitText(o)}§7.` : ""}`));
  }
});

// v3.12: revived players come back with a full row (10 hearts) — changed once, the admin can still edit it
system.runTimeout(() => {
  try {
    const s = getSettings();
    if (!s.lsV312) saveSettings({ ...s, reviveHearts: 10, lsV312: true });
  } catch {}
}, 30);

// ---------------------------------------------------------------- hearts are never locked (v3.16)
//  (v3.12–v3.15 had a 24 h lock on dropped hearts: removed — hearts that still
//  carry the old "Locked" text can be eaten normally)
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const HEART_ICON = "textures/items/smp_heart";

/** hearts of a player (whole hearts) */
export function heartsOf(p) {
  const v = p.getDynamicProperty("smp:hearts");
  return typeof v === "number" ? v : cfg().lsStart;
}
/** extra hearts above 20 (2 rows): shown as a small number next to the bar */
export const extraHearts = (p) => Math.max(0, heartsOf(p) - 20);

/** set the hearts and the max health — the current health stays (nobody is healed) */
export function setHearts(p, n, { heal = 0 } = {}) {
  const c = cfg();
  n = Math.max(1, Math.min(HARD_MAX, Math.min(c.lsMax, Math.round(n))));
  p.setDynamicProperty("smp:hearts", n);
  noteHearts(p, n);
  apply(p, heal);
  return n;
}
function apply(p, heal = 0) {
  let hp;
  try {
    hp = p.getComponent("minecraft:health")?.currentValue;
  } catch {}
  const n = heartsOf(p);
  try {
    p.triggerEvent(`smp:hp_${Math.max(1, Math.min(60, n))}`);
  } catch {}
  // the event fills the health up: put it back (+ what this change gives)
  if (hp !== undefined && hp > 0) {
    system.run(() => {
      try {
        const h = p.getComponent("minecraft:health");
        if (h) h.setCurrentValue(Math.min(h.effectiveMax, hp + heal));
      } catch {}
    });
  }
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  system.runTimeout(() => {
    if (!player.isValid) return;
    if (initialSpawn && typeof player.getDynamicProperty("smp:hearts") !== "number") player.setDynamicProperty("smp:hearts", cfg().lsStart);
    if (!initialSpawn) {
      // respawn: the new max health, full like a normal respawn
      try {
        player.triggerEvent(`smp:hp_${Math.max(1, Math.min(60, heartsOf(player)))}`);
      } catch {}
      return;
    }
    apply(player);
  }, 2);
});

// ---------------------------------------------------------------- dying
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (deadEntity?.typeId !== "minecraft:player") return;
  const c = cfg();
  if (!c.lsOn) return;
  const p = deadEntity;
  if (p.getDynamicProperty("smp:arena")) return; // died in an arena: arenas.js decides
  const n = heartsOf(p);
  const shield = lossShield(p);
  if (shield > 0) {
    p.sendMessage(`§a🛡 No heart lost: §7you lost one a short time ago. §7Protected for §e${waitText(shield)}§7.`);
    return;
  }
  const floor = c.lsElim ? 0 : c.lsMin;
  if (n <= floor || (c.lsElim && isOwner(p) && n <= 1)) {
    p.sendMessage(`§7You are at the lowest hearts (§c${n}§7): no heart was lost.`);
    return;
  }
  p.setDynamicProperty("smp:hearts", n - 1);
  noteHearts(p, n - 1);
  if (c.lsLossCd) markHeartLoss(p);
  const loc = { ...p.location }, dim = p.dimension;
  const killer = damageSource?.damagingEntity;
  const victimName = p.name, killerName = killer?.typeId === "minecraft:player" ? killer.name : undefined;
  system.run(() => {
    try {
      dropHeart(dim, loc, victimName, killerName);
    } catch {}
  });
  const by = killer?.typeId === "minecraft:player" ? killer.name : killer ? killer.typeId.replace("minecraft:", "").replace(/_/g, " ") : "";
  log("ADMIN", "Lifesteal", `${p.name} lost a heart (${n} → ${n - 1})${by ? ` — killed by ${by}` : ""}`);
  if (n - 1 <= 0 && c.lsElim) return eliminate(p, by);
  p.sendMessage(`§c§l❤ You lost a heart! §r§7(${n - 1} left) — it dropped where you died.`);
});

// ---------------------------------------------------------------- elimination & revive
function elims() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:elim") ?? "{}");
  } catch {
    return {};
  }
}
const saveElims = (e) => world.setDynamicProperty("smp:elim", JSON.stringify(e));
const elimText = () => `§4§l☠ ELIMINATED ☠\n§r§7You lost all your hearts.\n§fA friend can revive you at the §cRevive Beacon§f at spawn.`;
function eliminate(p, by) {
  const e = elims();
  e[p.name.toLowerCase()] = { name: p.name, id: p.id, at: Date.now(), by };
  saveElims(e);
  world.sendMessage(`§4§l☠ ${p.name}§r§c lost all hearts and is §4§lELIMINATED§r§c! §7Friends can revive them at the Revive Beacon.`);
  for (const q of world.getAllPlayers()) {
    try {
      q.playSound("mob.wither.death", { volume: 0.5 });
    } catch {}
  }
  try {
    p.onScreenDisplay.setTitle("§4§l☠ ELIMINATED ☠", { subtitle: "§7You lost all your hearts", fadeInDuration: 5, stayDuration: 60, fadeOutDuration: 10 });
  } catch {}
  systemBan(p.name, p.id, "Lost all hearts (Lifesteal)", elimText());
  log("ADMIN", "Lifesteal", `${p.name} was eliminated`);
}
/** bring an eliminated player back (paid at the beacon, or by an admin) */
function revive(name, by) {
  const e = elims();
  const key = name.toLowerCase();
  const r = e[key];
  if (!r) return false;
  delete e[key];
  saveElims(e);
  systemUnban(r.name, `revived by ${by}`);
  // their hearts are set when they join (they are offline now)
  world.setDynamicProperty(`smp:revived:${key}`, cfg().reviveHearts);
  world.sendMessage(`§a§l✚ ${r.name}§r§a was revived by §e${by}§a!`);
  log("ADMIN", by, `revived ${r.name}`);
  return true;
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  const key = `smp:revived:${player.name.toLowerCase()}`;
  const h = world.getDynamicProperty(key);
  if (typeof h !== "number") return;
  world.setDynamicProperty(key, undefined);
  system.runTimeout(() => {
    if (!player.isValid) return;
    setHearts(player, h);
    player.sendMessage(`§a§l✚ You were revived! §r§7You have §c${h}§7 hearts. Don't lose them again!`);
  }, 30);
});

// the Revive Beacon: a real beacon (with its beam) placed by an admin at spawn
function beacons() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:revive_beacons") ?? "[]");
  } catch {
    return [];
  }
}
const saveBeacons = (b) => world.setDynamicProperty("smp:revive_beacons", JSON.stringify(b));
const beaconAt = (block) => beacons().find((b) => b.dim === block.dimension.id && b.x === block.location.x && b.y === block.location.y && b.z === block.location.z);
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  if (ev.block?.typeId !== "minecraft:beacon" || !beaconAt(ev.block)) return;
  ev.cancel = true;
  const p = ev.player;
  system.run(() => p.isValid && openRevive(p));
});
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  if (!beaconAt(ev.block)) return;
  if (isStaff(ev.player) && ev.player.isSneaking) {
    system.run(() => saveBeacons(beacons().filter((b) => !(b.x === ev.block.location.x && b.y === ev.block.location.y && b.z === ev.block.location.z))));
    return;
  }
  ev.cancel = true;
});
// a little glow over the beacon
system.runInterval(() => {
  for (const b of beacons()) {
    try {
      world.getDimension(b.dim).spawnParticle("minecraft:totem_particle", { x: b.x + 0.5, y: b.y + 1.3, z: b.z + 0.5 });
    } catch {}
  }
}, 40);

export function openRevive(player, goBack) {
  const c = cfg();
  const list = Object.values(elims()).sort((a, b) => b.at - a.at);
  const f = new ChestForm("§2§l✚ Revive Beacon");
  f.set(4, {
    icon: icon("minecraft:beacon"),
    name: "§a§l✚ Revive Beacon",
    lore: ["§7Players who lost all their", "§7hearts are banned. Bring a", "§7friend back to the server!", "", `§7Price: §a${fmt(c.revivePrice)}`, `§7They come back with §c${c.reviveHearts}§7 hearts.`],
  });
  list.slice(0, 36).forEach((r, i) => {
    f.set(9 + i, {
      icon: headIcon(r.name),
      name: `§f§l${r.name}`,
      lore: [`§7Eliminated: §f${new Date(r.at).toISOString().slice(0, 10)}`, r.by ? `§7Last hit: §f${r.by}` : "", "", c.reviveOn ? `§aClick to revive §7(${fmt(c.revivePrice)})` : "§cReviving is closed"].filter((x) => x !== ""),
      onClick: c.reviveOn ? (p) => confirmRevive(p, r.name, goBack) : undefined,
    });
  });
  if (!list.length) f.set(22, { icon: "textures/smp/pane_lime", name: "§aNobody is eliminated", lore: ["§7Everyone is alive!"] });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: icon("minecraft:gold_ingot"), name: `§6Money: ${fmt(getMoney(player))}` });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}
function confirmRevive(player, name, goBack) {
  const c = cfg();
  const f = new ChestForm(`§2§lRevive ${name}?`);
  f.set(13, { icon: headIcon(name), name: `§f§l${name}`, lore: [`§7Comes back with §c${c.reviveHearts}§7 hearts`] });
  f.set(29, {
    icon: "textures/smp/pane_lime",
    name: `§a§lREVIVE §r§a${fmt(c.revivePrice)}`,
    lore: [getMoney(player) >= c.revivePrice ? "§eClick to pay and revive" : "§cNot enough money"],
    onClick: (p) => {
      if (!cfg().reviveOn) return fail(p, "Reviving is closed.");
      if (!elims()[name.toLowerCase()]) return fail(p, "They are not eliminated any more."), openRevive(p, goBack);
      if (!takeMoney(p, c.revivePrice)) return fail(p, `You need ${fmt(c.revivePrice)}`), openRevive(p, goBack);
      moneyFx(p, c.revivePrice, true);
      revive(name, p.name);
      try {
        p.playSound("random.totem");
      } catch {}
      openRevive(p, goBack);
    },
  });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lCancel", onClick: (p) => openRevive(p, goBack) });
  f.fillGlass().show(player);
}

/** a heart pops out of the ground: totem sparkles, a sound, and it jumps up a little */
export function dropHeart(dim, loc, victim, killer) {
  const at = { x: loc.x, y: loc.y + 0.6, z: loc.z };
  const e = dim.spawnItem(new ItemStack(HEART, 1), at);
  try {
    e.clearVelocity();
    e.applyImpulse({ x: 0, y: 0.32, z: 0 });
  } catch {}
  for (let i = 0; i < 3; i++) {
    system.runTimeout(() => {
      try {
        dim.spawnParticle("minecraft:totem_particle", { x: at.x, y: at.y + 0.3 + i * 0.3, z: at.z });
        dim.spawnParticle("minecraft:heart_particle", { x: at.x, y: at.y + 0.8, z: at.z });
      } catch {}
    }, i * 4);
  }
  try {
    dim.playSound("random.totem", at, { volume: 0.6, pitch: 1.4 });
  } catch {}
}

// ---------------------------------------------------------------- using a heart
world.afterEvents.itemCompleteUse.subscribe(({ source, itemStack }) => {
  if (itemStack?.typeId !== HEART || source?.typeId !== "minecraft:player") return;
  const p = source, c = cfg();
  const n = heartsOf(p);
  const w = eatWait(p);
  if (n >= heartCap() || w > 0) {
    // full / must wait (should be stopped before): give it back
    const inv = p.getComponent("minecraft:inventory")?.container;
    const left = inv?.addItem(new ItemStack(HEART, 1));
    if (left) p.dimension.spawnItem(left, p.location);
    return fail(p, w > 0 ? `§cYou can eat the next heart in §e${waitText(w)}§c.` : `You already have the most hearts (§c${heartCap()}§r).`);
  }
  if (c.lsEatCd) p.setDynamicProperty("smp:heart_eat", Date.now());
  setHearts(p, n + 1, { heal: 2 });
  notify(p, `§c+1 heart (${n + 1})`);
  try {
    p.playSound("random.levelup", { pitch: 1.6 });
    p.dimension.spawnParticle("minecraft:totem_particle", { x: p.location.x, y: p.location.y + 1, z: p.location.z });
  } catch {}
  log("ADMIN", "Lifesteal", `${p.name} used a heart (${n} → ${n + 1})`);
});

// ---------------------------------------------------------------- the shop
function shopState(p) {
  let s = {};
  try {
    s = JSON.parse(p.getDynamicProperty("smp:hshop") ?? "{}");
  } catch {}
  const today = Math.floor(Date.now() / 86400000);
  if (s.day !== today) s = { day: today, today: 0, bought: s.bought ?? 0 };
  return s;
}
/** price of this player's next heart */
export function nextPrice(p) {
  const c = cfg();
  return Math.min(c.lsCap, c.lsPrice + c.lsStep * shopState(p).bought);
}
export function openHeartShop(player, goBack) {
  const c = cfg();
  const s = shopState(player);
  const price = nextPrice(player);
  const n = heartsOf(player);
  const left = Math.max(0, c.lsDaily - s.today);
  const f = new ChestForm("§4§l❤ Hearts");
  f.set(4, {
    icon: HEART_ICON,
    name: `§c§lYour hearts: §f${n}`,
    lore: [`§7Lowest: §f${c.lsMin} §7· Most now: §f${heartCap()}`, c.lsEatCd ? `§7Eat 1 heart every §f${cdName(c.lsEatCd)}` : "", "", "§7Lifesteal: dying takes a heart,", "§7it drops where you died.", "§7Pick hearts up and use them", "§7(hold use) for +1 heart."],
  });
  // the price ladder: the next hearts you can buy
  for (let i = 0; i < 7; i++) {
    const p = Math.min(c.lsCap, c.lsPrice + c.lsStep * (s.bought + i));
    f.set(19 + i, {
      icon: HEART_ICON,
      amount: i + 1,
      green: i === 0,
      name: i === 0 ? `§a§lNext heart: §r${fmt(p)}` : `§7Then: §f${fmt(p)}`,
      lore: i === 0 ? ["§7Every heart you buy makes", `§7the next one §f$${c.lsStep.toLocaleString("en-US")}§7 dearer,`, `§7up to §f${fmt(c.lsCap)}§7.`] : [],
    });
  }
  const can = c.lsShop && left > 0 && getMoney(player) >= price;
  f.set(40, {
    icon: can ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: can,
    name: !c.lsShop ? "§c§lClosed" : left <= 0 ? "§c§lNo more today" : `§a§lBUY A HEART §r${fmt(price)}`,
    lore: [`§7Today: §f${s.today}§7/${c.lsDaily}`, "§7(it comes as an item: use it,", "§7keep it or sell it)", "", can ? "§eClick to buy" : getMoney(player) < price ? "§cNot enough money" : "§7Come back tomorrow"],
    amount: Math.max(1, left),
    onClick: can ? (p) => { buyHeart(p); openHeartShop(p, goBack); } : undefined,
  });
  f.set(42, { icon: icon("minecraft:gold_ingot"), name: `§6Sell price: ${fmt(c.lsSell)}`, lore: ["§7A heart sells in §e/sell", "§7or any price on §e/ah"] });
  f.set(38, { icon: icon("minecraft:clock"), name: `§e§lBought: §f${s.bought}`, lore: ["§7Hearts you bought in all"] });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: icon("minecraft:gold_ingot"), name: `§6Money: ${fmt(getMoney(player))}` });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}
function buyHeart(p) {
  const c = cfg();
  const s = shopState(p);
  if (!c.lsShop) return fail(p, "The heart shop is closed.");
  if (s.today >= c.lsDaily) return fail(p, `You can buy ${c.lsDaily} hearts a day.`);
  const price = nextPrice(p);
  const inv = p.getComponent("minecraft:inventory")?.container;
  if (!inv || inv.emptySlotsCount < 1) return fail(p, "Your inventory is full!");
  if (!takeMoney(p, price)) return fail(p, `You need ${fmt(price)}`);
  inv.addItem(new ItemStack(HEART, 1));
  s.today++;
  s.bought++;
  p.setDynamicProperty("smp:hshop", JSON.stringify(s));
  moneyFx(p, price, true);
  ok(p, `Bought a §c❤ Heart§r for ${fmt(price)}. §7Hold use with it to get +1 heart.`);
  log("BUY", p.name, `bought a heart for $${price}`);
}

// ---------------------------------------------------------------- admin
export function openLifestealAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = cfg();
  const f = new ChestForm("§4§l❤ Lifesteal");
  const reopen = (p) => openLifestealAdmin(p, goBack);
  f.set(4, { icon: HEART_ICON, name: "§c§l❤ Lifesteal", lore: [`§7Start: §f${c.lsStart} §7· lowest: §f${c.lsMin} §7· most: §f${c.lsMax}`, `§7Shop: §f${fmt(c.lsPrice)} §7+${fmt(c.lsStep)} §7up to ${fmt(c.lsCap)}`, `§7${c.lsDaily} a day · sells for ${fmt(c.lsSell)}`] });
  const sw = (slot, key, name, lore) => f.set(slot, {
    icon: c[key] ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `${c[key] ? "§a" : "§c"}§l${name}: ${c[key] ? "ON" : "OFF"}`,
    lore: [...lore, "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), [key]: !c[key] });
      log("ADMIN", p.name, `${name} ${!c[key] ? "on" : "off"}`);
      reopen(p);
    },
  });
  sw(19, "lsOn", "Lose a heart on death", ["§7OFF: nobody loses hearts"]);
  sw(20, "lsElim", "Elimination", ["§7ON: the last heart lost =", "§7banned until a friend revives", "§7them. OFF: nobody goes under", `§7the lowest (${c.lsMin}).`]);
  sw(21, "lsShop", "Heart shop", ["§7/shop → Hearts"]);
  sw(22, "reviveOn", "Reviving", ["§7The Revive Beacon works"]);
  f.set(29, {
    icon: icon("minecraft:beacon"),
    name: "§a§lPlace Revive Beacon",
    lore: ["§7A beacon where you stand,", "§7on 3x3 iron blocks (beam!).", `§7Placed: §f${beacons().length}`, "§7(break it: sneak + break)", "", "§eClick to place"],
    onClick: (p) => {
      try {
        const l = p.location, dim = p.dimension;
        const x = Math.floor(l.x), y = Math.floor(l.y), z = Math.floor(l.z);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) dim.getBlock({ x: x + dx, y, z: z + dz })?.setType("minecraft:iron_block");
        dim.getBlock({ x, y: y + 1, z })?.setType("minecraft:beacon");
        saveBeacons([...beacons(), { dim: dim.id, x, y: y + 1, z }]);
        p.teleport({ x: x + 0.5, y: y + 2, z: z + 2.5 });
        ok(p, "Revive Beacon placed.");
        log("ADMIN", p.name, `placed a revive beacon at ${x} ${y + 1} ${z}`);
      } catch {
        fail(p, "Could not place it here.");
      }
      reopen(p);
    },
  });
  f.set(30, { icon: icon("minecraft:player_head"), name: "§c§lEliminated Players", lore: [`§f${Object.keys(elims()).length} §7now`, "§7Revive one for free", "", "§eClick to open"], onClick: (p) => openElimAdmin(p, reopen) });
  f.set(31, {
    icon: icon("minecraft:gold_ingot"),
    name: "§e§lRevive Price & Hearts",
    lore: [`§7Price: §f${fmt(c.revivePrice)}`, `§7Hearts after: §f${c.reviveHearts}`, "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Revive").textField("Price ($)", String(c.revivePrice), { defaultValue: String(c.revivePrice) })
        .slider("Hearts they come back with", 1, 20, { valueStep: 1, defaultValue: c.reviveHearts }));
      if (res && !res.canceled) {
        const v = Math.floor(Number(res.formValues[0]));
        saveSettings({ ...getSettings(), revivePrice: v >= 0 ? v : c.revivePrice, reviveHearts: Number(res.formValues[1]) });
      }
      reopen(p);
    },
  });
  f.set(25, {
    icon: icon("minecraft:clock"),
    name: "§d§l⏰ Limits & Timers",
    lore: [
      `§7Heart limit now: §c${heartCap()}§7 / §f${Math.min(40, c.lsMax)}`,
      c.lsGrow ? `§7Grows: §f+${c.lsGrowStep} every ${hName(c.lsGrowEvery)}§7 (from ${c.lsGrowStart})` : "§7Grows: §8off",
      c.lsGrow && nextOpen() ? `§7Next opening in: §e${waitText(nextOpen())}` : "",
      `§7Eat a heart every: §f${cdName(c.lsEatCd)}`,
      `§7No 2nd heart loss for: §f${cdName(c.lsLossCd)}`,
      "", "§eClick to change",
    ].filter((x) => x !== ""),
    onClick: async (p) => {
      const cc = cfg();
      const res = await showForced(p, new ModalFormData().title("Limits & Timers")
        .slider("Most hearts (final limit, up to 40)", 10, 40, { valueStep: 1, defaultValue: Math.min(40, cc.lsMax) })
        .toggle("The limit GROWS with time", { defaultValue: !!cc.lsGrow })
        .slider("Growing: the limit at the start", 1, 40, { valueStep: 1, defaultValue: Math.min(40, cc.lsGrowStart) })
        .slider("Growing: + hearts every time", 1, 10, { valueStep: 1, defaultValue: cc.lsGrowStep })
        .dropdown("Growing: every", EVERY_H.map(hName), { defaultValueIndex: Math.max(0, EVERY_H.indexOf(cc.lsGrowEvery)) })
        .toggle("Start the growing from NOW (back to the start limit)", { defaultValue: !cc.lsGrowAt })
        .dropdown("A player can eat 1 heart every", CD_MIN.map(cdName), { defaultValueIndex: Math.max(0, CD_MIN.indexOf(cc.lsEatCd)) })
        .dropdown("After losing a heart, no heart is lost again for", CD_MIN.map(cdName), { defaultValueIndex: Math.max(0, CD_MIN.indexOf(cc.lsLossCd)) }));
      if (res && !res.canceled) {
        const v = res.formValues;
        const grow = !!v[1];
        saveSettings({
          ...getSettings(), lsMax: Number(v[0]), lsGrow: grow, lsGrowStart: Math.min(Number(v[0]), Number(v[2])), lsGrowStep: Number(v[3]),
          lsGrowEvery: EVERY_H[Number(v[4])] ?? 24, lsGrowAt: grow && (v[5] || !cc.lsGrowAt) ? Date.now() : cc.lsGrowAt,
          lsEatCd: CD_MIN[Number(v[6])] ?? 0, lsLossCd: CD_MIN[Number(v[7])] ?? 0,
        });
        lastCap = heartCap();
        log("ADMIN", p.name, `heart limits: max ${v[0]}${grow ? `, grows +${v[3]} every ${hName(EVERY_H[Number(v[4])])}` : ""}, eat ${cdName(CD_MIN[Number(v[6])])}, loss ${cdName(CD_MIN[Number(v[7])])}`);
        ok(p, `Heart limit now: §c${heartCap()}`);
      }
      reopen(p);
    },
  });
  f.set(24, {
    icon: icon("minecraft:comparator"),
    name: "§e§lNumbers",
    lore: ["§7Start / lowest / most hearts,", "§7prices, daily limit, sell price", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Lifesteal")
        .slider("Hearts at the start", 1, 30, { valueStep: 1, defaultValue: c.lsStart })
        .slider("Lowest hearts (no more loss)", 1, 20, { valueStep: 1, defaultValue: c.lsMin })
        .slider("Most hearts (final limit)", 10, 40, { valueStep: 1, defaultValue: Math.min(40, c.lsMax) })
        .textField("First heart price ($)", String(c.lsPrice), { defaultValue: String(c.lsPrice) })
        .textField("Every next heart + ($)", String(c.lsStep), { defaultValue: String(c.lsStep) })
        .textField("Highest price ($)", String(c.lsCap), { defaultValue: String(c.lsCap) })
        .slider("Hearts a player can buy per day", 0, 20, { valueStep: 1, defaultValue: c.lsDaily })
        .textField("Sell price in /sell ($)", String(c.lsSell), { defaultValue: String(c.lsSell) }));
      if (res && !res.canceled) {
        const v = res.formValues;
        const num = (x, d) => (Math.floor(Number(x)) >= 0 ? Math.floor(Number(x)) : d);
        saveSettings({ ...getSettings(), lsStart: Number(v[0]), lsMin: Number(v[1]), lsMax: Number(v[2]), lsPrice: num(v[3], c.lsPrice), lsStep: num(v[4], c.lsStep),
          lsCap: num(v[5], c.lsCap), lsDaily: Number(v[6]), lsSell: num(v[7], c.lsSell) });
        log("ADMIN", p.name, "changed lifesteal numbers");
      }
      reopen(p);
    },
  });
  // players: change hearts
  world.getAllPlayers().slice(0, 9).forEach((t, i) => {
    f.set(36 + i, {
      icon: headIcon(t.name),
      name: `§f§l${t.name}`,
      lore: [`§c❤ ${heartsOf(t)} hearts`, "", "§eClick to change"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title(`Hearts of ${t.name}`).slider("Hearts", 1, 40, { valueStep: 1, defaultValue: Math.min(40, heartsOf(t)) }));
        if (res && !res.canceled && t.isValid) {
          const n = setHearts(t, Number(res.formValues[0]));
          ok(p, `§e${t.name}§r has §c${n}§r hearts now.`);
          log("ADMIN", p.name, `set ${t.name}'s hearts to ${n}`);
        }
        reopen(p);
      },
    });
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}

function openElimAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const list = Object.values(elims());
  const f = new ChestForm("§4§lEliminated Players");
  list.slice(0, 36).forEach((r, i) => {
    f.set(9 + i, {
      icon: headIcon(r.name),
      name: `§f§l${r.name}`,
      lore: [`§7Eliminated: §f${new Date(r.at).toISOString().slice(0, 10)}`, "", "§aClick to revive for free"],
      onClick: (p) => {
        revive(r.name, p.name);
        openElimAdmin(p, goBack);
      },
    });
  });
  if (!list.length) f.set(22, { icon: "textures/smp/pane_lime", name: "§aNobody is eliminated" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.fillGlass().show(admin);
}

/** the spawn build puts a Revive Beacon here: iron 3x3 at y, the beacon on top */
export function placeReviveBeacon(dim, x, y, z) {
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) dim.getBlock({ x: x + dx, y, z: z + dz })?.setType("minecraft:iron_block");
  dim.getBlock({ x, y: y + 1, z })?.setType("minecraft:beacon");
  const list = beacons().filter((b) => !(b.dim === dim.id && b.x === x && b.y === y + 1 && b.z === z));
  saveBeacons([...list, { dim: dim.id, x, y: y + 1, z }]);
}
