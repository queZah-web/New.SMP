import { system, world } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt, headIcon } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { getMoney, takeMoney, addMoney } from "./economy.js";
import { isStaff, setTagExtra } from "./ranks.js";
import { notify, moneyFx } from "./notify.js";
import { log } from "./logs.js";
import { inEvent } from "./events.js";

// ======================================================================
//  BOUNTIES (contracts) — /bounty (and /menu → Bounties, admin: /opr → Bounties)
//   • a player PUTS a bounty on an online player: the money ($1,000+) is
//     taken, and a time is chosen (1 hour ... 3 days)
//   • the whole chat is told: who is wanted and for how much
//   • other players ACCEPT the bounty (the "job") in /bounty. Only a player
//     who accepted it gets the money when they kill the target.
//   • nobody killed the target in time? The money goes BACK to who paid
//     (also offline: on their next join)
//   • the one who paid can BLOCK players: a blocked player can't accept it
//     (a friend of the target, ...). Blocking one who accepted removes them.
//   • can't accept: the target, the one who paid, a clan mate of the target
//   • no money for kills in arenas / Sumo / events
//   • the one who paid can cancel it (money back) while nobody accepted it
//   • a red line "🎯 BOUNTY $X" above the target's head (all bounties on them)
// ======================================================================
export const bountyDefaults = { bountyOn: true, bountyMin: 1000, bountyTax: 0 };
const cfg = () => ({ ...bountyDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const KEY = "smp:bounty_c";
const OLD = "smp:bounties";
const MAX_ALL = 90, MAX_MINE = 5, MAX_HUNTERS = 12;
const TIMES = [[1, "1 hour"], [3, "3 hours"], [6, "6 hours"], [12, "12 hours"], [24, "1 day"], [72, "3 days"]];
const keyOf = (name) => String(name ?? "").toLowerCase();
const same = (a, b) => keyOf(a) === keyOf(b);
const online = (name) => world.getAllPlayers().find((q) => same(q.name, name));
const left = (ms) => {
  const m = Math.max(0, Math.ceil(ms / 60000));
  return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

// contract: { id, tgt, by, amt, t, end, hunters: [names], ban: [names], anon }
let cache = null;
function all() {
  if (cache) return cache;
  try {
    cache = JSON.parse(world.getDynamicProperty(KEY) ?? "[]");
  } catch {
    cache = [];
  }
  // the old bounties (before contracts): each payer gets a 1-day contract
  try {
    const old = JSON.parse(world.getDynamicProperty(OLD) ?? "null");
    if (old) {
      for (const e of Object.values(old)) {
        for (const [by, amt] of Object.entries(e.by ?? {})) cache.push({ id: newId(), tgt: e.name, by, amt, t: Date.now(), end: Date.now() + 86400000, hunters: [], ban: [] });
      }
      world.setDynamicProperty(OLD, undefined);
      world.setDynamicProperty(KEY, JSON.stringify(cache));
    }
  } catch {}
  return cache;
}
function save(list) {
  cache = list;
  world.setDynamicProperty(KEY, JSON.stringify(list));
}
const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1e5).toString(36);
const live = () => all().filter((c) => c.end > Date.now());
const find = (id) => all().find((c) => c.id === id && c.end > Date.now());
/** all the money on this player's head ($, 0 = none) */
export function bountyOf(p) {
  return live().filter((c) => same(c.tgt, p.name)).reduce((s, c) => s + c.amt, 0);
}
export const bountyLine = (n) => `§c§l🎯 BOUNTY §r§6$${Math.floor(n).toLocaleString("en-US")}`;
setTagExtra((p) => {
  const n = cfg().bountyOn ? bountyOf(p) : 0;
  return n ? bountyLine(n) : "";
});
const clanOf = (name) => online(name)?.getDynamicProperty("smp:clan");

/** why this player can't accept (or null) */
function cantAccept(p, c) {
  if (same(p.name, c.tgt)) return "It's a bounty on you!";
  if (same(p.name, c.by)) return "It's your own bounty.";
  if (c.ban.some((n) => same(n, p.name))) return "You are blocked from this bounty.";
  const a = p.getDynamicProperty("smp:clan"), b = clanOf(c.tgt);
  if (a && a === b) return "The target is in your clan.";
  if (c.hunters.length >= MAX_HUNTERS) return "Too many hunters already.";
  return null;
}

// ---------------------------------------------------------------- money back
const REFUND = "smp:bounty_refund";
function refunds() {
  try {
    return JSON.parse(world.getDynamicProperty(REFUND) ?? "{}");
  } catch {
    return {};
  }
}
function refund(name, n, why) {
  const p = online(name);
  if (p) {
    addMoney(p, n);
    p.sendMessage(`§a✔ ${why}: §6${fmt(n)}§a back.`);
    return;
  }
  const r = refunds();
  r[keyOf(name)] = (r[keyOf(name)] ?? 0) + n;
  world.setDynamicProperty(REFUND, JSON.stringify(r));
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  const r = refunds();
  const n = r[keyOf(player.name)];
  if (!n) return;
  delete r[keyOf(player.name)];
  world.setDynamicProperty(REFUND, JSON.stringify(r));
  system.runTimeout(() => {
    if (!player.isValid) return;
    addMoney(player, n);
    player.sendMessage(`§a✔ Bounties you paid ended without a kill: §6${fmt(n)}§a back.`);
  }, 40);
});
// time is up: the money goes back
system.runInterval(() => {
  if (!cache && !world.getDynamicProperty(KEY) && !world.getDynamicProperty(OLD)) return;
  const now = Date.now();
  const gone = all().filter((c) => c.end <= now);
  if (!gone.length) return;
  save(all().filter((c) => c.end > now));
  for (const c of gone) {
    refund(c.by, c.amt, `Nobody killed §c${c.tgt}§a in time — your bounty`);
    log("PAY", c.by, `bounty on ${c.tgt} ended, $${c.amt} back`);
    try {
      online(c.tgt)?.sendMessage(`§a🎯 A bounty on you (§6${fmt(c.amt)}§a) ended. You survived!`);
      for (const h of c.hunters) online(h)?.sendMessage(`§7🎯 The bounty on §c${c.tgt}§7 ended (time is up).`);
    } catch {}
  }
}, 200);

// ---------------------------------------------------------------- putting a bounty
export async function placeBounty(player, target, goBack) {
  const c = cfg();
  if (!c.bountyOn) return fail(player, "Bounties are turned off.");
  if (!target?.isValid) return fail(player, "That player left.");
  if (target.id === player.id) return fail(player, "You can't put a bounty on yourself.");
  if (live().filter((x) => same(x.by, player.name)).length >= MAX_MINE) return fail(player, `You can have ${MAX_MINE} bounties at a time.`);
  if (live().length >= MAX_ALL) return fail(player, "There are too many bounties right now, try later.");
  const now = bountyOf(target);
  const res = await showForced(player, new ModalFormData().title(`🎯 Bounty on ${target.name}`)
    .textField(`${now ? `Bounty on them now: ${fmt(now).replace(/§./g, "")}\n` : ""}Your money: ${fmt(getMoney(player)).replace(/§./g, "")}\n\nHow much? (at least $${c.bountyMin.toLocaleString("en-US")})`, String(c.bountyMin), { defaultValue: String(c.bountyMin) })
    .dropdown("Time to kill them (or your money comes back)", TIMES.map((t) => t[1]), { defaultValueIndex: 4 })
    .toggle("Hide my name", { defaultValue: false }));
  if (!res || res.canceled) return goBack?.(player);
  const n = Math.floor(Number(String(res.formValues[0]).replace(/[^0-9]/g, "")));
  const hours = TIMES[Number(res.formValues[1])]?.[0] ?? 24;
  const anon = !!res.formValues[2];
  if (!Number.isFinite(n) || n < c.bountyMin) return fail(player, `The lowest bounty is ${fmt(c.bountyMin)}.`);
  if (n > 1e9) return fail(player, "That is too much.");
  if (!target.isValid) return fail(player, "That player left.");
  if (live().filter((x) => same(x.by, player.name)).length >= MAX_MINE) return fail(player, `You can have ${MAX_MINE} bounties at a time.`);
  if (!takeMoney(player, n)) return fail(player, `You don't have ${fmt(n)}.`);
  moneyFx(player, n, true);
  const amt = Math.floor(n * (1 - Math.max(0, Math.min(50, c.bountyTax)) / 100)); // the tax leaves the server
  const e = { id: newId(), tgt: target.name, by: player.name, amt, t: Date.now(), end: Date.now() + hours * 3600000, hunters: [], ban: [], anon };
  save([...all(), e]);
  ok(player, `🎯 Bounty of §6${fmt(amt)}§r on §c${target.name}§r for §f${TIMES.find((t) => t[0] === hours)[1]}§r. §7Block players in /bounty → your bounty.`);
  const total = bountyOf(target);
  try {
    target.onScreenDisplay.setTitle("§c§l🎯 BOUNTY!", { subtitle: `§7There is §6${fmt(total)}§7 on your head`, fadeInDuration: 5, stayDuration: 50, fadeOutDuration: 10 });
    target.playSound("mob.wither.spawn", { volume: 0.4, pitch: 1.4 });
    notify(target, `BOUNTY on you: $${total.toLocaleString("en-US")}`, "r");
  } catch {}
  world.sendMessage(`§c§l🎯 BOUNTY! §r§f${target.name} §7is wanted: §6${fmt(amt)}§7${anon ? "" : ` (by §f${player.name}§7)`} for §f${TIMES.find((t) => t[0] === hours)[1]}§7.${total > amt ? ` Total on them: §6${fmt(total)}§7.` : ""} §eAccept it in /bounty and hunt them!`);
  log("PAY", player.name, `bounty $${amt} on ${target.name} for ${hours}h`);
  goBack?.(player);
}

// ---------------------------------------------------------------- claiming
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (deadEntity?.typeId !== "minecraft:player" || !cfg().bountyOn) return;
  const on = live().filter((c) => same(c.tgt, deadEntity.name));
  if (!on.length) return;
  const killer = damageSource?.damagingEntity;
  if (killer?.typeId !== "minecraft:player" || killer.id === deadEntity.id) return;
  // not in an arena / Sumo / event (none of those are real deaths)
  if (deadEntity.getDynamicProperty("smp:arena") || deadEntity.getDynamicProperty("smp:sumo")) return;
  try {
    if (inEvent(deadEntity)) return;
  } catch {}
  const ca = deadEntity.getDynamicProperty("smp:clan"), cb = killer.getDynamicProperty("smp:clan");
  if (ca && ca === cb) return;
  // only the bounties this killer accepted (and is not blocked from)
  const mine = on.filter((c) => c.hunters.some((h) => same(h, killer.name)) && !c.ban.some((b) => same(b, killer.name)));
  if (!mine.length) {
    system.run(() => killer.isValid && killer.sendMessage(`§7🎯 §c${deadEntity.name}§7 has a bounty, but you didn't accept it. §eAccept it in /bounty first!`));
    return;
  }
  const ids = new Set(mine.map((c) => c.id));
  save(all().filter((c) => !ids.has(c.id)));
  const total = mine.reduce((s, c) => s + c.amt, 0);
  system.run(() => {
    try {
      addMoney(killer, total);
      moneyFx(killer, total);
      killer.playSound("random.levelup");
      notify(killer, `Bounty claimed: +$${total.toLocaleString("en-US")}`, "y");
    } catch {}
    world.sendMessage(`§6§l🎯 ${killer.name}§r§6 killed §c${deadEntity.name}§6 and claimed the bounty: §a${fmt(total)}§6!`);
    for (const c of mine) {
      try {
        online(c.by)?.sendMessage(`§a🎯 Your bounty on §c${c.tgt}§a is done: §e${killer.name}§a got them.`);
        for (const h of c.hunters) if (!same(h, killer.name)) online(h)?.sendMessage(`§7🎯 §e${killer.name}§7 was faster: the bounty on §c${c.tgt}§7 is gone.`);
      } catch {}
    }
    log("PAY", killer.name, `claimed bounties on ${deadEntity.name} ($${total})`);
  });
});

