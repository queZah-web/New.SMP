import { system, world } from "@minecraft/server";
import { ChestForm, INNER_SLOTS } from "./chestui.js";
import { ICON, ok, fail, headIcon } from "./utils.js";
import { notify } from "./notify.js";
import { bestRank, rankById } from "./playerranks.js";
import { entInPit } from "./spawnzone.js";
import { inEvent } from "./events.js";
import { inSumo } from "./sumo.js";
import { log } from "./logs.js";
import { setTagTop, retag } from "./ranks.js";

// ======================================================================
//  ☮ PEACEFUL MODE (v3.51) — NETHERITE rank and above (/settings)
//  • ON: no player can hurt you and you can't hurt players: swords,
//    axes, spears, the mace, bows, crossbows, tridents, TNT, end
//    crystals, beds / anchors, Fire Aspect... Monsters work as normal.
//  • switching ON or OFF takes 1 minute (a countdown above the hotbar):
//    no "turn it on in the middle of a fight" trick
//  • you can give it to ONE friend; they switch it on in their /settings
//  • it does NOT work in the arena circle or in events (Sumo, Death Fight)
// ======================================================================
const DELAY = 60_000;
const MIN_TIER = rankById("netherite")?.tier ?? 5;
const KEY = "smp:peace"; // { on, to, at } — to/at: a change that happens at time `at`
const FRIEND = "smp:peace_friend"; // { id, name } (the owner's friend)
const GRANTS = "smp:peace_grants"; // world: { friendId: { id, name } of the owner }

// kept in memory (read every second and on every hit: no need to parse it each time)
const stCache = new Map();
function state(p) {
  let s = stCache.get(p.id);
  if (s) return { ...s };
  try {
    s = { on: false, ...JSON.parse(p.getDynamicProperty(KEY) ?? "{}") };
  } catch {
    s = { on: false };
  }
  stCache.set(p.id, s);
  return { ...s };
}
const setState = (p, s) => {
  stCache.set(p.id, { on: false, ...s });
  p.setDynamicProperty(KEY, JSON.stringify(s));
};
world.afterEvents.playerLeave.subscribe(({ playerId }) => stCache.delete(playerId));
function grants() {
  try {
    return JSON.parse(world.getDynamicProperty(GRANTS) ?? "{}");
  } catch {
    return {};
  }
}
const saveGrants = (g) => world.setDynamicProperty(GRANTS, JSON.stringify(g));
const ownRank = (p) => (bestRank(p)?.tier ?? 0) >= MIN_TIER;
function friendOf(p) {
  try {
    return JSON.parse(p.getDynamicProperty(FRIEND) ?? "null");
  } catch {
    return null;
  }
}
/** who gave this player Peaceful (or undefined) */
const giver = (p) => grants()[p.id];
/** may this player use Peaceful at all */
export const canPeace = (p) => ownRank(p) || !!giver(p);

// fast checks for the damage event (it runs very often)
const active = new Set(); // player ids with Peaceful ON (and not in the arena / an event)
const fireUntil = new Map(); // player id -> time: burning from a blocked hit (Fire Aspect)
function refresh(p) {
  const s = state(p);
  let on = !!s.on;
  if (on) {
    try {
      if (entInPit(p) || inEvent(p) || inSumo(p)) on = false;
    } catch {}
  }
  const was = active.has(p.id);
  if (on) active.add(p.id);
  else active.delete(p.id);
  if (was !== on)
    try {
      retag(p); // the line above the name shows / goes at once
    } catch {}
}
// v3.56: "✦ PEACEFUL · مسالم ✦" above the name (only while it really protects:
// not in the arena, the Sumo or Death Fight)
setTagTop((p) => (active.has(p.id) ? "§a§l✦ PEACEFUL §r§2· §aمسالم §l✦" : ""));
export const isPeaceful = (p) => active.has(p.id);

