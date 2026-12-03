import { system, world, ItemStack, EquipmentSlot, EnchantmentTypes } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { addMoney } from "./economy.js";
import { isStaff } from "./ranks.js";
import { notify, moneyFx } from "./notify.js";
import { log } from "./logs.js";
import { actionBar } from "./regen.js";
import { inCombat, combatLeft } from "./combat.js";
import { afterCountdown, setTpGuard } from "./tpwait.js";
import { inEvent, isJoined } from "./events.js";
import { inArena, whenLoaded, vaultItems, restoreItems, clearBag } from "./arenas.js";
import { buildFrom, arenaBuilding } from "./arenabuild.js";

// ======================================================================
//  SUMO — an event (/sumo, /menu → Events, admin: /opr → Events → Sumo)
//   • a small 10 x 10 ring floating over a lava pit, stands around it with
//     Japanese gates and lanterns (built once by an admin, ~41 x 41)
//   • 1 vs 1, 2 vs 2 or 3 vs 3: a knockout tournament. The teams are made
//     at random; one match at a time, the others watch from the stands
//   • fall off the ring = out (you never touch the lava: you are back in the
//     stands at once). Nobody dies: every hit only pushes you (health is put
//     back after every hit). Last team on the ring wins the match.
//   • THE SAME KIT for everybody (no cheating): a Knockback II stick, a few
//     steaks, leather armor (red or blue team colour) and a shield. Nothing
//     else: your own items are kept safe while you are in the event (exactly
//     as they are) and come back when it ends or you leave.
//   • time per match (default 90 s): then the team with more players on the
//     ring wins (equal: the one closer to the middle)
//   • the winners get the winner prize (each), everybody else the join prize
// ======================================================================
export const sumoDefaults = { sumoWin: 25000, sumoJoin: 1000, sumoTime: 90, sumoMax: 32 };
const cfg = () => ({ ...sumoDefaults, ...getSettings() });
const icon = (id) => (id.startsWith("textures/") ? id : getIcon(id) ?? UNKNOWN_ICON);
const KIT_MARK = "§b§l✦ SUMO KIT ✦";
const R_AREA = 22; // protected area (no damage but the fight on the ring)
const COLORS = [["§c", "Red", { red: 0.8, green: 0.1, blue: 0.1 }], ["§9", "Blue", { red: 0.15, green: 0.3, blue: 0.9 }]];

