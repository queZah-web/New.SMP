import { discounted, was } from "./playerranks.js";
import { afterCountdown } from "./tpwait.js";
import { system, world, Player } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getMoney, takeMoney, addMoney, balanceItem } from "./economy.js";
import { getIcon } from "./icons.js";
import { ICON, fail, fmt, ok } from "./utils.js";
import { log } from "./logs.js";
import { getSettings, saveSettings } from "./settings.js";
import { isJoined } from "./events.js";
import { blockedByCombat } from "./combat.js";

// ======================================================================
//  /back  — return to where you died (and, if the admin allows it, to
//           where you were before /home, /spawn, /tpa).
//  /nv    — night vision for a time the player buys (options set by admin).
//  Admin: /opr → Edit → /back & /nv
// ======================================================================
export const extrasDefaults = {
  backOn: true, backPrice: 3000, backCooldown: 30, backTeleports: true,
  nvOn: true,
  nvOptions: [
    { min: 30, price: 500 },
    { min: 60, price: 900 },
    { min: 360, price: 4000 },
    { min: 720, price: 7000 },
    { min: 1440, price: 12000 },
    { min: 0, price: 75000 }, // 0 = permanent
  ],
};
export const xcfg = () => ({ ...extrasDefaults, ...getSettings() });
const DIM = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };

// ---------------------------------------------------------------- /back
/** remember a location for /back */
export function rememberBack(player, why) {
  try {
    const l = player.location;
    player.setDynamicProperty("smp:back", JSON.stringify({ x: l.x, y: l.y, z: l.z, dim: player.dimension.id, why, t: Date.now() }));
  } catch {}
}

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
  // no /back into an event arena
  if (deadEntity instanceof Player && !isJoined(deadEntity)) rememberBack(deadEntity, "death");
});

// v3.3: /back costs $3,000 and can be used once every 30 seconds (old saved worlds too, once)
system.run(() => {
  const s = getSettings();
  if (!s.backV33) saveSettings({ ...s, backPrice: 3000, backCooldown: 30, backV33: true });
});

const lastBack = new Map();
export function goBack(player) {
  // the quick checks first, then the countdown, then the real /back
  const c = xcfg();
  if (!c.backOn) return fail(player, "/back is turned off on this server.");
  if (blockedByCombat(player)) return;
  let b;
  try {
    b = JSON.parse(player.getDynamicProperty("smp:back") ?? "null");
  } catch {}
  if (!b) return fail(player, "There is nowhere to go back to yet.");
  if (b.why !== "death" && !c.backTeleports) return fail(player, "/back only works after you die.");
  const wait = c.backCooldown * 1000 - (Date.now() - (lastBack.get(player.id) ?? 0));
  if (wait > 0) return fail(player, `Wait §e${Math.ceil(wait / 1000)}s§r before using /back again.`);
  const price = c.backPrice; // the same for everybody (no rank discount)
  if (price > 0 && getMoney(player) < price) return fail(player, `/back costs §e${fmt(price)}§r — you have ${fmt(getMoney(player))}.`);
  const go = (q) => afterCountdown(q, `your §e§l${b.why === "death" ? "death point" : "last place"}`, () => doBack(q));
  if (!(price > 0)) return go(player);
  // the panel: pay and go back, or no
  const where = `${DIM[b.dim] ?? b.dim} ${Math.floor(b.x)} ${Math.floor(b.y)} ${Math.floor(b.z)}`;
  const f = new ChestForm("§8§l↩ /back");
  f.set(13, {
    icon: "textures/items/compass_item",
    name: `§e§lGo back to your ${b.why === "death" ? "death point" : "last place"}?`,
    lore: [`§7Where: §f${where}`, `§7Price: §6${fmt(price)}`, `§7Your money: §f${fmt(getMoney(player))}`, `§7Then wait §f${c.backCooldown}s§7 for the next /back`],
  });
  f.set(29, { icon: "textures/smp/pane_lime", green: true, name: `§a§lPAY ${fmt(price)}`, lore: ["§7and go back", "", "§eClick to accept"], onClick: (q) => go(q) });
  f.set(33, { icon: "textures/smp/pane_red", name: "§c§lNO", lore: ["§7Stay here, pay nothing"], close: true });
  f.fillGlass();
  f.show(player);
}
function doBack(player) {
  const c = xcfg();
  if (!c.backOn) return fail(player, "/back is turned off on this server.");
  if (blockedByCombat(player)) return;
  let b;
  try {
    b = JSON.parse(player.getDynamicProperty("smp:back") ?? "null");
  } catch {}
  if (!b) return fail(player, "There is nowhere to go back to yet.");
  if (b.why !== "death" && !c.backTeleports) return fail(player, "/back only works after you die.");
  const wait = c.backCooldown * 1000 - (Date.now() - (lastBack.get(player.id) ?? 0));
  if (wait > 0) return fail(player, `Wait §e${Math.ceil(wait / 1000)}s§r before using /back again.`);
  const backPrice = c.backPrice;
  if (backPrice > 0 && !takeMoney(player, backPrice)) return fail(player, `/back costs ${fmt(backPrice)}`);
  const here = player.location, hereDim = player.dimension.id;
  try {
    player.teleport({ x: b.x, y: b.y, z: b.z }, { dimension: world.getDimension(b.dim) });
  } catch {
    if (backPrice > 0) addMoney(player, backPrice); // refund
    return fail(player, "Teleport failed.");
  }
  lastBack.set(player.id, Date.now());
  // /back again takes you to where you just were
  player.setDynamicProperty("smp:back", JSON.stringify({ x: here.x, y: here.y, z: here.z, dim: hereDim, why: "back", t: Date.now() }));
  ok(player, `Back to your ${b.why === "death" ? "death point" : "last location"} §7(${DIM[b.dim] ?? b.dim} ${Math.floor(b.x)} ${Math.floor(b.y)} ${Math.floor(b.z)})` +
    (backPrice > 0 ? ` §7for ${fmt(backPrice)}` : ""));
  log("PAY", player.name, `used /back to ${b.why} location${backPrice > 0 ? ` for $${backPrice}` : ""}`);
}