// ---------------------------------------------------------------- the clock (once a second)
const inArena = new Set();
system.runInterval(() => {
  const now = Date.now();
  for (const p of world.getAllPlayers()) {
    const s = state(p);
    if (!s.on && !s.at && !active.has(p.id)) continue;
    // lost the right (the friend was changed, the rank is gone): off at once
    if ((s.on || s.at) && !canPeace(p)) {
      setState(p, { on: false });
      active.delete(p.id);
      notify(p, "§c☮ Peaceful is OFF (you can't use it any more)", "r");
      continue;
    }
    if (s.at) {
      const left = Math.ceil((s.at - now) / 1000);
      if (left <= 0) {
        setState(p, { on: !!s.to });
        try {
          p.playSound(s.to ? "random.levelup" : "note.bass");
          p.onScreenDisplay.setTitle(s.to ? "§a§l☮ Peaceful ON" : "§c§l☮ Peaceful OFF", { subtitle: s.to ? "§7No player can hurt you" : "§7Players can hurt you again", fadeInDuration: 5, stayDuration: 40, fadeOutDuration: 10 });
        } catch {}
        log("ITEM", p.name, `peaceful ${s.to ? "on" : "off"}`);
      } else {
        try {
          notify(p, `§${s.to ? "a" : "c"}Peaceful ${s.to ? "ON" : "OFF"} in ${left}s`);
        } catch {}
      }
    }
    refresh(p);
    // the arena: a warning when you go in
    let pit = false;
    try {
      pit = !!state(p).on && entInPit(p);
    } catch {}
    if (pit && !inArena.has(p.id)) notify(p, "§c⚠ Peaceful doesn't work in the arena!", "r");
    if (pit) inArena.add(p.id);
    else inArena.delete(p.id);
  }
}, 20);
world.afterEvents.playerSpawn.subscribe(({ player }) => system.runTimeout(() => {
  try {
    refresh(player);
  } catch {}
}, 5));
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  active.delete(playerId);
  inArena.delete(playerId);
  fireUntil.delete(playerId);
});

// ---------------------------------------------------------------- the damage rule
// things players use to hurt others (their damage has no player as the source)
const PLAYER_TOOLS = new Set(["minecraft:tnt", "minecraft:tnt_minecart", "minecraft:ender_crystal", "minecraft:end_crystal", "minecraft:fireworks_rocket", "minecraft:arrow", "minecraft:thrown_trident", "minecraft:splash_potion", "minecraft:lingering_potion", "minecraft:wind_charge_projectile"]);
const EXPLOSION = /explosion/i;
const FIRE = /^fire/i;
world.beforeEvents.entityHurt.subscribe((ev) => {
  const t = ev.hurtEntity;
  if (t?.typeId !== "minecraft:player") return;
  const src = ev.damageSource;
  const a = src?.damagingEntity;
  const cause = String(src?.cause ?? "");
  // a Peaceful player can't hurt other players
  if (a?.typeId === "minecraft:player" && a.id !== t.id && active.has(a.id)) {
    ev.cancel = true;
    system.run(() => {
      try {
        notify(a, "§aYou are Peaceful: no hitting players");
      } catch {}
    });
    return;
  }
  if (!active.has(t.id)) return;
  // a Peaceful player: nothing from players
  let blocked = false;
  if (a?.typeId === "minecraft:player") blocked = true;
  else if (a && PLAYER_TOOLS.has(a.typeId)) blocked = true;
  else if (!a && EXPLOSION.test(cause)) blocked = true; // beds, respawn anchors, TNT without a source
  else if (FIRE.test(cause) && (fireUntil.get(t.id) ?? 0) > Date.now()) blocked = true; // Fire Aspect / Flame
  if (!blocked) return;
  ev.cancel = true;
  if (a?.typeId === "minecraft:player" || (a && PLAYER_TOOLS.has(a.typeId))) {
    fireUntil.set(t.id, Date.now() + 8000);
    system.run(() => {
      try {
        t.extinguishFire();
      } catch {}
      try {
        if (a?.typeId === "minecraft:player" && a.isValid) notify(a, `§a${t.name} is Peaceful`);
      } catch {}
    });
  }
});

// ---------------------------------------------------------------- /settings → ☮ Peaceful
/** the item in /settings (only for those who may use it) */
export function peaceItem(p) {
  const s = state(p);
  const left = s.at ? Math.max(0, Math.ceil((s.at - Date.now()) / 1000)) : 0;
  const g = giver(p);
  return {
    icon: "textures/items/totem",
    name: `§a§l☮ Peaceful${s.at ? ` §r§e(${left}s)` : ""}`,
    lore: ["§7Players can't hurt you and", "§7you can't hurt players.", s.at ? `§e${s.to ? "ON" : "OFF"} in ${left}s` : "", g && !ownRank(p) ? `§7Given by §f${g.name}` : "", "", "§eClick to open"].filter(Boolean),
  };
}
export const peaceOn = (p) => !!state(p).on;