// ---------------------------------------------------------------- the build
// the ring: 10 x 10 (x, z from -5 to 4), you stand on y 0; the lava 10 below
export function design() {
  const B = new Map();
  const put = (x, y, z, id) => B.set(`${x}|${y}|${z}`, id);
  for (let x = -21; x <= 20; x++) {
    for (let z = -21; z <= 20; z++) {
      const r = Math.hypot(x + 0.5, z + 0.5);
      if (r > 20.5) continue;
      // air above everything
      for (let y = 0; y <= 9; y++) put(x, y, z, "minecraft:air");
      if (x >= -5 && x <= 4 && z >= -5 && z <= 4) {
        // the ring
        const edge = x === -5 || x === 4 || z === -5 || z === 4;
        let id = edge ? "minecraft:white_concrete" : "minecraft:smooth_sandstone";
        if (!edge && (x === -3 || x === 2) && z >= -2 && z <= 1) id = x === -3 ? "minecraft:red_concrete" : "minecraft:blue_concrete";
        if (!edge && Math.hypot(x + 0.5, z + 0.5) < 1.2) id = "minecraft:chiseled_sandstone";
        put(x, -1, z, id);
        put(x, -2, z, "minecraft:dark_oak_planks");
        for (let y = -10; y <= -3; y++) put(x, y, z, "minecraft:air");
        put(x, -11, z, "minecraft:lava");
        put(x, -12, z, "minecraft:blackstone");
        continue;
      }
      if (r < 13.5) {
        // the pit: empty air, lava at the bottom
        for (let y = -10; y <= -1; y++) put(x, y, z, "minecraft:air");
        put(x, -11, z, "minecraft:lava");
        put(x, -12, z, "minecraft:blackstone");
        continue;
      }
      if (r < 14.5) {
        // the pit wall + an invisible wall on top (nobody falls in from the stands)
        for (let y = -12; y <= 1; y++) put(x, y, z, y === -11 ? "minecraft:magma" : y >= 0 ? "minecraft:red_nether_bricks" : "minecraft:polished_blackstone_bricks");
        put(x, 2, z, "minecraft:barrier");
        put(x, 3, z, "minecraft:barrier");
        continue;
      }
      // the stands
      for (let y = -12; y <= 0; y++) put(x, y, z, "minecraft:polished_blackstone_bricks");
      const tier2 = r >= 17.5;
      put(x, 1, z, Math.abs(r - 16) < 0.5 ? "minecraft:red_concrete" : tier2 ? "minecraft:dark_oak_planks" : "minecraft:smooth_sandstone");
      if (tier2) put(x, 2, z, r >= 19.5 ? "minecraft:dark_oak_planks" : "minecraft:dark_oak_slab");
      if (r >= 19.5) put(x, 3, z, "minecraft:dark_oak_fence");
    }
  }
  // lantern posts around the back
  for (let a = 15; a < 360; a += 30) {
    const t = (a * Math.PI) / 180;
    const x = Math.round(19 * Math.cos(t) - 0.5), z = Math.round(19 * Math.sin(t) - 0.5);
    put(x, 3, z, "minecraft:dark_oak_fence");
    put(x, 4, z, "minecraft:dark_oak_fence");
    put(x, 5, z, "minecraft:lantern");
  }
  // 4 red gates (torii) facing the ring
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const cx = dx * 17, cz = dz * 17;
    for (const s of [-3, 3]) {
      const px = dx ? cx : s, pz = dz ? cz : s;
      for (let y = 2; y <= 7; y++) put(px - (dx < 0 ? 1 : 0), y, pz - (dz < 0 ? 1 : 0), "minecraft:red_concrete");
    }
    for (let s = -4; s <= 4; s++) {
      const px = (dx ? cx : s) - (dx < 0 ? 1 : 0), pz = (dz ? cz : s) - (dz < 0 ? 1 : 0);
      if (Math.abs(s) <= 3) put(px, 6, pz, "minecraft:red_concrete");
      put(px, 8, pz, "minecraft:black_concrete");
      if (Math.abs(s) === 4) put(px, 7, pz, "minecraft:black_concrete");
      else put(px, 7, pz, Math.abs(s) === 0 ? "minecraft:gold_block" : "minecraft:air");
    }
  }
  // a closed room under the stands for the items (the vault)
  for (let x = 15; x <= 19; x++) for (let y = -8; y <= -4; y++) for (let z = -1; z <= 1; z++) put(x, y, z, "minecraft:stone");
  return B;
}
const arena = () => cfg().sumoArena ?? null;
const vaultOf = (a) => ({ dim: a.dim, x: a.x + 16, y: a.y - 6, z: a.z });
function standSpot(a) {
  const t = Math.random() * Math.PI * 2, r = 15 + Math.random() * 1.6;
  return { x: a.x + Math.cos(t) * r, y: a.y + 2, z: a.z + Math.sin(t) * r };
}
const center = (a) => ({ x: a.x, y: a.y, z: a.z });
function inArea(dimId, l, a = arena()) {
  if (!a || a.dim !== dimId) return false;
  const dx = l.x - a.x, dz = l.z - a.z;
  return dx * dx + dz * dz <= R_AREA * R_AREA && l.y > a.y - 16 && l.y < a.y + 25;
}
const onRing = (a, l) => Math.abs(l.x - a.x) <= 5.4 && Math.abs(l.z - a.z) <= 5.4 && l.y >= a.y - 1.2;

// ---------------------------------------------------------------- the state
const S = { phase: "idle", mode: 1, id: 0, players: new Map(), teams: [], bench: [], round: 0, next: [], queue: [], match: null, matchNo: 0 };
// players: id -> { name } (everybody in the event, also the ones out / on the bench)
export const sumoState = () => S;
export const inSumo = (p) => S.players.has(p.id) || joining.has(p.id);
const joining = new Set();
const online = (id) => world.getAllPlayers().find((p) => p.id === id);
const teamName = (t) => t.map((id) => S.players.get(id)?.name ?? "?").join(" & ");
function tellAll(msg) {
  const a = arena();
  for (const p of world.getAllPlayers()) {
    try {
      if (S.players.has(p.id) || (a && inArea(p.dimension.id, p.location, a))) p.sendMessage(msg);
    } catch {}
  }
}
function titleAll(t, sub) {
  const a = arena();
  for (const p of world.getAllPlayers()) {
    try {
      if (S.players.has(p.id) || (a && inArea(p.dimension.id, p.location, a))) p.onScreenDisplay.setTitle(t, { subtitle: sub ?? "", fadeInDuration: 2, stayDuration: 25, fadeOutDuration: 6 });
    } catch {}
  }
}
const soundAll = (id, pitch = 1) => {
  for (const id2 of S.players.keys()) {
    try {
      online(id2)?.playSound(id, { pitch, volume: 0.7 });
    } catch {}
  }
};

// commands that work in the event
const ALLOWED = new Set(["sumo", "settings", "dashboard", "board", "outline", "ranks"].map((c) => "smp:" + c));
export function sumoBlocks(p, cmdName) {
  if (!inSumo(p) || ALLOWED.has(cmdName)) return null;
  return "§cYou are in the Sumo event. §7Use §e/sumo leave§7 first.";
}
setTpGuard((p) => {
  if (!inSumo(p)) return false;
  try {
    p.sendMessage("§cYou are in the Sumo event. §7Use §e/sumo leave§7 first.");
  } catch {}
  return true;
});

