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
//  BOUNTIES — /bounty (and /menu → Bounties, admin: /opr → Bounties)
//   • put money on a player's head (from $1,000). Several players can add to
//     the same bounty: it grows. The money is taken right away.
//   • whoever KILLS that player (a real kill by a player) gets it all.
//     Not the target himself, not a member of the target's clan, not in an
//     arena / Sumo / Death Fight (those are no real deaths anyway).
//   • a red line "🎯 BOUNTY $X" above the target's head, a title for the
//     target when a bounty is put on them, the whole server is told about
//     big bounties and every claim
//   • /bounty: the most wanted (top 45), put a bounty, your own bounty
//   • admin: on/off, the lowest bounty, a tax (default 0%), remove a bounty
//     (the money goes back to who paid it, also offline: on their next join)
// ======================================================================
export const bountyDefaults = { bountyOn: true, bountyMin: 1000, bountyTax: 0, bountyAnnounce: 50000 };
const cfg = () => ({ ...bountyDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const KEY = "smp:bounties";

let cache = null;
function all() {
  if (!cache) {
    try {
      cache = JSON.parse(world.getDynamicProperty(KEY) ?? "{}");
    } catch {
      cache = {};
    }
  }
  return cache;
}
function save(b) {
  cache = b;
  world.setDynamicProperty(KEY, JSON.stringify(b));
}
const keyOf = (name) => String(name).toLowerCase();
/** the bounty on this player ($, 0 = none) — for the name above the head */
export function bountyOf(p) {
  return all()[keyOf(p.name)]?.total ?? 0;
}
export const bountyLine = (n) => `§c§l🎯 BOUNTY §r§6$${Math.floor(n).toLocaleString("en-US")}`;
setTagExtra((p) => {
  const n = cfg().bountyOn ? bountyOf(p) : 0;
  return n ? bountyLine(n) : "";
});
const sorted = () => Object.values(all()).sort((a, b) => b.total - a.total);

// ---------------------------------------------------------------- putting a bounty
export async function placeBounty(player, target, goBack) {
  const c = cfg();
  if (!c.bountyOn) return fail(player, "Bounties are turned off.");
  if (!target?.isValid) return fail(player, "That player left.");
  if (target.id === player.id) return fail(player, "You can't put a bounty on yourself.");
  const now = all()[keyOf(target.name)]?.total ?? 0;
  const res = await showForced(player, new ModalFormData().title(`🎯 Bounty on ${target.name}`)
    .textField(`${now ? `Bounty now: ${fmt(now).replace(/§./g, "")}\n` : ""}Your money: ${fmt(getMoney(player)).replace(/§./g, "")}\n\nHow much do you add? (at least $${c.bountyMin.toLocaleString("en-US")})`, String(c.bountyMin), { defaultValue: String(c.bountyMin) }));
  if (!res || res.canceled) return goBack?.(player);
  const n = Math.floor(Number(String(res.formValues[0]).replace(/[^0-9]/g, "")));
  if (!Number.isFinite(n) || n < c.bountyMin) return fail(player, `The lowest bounty is ${fmt(c.bountyMin)}.`);
  if (n > 1e9) return fail(player, "That is too much.");
  if (!target.isValid) return fail(player, "That player left.");
  if (!takeMoney(player, n)) return fail(player, `You don't have ${fmt(n)}.`);
  moneyFx(player, n, true);
  const add = Math.floor(n * (1 - Math.max(0, Math.min(50, c.bountyTax)) / 100)); // the tax leaves the server
  const b = all();
  const k = keyOf(target.name);
  const e = (b[k] ??= { name: target.name, id: target.id, total: 0, by: {}, since: Date.now() });
  e.name = target.name;
  e.total += add;
  e.by[player.name] = (e.by[player.name] ?? 0) + add;
  save(b);
  ok(player, `🎯 You put §6${fmt(add)}§r on §c${target.name}§r's head! §7(now ${fmt(e.total)})`);
  try {
    target.onScreenDisplay.setTitle("§c§l🎯 BOUNTY!", { subtitle: `§7There is §6${fmt(e.total)}§7 on your head`, fadeInDuration: 5, stayDuration: 50, fadeOutDuration: 10 });
    target.playSound("mob.wither.spawn", { volume: 0.4, pitch: 1.4 });
    notify(target, `BOUNTY on you: $${e.total.toLocaleString("en-US")}`, "r");
    target.sendMessage(`§c§l🎯 §r§e${player.name}§c put §6${fmt(add)}§c on your head! §7Total: §6${fmt(e.total)}§7. Watch out!`);
  } catch {}
  if (e.total >= c.bountyAnnounce) world.sendMessage(`§c§l🎯 WANTED: §r§f${target.name} §7— bounty §6${fmt(e.total)}§7. Kill them to claim it!`);
  log("PAY", player.name, `bounty ${add} on ${target.name} (total ${e.total})`);
}

// ---------------------------------------------------------------- claiming
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (deadEntity?.typeId !== "minecraft:player") return;
  const k = keyOf(deadEntity.name);
  const e = all()[k];
  if (!e || !cfg().bountyOn) return;
  const killer = damageSource?.damagingEntity;
  if (killer?.typeId !== "minecraft:player" || killer.id === deadEntity.id) return;
  // not between clan mates (no "my friend kills me and keeps it")
  const ca = deadEntity.getDynamicProperty("smp:clan"), cb = killer.getDynamicProperty("smp:clan");
  if (ca && ca === cb) {
    killer.sendMessage("§7No bounty from a clan mate.");
    return;
  }
  // not in an arena / Sumo / event (none of those are real deaths)
  if (deadEntity.getDynamicProperty("smp:arena") || deadEntity.getDynamicProperty("smp:sumo")) return;
  try {
    if (inEvent(deadEntity)) return;
  } catch {}
  const b = all();
  delete b[k];
  save(b);
  system.run(() => {
    try {
      addMoney(killer, e.total);
      moneyFx(killer, e.total);
      killer.onScreenDisplay.setTitle("§6§l🎯 BOUNTY CLAIMED", { subtitle: `§a+${fmt(e.total)}`, fadeInDuration: 3, stayDuration: 50, fadeOutDuration: 10 });
      killer.playSound("random.levelup");
      notify(killer, `Bounty claimed: +$${e.total.toLocaleString("en-US")}`, "y");
    } catch {}
    world.sendMessage(`§6§l🎯 ${killer.name}§r§6 claimed the bounty on §c${e.name}§6: §a${fmt(e.total)}§6!`);
    log("PAY", killer.name, `claimed the bounty on ${e.name} (${e.total})`);
  });
});

