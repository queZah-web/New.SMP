import { system, world, ItemStack, EquipmentSlot, EnchantmentTypes } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced, centerSlots } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt, headIcon } from "./utils.js";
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
export const sumoDefaults = { sumoWin: 25000, sumoJoin: 1000, sumoTime: 90, sumoMax: 32, sumoTeamHit: false, sumoCount: 5, sumoKb: 2, sumoNoDmg: false };
// v3.35: sumoNoDmg = the hits don't take health (Resistance 255 while fighting): the hit and
// the push stay exactly the same, only the hearts don't go down
const noDmg = () => !!cfg().sumoNoDmg;
function shield(p, on) {
  try {
    if (on) p.addEffect("resistance", 20 * 60 * 10, { amplifier: 255, showParticles: false });
    else if (p.getEffect?.("resistance")?.amplifier === 255) p.removeEffect("resistance");
  } catch {}
}
// v3.34: sumoKb = the stick's Knockback (1, 2 or 3). The game's highest is II, so III = the
// Knockback II stick + a stronger push on every hit (done here)
const ROMAN = ["", "I", "II", "III"];
const kbLevel = () => Math.max(1, Math.min(3, Math.floor(Number(cfg().sumoKb) || 2)));
// v3.33: sumoCount = seconds of the countdown before every fight (3..60, the admin sets it)
// v3.32: "Red vs Blue": the admin picks who is red and who is blue; rounds again and again
//  • out ONLY when you touch the lava (falling off the ring is not enough: in all modes)
//  • team mates can't hit / push each other (unless the admin allows it: sumoTeamHit)
//  • after a round: the winning AND the losing team are shown; in the team page the
//    players of the team that lost are marked black / red (☠ lost)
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
// v3.32: out = touched the lava (10 blocks under the ring), or out of the pit (never: it has walls)
const inLava = (a, l) => l.y < a.y - 10.2 || Math.hypot(l.x - a.x, l.z - a.z) > 13.6;