// ---------------------------------------------------------------- join / leave
export function joinSumo(player) {
  const a = arena(), c = cfg();
  if (!a) return fail(player, "The Sumo arena is not built yet.");
  if (S.phase !== "lobby") return fail(player, S.phase === "idle" ? "No Sumo event is open right now." : "The Sumo already started.");
  if (inSumo(player)) return fail(player, "You already joined. §7(/sumo leave)");
  if (S.players.size >= c.sumoMax) return fail(player, "The Sumo is full.");
  if (inArena(player) || inEvent(player) || isJoined(player)) return fail(player, "Leave your arena / event first.");
  if (inCombat(player)) return fail(player, `You are in combat! Wait §c${combatLeft(player)}s§r.`);
  afterCountdown(player, "§b§lSumo", () => enter(player));
}
function enter(player) {
  const a = arena();
  if (!player.isValid || !a || S.phase !== "lobby" || inSumo(player)) return;
  const back = { dim: player.dimension.id, x: player.location.x, y: player.location.y, z: player.location.z };
  joining.add(player.id);
  player.teleport(standSpot(a), { dimension: world.getDimension(a.dim), facingLocation: center(a) });
  const v = vaultOf(a);
  whenLoaded(a.dim, v, () => {
    joining.delete(player.id);
    if (!player.isValid) return;
    if (S.phase !== "lobby") return sendBack(player, back, "The Sumo already started.");
    if (!vaultItems(player, v)) return sendBack(player, back, "Your items could not be kept safe — try again.");
    player.setDynamicProperty("smp:sumo", JSON.stringify({ v, back, ev: S.id }));
    S.players.set(player.id, { name: player.name });
    try {
      player.getComponent("minecraft:health")?.resetToMaxValue();
    } catch {}
    player.sendMessage(`§b§l🥋 SUMO §r§7— you joined! §8(${S.players.size} players)\n§7Your items are kept safe and come back at the end. §e/sumo leave§7 to leave.`);
    world.sendMessage(`§b🥋 §e${player.name}§7 joined the §b§lSumo ${S.mode}v${S.mode}§r§7 (${S.players.size}) — §e/sumo join`);
  }, () => {
    joining.delete(player.id);
    if (player.isValid) sendBack(player, back, "The arena did not load. Try again.");
  });
}
function sendBack(player, back, msg) {
  try {
    if (back) player.teleport(back, { dimension: world.getDimension(back.dim) });
  } catch {}
  if (msg) fail(player, msg);
}
/** out of the event: kit away, items back, back where they were */
function release(player) {
  let s = null;
  try {
    s = JSON.parse(player.getDynamicProperty("smp:sumo") ?? "null");
  } catch {}
  S.players.delete(player.id);
  clearBag(player);
  try {
    player.getComponent("minecraft:health")?.resetToMaxValue();
    player.extinguishFire();
  } catch {}
  if (!s) return;
  const done = () => {
    player.setDynamicProperty("smp:sumo", undefined);
    sendBack(player, s.back);
  };
  whenLoaded(s.v.dim, s.v, () => {
    if (!player.isValid) return;
    if (!restoreItems(player, s.v)) {
      player.sendMessage("§cYour items could not come back right now — they are safe. Rejoin the server.");
      log("ADMIN", "Sumo", `${player.name}: items NOT restored yet`);
      return;
    }
    done();
  }, () => {
    if (player.isValid) player.sendMessage("§cYour items could not come back right now — they are safe. Rejoin the server.");
  });
}
export function leaveSumo(player) {
  if (!S.players.has(player.id)) return fail(player, "You are not in the Sumo.");
  outOfMatch(player.id, "left");
  release(player);
  ok(player, "You left the Sumo.");
  if (S.phase === "lobby") tellAll(`§7${player.name} left the Sumo (${S.players.size})`);
}
// logging out: out of the tournament; the items come back on the next join
world.beforeEvents.playerLeave?.subscribe(({ player }) => {
  const id = player.id;
  if (!S.players.has(id)) return;
  system.run(() => {
    outOfMatch(id, "left");
    S.players.delete(id);
  });
});
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    if (player.isValid && player.getDynamicProperty("smp:sumo") && !S.players.has(player.id)) release(player);
  }, 12);
});
system.run(() => {
  for (const p of world.getAllPlayers()) if (p.getDynamicProperty("smp:sumo")) release(p);
});