export function openPeace(player, back) {
  if (!canPeace(player)) return fail(player, "Peaceful is for §cNETHERITE§r and higher ranks. §e/ranks");
  const s = state(player);
  const now = Date.now();
  const left = s.at ? Math.max(0, Math.ceil((s.at - now) / 1000)) : 0;
  const reopen = (p) => openPeace(p, back);
  const f = new ChestForm("§8§l☮ Peaceful");
  f.set(4, {
    icon: "textures/items/totem",
    name: "§a§l☮ Peaceful",
    lore: [
      "§a✔ §7No player can hurt you:",
      "§7  sword, axe, spear, mace, bow,",
      "§7  crossbow, trident, TNT, crystals,",
      "§7  beds, Fire Aspect...",
      "§a✔ §7You can still fight monsters",
      "§c✘ §7You can't hurt players",
      "",
      "§7Switching ON or OFF takes",
      "§f1 minute§7 (stay calm!).",
      "",
      "§c⚠ It doesn't work in the ARENA",
      "§c  or in events: you can die there!",
    ],
  });
  f.set(20, {
    icon: s.at ? "textures/smp/pane_yellow" : s.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: !!s.on,
    name: s.at ? `§e§l⏳ ${s.to ? "ON" : "OFF"} in ${left}s` : s.on ? "§a§l☮ Peaceful: ON" : "§c§l☮ Peaceful: OFF",
    lore: s.at ? ["§7Click to cancel the change"] : s.on ? ["§7Click to switch OFF", "§7(after 1 minute)"] : ["§7Click to switch ON", "§7(after 1 minute)", "", "§c⚠ Not in the arena / events"],
    onClick: (p) => {
      const x = state(p);
      if (x.at) {
        setState(p, { on: !!x.on });
        ok(p, "The change is cancelled.");
      } else {
        setState(p, { on: !!x.on, to: !x.on, at: Date.now() + DELAY });
        ok(p, x.on ? "☮ Peaceful goes §cOFF§r in 1 minute." : "☮ Peaceful goes §aON§r in 1 minute. §c⚠ It doesn't work in the arena.");
      }
      reopen(p);
    },
  });
  if (ownRank(player)) {
    const fr = friendOf(player);
    f.set(24, {
      icon: fr ? headIcon(fr.name) : "textures/smp/pane_gray",
      name: "§b§l🤝 Give it to a Friend",
      lore: ["§7One friend can use Peaceful", "§7too (they switch it on in", "§7their own /settings).", "", fr ? `§7Now: §f${fr.name}` : "§7Nobody yet", "", fr ? "§eClick to change / remove" : "§eClick to choose"],
      onClick: (p) => pickFriend(p, reopen),
    });
  } else {
    const g = giver(player);
    if (g) f.set(24, { icon: headIcon(g.name), name: `§b§l🤝 Given by ${g.name}`, lore: ["§7Your friend gave you Peaceful."] });
  }
  if (back) f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function setFriend(owner, target) {
  const g = grants();
  const old = friendOf(owner);
  if (old) delete g[old.id];
  if (target) {
    // a player has only one giver: the newest one
    for (const [k, v] of Object.entries(g)) if (k === target.id && v.id !== owner.id) delete g[k];
    g[target.id] = { id: owner.id, name: owner.name };
    owner.setDynamicProperty(FRIEND, JSON.stringify({ id: target.id, name: target.name }));
  } else owner.setDynamicProperty(FRIEND, undefined);
  saveGrants(g);
}
function pickFriend(player, back) {
  const fr = friendOf(player);
  const others = world.getAllPlayers().filter((q) => q.id !== player.id && q.id !== fr?.id);
  const f = new ChestForm("§8§l🤝 Peaceful for a Friend");
  f.set(4, { icon: "textures/items/totem", name: "§a§lPick ONE friend", lore: ["§7They can use Peaceful with", "§7you (only one friend)."] });
  if (!others.length) f.set(22, { icon: "textures/smp/pane_gray", name: "§7§lNobody else online" });
  others.slice(0, INNER_SLOTS.length).forEach((q, i) => {
    f.set(INNER_SLOTS[i], {
      icon: headIcon(q.name),
      name: `§b§l${q.name}`,
      lore: fr ? [`§7Instead of §f${fr.name}`, "", "§eClick to give"] : ["§eClick to give"],
      onClick: (p) => {
        if (!ownRank(p)) return fail(p, "Peaceful is for NETHERITE and higher ranks.");
        setFriend(p, q);
        ok(p, `§e${q.name}§r can use ☮ Peaceful now (in their /settings).`);
        try {
          if (q.isValid) {
            q.sendMessage(`§a☮ §e${p.name}§a gave you Peaceful mode!§r §7Switch it on in §e/settings§7.`);
            q.playSound("random.orb");
          }
        } catch {}
        log("ITEM", p.name, `gave peaceful to ${q.name}`);
        back(p);
      },
    });
  });
  if (fr)
    f.set(51, {
      icon: "textures/smp/pane_red",
      name: `§c§lRemove ${fr.name}`,
      lore: ["§7Their Peaceful goes off."],
      onClick: (p) => {
        setFriend(p, null);
        ok(p, `§e${fr.name}§r can't use Peaceful any more.`);
        back(p);
      },
    });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}