// ---------------------------------------------------------------- the state
const S = { phase: "idle", mode: 1, teamMode: false, id: 0, players: new Map(), teams: [], bench: [], round: 0, next: [], queue: [], match: null, matchNo: 0, pick: new Map(), lost: new Set(), lastWin: -1 };
// teamMode: pick = id -> 0 (red) / 1 (blue); lost = the players of the team that lost the last round
const modeName = () => (S.teamMode ? "§cRed §7vs §9Blue" : `${S.mode}v${S.mode}`);
const modePlain = () => (S.teamMode ? "Red vs Blue" : `${S.mode}v${S.mode}`);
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
/** v3.40: an admin puts a player in the lobby (skips the join countdown) */
export function addToSumo(admin, player) {
  const a = arena();
  if (!a) return "The Sumo arena is not built yet.";
  if (S.phase !== "lobby") return S.phase === "idle" ? "Open the lobby first." : "Wait for the round to end.";
  if (!player?.isValid) return "That player is offline.";
  if (inSumo(player) || joining.has(player.id)) return `${player.name} is already in the Sumo.`;
  if (inArena(player) || inEvent(player) || isJoined(player)) return `${player.name} is in an arena / event.`;
  try {
    player.sendMessage(`§b🥋 §e${admin.name}§7 added you to the §b§lSumo§r§7!`);
  } catch {}
  log("ADMIN", admin.name, `added ${player.name} to the Sumo`);
  enter(player);
  return null;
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
    world.sendMessage(`§b🥋 §e${player.name}§7 joined the §b§lSumo ${modeName()}§r§7 (${S.players.size}) — §e/sumo join`);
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
  shield(player, false);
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
  S.pick.delete(player.id);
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
      shield(p, false);
  const inv = p.getComponent("minecraft:inventory")?.container;
  const eq = p.getComponent("minecraft:equippable");
  const kb = kbLevel();
  const stick = kitItem("minecraft:stick", 1, { knockback: Math.min(2, kb) }, `§f§lSumo Stick §7(Knockback ${ROMAN[kb]})`);
  if (kb > 2) {
    try {
      stick.setLore([KIT_MARK, "§7Knockback III"]);
    } catch {}
  }
  inv?.setItem(0, stick);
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
  Object.assign(S, { phase: "lobby", mode, id: Date.now(), players: new Map(), teams: [], bench: [], round: 0, next: [], queue: [], match: null, matchNo: 0, pick: new Map(), lost: new Set(), lastWin: -1 });
  world.sendMessage(`§b§l🥋 SUMO ${modeName()} §r§7is open! §e/sumo join §7(or /menu → Events)\n§7Winner: §6${fmt(cfg().sumoWin)}${mode > 1 || S.teamMode ? " §7each" : ""} §7· everybody else: §6${fmt(cfg().sumoJoin)}`);
  for (const p of world.getAllPlayers()) {
    try {
      p.playSound("note.pling", { pitch: 1.5 });
    } catch {}
  }
  log("ADMIN", admin.name, `opened Sumo ${modePlain()}`);
  return null;
}
// v3.40: start timer — the admin chooses when the game starts by itself
function autoStart() {
  S.autoAt = 0;
  if (S.phase !== "lobby") return;
  let err;
  if (S.teamMode) {
    const on = (id) => S.players.has(id) && online(id);
    const red = [...S.pick].some(([id, t]) => t === 0 && on(id)), blue = [...S.pick].some(([id, t]) => t === 1 && on(id));
    if (!red || !blue) {
      // nobody picked: random teams, half / half (the ones who lost the last round stay out)
      const pool = [...S.players.keys()].filter((id) => online(id) && !S.lost.has(id));
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      S.pick = new Map();
      pool.forEach((id, i) => S.pick.set(id, i % 2));
    }
    err = startTeamRound(null);
  } else err = startSumo(null);
  if (err) {
    tellAll(`§c⏳ The Sumo could not start: §f${err}`);
    if (S.autoBy) online(S.autoBy)?.sendMessage(`§c⏳ Sumo start timer: ${err}`);
  }
}
export function setSumoTimer(admin, sec) {
  if (S.phase !== "lobby") return "Open the lobby first.";
  if (!sec) {
    S.autoAt = 0;
    tellAll("§7⏳ The Sumo start timer was cancelled.");
    return null;
  }
  S.autoAt = Date.now() + sec * 1000;
  S.autoBy = admin.id;
  S.autoLast = -1;
  world.sendMessage(`§b§l🥋 SUMO §r§7starts in §e${clockText(sec)}§7! §e/sumo join`);
  log("ADMIN", admin.name, `Sumo start timer ${sec}s`);
  return null;
}
const clockText = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}m${sec % 60 ? ` ${sec % 60}s` : ""}` : `${sec}s`);
system.runInterval(() => {
  if (!S.autoAt) return;
  if (S.phase !== "lobby") return void (S.autoAt = 0);
  const left = Math.ceil((S.autoAt - Date.now()) / 1000);
  if (left <= 0) return autoStart();
  if (left === S.autoLast) return;
  S.autoLast = left;
  const big = left <= 5 || left === 10 || left === 30 || (left % 60 === 0 && left <= 600);
  if (big) world.sendMessage(`§b🥋 §7The Sumo starts in §e${clockText(left)}§7! §e/sumo join`);
  for (const id of S.players.keys()) {
    const p = online(id);
    if (!p) continue;
    try {
      if (left <= 5) {
        p.onScreenDisplay.setTitle(`§e§l${left}`, { subtitle: "§7the Sumo starts", fadeInDuration: 0, stayDuration: 20, fadeOutDuration: 4 });
        p.playSound("note.pling", { pitch: 1 + (5 - left) * 0.1 });
      } else p.onScreenDisplay.setActionBar(`§b⏳ Sumo starts in §e${clockText(left)}`);
    } catch {}
  }
}, 20);
export function startSumo(admin) {
  if (S.phase !== "lobby") return "Open the lobby first.";
  if (S.teamMode) return startTeamRound(admin);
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
  if (!pair) return S.teamMode ? void (S.phase = "lobby") : newRound(S.next);
  const a = arena();
  const sides = pair.map((t) => S.teams[t].filter((id) => S.players.has(id) && online(id)));
  // a team with nobody left loses without a fight
  if (!sides[0].length || !sides[1].length) {
    if (S.teamMode) {
      S.phase = "lobby";
      return tellAll("§cA team has nobody online: pick the teams again.");
    }
    const w = sides[0].length ? pair[0] : sides[1].length ? pair[1] : null;
    if (w !== null) S.next.push(w);
    return system.runTimeout(nextMatch, 20);
  }
  S.matchNo++;
  const spots = (side, k, n) => {
    if (n <= 3) {
      const zs = n === 1 ? [0] : n === 2 ? [-1.6, 1.6] : [-2.6, 0, 2.6];
      return { x: a.x + (side ? 3 : -3), y: a.y, z: a.z + (zs[k] ?? 0) };
    }
    // big teams (Red vs Blue): columns of up to 5, from the edge to the middle
    const col = Math.floor(k / 5), inCol = Math.min(5, n - col * 5), row = k % 5;
    const z = inCol === 1 ? 0 : -3.6 + (7.2 * row) / (inCol - 1);
    const x = Math.max(0.8, 3.6 - col * 1.4);
    return { x: a.x + (side ? x : -x), y: a.y, z: a.z + z };
  };
  S.match = { pair, sides, alive: [new Set(sides[0]), new Set(sides[1])], spot: new Map(), phase: "count", t: 0 };
  sides.forEach((list, side) => list.forEach((id, k) => {
    const p = online(id);
    const at = spots(side, k, list.length);
    S.match.spot.set(id, { ...at, side });
    if (!p) return;
    giveKit(p, side);
    shield(p, noDmg());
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
      shield(p, false);
      try {
        p.extinguishFire();
        p.getComponent("minecraft:health")?.resetToMaxValue();
        if (a) p.teleport(standSpot(a), { dimension: world.getDimension(a.dim), facingLocation: center(a) });
        p.playSound("mob.irongolem.hit", { volume: 0.6 });
      } catch {}
    }
    tellAll(`${COLORS[side][0]}${S.players.get(id)?.name ?? "?"} §7${why === "left" ? "left" : "fell into the lava! §c☠"}`);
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
      shield(p, false);
      try {
        p.getComponent("minecraft:health")?.resetToMaxValue();
        if (a) p.teleport(standSpot(a), { dimension: world.getDimension(a.dim), facingLocation: center(a) });
      } catch {}
    }
  }
  const lTeam = m.pair[1 - winSide];
  const [wc, wn] = COLORS[winSide], [lc, ln] = COLORS[1 - winSide];
  if (S.teamMode) {
    titleAll(`${wc}§l🏆 ${wn.toUpperCase()} TEAM WINS!`, `${lc}${ln} team lost §8☠`);
    tellAll(`\n${wc}§l🏆 ${wn} team wins: §r${wc}${teamName(S.teams[wTeam])}\n${lc}§l☠ ${ln} team lost: §r§8${teamName(S.teams[lTeam])}\n`);
  } else {
    titleAll(`${wc}§l🏆 ${teamName(S.teams[wTeam])}`, `§7beat ${lc}${teamName(S.teams[lTeam])}`);
    tellAll(`${wc}§l🏆 ${teamName(S.teams[wTeam])} §r§7won · ${lc}☠ ${teamName(S.teams[lTeam])} §7lost`);
  }
  soundAll("random.levelup", 1.2);
  S.match = null;
  if (S.teamMode) {
    // back to the team page: the admin can start another round (the losers are marked)
    S.lost = new Set(S.teams[lTeam]);
    S.lastWin = winSide;
    S.lastWinners = [...S.teams[wTeam]];
    S.phase = "lobby";
    S.queue = [];
    S.next = [];
    return;
  }
  system.runTimeout(nextMatch, 80);
}
function finish(winTeam) {
  const c = cfg();
  const winners = winTeam !== undefined ? S.teams[winTeam] : [];
  const everyone = [...S.players.keys()];
  if (winners.length) {
    world.sendMessage(`§6§l🏆 SUMO ${modePlain()} WINNER${winners.length > 1 ? "S" : ""}: §e${teamName(winners)}§r§6! §7(+${fmt(c.sumoWin)}${winners.length > 1 ? " each" : ""})`);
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
  Object.assign(S, { phase: "idle", players: new Map(), teams: [], bench: [], queue: [], next: [], match: null, pick: new Map(), lost: new Set(), lastWin: -1, lastWinners: [] });
}

// ---------------------------------------------------------------- Red vs Blue (v3.32)
/** one round with the teams the admin picked */
function startTeamRound(admin) {
  const on = (id) => S.players.has(id) && online(id);
  const red = [...S.pick].filter(([id, t]) => t === 0 && on(id)).map(([id]) => id);
  const blue = [...S.pick].filter(([id, t]) => t === 1 && on(id)).map(([id]) => id);
  if (!red.length || !blue.length) return "Pick at least one player for Red AND one for Blue.";
  S.teams = [red, blue];
  S.bench = [...S.players.keys()].filter((id) => !red.includes(id) && !blue.includes(id));
  for (const id of S.bench) online(id)?.sendMessage("§7You watch this round.");
  S.phase = "running";
  S.round++;
  S.queue = [[0, 1]];
  S.next = [];
  tellAll(`\n§b§l🥋 ROUND ${S.round}: §c§lRED §r§c${teamName(red)} §7vs §9§lBLUE §r§9${teamName(blue)}`);
  log("ADMIN", admin?.name ?? "Sumo", `Sumo Red vs Blue round ${S.round}: ${red.length} vs ${blue.length}`);
  system.runTimeout(nextMatch, 40);
  return null;
}
/** the end of Red vs Blue: the winners of the last round get the winner prize */
export function finishTeams(admin) {
  if (!S.teamMode || S.phase !== "lobby") return S.phase === "running" ? "Wait for the round to end." : "No Red vs Blue Sumo right now.";
  if (S.lastWin < 0) return "Play at least one round first (or Stop it).";
  const winners = (S.lastWinners ?? []).filter((id) => S.players.has(id));
  S.teams = [winners, []];
  log("ADMIN", admin.name, `finished Sumo Red vs Blue after ${S.round} rounds`);
  finish(0);
  return null;
}
/** the admin's page: click a player to put them in Red → Blue → nobody */
export function openTeamPick(admin, goBack) {
  if (!isStaff(admin)) return;
  const re = (p) => openTeamPick(p, goBack);
  const f = new ChestForm(`§8§l🥋 §cRed §8vs §9Blue §8(round ${S.round + 1})`);
  const ids = [...S.players.keys()];
  const red = ids.filter((id) => S.pick.get(id) === 0).length, blue = ids.filter((id) => S.pick.get(id) === 1).length;
  f.set(4, {
    icon: icon("minecraft:stick"),
    name: "§b§lPick the teams",
    lore: [`§c§lRed: §r§f${red}   §9§lBlue: §r§f${blue}`, `§7Players: §f${ids.length}`, "", "§7Click a player:", "§7nobody → §cRed§7 → §9Blue§7 → nobody",
      S.lastWin >= 0 ? `§7Last round: ${COLORS[S.lastWin][0]}${COLORS[S.lastWin][1]} won` : "§7No round yet", S.lost.size ? "§4☠ §8= in the team that lost" : ""].filter((x) => x !== ""),
  });
  ids.slice(0, 36).forEach((id, i) => {
    const name = S.players.get(id)?.name ?? "?", t = S.pick.get(id), lost = S.lost.has(id), here = !!online(id);
    const icn = lost ? "textures/smp/pane_black" : t === 0 ? "textures/smp/pane_red" : t === 1 ? "textures/smp/pane_blue" : headIcon(name);
    f.set(9 + i, {
      icon: icn,
      name: lost ? `§4§l☠ §r§8${name}` : t === 0 ? `§c§l${name}` : t === 1 ? `§9§l${name}` : `§f${name}`,
      lore: [lost ? "§4☠ Played and lost (out)" : "", t === 0 ? "§cRed team" : t === 1 ? "§9Blue team" : "§7No team (watches)", here ? "" : "§8(offline)", "", "§eClick to change"].filter((x) => x !== ""),
      onClick: (p) => {
        const now = S.pick.get(id);
        if (now === undefined) S.pick.set(id, 0);
        else if (now === 0) S.pick.set(id, 1);
        else S.pick.delete(id);
        re(p);
      },
    });
  });
  f.set(46, {
    icon: icon("minecraft:ender_eye"),
    name: "§d§lRandom Teams",
    lore: ["§7Everybody in a team, half / half", S.lost.size ? "§7(the ones who lost stay out)" : "", "", "§eClick to mix"].filter((x) => x !== ""),
    onClick: (p) => {
      const pool = ids.filter((id) => online(id) && !S.lost.has(id));
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      S.pick = new Map();
      pool.forEach((id, i) => S.pick.set(id, i % 2));
      re(p);
    },
  });
  f.set(47, {
    icon: icon("minecraft:barrier"),
    name: "§7§lClear Teams",
    lore: ["§7Nobody in a team", S.lost.size ? "§7and forget who lost" : "", "", "§eClick to clear"].filter((x) => x !== ""),
    onClick: (p) => {
      S.pick = new Map();
      S.lost = new Set();
      re(p);
    },
  });
  f.set(49, {
    icon: "textures/smp/pane_lime",
    green: S.phase === "lobby" && red > 0 && blue > 0,
    name: S.round ? "§a§lStart Another Round" : "§a§lStart the Round",
    lore: [`§c${red} §7vs §9${blue}`, "", S.phase === "running" ? "§cA round is running" : "§eClick to start"],
    onClick: (p) => {
      const err = startSumo(p);
      if (err) {
        fail(p, err);
        return re(p);
      }
      ok(p, `Round ${S.round} started!`);
    },
  });
  f.set(51, {
    icon: icon("minecraft:gold_ingot"),
    name: "§6§lFinish & Pay",
    lore: ["§7Ends the Sumo: the team that", "§7won the last round gets", `§7the winner prize (§6${fmt(cfg().sumoWin)} §7each)`, "", "§eClick to finish"],
    onClick: (p) => {
      const err = finishTeams(p);
      if (err) {
        fail(p, err);
        return re(p);
      }
      ok(p, "The Sumo is finished.");
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack ?? ((p) => openSumoAdmin(p)) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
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
      const total = Math.max(3, Math.min(60, Math.floor(Number(cfg().sumoCount) || 5)));
      const n = total - Math.floor(m.t / 20);
      if (n > 0) {
        const vs = `§c${teamName(m.sides[0])} §7vs §9${teamName(m.sides[1])}`;
        // big numbers for the last 5 seconds and every 10; the bar the rest of the time
        if (n <= 5 || n % 10 === 0 || n === total) {
          titleAll(`${n <= 3 ? "§c" : n <= 5 ? "§6" : "§e"}§l${n}`, n === total ? `§7Starts in §f${n}s §8· ${vs}` : vs);
          soundAll("note.pling", n <= 3 ? 1.2 : 1);
        } else {
          // (not in the same tick as a big number: it would cover it)
          for (const id of S.players.keys()) {
            const p = online(id);
            if (p) actionBar(p, `§e⏳ Starts in §f§l${n}s §8· ${vs}`);
          }
        }
      } else {
        m.phase = "fight";
        m.t = 0;
        titleAll("§a§lGO!", "§7push them into the lava!");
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
        if (p.dimension.id !== a.dim || inLava(a, p.location)) outOfMatch(id, "fell");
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
    if (st !== undefined && sa !== undefined && m.alive[st].has(t.id) && m.alive[sa].has(att.id) && t.id !== att.id) {
      if (st !== sa) return; // a real push
      if (cfg().sumoTeamHit) return; // team mates: only if the admin allows it
    }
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
// Knockback III: a stronger push than the game's Knockback II (only a hit with the stick).
// (on the hit itself, so it also works when the stick takes no health: Resistance)
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity: att, hitEntity: t }) => {
  const m = S.match;
  if (!m || m.phase !== "fight" || kbLevel() < 3 || att?.typeId !== "minecraft:player" || t?.typeId !== "minecraft:player") return;
  const st = m.spot.get(t.id)?.side, sa = m.spot.get(att.id)?.side;
  if (st === undefined || sa === undefined || !m.alive[st].has(t.id) || !m.alive[sa].has(att.id)) return;
  if (st === sa && !cfg().sumoTeamHit) return;
  try {
    const held = att.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
    if (held?.typeId !== "minecraft:stick" || !hasKit(held)) return;
    const dx = t.location.x - att.location.x, dz = t.location.z - att.location.z;
    const d = Math.hypot(dx, dz) || 1;
    system.run(() => {
      try {
        if (t.isValid) t.applyKnockback({ x: (dx / d) * 1.7, z: (dz / d) * 1.7 }, 0.42);
      } catch {}
    });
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
    name: `§b§l🥋 Sumo ${modeName()}`,
    lore: [S.phase === "idle" ? "§7No Sumo right now" : S.phase === "lobby" ? `§aOpen! §7${S.players.size} joined` : `§cRunning §7· round ${S.round}`, "", "§7Push the others into the lava!", "§7Everybody gets the same kit:", `§f• Stick (Knockback ${ROMAN[kbLevel()]})`, "§f• Steaks §7· §fLeather armor §7· §fShield", "", "§7Your own items are kept safe", "§7and come back at the end.", "", `§7Winner: §6${fmt(c.sumoWin)}${S.mode > 1 || S.teamMode ? " §7each" : ""}`, `§7Everybody else: §6${fmt(c.sumoJoin)}`],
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
/** v3.40: the online players who are not in the Sumo; click = add */
function openAddPlayers(admin, goBack) {
  const f = new ChestForm("§8§lSumo » Add Players");
  const re = (p) => openAddPlayers(p, goBack);
  const list = world.getAllPlayers().filter((p) => !inSumo(p) && !joining.has(p.id)).slice(0, 28);
  f.set(4, { icon: "textures/smp/heads/steve", name: "§a§lAdd Players", lore: [`§7In the Sumo: §f${S.players.size}`, "§7Click a player to add them"] });
  centerSlots(list.length, 1, 7, 4).forEach((slot, i) => {
    const pl = list[i];
    const busy = inArena(pl) || inEvent(pl) || isJoined(pl);
    f.set(slot, {
      icon: headIcon(pl.name),
      name: `${busy ? "§8" : "§f"}§l${pl.name}`,
      lore: [busy ? "§cIn an arena / event" : "§eClick to add"],
      onClick: (p) => {
        const err = addToSumo(p, pl);
        if (err) fail(p, err);
        else ok(p, `Added §e${pl.name}§r to the Sumo.`);
        system.runTimeout(() => re(p), 10);
      },
    });
  });
  if (!list.length) f.set(22, { icon: ICON.close, name: "§7Everybody online is in already" });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
export function openSumoAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = cfg(), a = arena();
  const re = (p) => openSumoAdmin(p, goBack);
  const say = (p, err, good) => (err ? fail(p, err) : good && ok(p, good));
  const f = new ChestForm(`§4§l🥋 Sumo §r§8(${S.phase})`);
  f.set(4, {
    icon: icon("minecraft:stick"),
    name: "§b§l🥋 Sumo",
    lore: [a ? `§7Arena at §f${a.x} ${a.y} ${a.z}` : "§cNot built yet", `§7Mode: §f${modeName()}`, `§7Players: §f${S.players.size}/${c.sumoMax}`, `§7Winner: §6${fmt(c.sumoWin)} §7· others: §6${fmt(c.sumoJoin)}`, `§7Time per match: §f${c.sumoTime}s`, `§7Stick: §fKnockback ${ROMAN[kbLevel()]}`],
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
    const n = i + 1, on = !S.teamMode && S.mode === n;
    f.set(slot, {
      icon: on ? "textures/smp/pane_lime" : "textures/smp/pane_gray",
      green: on,
      name: `§f§l${n} vs ${n}`,
      lore: [on ? "§aChosen" : S.phase === "idle" ? "§eClick to choose" : "§8Choose before opening"],
      onClick: (p) => {
        if (S.phase === "idle") (S.mode = n), (S.teamMode = false);
        re(p);
      },
    });
  });
  // v3.32: Red vs Blue (the admin picks the teams)
  f.set(15, {
    icon: S.teamMode ? "textures/smp/pane_lime" : "textures/smp/pane_gray",
    green: S.teamMode,
    name: "§c§lRed §r§7vs §9§lBlue",
    lore: ["§7You choose who is §cred§7 and", "§7who is §9blue§7. Play round after", "§7round; the losers are marked.", "", S.teamMode ? "§aChosen" : S.phase === "idle" ? "§eClick to choose" : "§8Choose before opening"],
    onClick: (p) => {
      if (S.phase === "idle") S.teamMode = true;
      re(p);
    },
  });
  // v3.34: the stick's knockback
  [19, 20, 21].forEach((slot, i) => {
    const lv = i + 1, on = kbLevel() === lv;
    f.set(slot, {
      icon: on ? icon("minecraft:stick") : "textures/smp/pane_gray",
      green: on,
      amount: lv,
      name: `§f§lStick: Knockback ${ROMAN[lv]}`,
      lore: [lv === 1 ? "§7A small push" : lv === 2 ? "§7A normal push (Minecraft's best)" : "§7A very strong push", "", on ? "§aChosen" : "§eClick to choose", "§8(next fight)"],
      onClick: (p) => {
        saveSettings({ ...getSettings(), sumoKb: lv });
        log("ADMIN", p.name, `Sumo stick: Knockback ${lv}`);
        re(p);
      },
    });
  });
  f.set(23, {
    icon: c.sumoNoDmg ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: !!c.sumoNoDmg,
    name: `§e§lStick Damage: ${c.sumoNoDmg ? "§aOFF (no health lost)" : "§cON"}`,
    lore: ["§7OFF: a hit is still a hit and", "§7pushes the same, but the", "§7hearts don't go down.", "", c.sumoNoDmg ? "§aHits take no health" : "§cHits take health §8(it comes back)", "", "§eClick to switch §8(next fight)"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), sumoNoDmg: !cfg().sumoNoDmg });
      log("ADMIN", p.name, `Sumo stick damage: ${cfg().sumoNoDmg ? "off" : "on"}`);
      re(p);
    },
  });
  f.set(22, {
    icon: c.sumoTeamHit ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: !!c.sumoTeamHit,
    name: `§e§lTeam Hits: ${c.sumoTeamHit ? "§aALLOWED" : "§cOFF"}`,
    lore: ["§7Can team mates hit / push", "§7each other?", "", c.sumoTeamHit ? "§aYes, they can" : "§cNo (they can't)", "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), sumoTeamHit: !cfg().sumoTeamHit });
      log("ADMIN", p.name, `Sumo team hits: ${cfg().sumoTeamHit ? "on" : "off"}`);
      re(p);
    },
  });
  f.set(16, {
    icon: icon("minecraft:gold_ingot"),
    name: "§6§lPrizes & Time",
    lore: [`§7Winner: §6${fmt(c.sumoWin)}`, `§7Others: §6${fmt(c.sumoJoin)}`, `§7Time per match: §f${c.sumoTime}s`, `§7Countdown: §f${c.sumoCount}s`, `§7Most players: §f${c.sumoMax}`, "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Sumo")
        .textField("Winner prize ($, each)", "25000", { defaultValue: String(c.sumoWin) })
        .textField("Prize for everybody else ($)", "1000", { defaultValue: String(c.sumoJoin) })
        .slider("Time per match (seconds)", 30, 300, { valueStep: 15, defaultValue: c.sumoTime })
        .slider("Most players", 2, 48, { valueStep: 2, defaultValue: c.sumoMax })
        .slider("Countdown before the fight (seconds)", 3, 60, { valueStep: 1, defaultValue: Math.max(3, Math.min(60, c.sumoCount)) }));
      if (res && !res.canceled) {
        const [w, j, t, mx, cd] = res.formValues;
        const num = (v, d) => {
          const n = Math.floor(Number(String(v).replace(/[^0-9]/g, "")));
          return Number.isFinite(n) && n >= 0 && n <= 1e9 ? n : d;
        };
        saveSettings({ ...getSettings(), sumoWin: num(w, c.sumoWin), sumoJoin: num(j, c.sumoJoin), sumoTime: Number(t), sumoMax: Number(mx), sumoCount: Number(cd) || 5 });
        log("ADMIN", p.name, "changed the Sumo settings");
      }
      re(p);
    },
  });
  f.set(29, {
    icon: icon("minecraft:bell"),
    name: "§a§lOpen the Lobby",
    lore: [`§7Everybody can join the §f${modeName()}`, "§7with §e/sumo join", "", S.phase === "idle" ? "§eClick to open" : "§8Already open"],
    onClick: (p) => {
      say(p, openSumoLobby(p, S.mode), "The Sumo is open!");
      re(p);
    },
  });
  f.set(31, S.teamMode
    ? {
      icon: icon("minecraft:iron_sword"),
      name: "§c§lPick Teams & Start",
      lore: [`§7Players: §f${S.players.size}`, S.round ? `§7Rounds played: §f${S.round}` : "", "", S.phase === "idle" ? "§8Open the lobby first" : "§eClick to pick the teams"].filter((x) => x !== ""),
      onClick: (p) => (S.phase === "idle" ? (fail(p, "Open the lobby first."), re(p)) : openTeamPick(p, re)),
    }
    : {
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
  f.set(38, {
    icon: "textures/smp/heads/steve",
    name: "§a§lAdd Players",
    lore: ["§7Put anybody online in the", "§7lobby (no /sumo join needed)", "", S.phase === "lobby" ? "§eClick to choose" : "§8Open the lobby first"],
    onClick: (p) => (S.phase === "lobby" ? openAddPlayers(p, re) : (fail(p, "Open the lobby first."), re(p))),
  });
  {
    const left = S.autoAt ? Math.max(0, Math.ceil((S.autoAt - Date.now()) / 1000)) : 0;
    f.set(42, {
      icon: icon("minecraft:clock"),
      green: !!S.autoAt,
      name: S.autoAt ? `§e§l⏳ Starts in ${clockText(left)}` : "§e§l⏳ Start Timer",
      lore: ["§7Choose when the game starts", "§7by itself: 30 seconds, 1 minute,", "§7or any number of seconds.", S.teamMode ? "§7No teams picked = random teams." : "", "", S.phase !== "lobby" ? "§8Open the lobby first" : "§eClick to set"].filter((x) => x !== ""),
      onClick: async (p) => {
        if (S.phase !== "lobby") return fail(p, "Open the lobby first."), re(p);
        const res = await showForced(p, new ModalFormData().title("Sumo Start Timer")
          .textField("Start in how many seconds? (0 = cancel)", "30", { defaultValue: String(left || 30) }));
        if (res && !res.canceled) {
          const n = Math.floor(Number(String(res.formValues[0] ?? "").trim()));
          if (!Number.isFinite(n) || n < 0 || n > 3600) fail(p, "Type a number from 0 to 3600.");
          else say(p, setSumoTimer(p, n), n ? `The Sumo starts in §e${clockText(n)}§r.` : "Timer cancelled.");
        }
        re(p);
      },
    });
  }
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
    name: `§b§l🥋 Sumo${S.phase !== "idle" ? ` ${modeName()}` : ""}`,
    lore: ["§7Push them off the ring!", "§71v1, 2v2 or 3v3, same kit", "§7for everybody.", "", S.phase === "lobby" ? `§aOpen now! §7(${S.players.size} joined)` : S.phase === "idle" ? "§7No Sumo right now" : "§cRunning", "", "§eClick to open §7· §e/sumo"],
    onClick: (p) => openSumo(p, (q) => openEventsMenu(q, goBack, df)),
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