// ---------------------------------------------------------------- the kit
function kitItem(id, n = 1, ench = {}, name) {
  const st = new ItemStack(id, n);
  try {
    const e = st.getComponent("minecraft:enchantable");
    for (const [k, lv] of Object.entries(ench)) e?.addEnchantment({ type: EnchantmentTypes.get(k), level: lv });
  } catch {}
  try {
    if (name) st.nameTag = name;
    st.setLore([KIT_MARK]);
  } catch {}
  return st;
}
function giveKit(p, side) {
  clearBag(p);
  const inv = p.getComponent("minecraft:inventory")?.container;
  const eq = p.getComponent("minecraft:equippable");
  inv?.setItem(0, kitItem("minecraft:stick", 1, { knockback: 2 }, "§f§lSumo Stick"));
  inv?.setItem(1, kitItem("minecraft:cooked_beef", 8));
  const [, , rgb] = COLORS[side];
  [["Head", "helmet"], ["Chest", "chestplate"], ["Legs", "leggings"], ["Feet", "boots"]].forEach(([slot, part]) => {
    const st = kitItem(`minecraft:leather_${part}`, 1);
    try {
      const d = st.getComponent("minecraft:dyeable");
      if (d) d.color = rgb;
    } catch {}
    eq?.setEquipment(EquipmentSlot[slot], st);
  });
  eq?.setEquipment(EquipmentSlot.Offhand, kitItem("minecraft:shield", 1));
  try {
    p.selectedSlotIndex = 0;
  } catch {}
}
function hasKit(st) {
  try {
    return st.getLore().includes(KIT_MARK);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- the tournament
export function openSumoLobby(admin, mode) {
  const a = arena();
  if (!a) return "Build the Sumo arena first.";
  if (S.phase !== "idle") return "A Sumo event is open already.";
  Object.assign(S, { phase: "lobby", mode, id: Date.now(), players: new Map(), teams: [], bench: [], round: 0, next: [], queue: [], match: null, matchNo: 0 });
  world.sendMessage(`§b§l🥋 SUMO ${mode}v${mode} §r§7is open! §e/sumo join §7(or /menu → Events)\n§7Winner: §6${fmt(cfg().sumoWin)}${mode > 1 ? " §7each" : ""} §7· everybody else: §6${fmt(cfg().sumoJoin)}`);
  for (const p of world.getAllPlayers()) {
    try {
      p.playSound("note.pling", { pitch: 1.5 });
    } catch {}
  }
  log("ADMIN", admin.name, `opened Sumo ${mode}v${mode}`);
  return null;
}
export function startSumo(admin) {
  if (S.phase !== "lobby") return "Open the lobby first.";
  const ids = [...S.players.keys()].filter((id) => online(id));
  const n = S.mode;
  if (ids.length < n * 2) return `Not enough players: ${ids.length}/${n * 2}.`;
  // random teams of the same size; the ones left over watch (they get the join prize)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const full = Math.floor(ids.length / n) * n;
  S.teams = [];
  for (let i = 0; i < full; i += n) S.teams.push(ids.slice(i, i + n));
  S.bench = ids.slice(full);
  for (const id of S.bench) online(id)?.sendMessage("§7Teams must be the same size: you watch this time §8(you still get the join prize)§7.");
  S.phase = "running";
  S.round = 0;
  log("ADMIN", admin?.name ?? "Sumo", `started Sumo ${n}v${n} (${S.teams.length} teams)`);
  newRound(S.teams.map((_, i) => i));
  return null;
}
function newRound(teamIdx) {
  const alive = teamIdx.filter((i) => S.teams[i].some((id) => S.players.has(id)));
  if (alive.length <= 1) return finish(alive[0]);
  S.round++;
  S.next = [];
  S.queue = [];
  for (let i = 0; i + 1 < alive.length; i += 2) S.queue.push([alive[i], alive[i + 1]]);
  if (alive.length % 2) {
    const bye = alive[alive.length - 1];
    S.next.push(bye);
    tellAll(`§7${teamName(S.teams[bye])} §8goes to the next round (no opponent).`);
  }
  const label = alive.length === 2 ? "§6§lTHE FINAL" : alive.length <= 4 ? "§e§lSEMI-FINALS" : `§b§lROUND ${S.round}`;
  tellAll(`\n${label}§r §7— ${S.queue.map(([x, y]) => `§c${teamName(S.teams[x])} §7vs §9${teamName(S.teams[y])}`).join("§8, ")}`);
  system.runTimeout(nextMatch, 60);
}
function nextMatch() {
  if (S.phase !== "running") return;
  const pair = S.queue.shift();
  if (!pair) return newRound(S.next);
  const a = arena();
  const sides = pair.map((t) => S.teams[t].filter((id) => S.players.has(id) && online(id)));
  // a team with nobody left loses without a fight
  if (!sides[0].length || !sides[1].length) {
    const w = sides[0].length ? pair[0] : sides[1].length ? pair[1] : null;
    if (w !== null) S.next.push(w);
    return system.runTimeout(nextMatch, 20);
  }
  S.matchNo++;
  const spots = (side, k, n) => {
    const zs = n === 1 ? [0] : n === 2 ? [-1.6, 1.6] : [-2.6, 0, 2.6];
    return { x: a.x + (side ? 3 : -3), y: a.y, z: a.z + (zs[k] ?? 0) };
  };
  S.match = { pair, sides, alive: [new Set(sides[0]), new Set(sides[1])], spot: new Map(), phase: "count", t: 0 };
  sides.forEach((list, side) => list.forEach((id, k) => {
    const p = online(id);
    const at = spots(side, k, list.length);
    S.match.spot.set(id, { ...at, side });
    if (!p) return;
    giveKit(p, side);
    try {
      p.getComponent("minecraft:health")?.resetToMaxValue();
      p.teleport(at, { dimension: world.getDimension(a.dim), facingLocation: { x: a.x + (side ? -10 : 10), y: a.y + 1, z: a.z + at.z - a.z } });
    } catch {}
  }));
  tellAll(`§b🥋 Match ${S.matchNo}: §c${teamName(sides[0])} §7vs §9${teamName(sides[1])}`);
}
function outOfMatch(id, why) {
  const m = S.match;
  if (!m || m.phase === "done") return;
  for (const side of [0, 1]) {
    if (!m.alive[side].has(id)) continue;
    m.alive[side].delete(id);
    const p = online(id), a = arena();
    if (p) {
      clearBag(p);
      try {
        p.extinguishFire();
        p.getComponent("minecraft:health")?.resetToMaxValue();
        if (a) p.teleport(standSpot(a), { dimension: world.getDimension(a.dim), facingLocation: center(a) });
        p.playSound("mob.irongolem.hit", { volume: 0.6 });
      } catch {}
    }
    tellAll(`${COLORS[side][0]}${S.players.get(id)?.name ?? "?"} §7${why === "left" ? "left" : "fell off the ring!"}`);
    if (!m.alive[side].size) endMatch(1 - side);
  }
}
function endMatch(winSide) {
  const m = S.match;
  if (!m || m.phase === "done") return;
  m.phase = "done";
  const wTeam = m.pair[winSide];
  S.next.push(wTeam);
  for (const side of [0, 1]) {
    for (const id of m.alive[side]) {
      const p = online(id), a = arena();
      if (!p) continue;
      clearBag(p);
      try {
        p.getComponent("minecraft:health")?.resetToMaxValue();
        if (a) p.teleport(standSpot(a), { dimension: world.getDimension(a.dim), facingLocation: center(a) });
      } catch {}
    }
  }
  titleAll(`${COLORS[winSide][0]}§l${teamName(S.teams[wTeam])}`, "§7wins the match!");
  soundAll("random.levelup", 1.2);
  S.match = null;
  system.runTimeout(nextMatch, 80);
}
function finish(winTeam) {
  const c = cfg();
  const winners = winTeam !== undefined ? S.teams[winTeam] : [];
  const everyone = [...S.players.keys()];
  if (winners.length) {
    world.sendMessage(`§6§l🏆 SUMO ${S.mode}v${S.mode} WINNER${winners.length > 1 ? "S" : ""}: §e${teamName(winners)}§r§6! §7(+${fmt(c.sumoWin)}${winners.length > 1 ? " each" : ""})`);
    titleAll("§6§l🏆 " + teamName(winners), "§7won the Sumo!");
  } else world.sendMessage("§7The Sumo ended without a winner.");
  const paid = S.teams.length >= 2;
  for (const id of everyone) {
    const p = online(id);
    if (!p) continue;
    const prize = winners.includes(id) ? c.sumoWin : paid ? c.sumoJoin : 0;
    if (prize > 0) {
      addMoney(p, prize);
      moneyFx(p, prize);
    }
    release(p);
  }
  log("ADMIN", "Sumo", `ended — winner: ${winners.length ? teamName(winners) : "none"}`);
  Object.assign(S, { phase: "idle", players: new Map(), teams: [], bench: [], queue: [], next: [], match: null });
}
export function stopSumo(admin) {
  if (S.phase === "idle") return "No Sumo event right now.";
  const ids = [...S.players.keys()];
  S.phase = "idle";
  S.match = null;
  for (const id of ids) {
    const p = online(id);
    if (p) {
      release(p);
      p.sendMessage("§eThe Sumo was stopped by an admin.");
    }
  }
  S.players = new Map();
  log("ADMIN", admin.name, "stopped the Sumo");
  return null;
}

// ---------------------------------------------------------------- every tick: the match
system.runInterval(() => {
  const m = S.match, a = arena();
  if (!m || !a || S.phase !== "running") return;
  m.t++;
  if (m.phase === "count") {
    // 3, 2, 1: everybody stays on their spot
    for (const [id, at] of m.spot) {
      const p = online(id);
      if (!p || !m.alive[at.side].has(id)) continue;
      try {
        const l = p.location;
        if (Math.abs(l.x - at.x) > 0.3 || Math.abs(l.z - at.z) > 0.3) p.teleport(at, { facingLocation: { x: a.x + (at.side ? -10 : 10), y: a.y + 1, z: at.z } });
      } catch {}
    }
    if (m.t % 20 === 1) {
      const n = 3 - Math.floor(m.t / 20);
      if (n > 0) {
        titleAll(`§e§l${n}`, `§c${teamName(m.sides[0])} §7vs §9${teamName(m.sides[1])}`);
        soundAll("note.pling", 1);
      } else {
        m.phase = "fight";
        m.t = 0;
        titleAll("§a§lGO!", "§7push them off the ring!");
        soundAll("note.pling", 2);
      }
    }
    return;
  }
  // fighting: off the ring = out
  for (const side of [0, 1]) {
    for (const id of [...m.alive[side]]) {
      const p = online(id);
      if (!p) {
        outOfMatch(id, "left");
        continue;
      }
      try {
        if (p.dimension.id !== a.dim || !onRing(a, p.location)) outOfMatch(id, "fell");
      } catch {}
    }
  }
  if (!S.match) return;
  const left = Math.max(0, cfg().sumoTime * 20 - m.t);
  if (m.t % 20 === 0) {
    const bar = `§c${m.alive[0].size} §7vs §9${m.alive[1].size} §8· §f${Math.ceil(left / 20)}s`;
    for (const id of S.players.keys()) {
      const p = online(id);
      if (p) actionBar(p, bar);
    }
  }
  if (left <= 0) {
    // time: more players on the ring wins; equal: closer to the middle
    const [x, y] = [m.alive[0].size, m.alive[1].size];
    let win = x > y ? 0 : y > x ? 1 : -1;
    if (win < 0) {
      const d = (side) => {
        let s = 0;
        for (const id of m.alive[side]) {
          const l = online(id)?.location;
          if (l) s += Math.hypot(l.x - a.x, l.z - a.z);
        }
        return s / Math.max(1, m.alive[side].size);
      };
      win = d(0) <= d(1) ? 0 : 1;
    }
    tellAll("§e⏱ Time! §7" + (x !== y ? "More players on the ring win." : "The team closer to the middle wins."));
    endMatch(win);
  }
}, 1);

// ---------------------------------------------------------------- rules of the place
// only the two teams of the match can hit each other (a push; health comes back right away)
world.beforeEvents.entityHurt.subscribe((ev) => {
  const a = arena();
  if (!a) return;
  const t = ev.hurtEntity;
  if (t?.typeId !== "minecraft:player") return;
  let here;
  try {
    here = inArea(t.dimension.id, t.location, a) || S.players.has(t.id);
  } catch {
    return;
  }
  if (!here) return;
  const att = ev.damageSource?.damagingEntity;
  const m = S.match;
  if (m && m.phase === "fight" && att?.typeId === "minecraft:player") {
    const st = m.spot.get(t.id)?.side, sa = m.spot.get(att.id)?.side;
    if (st !== undefined && sa !== undefined && st !== sa && m.alive[st].has(t.id) && m.alive[sa].has(att.id)) return; // a real push
  }
  ev.cancel = true;
});
world.afterEvents.entityHurt.subscribe(({ hurtEntity }) => {
  if (hurtEntity?.typeId !== "minecraft:player" || !S.match) return;
  if (!S.match.spot.has(hurtEntity.id)) return;
  try {
    hurtEntity.getComponent("minecraft:health")?.resetToMaxValue();
  } catch {}
});
world.beforeEvents.playerBreakBlock.subscribe((ev) => {
  if (isStaff(ev.player) || !inArea(ev.block.dimension.id, ev.block.location)) return;
  ev.cancel = true;
  system.run(() => notify(ev.player, "§cThe Sumo arena is protected"));
});
world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
  if (isStaff(ev.player) || !inArea(ev.block.dimension.id, ev.block.location)) return;
  ev.cancel = true;
});
world.beforeEvents.explosion.subscribe((ev) => {
  const a = arena();
  if (!a || ev.dimension.id !== a.dim) return;
  try {
    ev.setImpactedBlocks(ev.getImpactedBlocks().filter((b) => !inArea(a.dim, b.location, a)));
  } catch {}
});
// every second: anybody in the pit back to the stands, no monsters, kit items nowhere else
let sec = 0;
system.runInterval(() => {
  const a = arena();
  if (!a) return;
  sec++;
  const fighting = new Set(S.match ? [...S.match.alive[0], ...S.match.alive[1]] : []);
  for (const p of world.getAllPlayers()) {
    try {
      if (fighting.has(p.id)) continue;
      if (inArea(p.dimension.id, p.location, a) && p.location.y < a.y - 1.5 && Math.hypot(p.location.x - a.x, p.location.z - a.z) < 14) {
        p.extinguishFire();
        p.teleport(standSpot(a), { dimension: world.getDimension(a.dim), facingLocation: center(a) });
      }
      if (sec % 10 === 0) {
        const inv = p.getComponent("minecraft:inventory")?.container;
        for (let i = 0; inv && i < inv.size; i++) if (inv.getItem(i) && hasKit(inv.getItem(i))) inv.setItem(i, undefined);
      }
    } catch {}
  }
  try {
    for (const e of world.getDimension(a.dim).getEntities({ location: center(a), maxDistance: R_AREA, families: ["monster"] })) e.remove();
  } catch {}
}, 20);