// ---------------------------------------------------------------- /bounty
// view: 0 = all, 1 = the ones I put, 2 = the ones I hunt
export function openBounty(player, goBack, view = 0) {
  const c = cfg();
  const re = (p, v = view) => openBounty(p, goBack, v);
  const f = new ChestForm("§8§l🎯 Bounties");
  let list = live().sort((a, b) => b.amt - a.amt);
  const everything = list;
  if (view === 1) list = list.filter((x) => same(x.by, player.name));
  if (view === 2) list = list.filter((x) => x.hunters.some((h) => same(h, player.name)));
  f.set(4, {
    icon: icon("minecraft:target"),
    name: "§c§l🎯 Bounties",
    lore: ["§71. Accept a bounty (click it)", "§72. Kill the target in time", "§73. The money is yours!", "", "§7Not killed in time? The money", "§7goes back to who paid it.", "", `§7Bounties now: §f${everything.length}`, `§7Total: §6${fmt(everything.reduce((s, e) => s + e.amt, 0))}`],
  });
  const SLOTS = [];
  for (let r = 1; r <= 4; r++) for (let col = 1; col <= 7; col++) SLOTS.push(r * 9 + col);
  list.slice(0, SLOTS.length).forEach((e, i) => {
    const hunting = e.hunters.some((h) => same(h, player.name));
    const mine = same(e.by, player.name);
    const why = cantAccept(player, e);
    f.set(SLOTS[i], {
      icon: headIcon(e.tgt),
      name: `§c§l${e.tgt} §r§6${fmt(e.amt)}`,
      green: hunting,
      lore: [
        online(e.tgt) ? "§a● Online" : "§8● Offline",
        `§7Paid by: §f${e.anon && !mine ? "§8(hidden)" : e.by}`,
        `§7Time left: §f${left(e.end - Date.now())}`,
        `§7Hunters: §f${e.hunters.length}`,
        "",
        mine ? "§b✦ Your bounty §7(click to manage)" : hunting ? "§a✔ You accepted it — go get them!" : why ? `§c${why}` : "§eClick to accept",
      ],
      onClick: (p) => openContract(p, e.id, (q) => re(q)),
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:paper"), name: view ? "§7Nothing here" : "§7Nobody is wanted right now", lore: view ? [] : ["§7Be the first: put a bounty!"] });
  f.set(47, {
    icon: icon("minecraft:gold_ingot"),
    name: "§c§lPut a Bounty",
    lore: ["§7Choose an online player", `§7(at least ${fmt(c.bountyMin)})`, "§7and a time: if nobody kills", "§7them, your money comes back.", c.bountyTax ? `§7Tax: §f${c.bountyTax}%` : "", "", "§eClick to choose"].filter((x) => x !== ""),
    onClick: (p) => pickTarget(p, (q) => re(q)),
  });
  const V = [["§f§lAll Bounties", "minecraft:target"], ["§b§lMy Bounties §7(I paid)", "minecraft:writable_book"], ["§a§lMy Hunts §7(I accepted)", "minecraft:iron_sword"]];
  [48, 50, 51].forEach((s, v) => {
    const n = v === 0 ? everything.length : v === 1 ? everything.filter((x) => same(x.by, player.name)).length : everything.filter((x) => x.hunters.some((h) => same(h, player.name))).length;
    f.set(s, { icon: icon(V[v][1]), green: view === v, name: `${V[v][0]}${view === v ? " §r§a✔" : ""}`, lore: [`§f${n}`, view === v ? "" : "§eClick to show"].filter(Boolean), onClick: (p) => re(p, v) });
  });
  const onMe = bountyOf(player);
  f.set(49, { icon: headIcon(player.name), name: "§f§lOn Your Head", lore: onMe ? [`§c${fmt(onMe)} §7on your head!`, "§7Stay alive..."] : ["§aNo bounty on you"] });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

function openContract(player, id, back) {
  const e = find(id);
  if (!e) return fail(player, "That bounty is gone."), back(player);
  const re = (p) => openContract(p, id, back);
  const mine = same(e.by, player.name);
  const hunting = e.hunters.some((h) => same(h, player.name));
  const f = new ChestForm(`§8§l🎯 Bounty on ${e.tgt}`);
  f.set(13, {
    icon: headIcon(e.tgt),
    name: `§c§l${e.tgt}`,
    lore: [`§6${fmt(e.amt)}`, online(e.tgt) ? "§a● Online" : "§8● Offline", `§7Paid by: §f${e.anon && !mine ? "§8(hidden)" : e.by}`, `§7Time left: §f${left(e.end - Date.now())}`, "", `§7Hunters (${e.hunters.length}):`, ...e.hunters.slice(0, 8).map((h) => `§f ${h}`)],
  });
  if (mine) {
    f.set(29, { icon: icon("minecraft:barrier"), name: "§c§lBlock a Player", lore: ["§7They can't accept this bounty", "§7(if they did: they are removed)", "", "§eClick to choose"], onClick: (p) => pickBlock(p, id, re) });
    f.set(31, {
      icon: icon("minecraft:book"),
      name: `§f§lBlocked §7(${e.ban.length})`,
      lore: [...(e.ban.length ? e.ban.slice(0, 10).map((n) => `§c ${n}`) : ["§7Nobody"]), "", e.ban.length ? "§eClick to unblock" : ""].filter(Boolean),
      onClick: (p) => (e.ban.length ? pickUnblock(p, id, re) : re(p)),
    });
    f.set(33, e.hunters.length
      ? { icon: "textures/smp/pane_gray", name: "§7§lCancel", lore: ["§7Somebody accepted it already:", "§7it can't be cancelled now.", `§7It ends in §f${left(e.end - Date.now())}`] }
      : {
        icon: "textures/smp/pane_red",
        name: "§c§lCancel (money back)",
        lore: ["§7Nobody accepted it yet", "", "§eClick to cancel"],
        onClick: (p) => {
          const x = find(id);
          if (!x || !same(x.by, p.name)) return back(p);
          if (x.hunters.length) return fail(p, "Somebody just accepted it."), re(p);
          save(all().filter((c) => c.id !== id));
          addMoney(p, x.amt);
          ok(p, `Bounty on ${x.tgt} cancelled: ${fmt(x.amt)} back.`);
          log("PAY", p.name, `cancelled bounty on ${x.tgt} ($${x.amt} back)`);
          back(p);
        },
      });
  } else if (hunting) {
    f.set(31, { icon: icon("minecraft:iron_sword"), green: true, name: "§a§l✔ You are hunting", lore: [`§7Kill §c${e.tgt}§7 within §f${left(e.end - Date.now())}`, `§7and get §6${fmt(e.amt)}§7!`] });
    f.set(33, {
      icon: "textures/smp/pane_red",
      name: "§c§lGive Up",
      lore: ["§7Stop hunting this bounty", "", "§eClick to give up"],
      onClick: (p) => {
        const x = find(id);
        if (x) {
          x.hunters = x.hunters.filter((h) => !same(h, p.name));
          save(all());
        }
        ok(p, "You stopped hunting.");
        re(p);
      },
    });
  } else {
    const why = cantAccept(player, e);
    f.set(31, why
      ? { icon: "textures/smp/pane_gray", name: "§c§lCan't accept", lore: [`§7${why}`] }
      : {
        icon: "textures/smp/pane_lime",
        green: true,
        name: "§a§lACCEPT the bounty",
        lore: [`§7Kill §c${e.tgt}§7 within §f${left(e.end - Date.now())}`, `§7to get §6${fmt(e.amt)}§7!`, "", "§eClick to accept"],
        onClick: (p) => {
          const x = find(id);
          if (!x) return fail(p, "That bounty is gone."), back(p);
          const no = cantAccept(p, x);
          if (no) return fail(p, no), re(p);
          if (!x.hunters.some((h) => same(h, p.name))) x.hunters.push(p.name);
          save(all());
          ok(p, `🎯 You accepted the bounty on §c${x.tgt}§r (§6${fmt(x.amt)}§r). Go get them!`);
          p.playSound("random.orb");
          try {
            online(x.by)?.sendMessage(`§e🎯 ${p.name}§7 accepted your bounty on §c${x.tgt}§7.`);
            const t = online(x.tgt);
            if (t) {
              t.sendMessage(`§c§l🎯 A hunter accepted a bounty on you! §r§7(${x.hunters.length} hunting)`);
              notify(t, "A HUNTER is after you!", "r");
            }
          } catch {}
          log("PAY", p.name, `accepted the bounty on ${x.tgt} ($${x.amt})`);
          re(p);
        },
      });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
function pickBlock(player, id, back) {
  const e = find(id);
  if (!e || !same(e.by, player.name)) return back(player);
  const f = new ChestForm("§8§lBlock who?");
  // the hunters first, then everybody online
  const names = [...e.hunters, ...world.getAllPlayers().map((q) => q.name)].filter((n, i, a) => !same(n, player.name) && !same(n, e.tgt) && !e.ban.some((b) => same(b, n)) && a.findIndex((m) => same(m, n)) === i).slice(0, 36);
  names.forEach((n, i) => {
    f.set(9 + i, {
      icon: headIcon(n),
      name: `§f§l${n}`,
      lore: [e.hunters.some((h) => same(h, n)) ? "§aHunting now" : "§7Online", "", "§cClick to block"],
      onClick: (p) => {
        const x = find(id);
        if (!x || !same(x.by, p.name)) return back(p);
        if (!x.ban.some((b) => same(b, n))) x.ban.push(n);
        x.hunters = x.hunters.filter((h) => !same(h, n));
        save(all());
        ok(p, `§c${n}§r can't take your bounty on ${x.tgt} now.`);
        online(n)?.sendMessage(`§c🎯 You were blocked from the bounty on ${x.tgt}.`);
        back(p);
      },
    });
  });
  if (!names.length) f.set(22, { icon: headIcon("x"), name: "§7Nobody to block" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.fillGlass();
  f.show(player);
}
function pickUnblock(player, id, back) {
  const e = find(id);
  if (!e || !same(e.by, player.name)) return back(player);
  const f = new ChestForm("§8§lUnblock who?");
  e.ban.slice(0, 36).forEach((n, i) => {
    f.set(9 + i, {
      icon: headIcon(n),
      name: `§c§l${n}`,
      lore: ["§aClick to unblock"],
      onClick: (p) => {
        const x = find(id);
        if (!x || !same(x.by, p.name)) return back(p);
        x.ban = x.ban.filter((b) => !same(b, n));
        save(all());
        ok(p, `${n} can take your bounty again.`);
        back(p);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.fillGlass();
  f.show(player);
}
function pickTarget(player, back) {
  if (!cfg().bountyOn) return fail(player, "Bounties are turned off.");
  const f = new ChestForm("§8§l🎯 Put a Bounty on...");
  const others = world.getAllPlayers().filter((q) => q.id !== player.id).slice(0, 36);
  others.forEach((t, i) => {
    const now = bountyOf(t);
    f.set(9 + i, { icon: headIcon(t.name), name: `§f§l${t.name}`, lore: [now ? `§7Bounty now: §6${fmt(now)}` : "§7No bounty yet", "", "§eClick to choose"], onClick: (p) => placeBounty(p, t, back) });
  });
  if (!others.length) f.set(22, { icon: headIcon("x"), name: "§7Nobody else is online" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: back });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

// ---------------------------------------------------------------- admin
export function openBountyAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = cfg();
  const re = (p) => openBountyAdmin(p, goBack);
  const f = new ChestForm("§4§l🎯 Bounties");
  f.set(4, { icon: icon("minecraft:target"), name: "§c§lBounties", lore: [`§7Now: §f${live().length}`, `§7Lowest: §6${fmt(c.bountyMin)} §7· Tax: §f${c.bountyTax}%`] });
  f.set(20, {
    icon: c.bountyOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§l${c.bountyOn ? "§aON" : "§cOFF"}`,
    lore: ["§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), bountyOn: !c.bountyOn });
      re(p);
    },
  });
  f.set(22, {
    icon: icon("minecraft:gold_ingot"),
    name: "§6§lSettings",
    lore: ["§7Lowest bounty, tax", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Bounties")
        .textField("Lowest bounty ($)", "1000", { defaultValue: String(c.bountyMin) })
        .slider("Tax (% that leaves the server)", 0, 50, { valueStep: 5, defaultValue: c.bountyTax }));
      if (res && !res.canceled) {
        const n = Math.floor(Number(String(res.formValues[0]).replace(/[^0-9]/g, "")));
        saveSettings({ ...getSettings(), bountyMin: Number.isFinite(n) && n >= 1 ? n : c.bountyMin, bountyTax: Number(res.formValues[1]) });
      }
      re(p);
    },
  });
  f.set(24, {
    icon: icon("minecraft:barrier"),
    name: "§c§lRemove a Bounty",
    lore: ["§7The money goes back to who", "§7paid it (offline: next join)", "", "§eClick to choose"],
    onClick: (p) => removePage(p, goBack),
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
function removePage(admin, goBack) {
  if (!isStaff(admin)) return;
  const f = new ChestForm("§4§lRemove a Bounty");
  live().sort((a, b) => b.amt - a.amt).slice(0, 36).forEach((e, i) => {
    f.set(9 + i, {
      icon: headIcon(e.tgt),
      name: `§c${e.tgt} §6${fmt(e.amt)}`,
      lore: [`§7Paid by §f${e.by}`, `§7Ends in §f${left(e.end - Date.now())}`, "", "§cClick to remove (money back)"],
      onClick: (p) => {
        if (!isStaff(p)) return;
        const x = find(e.id);
        if (x) {
          save(all().filter((c) => c.id !== e.id));
          refund(x.by, x.amt, `An admin removed your bounty on ${x.tgt}`);
          log("ADMIN", p.name, `removed the bounty on ${x.tgt} by ${x.by} (${x.amt}, refunded)`);
          ok(p, `Bounty on ${x.tgt} removed, money given back.`);
        }
        removePage(p, goBack);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openBountyAdmin(p, goBack) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