// money given back by an admin to somebody offline: on their next join
const REFUND = "smp:bounty_refund";
function refunds() {
  try {
    return JSON.parse(world.getDynamicProperty(REFUND) ?? "{}");
  } catch {
    return {};
  }
}
function refund(name, n) {
  const p = world.getAllPlayers().find((q) => q.name === name);
  if (p) {
    addMoney(p, n);
    p.sendMessage(`§a✔ A bounty was removed: §6${fmt(n)}§a back.`);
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
    player.sendMessage(`§a✔ A bounty you paid was removed: §6${fmt(n)}§a back.`);
  }, 40);
});
// the bounty keeps the name up to date
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  const e = all()[keyOf(player.name)];
  if (e && e.id !== player.id) {
    e.id = player.id;
    save(all());
  }
});

// ---------------------------------------------------------------- /bounty
export function openBounty(player, goBack) {
  const c = cfg();
  const f = new ChestForm("§8§l🎯 Bounties");
  const list = sorted();
  const mine = all()[keyOf(player.name)];
  f.set(4, {
    icon: icon("minecraft:target"),
    name: "§c§l🎯 Most Wanted",
    lore: ["§7Kill a wanted player", "§7to get their bounty!", "", `§7Bounties now: §f${list.length}`, `§7Total: §6${fmt(list.reduce((s, e) => s + e.total, 0))}`],
  });
  // top 1-3 on the top row, the rest below
  const TOP = [11, 13, 15];
  const REST = [];
  for (let r = 2; r <= 4; r++) for (let col = 1; col <= 7; col++) REST.push(r * 9 + col);
  const medal = ["§6§l#1 ", "§f§l#2 ", "§c§l#3 "];
  list.slice(0, 3 + REST.length).forEach((e, i) => {
    const online = world.getAllPlayers().some((q) => keyOf(q.name) === keyOf(e.name));
    const top = Object.entries(e.by).sort((a, b) => b[1] - a[1]).slice(0, 4);
    f.set(i < 3 ? TOP[i] : REST[i - 3], {
      icon: headIcon(e.name),
      name: `${i < 3 ? medal[i] : `§7#${i + 1} `}§c${e.name}`,
      green: i === 0,
      lore: [`§6${fmt(e.total)}`, online ? "§a● Online" : "§8● Offline", "", "§7Paid by:", ...top.map(([n, v]) => `§f${n} §7${fmt(v)}`), "", "§eClick to add more"],
      onClick: (p) => {
        const t = world.getAllPlayers().find((q) => keyOf(q.name) === keyOf(e.name));
        if (!t) return fail(p, "You can add only while they are online.");
        placeBounty(p, t, (q) => openBounty(q, goBack));
      },
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:paper"), name: "§7Nobody is wanted right now", lore: ["§7Be the first: put a bounty!"] });
  f.set(48, {
    icon: icon("minecraft:gold_ingot"),
    name: "§c§lPut a Bounty",
    lore: ["§7Choose an online player", `§7(at least ${fmt(c.bountyMin)})`, c.bountyTax ? `§7Tax: §f${c.bountyTax}%` : "", "", "§eClick to choose"],
    onClick: (p) => pickTarget(p, goBack),
  });
  f.set(50, {
    icon: headIcon(player.name),
    name: "§f§lYour Bounty",
    lore: mine ? [`§c${fmt(mine.total)} §7on your head!`, "§7Stay alive..."] : ["§aNo bounty on you"],
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
function pickTarget(player, goBack) {
  if (!cfg().bountyOn) return fail(player, "Bounties are turned off.");
  const f = new ChestForm("§8§l🎯 Put a Bounty on...");
  const others = world.getAllPlayers().filter((q) => q.id !== player.id).slice(0, 36);
  others.forEach((t, i) => {
    const now = bountyOf(t);
    f.set(9 + i, { icon: headIcon(t.name), name: `§f§l${t.name}`, lore: [now ? `§7Bounty now: §6${fmt(now)}` : "§7No bounty yet", "", "§eClick to choose"], onClick: (p) => placeBounty(p, t, (q) => openBounty(q, goBack)) });
  });
  if (!others.length) f.set(22, { icon: headIcon("x"), name: "§7Nobody else is online" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openBounty(p, goBack) });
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
  f.set(4, { icon: icon("minecraft:target"), name: "§c§lBounties", lore: [`§7Now: §f${sorted().length}`, `§7Lowest: §6${fmt(c.bountyMin)} §7· Tax: §f${c.bountyTax}%`, `§7Told to everybody from §6${fmt(c.bountyAnnounce)}`] });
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
    lore: ["§7Lowest bounty, tax, when", "§7everybody is told", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Bounties")
        .textField("Lowest bounty ($)", "1000", { defaultValue: String(c.bountyMin) })
        .slider("Tax (% that leaves the server)", 0, 50, { valueStep: 5, defaultValue: c.bountyTax })
        .textField("Tell everybody from ($)", "50000", { defaultValue: String(c.bountyAnnounce) }));
      if (res && !res.canceled) {
        const num = (v, d) => {
          const n = Math.floor(Number(String(v).replace(/[^0-9]/g, "")));
          return Number.isFinite(n) && n >= 0 ? n : d;
        };
        saveSettings({ ...getSettings(), bountyMin: Math.max(1, num(res.formValues[0], c.bountyMin)), bountyTax: Number(res.formValues[1]), bountyAnnounce: num(res.formValues[2], c.bountyAnnounce) });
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
  sorted().slice(0, 36).forEach((e, i) => {
    f.set(9 + i, {
      icon: headIcon(e.name),
      name: `§c${e.name} §6${fmt(e.total)}`,
      lore: ["§cClick to remove (money back)"],
      onClick: (p) => {
        if (!isStaff(p)) return;
        const b = all();
        const x = b[keyOf(e.name)];
        if (x) {
          delete b[keyOf(e.name)];
          save(b);
          for (const [n, v] of Object.entries(x.by)) refund(n, v);
          log("ADMIN", p.name, `removed the bounty on ${e.name} (${x.total}, refunded)`);
          ok(p, `Bounty on ${e.name} removed, money given back.`);
        }
        removePage(p, goBack);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openBountyAdmin(p, goBack) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