// ---------------------------------------------------------------- /sumo (players)
export function openSumo(player, goBack) {
  const c = cfg();
  const f = new ChestForm("§8§l🥋 Sumo");
  const joined = S.players.has(player.id);
  f.set(4, {
    icon: icon("minecraft:stick"),
    name: `§b§l🥋 Sumo ${S.mode}v${S.mode}`,
    lore: [S.phase === "idle" ? "§7No Sumo right now" : S.phase === "lobby" ? `§aOpen! §7${S.players.size} joined` : `§cRunning §7· round ${S.round}`, "", "§7Push the others off the ring!", "§7Everybody gets the same kit:", "§f• Stick (Knockback II)", "§f• Steaks §7· §fLeather armor §7· §fShield", "", "§7Your own items are kept safe", "§7and come back at the end.", "", `§7Winner: §6${fmt(c.sumoWin)}${S.mode > 1 ? " §7each" : ""}`, `§7Everybody else: §6${fmt(c.sumoJoin)}`],
  });
  if (S.phase === "lobby" && !joined) f.set(22, { icon: "textures/smp/pane_lime", name: "§a§lJoin the Sumo", lore: ["§eClick to join"], onClick: (p) => joinSumo(p) });
  if (joined) f.set(22, { icon: "textures/smp/pane_red", name: "§c§lLeave the Sumo", lore: ["§7Your items come back", "", "§eClick to leave"], onClick: (p) => leaveSumo(p) });
  if (S.phase === "running" && S.teams.length) {
    const live = S.teams.map((t, i) => [t, i]).filter(([t]) => t.some((id) => S.players.has(id)));
    f.set(31, { icon: icon("minecraft:gold_ingot"), name: "§e§lTeams still in", lore: live.slice(0, 12).map(([t]) => `§f${teamName(t)}`) });
  }
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

// ---------------------------------------------------------------- admin (/opr → Events → Sumo)
export function openSumoAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = cfg(), a = arena();
  const re = (p) => openSumoAdmin(p, goBack);
  const say = (p, err, good) => (err ? fail(p, err) : good && ok(p, good));
  const f = new ChestForm(`§4§l🥋 Sumo §r§8(${S.phase})`);
  f.set(4, {
    icon: icon("minecraft:stick"),
    name: "§b§l🥋 Sumo",
    lore: [a ? `§7Arena at §f${a.x} ${a.y} ${a.z}` : "§cNot built yet", `§7Mode: §f${S.mode}v${S.mode}`, `§7Players: §f${S.players.size}/${c.sumoMax}`, `§7Winner: §6${fmt(c.sumoWin)} §7· others: §6${fmt(c.sumoJoin)}`, `§7Time per match: §f${c.sumoTime}s`],
  });
  f.set(10, {
    icon: icon("minecraft:bricks"),
    name: a ? "§e§lBuild it Again Here" : "§a§lBuild the Arena Here",
    lore: ["§7The ring at your feet, the lava", "§711 blocks below. ~41 x 41.", "§cBlocks there are replaced.", "", "§eClick to build"],
    onClick: (p) => {
      if (!isStaff(p)) return;
      if (S.phase !== "idle") return fail(p, "Not while the Sumo is open.");
      if (arenaBuilding()) return fail(p, "Something is being built already.");
      buildFrom(p, design(), "§b§lSumo Arena", (o) => {
        saveSettings({ ...getSettings(), sumoArena: o });
        try {
          ok(p, "The Sumo arena is ready! §7/opr → Events → Sumo → Open");
        } catch {}
      });
    },
  });
  // mode: 1v1 / 2v2 / 3v3
  [12, 13, 14].forEach((slot, i) => {
    const n = i + 1, on = S.mode === n;
    f.set(slot, {
      icon: on ? "textures/smp/pane_lime" : "textures/smp/pane_gray",
      green: on,
      name: `§f§l${n} vs ${n}`,
      lore: [on ? "§aChosen" : S.phase === "idle" ? "§eClick to choose" : "§8Choose before opening"],
      onClick: (p) => {
        if (S.phase === "idle") S.mode = n;
        re(p);
      },
    });
  });
  f.set(16, {
    icon: icon("minecraft:gold_ingot"),
    name: "§6§lPrizes & Time",
    lore: [`§7Winner: §6${fmt(c.sumoWin)}`, `§7Others: §6${fmt(c.sumoJoin)}`, `§7Time per match: §f${c.sumoTime}s`, `§7Most players: §f${c.sumoMax}`, "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Sumo")
        .textField("Winner prize ($, each)", "25000", { defaultValue: String(c.sumoWin) })
        .textField("Prize for everybody else ($)", "1000", { defaultValue: String(c.sumoJoin) })
        .slider("Time per match (seconds)", 30, 300, { valueStep: 15, defaultValue: c.sumoTime })
        .slider("Most players", 2, 48, { valueStep: 2, defaultValue: c.sumoMax }));
      if (res && !res.canceled) {
        const [w, j, t, mx] = res.formValues;
        const num = (v, d) => {
          const n = Math.floor(Number(String(v).replace(/[^0-9]/g, "")));
          return Number.isFinite(n) && n >= 0 && n <= 1e9 ? n : d;
        };
        saveSettings({ ...getSettings(), sumoWin: num(w, c.sumoWin), sumoJoin: num(j, c.sumoJoin), sumoTime: Number(t), sumoMax: Number(mx) });
        log("ADMIN", p.name, "changed the Sumo settings");
      }
      re(p);
    },
  });
  f.set(29, {
    icon: icon("minecraft:bell"),
    name: "§a§lOpen the Lobby",
    lore: [`§7Everybody can join the §f${S.mode}v${S.mode}`, "§7with §e/sumo join", "", S.phase === "idle" ? "§eClick to open" : "§8Already open"],
    onClick: (p) => {
      say(p, openSumoLobby(p, S.mode), "The Sumo is open!");
      re(p);
    },
  });
  f.set(31, {
    icon: icon("minecraft:iron_sword"),
    name: "§c§lStart",
    lore: [`§7Needs §f${S.mode * 2}§7+ players`, `§7Now: §f${S.players.size}`, "", "§eClick to start"],
    onClick: (p) => {
      say(p, startSumo(p), "The Sumo started!");
      re(p);
    },
  });
  f.set(33, {
    icon: icon("minecraft:barrier"),
    name: "§4§lStop",
    lore: ["§7Ends it now, no prizes.", "§7Everybody gets their items back.", "", "§cClick to stop"],
    onClick: (p) => {
      say(p, stopSumo(p), "The Sumo was stopped.");
      re(p);
    },
  });
  if (a) {
    f.set(40, {
      icon: icon("minecraft:ender_pearl"),
      name: "§d§lGo There",
      lore: ["§eClick to teleport to the stands"],
      onClick: (p) => {
        if (inSumo(p) || inArena(p)) return fail(p, "Leave your event / arena first.");
        p.teleport(standSpot(a), { dimension: world.getDimension(a.dim), facingLocation: center(a) });
      },
    });
  }
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}