// ---------------------------------------------------------------- /nv
const nvName = (min) => (min === 0 ? "Permanent" : min % 60 === 0 ? `${min / 60} hour${min === 60 ? "" : "s"}` : `${min} minutes`);
function nvState(player) {
  try {
    return { until: 0, on: true, ...JSON.parse(player.getDynamicProperty("smp:nv") ?? "{}") };
  } catch {
    return { until: 0, on: true };
  }
}
const saveNv = (player, s) => player.setDynamicProperty("smp:nv", JSON.stringify(s));
const nvActive = (s) => s.until === -1 || s.until > Date.now();
function left(s) {
  if (s.until === -1) return "§dPermanent";
  const m = Math.max(0, Math.ceil((s.until - Date.now()) / 60000));
  return m >= 60 ? `§a${Math.floor(m / 60)}h ${m % 60}m` : `§a${m}m`;
}

system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    const s = nvState(p);
    if (!s.until) continue;
    if (!nvActive(s)) {
      saveNv(p, { ...s, until: 0 });
      try {
        p.removeEffect("night_vision");
      } catch {}
      p.sendMessage("§e☾ Your night vision ran out. §7/nv");
      continue;
    }
    if (!s.on) continue;
    try {
      p.addEffect("night_vision", 600, { amplifier: 0, showParticles: false }); // 30 s, refreshed every 10 s
    } catch {}
  }
}, 200);

export function openNv(player) {
  const c = xcfg();
  if (!c.nvOn) return fail(player, "/nv is turned off on this server.");
  const s = nvState(player);
  const active = nvActive(s);
  const f = new ChestForm("§8§lNight Vision");
  f.set(4, {
    icon: "textures/items/potion_bottle_nightVision",
    name: "§9§l☾ Night Vision",
    lore: [active ? `Time left: ${left(s)}` : "§7You don't have it", active ? (s.on ? "§aOn" : "§cOff (paused)") : "", "", "§7Buy time below. Buying more", "§7adds to the time you have."].filter(Boolean),
  });
  const opts = c.nvOptions.slice(0, 7);
  const start = 22 - Math.floor(opts.length / 2);
  opts.forEach((o0, i) => {
    const o = { ...o0, price: discounted(player, o0.price) };
    const perm = o.min === 0;
    const free = o.price <= 0;
    f.set(start + i, {
      icon: perm ? "textures/items/nether_star" : getIcon("minecraft:clock"),
      amount: perm ? 1 : Math.min(64, Math.max(1, Math.round(o.min / 60) || 1)),
      name: `§b§l${nvName(o.min)}`,
      lore: [free ? "§aFree" : `Price: ${was(o0.price, o.price)}`, s.until === -1 ? "§dYou already have it forever" : getMoney(player) >= o.price ? "§eClick to buy" : "§cNot enough money"],
      onClick: (p) => {
        buyNv(p, o0);
        openNv(p);
      },
    });
  });
  if (active) {
    f.set(40, {
      icon: s.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
      name: s.on ? "§a§lON" : "§c§lOFF",
      lore: ["Pause / resume (your time", "keeps counting)", "", "§eClick to switch"],
      onClick: (p) => {
        const x = nvState(p);
        x.on = !x.on;
        saveNv(p, x);
        if (!x.on) {
          try {
            p.removeEffect("night_vision");
          } catch {}
        } else p.addEffect("night_vision", 600, { amplifier: 0, showParticles: false });
        openNv(p);
      },
    });
  }
  f.set(45, balanceItem(player));
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border().show(player);
}

function buyNv(player, o0) {
  const o = { ...o0, price: discounted(player, o0.price) };
  const s = nvState(player);
  if (s.until === -1) return fail(player, "You already have permanent night vision.");
  if (o.price > 0 && !takeMoney(player, o.price)) return fail(player, `You need ${fmt(o.price)}`);
  if (o.min === 0) s.until = -1;
  else s.until = Math.max(Date.now(), s.until || 0) + o.min * 60000;
  s.on = true;
  saveNv(player, s);
  player.addEffect("night_vision", 600, { amplifier: 0, showParticles: false });
  ok(player, `☾ Night vision: §b${nvName(o.min)}§r ${o.price > 0 ? `for ${fmt(o.price)}` : "§a(free)"} §7— time left: ${left(s)}`);
  log("BUY", player.name, `bought night vision (${nvName(o.min)}) for $${o.price}`);
}

/** /nv on|off quick toggle */
export function nvCommand(player, mode) {
  if (!mode) return openNv(player);
  const s = nvState(player);
  if (!nvActive(s)) return openNv(player);
  s.on = mode === "on";
  saveNv(player, s);
  if (!s.on) {
    try {
      player.removeEffect("night_vision");
    } catch {}
  } else player.addEffect("night_vision", 600, { amplifier: 0, showParticles: false });
  ok(player, `Night vision ${s.on ? "§aON" : "§cOFF"}`);
}
export { nvName };
