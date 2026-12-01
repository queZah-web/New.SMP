import { discounted, priceFor } from "./playerranks.js";
import { system, world, Player } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced, GLASS_DARK } from "./chestui.js";
import { addMoney, balanceItem, getMoney, takeMoney } from "./economy.js";
import { getIcon } from "./icons.js";
import { headIcon, ICON, fail, fmt, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";
import { pref } from "./prefs.js";

// ======================================================================
//  CLANS (/clan, clan chat: /cc <message>)
//   * create a clan: name + short TAG + colour (costs a little money)
//   * the [TAG] shows above every member's name
//   * invite online players, they accept / decline from /clan
//   * roles: Leader ♛, Officer ✦, Member
//       officers can invite, kick members, set the clan home
//       the leader can promote / demote, give the clan away, change the
//       settings, take money from the bank and delete the clan
//   * clan home, clan bank (everyone can put money in), clan chat,
//     friendly fire off (members can't hurt each other), top clans
//  Admin: /opr → Edit → Clans
// ======================================================================
export const clanDefaults = { clanOn: true, clanPrice: 5000, clanMax: 10, clanHomeWait: 5 };
export const clcfg = () => ({ ...clanDefaults, ...getSettings() });
const COLORS = [["§b", "Aqua"], ["§a", "Green"], ["§c", "Red"], ["§6", "Gold"], ["§e", "Yellow"], ["§d", "Pink"], ["§9", "Blue"], ["§5", "Purple"], ["§f", "White"], ["§7", "Gray"]];
const ROLE = { leader: "§6♛ Leader", officer: "§b✦ Officer", member: "§7Member" };
const RANK = { leader: 3, officer: 2, member: 1 };

// ---------------------------------------------------------------- data
let cache; // id -> clan
function all() {
  if (cache) return cache;
  cache = new Map();
  try {
    for (const id of JSON.parse(world.getDynamicProperty("smp:clans") ?? "[]")) {
      try {
        const c = JSON.parse(world.getDynamicProperty("smp:clan:" + id) ?? "null");
        if (c) cache.set(id, c);
      } catch {}
    }
  } catch {}
  return cache;
}
function store(c) {
  all().set(c.id, c);
  world.setDynamicProperty("smp:clan:" + c.id, JSON.stringify(c));
  world.setDynamicProperty("smp:clans", JSON.stringify([...all().keys()]));
}
function drop(c) {
  all().delete(c.id);
  world.setDynamicProperty("smp:clan:" + c.id, undefined);
  world.setDynamicProperty("smp:clans", JSON.stringify([...all().keys()]));
}
/** the clan of a player (or undefined) */
export function clanOf(p) {
  const id = p.getDynamicProperty("smp:clan");
  const c = id ? all().get(id) : undefined;
  if (id && (!c || !c.members[p.id])) {
    p.setDynamicProperty("smp:clan", undefined); // kicked / clan deleted while offline
    return undefined;
  }
  return c;
}
/** "[TAG]" in the clan colour — used above names (ranks.js) */
export function clanTagFor(p) {
  try {
    const c = clanOf(p);
    return c ? `§7[${c.color}${c.tag}§7]§r ` : "";
  } catch {
    return "";
  }
}
const role = (c, p) => c.members[p.id]?.r;
const can = (c, p, need) => (RANK[role(c, p)] ?? 0) >= RANK[need];
const online = (c) => world.getAllPlayers().filter((p) => c.members[p.id]);
const tell = (c, msg) => online(c).forEach((p) => p.sendMessage(`${c.color}[${c.tag}]§r ${msg}`));
const membersSorted = (c) => Object.entries(c.members).sort((a, b) => RANK[b[1].r] - RANK[a[1].r] || a[1].j - b[1].j);
function worth(c) {
  return c.bank + online(c).reduce((s, p) => s + getMoney(p), 0);
}

// ---------------------------------------------------------------- invites
const invites = new Map(); // playerId -> [{ clan, from, exp }]
function myInvites(p) {
  const list = (invites.get(p.id) ?? []).filter((i) => i.exp > Date.now() && all().has(i.clan));
  invites.set(p.id, list);
  return list;
}

// ---------------------------------------------------------------- main page
export function openClan(player) {
  if (!clcfg().clanOn) return fail(player, "Clans are turned off.");
  const c = clanOf(player);
  return c ? clanHome(player, c) : noClan(player);
}

function frame(f, color) {
  for (let i = 0; i < 9; i++) f.set(i, { icon: `textures/smp/pane_${color}`, name: "" });
  for (let i = 45; i < 54; i++) f.set(i, { icon: `textures/smp/pane_${color}`, name: "" });
}

function noClan(player) {
  const cfg = clcfg();
  const f = new ChestForm("§8§l⚑ Clans");
  frame(f, "blue");
  const inv = myInvites(player);
  f.set(4, { icon: getIcon("minecraft:white_banner") ?? getIcon("minecraft:shield"), name: "§9§lClans", lore: ["Team up with friends!", "• [TAG] above your names", "• clan home, bank & chat", "• no friendly fire"] });
  f.set(20, {
    icon: getIcon("minecraft:writable_book"),
    name: "§a§lCreate a Clan",
    lore: [`Price: ${priceFor(player, cfg.clanPrice)}`, `Up to ${cfg.clanMax} members`, "", getMoney(player) >= discounted(player, cfg.clanPrice) ? "§eClick to create" : "§cNot enough money"],
    onClick: (p) => createClan(p),
  });
  f.set(22, {
    icon: getIcon("minecraft:paper"),
    amount: Math.max(1, inv.length),
    name: `§e§lInvites §7(${inv.length})`,
    lore: inv.length ? [...inv.map((i) => `§7• ${all().get(i.clan).color}[${all().get(i.clan).tag}] ${all().get(i.clan).name}`), "", "§eClick to see"] : ["§7Nobody invited you yet.", "§7Ask a clan leader for an invite!"],
    onClick: (p) => openInvites(p),
  });
  f.set(24, { icon: getIcon("minecraft:gold_block"), name: "§6§lTop Clans", lore: ["§eClick to see"], onClick: (p) => topClans(p, openClan) });
  f.set(45, balanceItem(player));
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

async function createClan(player) {
  const cfg = clcfg();
  if (clanOf(player)) return openClan(player);
  if (getMoney(player) < discounted(player, cfg.clanPrice)) return fail(player, `Creating a clan costs ${fmt(discounted(player, cfg.clanPrice))}`);
  const res = await showForced(player, new ModalFormData().title("Create a Clan")
    .textField("Clan name (3-16 letters)", "e.g. Shadow Wolves")
    .textField("TAG above names (2-4 letters / numbers)", "e.g. WOLF")
    .dropdown("Colour", COLORS.map(([c, n]) => `${c}${n}`), { defaultValueIndex: 0 }));
  if (!res || res.canceled) return openClan(player);
  const [n, t, col] = res.formValues;
  const name = String(n).replace(/§./g, "").trim().replace(/\s+/g, " ");
  const tag = String(t).replace(/§./g, "").trim().toUpperCase();
  if (name.length < 3 || name.length > 16) return fail(player, "The name must be 3-16 letters."), createClan(player);
  if (!/^[A-Z0-9]{2,4}$/.test(tag)) return fail(player, "The TAG must be 2-4 letters or numbers."), createClan(player);
  for (const c of all().values()) {
    if (c.tag === tag) return fail(player, `The TAG §e${tag}§r is taken.`), createClan(player);
    if (c.name.toLowerCase() === name.toLowerCase()) return fail(player, `The name §e${name}§r is taken.`), createClan(player);
  }
  const clanPrice = discounted(player, cfg.clanPrice);
  if (!takeMoney(player, clanPrice)) return fail(player, `Creating a clan costs ${fmt(clanPrice)}`);
  const c = { id: Date.now().toString(36), name, tag, color: COLORS[col][0], ff: false, bank: 0, home: null, created: Date.now(),
    members: { [player.id]: { n: player.name, r: "leader", j: Date.now() } } };
  store(c);
  player.setDynamicProperty("smp:clan", c.id);
  player.playSound("random.levelup");
  world.sendMessage(`§9⚑ §e${player.name}§7 created the clan ${c.color}[${tag}] §l${name}§r§7!`);
  log("PAY", player.name, `created clan [${tag}] ${name} for $${clanPrice}`);
  openClan(player);
}

function clanHome(player, c) {
  const f = new ChestForm(`§8§l${c.color}[${c.tag}] §8§l${c.name}`);
  frame(f, "blue");
  const me = role(c, player);
  const count = Object.keys(c.members).length;
  const on = online(c).length;
  f.set(4, {
    icon: getIcon("minecraft:white_banner") ?? getIcon("minecraft:shield"),
    name: `${c.color}§l[${c.tag}] ${c.name}`,
    lore: [`§7Members: §f${count}/${clcfg().clanMax} §7(§a${on} online§7)`, `§7Bank: ${fmt(c.bank)}`, `§7Friendly fire: ${c.ff ? "§cON" : "§aOFF"}`, `§7You: ${ROLE[me]}`],
  });
  f.set(19, { icon: getIcon("minecraft:player_head") ?? getIcon("minecraft:skeleton_skull"), name: "§b§lMembers", lore: [`§f${count}§7 members, §a${on}§7 online`, "", "§eClick to see"], onClick: (p) => openMembers(p) });
  f.set(20, {
    icon: getIcon("minecraft:paper"),
    name: "§a§lInvite a Player",
    lore: can(c, player, "officer") ? ["Invite an online player", "", "§eClick to choose"] : ["§8Officers and the leader", "§8can invite"],
    onClick: (p) => invitePick(p),
  });
  f.set(21, {
    icon: getIcon("minecraft:red_bed") ?? getIcon("minecraft:compass"),
    name: "§d§lClan Home",
    lore: [c.home ? `§7${Math.floor(c.home.x)} ${Math.floor(c.home.y)} ${Math.floor(c.home.z)}` : "§8Not set yet", "", c.home ? "§eClick to teleport" : "", can(c, player, "officer") ? "§7Set it: §eSet Home §7below" : ""].filter(Boolean),
    onClick: (p) => goClanHome(p),
  });
  f.set(22, {
    icon: getIcon("minecraft:gold_ingot"),
    name: "§6§lClan Bank",
    lore: [`§7Money: ${fmt(c.bank)}`, "§7Everyone can put money in.", "§7The leader can take it out.", "", "§eClick to open"],
    onClick: (p) => openBank(p),
  });
  f.set(23, {
    icon: getIcon("minecraft:oak_sign") ?? getIcon("minecraft:paper"),
    name: "§e§lClan Chat",
    lore: ["§7Talk only to your clan:", "§e/cc <message>", "", "§eClick to write a message"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Clan chat").textField("Message", "hi team!"));
      if (res && !res.canceled && String(res.formValues[0]).trim()) clanChat(p, String(res.formValues[0]));
      openClan(p);
    },
  });
  f.set(24, { icon: getIcon("minecraft:gold_block"), name: "§6§lTop Clans", lore: ["§eClick to see"], onClick: (p) => topClans(p, openClan) });
  f.set(25, {
    icon: getIcon("minecraft:comparator"),
    name: "§7§lSettings",
    lore: me === "leader" ? ["Name, TAG, colour,", "friendly fire, set home", "", "§eClick to open"] : ["§7Set home (officers)", "§8Other settings: leader only"],
    onClick: (p) => openSettings(p),
  });
  f.set(40, {
    icon: me === "leader" ? "textures/smp/pane_red" : getIcon("minecraft:oak_door") ?? "textures/smp/pane_red",
    name: me === "leader" ? "§c§lDelete Clan" : "§c§lLeave Clan",
    lore: me === "leader" ? ["§7The bank money goes to you.", "§7(or give the clan to another", "§7member in Members)", "", "§cClick to delete"] : ["§cClick to leave"],
    onClick: (p) => (me === "leader" ? confirmBox(p, "§c§lDelete the clan?", () => disband(p)) : confirmBox(p, "§c§lLeave the clan?", () => leave(p))),
  });
  f.set(45, balanceItem(player));
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function confirmBox(player, title, yes) {
  const f = new ChestForm(title);
  f.set(20, { icon: "textures/smp/pane_lime", name: "§a§lYES", onClick: (p) => yes(p) });
  f.set(24, { icon: "textures/smp/pane_red", name: "§c§lNO", onClick: (p) => openClan(p) });
  f.border(GLASS_DARK).show(player);
}

// ---------------------------------------------------------------- members
function openMembers(player) {
  const c = clanOf(player);
  if (!c) return openClan(player);
  const f = new ChestForm(`§8§l${c.tag} » Members`);
  frame(f, "blue");
  const on = new Set(online(c).map((p) => p.id));
  const slots = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34];
  membersSorted(c).slice(0, slots.length).forEach(([id, m], i) => {
    const mine = id === player.id;
    const canManage = !mine && RANK[role(c, player)] > RANK[m.r];
    f.set(slots[i], {
      icon: m.r === "leader" ? getIcon("minecraft:golden_helmet") : m.r === "officer" ? getIcon("minecraft:iron_helmet") : getIcon("minecraft:leather_helmet"),
      name: `${on.has(id) ? "§a●" : "§8●"} §f${m.n}${mine ? " §7(you)" : ""}`,
      lore: [ROLE[m.r], on.has(id) ? "§aOnline" : "§8Offline", `§7Joined ${new Date(m.j).toISOString().slice(0, 10)}`, canManage ? "" : "", canManage ? "§eClick to manage" : ""].filter(Boolean),
      onClick: canManage ? (p) => manageMember(p, id) : undefined,
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openClan(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function manageMember(player, id) {
  const c = clanOf(player);
  if (!c || !c.members[id]) return openMembers(player);
  const m = c.members[id];
  const me = role(c, player);
  const f = new ChestForm(`§8§l${m.n}`);
  f.set(4, { icon: headIcon(m.n), name: `§f§l${m.n}`, lore: [ROLE[m.r]] });
  if (me === "leader") {
    f.set(20, {
      icon: m.r === "member" ? "textures/smp/pane_lime" : "textures/smp/pane_orange",
      name: m.r === "member" ? "§a§lMake Officer" : "§6§lMake Member",
      onClick: (p) => {
        m.r = m.r === "member" ? "officer" : "member";
        store(c);
        tell(c, `§e${m.n}§7 is now ${ROLE[m.r]}`);
        openMembers(p);
      },
    });
    f.set(22, {
      icon: getIcon("minecraft:golden_helmet"),
      name: "§6§lGive the Clan (make Leader)",
      lore: ["§7You become an Officer"],
      onClick: (p) => confirmBox(p, `§6§lMake ${m.n} the leader?`, (q) => {
        const cc = clanOf(q);
        if (!cc?.members[id]) return openClan(q);
        cc.members[id].r = "leader";
        cc.members[q.id].r = "officer";
        store(cc);
        tell(cc, `§e${m.n}§7 is the new ${ROLE.leader}`);
        openClan(q);
      }),
    });
  }
  f.set(24, {
    icon: "textures/smp/pane_red",
    name: "§c§lKick",
    onClick: (p) => confirmBox(p, `§c§lKick ${m.n}?`, (q) => {
      const cc = clanOf(q);
      if (!cc?.members[id] || RANK[role(cc, q)] <= RANK[cc.members[id].r]) return openClan(q);
      delete cc.members[id];
      store(cc);
      const t = world.getAllPlayers().find((x) => x.id === id);
      if (t) {
        t.setDynamicProperty("smp:clan", undefined);
        t.sendMessage(`§c⚑ You were kicked from ${cc.color}[${cc.tag}] ${cc.name}`);
      }
      tell(cc, `§e${m.n}§7 was kicked by §e${q.name}`);
      log("ADMIN", q.name, `kicked ${m.n} from clan [${cc.tag}]`);
      openMembers(q);
    }),
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openMembers(p) });
  f.border(GLASS_DARK).show(player);
}

// ---------------------------------------------------------------- invite
function invitePick(player) {
  const c = clanOf(player);
  if (!c) return openClan(player);
  if (!can(c, player, "officer")) return fail(player, "Only officers and the leader can invite."), openClan(player);
  if (Object.keys(c.members).length >= clcfg().clanMax) return fail(player, `Your clan is full (${clcfg().clanMax} members).`), openClan(player);
  const f = new ChestForm("§8§lInvite...");
  const list = world.getAllPlayers().filter((p) => !clanOf(p)).slice(0, 45);
  list.forEach((t, i) => {
    f.set(i, {
      icon: headIcon(t.name),
      name: `§f${t.name}`,
      lore: ["§eClick to invite"],
      onClick: (p) => {
        sendInvite(p, t);
        openClan(p);
      },
    });
  });
  if (!list.length) f.set(22, { icon: ICON.close, name: "§7Everyone online is already in a clan" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openClan(p) });
  f.bottomBar().show(player);
}

function sendInvite(player, target) {
  const c = clanOf(player);
  if (!c || !target.isValid || clanOf(target)) return;
  if (!pref(target, "clanInv")) return fail(player, `§e${target.name}§r doesn't accept clan invites.`);
  const list = myInvites(target).filter((i) => i.clan !== c.id);
  list.push({ clan: c.id, from: player.name, exp: Date.now() + 5 * 60000 });
  invites.set(target.id, list);
  ok(player, `Invited §e${target.name}`);
  target.sendMessage(`§9⚑ §e${player.name}§7 invited you to ${c.color}[${c.tag}] §l${c.name}§r§7! Open §e/clan§7 to accept (5 min).`);
  target.playSound("random.orb");
}

function openInvites(player) {
  const f = new ChestForm("§8§lClan Invites");
  const list = myInvites(player);
  list.slice(0, 7).forEach((i, k) => {
    const c = all().get(i.clan);
    f.set(19 + k, {
      icon: getIcon("minecraft:white_banner") ?? getIcon("minecraft:paper"),
      name: `${c.color}§l[${c.tag}] ${c.name}`,
      lore: [`§7From: §f${i.from}`, `§7Members: §f${Object.keys(c.members).length}`, "", "§aClick to JOIN"],
      onClick: (p) => joinClan(p, i.clan),
    });
    f.set(28 + k, {
      icon: "textures/smp/pane_red",
      name: "§cDecline",
      onClick: (p) => {
        invites.set(p.id, myInvites(p).filter((x) => x.clan !== i.clan));
        openInvites(p);
      },
    });
  });
  if (!list.length) f.set(22, { icon: getIcon("minecraft:paper"), name: "§7No invites" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openClan(p) });
  f.border(GLASS_DARK).show(player);
}

function joinClan(player, id) {
  const c = all().get(id);
  if (!c || clanOf(player)) return openClan(player);
  if (!myInvites(player).some((i) => i.clan === id)) return fail(player, "That invite ran out."), openClan(player);
  if (Object.keys(c.members).length >= clcfg().clanMax) return fail(player, "That clan is full."), openClan(player);
  c.members[player.id] = { n: player.name, r: "member", j: Date.now() };
  store(c);
  player.setDynamicProperty("smp:clan", id);
  invites.delete(player.id);
  tell(c, `§e${player.name}§7 joined the clan! 🎉`);
  player.playSound("random.levelup");
  openClan(player);
}

function leave(player) {
  const c = clanOf(player);
  if (!c) return openClan(player);
  if (role(c, player) === "leader") return fail(player, "Give the clan to another member first, or delete it.");
  delete c.members[player.id];
  store(c);
  player.setDynamicProperty("smp:clan", undefined);
  ok(player, `You left ${c.color}[${c.tag}] ${c.name}`);
  tell(c, `§e${player.name}§7 left the clan.`);
}

function disband(player) {
  const c = clanOf(player);
  if (!c || role(c, player) !== "leader") return openClan(player);
  if (c.bank > 0) addMoney(player, c.bank);
  tell(c, `§cThe clan was deleted by §e${player.name}`);
  for (const p of online(c)) p.setDynamicProperty("smp:clan", undefined);
  drop(c);
  log("ADMIN", player.name, `deleted clan [${c.tag}] ${c.name} (bank $${c.bank} returned)`);
}

// ---------------------------------------------------------------- home, bank, settings
const homeWait = new Map();
function goClanHome(player) {
  const c = clanOf(player);
  if (!c?.home) return fail(player, "Your clan has no home yet."), openClan(player);
  if (blockedByCombat(player)) return;
  const secs = clcfg().clanHomeWait;
  const start = player.location;
  player.sendMessage(`§d⚑ Teleporting to the clan home in §e${secs}s§d — don't move!`);
  const id = system.runTimeout(() => {
    homeWait.delete(player.id);
    try {
      const l = player.location;
      if (Math.abs(l.x - start.x) > 1 || Math.abs(l.z - start.z) > 1) return fail(player, "You moved — teleport cancelled.");
      if (blockedByCombat(player)) return;
      const cc = clanOf(player);
      if (!cc?.home) return;
      rememberBack(player, "teleport");
      player.teleport({ x: cc.home.x, y: cc.home.y, z: cc.home.z }, { dimension: world.getDimension(cc.home.dim) });
      ok(player, "Welcome to the clan home!");
    } catch {}
  }, secs * 20);
  homeWait.set(player.id, id);
}

async function openBank(player) {
  const c = clanOf(player);
  if (!c) return openClan(player);
  const leader = role(c, player) === "leader";
  const f = new ChestForm(`§8§l${c.tag} » Bank`);
  f.set(4, { icon: getIcon("minecraft:gold_block"), name: `§6§lBank: ${fmt(c.bank)}` });
  f.set(20, {
    icon: "textures/smp/pane_lime",
    name: "§a§lPut money in",
    lore: [`§7You have ${fmt(getMoney(player))}`, "", "§eClick"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Put money in").textField("Amount ($)", "1000"));
      const v = Math.floor(Number(res?.formValues?.[0]));
      const cc = clanOf(p);
      if (res && !res.canceled && v > 0 && cc) {
        if (!takeMoney(p, v)) fail(p, "Not enough money.");
        else {
          cc.bank += v;
          store(cc);
          tell(cc, `§e${p.name}§7 put ${fmt(v)}§7 in the bank`);
          log("PAY", p.name, `clan [${cc.tag}] bank +$${v}`);
        }
      }
      openBank(p);
    },
  });
  f.set(24, {
    icon: leader ? "textures/smp/pane_orange" : "textures/smp/pane_gray",
    name: "§6§lTake money out",
    lore: leader ? ["§eClick"] : ["§8Leader only"],
    onClick: async (p) => {
      const cc = clanOf(p);
      if (!cc || role(cc, p) !== "leader") return openBank(p);
      const res = await showForced(p, new ModalFormData().title("Take money out").textField(`Amount ($, bank has ${cc.bank})`, String(cc.bank)));
      const v = Math.floor(Number(res?.formValues?.[0]));
      const c2 = clanOf(p);
      if (res && !res.canceled && v > 0 && c2) {
        if (v > c2.bank) fail(p, "The bank doesn't have that much.");
        else {
          c2.bank -= v;
          store(c2);
          addMoney(p, v);
          tell(c2, `§e${p.name}§7 took ${fmt(v)}§7 from the bank`);
          log("PAY", p.name, `clan [${c2.tag}] bank -$${v}`);
        }
      }
      openBank(p);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openClan(p) });
  f.set(49, balanceItem(player));
  f.border(GLASS_DARK).show(player);
}

function openSettings(player) {
  const c = clanOf(player);
  if (!c) return openClan(player);
  const leader = role(c, player) === "leader";
  const f = new ChestForm(`§8§l${c.tag} » Settings`);
  f.set(20, {
    icon: getIcon("minecraft:red_bed") ?? getIcon("minecraft:compass"),
    name: "§d§lSet Clan Home Here",
    lore: can(c, player, "officer") ? ["§eClick to set it where", "§eyou stand"] : ["§8Officers and the leader"],
    onClick: (p) => {
      const cc = clanOf(p);
      if (!cc || !can(cc, p, "officer")) return openClan(p);
      const l = p.location;
      cc.home = { x: l.x, y: l.y, z: l.z, dim: p.dimension.id };
      store(cc);
      tell(cc, `§e${p.name}§7 set the clan home.`);
      openSettings(p);
    },
  });
  if (leader) {
    f.set(22, {
      icon: getIcon("minecraft:name_tag"),
      name: "§e§lName, TAG & Colour",
      lore: [`§7${c.color}[${c.tag}] ${c.name}`, "", "§eClick to change"],
      onClick: async (p) => {
        const cc = clanOf(p);
        const res = await showForced(p, new ModalFormData().title("Clan")
          .textField("Name (3-16 letters)", cc.name, { defaultValue: cc.name })
          .textField("TAG (2-4 letters / numbers)", cc.tag, { defaultValue: cc.tag })
          .dropdown("Colour", COLORS.map(([x, n]) => `${x}${n}`), { defaultValueIndex: Math.max(0, COLORS.findIndex(([x]) => x === cc.color)) }));
        if (res && !res.canceled) {
          const name = String(res.formValues[0]).replace(/§./g, "").trim().replace(/\s+/g, " ");
          const tag = String(res.formValues[1]).replace(/§./g, "").trim().toUpperCase();
          if (name.length < 3 || name.length > 16) fail(p, "The name must be 3-16 letters.");
          else if (!/^[A-Z0-9]{2,4}$/.test(tag)) fail(p, "The TAG must be 2-4 letters or numbers.");
          else if ([...all().values()].some((o) => o.id !== cc.id && (o.tag === tag || o.name.toLowerCase() === name.toLowerCase()))) fail(p, "That name or TAG is taken.");
          else {
            cc.name = name;
            cc.tag = tag;
            cc.color = COLORS[res.formValues[2]][0];
            store(cc);
            tell(cc, `§7The clan is now ${cc.color}[${tag}] ${name}`);
          }
        }
        openSettings(p);
      },
    });
    f.set(24, {
      icon: c.ff ? "textures/smp/pane_red" : "textures/smp/pane_lime",
      name: `§c§lFriendly Fire: ${c.ff ? "§cON" : "§aOFF"}`,
      lore: ["§7OFF = members can't hurt", "§7each other", "", "§eClick to switch"],
      onClick: (p) => {
        const cc = clanOf(p);
        cc.ff = !cc.ff;
        store(cc);
        tell(cc, `§7Friendly fire is now ${cc.ff ? "§cON" : "§aOFF"}`);
        openSettings(p);
      },
    });
  }
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openClan(p) });
  f.border(GLASS_DARK).show(player);
}

function topClans(player, back) {
  const f = new ChestForm("§8§l🏆 Top Clans");
  frame(f, "yellow");
  const list = [...all().values()].map((c) => ({ c, w: worth(c) })).sort((a, b) => b.w - a.w).slice(0, 21);
  const slots = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34];
  const medal = ["§6§l#1", "§f§l#2", "§c§l#3"];
  list.forEach(({ c, w }, i) => {
    const leader = Object.values(c.members).find((m) => m.r === "leader");
    f.set(slots[i], {
      icon: i === 0 ? getIcon("minecraft:gold_block") : i === 1 ? getIcon("minecraft:iron_block") : i === 2 ? getIcon("minecraft:copper_block") : getIcon("minecraft:white_banner") ?? getIcon("minecraft:paper"),
      amount: i + 1,
      name: `${medal[i] ?? `§7#${i + 1}`} ${c.color}[${c.tag}] §f${c.name}`,
      lore: [`§7Leader: §f${leader?.n ?? "?"}`, `§7Members: §f${Object.keys(c.members).length}`, `§7Bank: ${fmt(c.bank)}`, `§7Worth: ${fmt(w)} §8(bank + online members)`],
    });
  });
  if (!list.length) f.set(22, { icon: getIcon("minecraft:paper"), name: "§7No clans yet" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => back(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

// ---------------------------------------------------------------- chat + friendly fire
export function clanChat(player, msg) {
  const c = clanOf(player);
  if (!c) return fail(player, "You are not in a clan. §e/clan");
  const text = String(msg).replace(/§./g, "").trim().slice(0, 200);
  if (!text) return;
  for (const p of online(c)) p.sendMessage(`${c.color}§l[${c.tag}]§r ${ROLE[role(c, player)]}§r §f${player.name}§7: §f${text}`);
}

world.beforeEvents.entityHurt.subscribe((e) => {
  const a = e.damageSource?.damagingEntity, v = e.hurtEntity;
  if (!(a instanceof Player) || !(v instanceof Player) || a.id === v.id) return;
  try {
    const ca = a.getDynamicProperty("smp:clan");
    if (!ca || ca !== v.getDynamicProperty("smp:clan")) return;
    const c = all().get(ca);
    if (c && !c.ff) e.cancel = true;
  } catch {}
});

// keep member names up to date
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    try {
      const c = clanOf(player);
      if (c && c.members[player.id].n !== player.name) {
        c.members[player.id].n = player.name;
        store(c);
      }
      if (c) system.runTimeout(() => tell(c, `§e${player.name}§7 is online`), 20);
      else if (myInvites(player).length) player.sendMessage("§9⚑ You have clan invites! §e/clan");
    } catch {}
  }, 60);
});

// ---------------------------------------------------------------- admin
export function openClanAdmin(admin, goBack) {
  const c = clcfg();
  const f = new ChestForm("§8§lEdit » Clans");
  f.set(20, {
    icon: c.clanOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§9§lClans: ${c.clanOn ? "§aON" : "§cOFF"}`,
    lore: ["§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), clanOn: !c.clanOn });
      openClanAdmin(p, goBack);
    },
  });
  f.set(22, {
    icon: getIcon("minecraft:gold_ingot"),
    name: "§e§lSettings",
    lore: [`Create price: ${fmt(c.clanPrice)}`, `Max members: §f${c.clanMax}`, `Clan home wait: §f${c.clanHomeWait}s`, "", "§eClick to edit"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Clans")
        .textField("Price to create a clan ($)", String(c.clanPrice), { defaultValue: String(c.clanPrice) })
        .slider("Max members", 2, 50, { valueStep: 1, defaultValue: c.clanMax })
        .slider("Clan home: seconds standing still", 0, 15, { valueStep: 1, defaultValue: c.clanHomeWait }));
      if (res && !res.canceled) {
        saveSettings({ ...getSettings(), clanPrice: Math.max(0, Math.floor(Number(res.formValues[0])) || 0), clanMax: Number(res.formValues[1]), clanHomeWait: Number(res.formValues[2]) });
        log("ADMIN", p.name, "clan settings changed");
      }
      openClanAdmin(p, goBack);
    },
  });
  f.set(24, {
    icon: getIcon("minecraft:white_banner") ?? getIcon("minecraft:paper"),
    name: `§c§lAll Clans §7(${all().size})`,
    lore: ["§7See and delete clans", "", "§eClick to open"],
    onClick: (p) => adminList(p, () => openClanAdmin(p, goBack)),
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border(GLASS_DARK).show(admin);
}

function adminList(admin, back) {
  const f = new ChestForm("§8§lAll Clans");
  [...all().values()].slice(0, 45).forEach((c, i) => {
    f.set(i, {
      icon: getIcon("minecraft:white_banner") ?? getIcon("minecraft:paper"),
      name: `${c.color}[${c.tag}] §f${c.name}`,
      lore: [`§7Members: §f${Object.values(c.members).map((m) => m.n).join(", ")}`, `§7Bank: ${fmt(c.bank)}`, "", "§cClick to delete"],
      onClick: (p) => {
        const f2 = new ChestForm(`§c§lDelete [${c.tag}]?`);
        f2.set(20, {
          icon: "textures/smp/pane_lime",
          name: "§a§lYES — delete",
          onClick: (q) => {
            tell(c, "§cThe clan was deleted by an admin.");
            for (const m of online(c)) m.setDynamicProperty("smp:clan", undefined);
            drop(c);
            log("ADMIN", q.name, `deleted clan [${c.tag}] ${c.name}`);
            adminList(q, back);
          },
        });
        f2.set(24, { icon: "textures/smp/pane_red", name: "§c§lNO", onClick: (q) => adminList(q, back) });
        f2.border(GLASS_DARK).show(p);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: () => back() });
  f.bottomBar().show(admin);
}