// ---------------------------------------------------------------- /menu → Events (Death Fight + Sumo)
export function openEventsMenu(player, goBack, df) {
  const f = new ChestForm("§8§l⚔ Events");
  f.set(4, { icon: icon("minecraft:nether_star"), name: "§e§l⚔ Events", lore: ["§7Server events with prizes.", "§7An admin opens them; you", "§7join while they are open."] });
  const ev = df.state();
  f.set(20, {
    icon: icon("minecraft:iron_sword"),
    name: "§c§l⚔ Death Fight",
    lore: ["§7Last one standing wins", "", ev.phase === "lobby" ? "§aOpen now — click to join!" : ev.phase === "idle" ? "§7No Death Fight right now" : "§cRunning", "", "§e/event join"],
    onClick: (p) => (df.state().phase === "lobby" ? df.join(p) : (fail(p, "No Death Fight to join right now."), openEventsMenu(p, goBack, df))),
  });
  f.set(24, {
    icon: icon("minecraft:stick"),
    name: `§b§l🥋 Sumo${S.phase !== "idle" ? ` ${S.mode}v${S.mode}` : ""}`,
    lore: ["§7Push them off the ring!", "§71v1, 2v2 or 3v3, same kit", "§7for everybody.", "", S.phase === "lobby" ? `§aOpen now! §7(${S.players.size} joined)` : S.phase === "idle" ? "§7No Sumo right now" : "§cRunning", "", "§eClick to open §7· §e/sumo"],
    onClick: (p) => openSumo(p, (q) => openEventsMenu(q, goBack, df)),
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
