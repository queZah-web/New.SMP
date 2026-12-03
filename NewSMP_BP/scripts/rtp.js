import { isStaff } from "./ranks.js";
import { actionBar } from "./regen.js";
import { discounted, priceFor } from "./playerranks.js";
import { afterCountdown } from "./tpwait.js";
import { system, world } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced, GLASS_DARK } from "./chestui.js";
import { addMoney, balanceItem, getMoney, takeMoney } from "./economy.js";
import { freeRtps, useFreeRtp } from "./newbie.js";
import { getIcon } from "./icons.js";
import { ICON, fail, fmt, ok } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";
import { borderInfo } from "./border.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";

// ======================================================================
//  /rtp — RANDOM TELEPORT (Overworld)
//   * a truly random place anywhere inside the world border (bigger border →
//     bigger range). Without a border: rtpMax blocks.
//   * SURFACE: always on safe solid ground (no lava, cactus, fire, powder
//     snow…). Water only rarely (5% of the time).
//   * CAVE: a safe cave pocket underground: solid floor, room to stand,
//     no lava next to you, not under the open sky.
//   * you wait high in the air (slow falling) while the place loads; if no
//     safe place is found you go back where you were and get your money back.
//  Admin: /opr → Edit → World Rules → RTP
// ======================================================================
export const rtpDefaults = { rtpOn: true, rtpPrice: 300, rtpCavePrice: 500, rtpCooldown: 60, rtpMax: 10000, rtpWater: 5 };
export const rtcfg = () => ({ ...rtpDefaults, ...getSettings() });

const last = new Map();
const busy = new Set();
const BAD = new Set(["minecraft:lava", "minecraft:flowing_lava", "minecraft:magma", "minecraft:cactus", "minecraft:fire", "minecraft:soul_fire",
  "minecraft:powder_snow", "minecraft:campfire", "minecraft:soul_campfire", "minecraft:sweet_berry_bush", "minecraft:pointed_dripstone",
  "minecraft:wither_rose", "minecraft:cobweb", "minecraft:web", "minecraft:bedrock"]);
const WATER = new Set(["minecraft:water", "minecraft:flowing_water", "minecraft:seagrass", "minecraft:kelp", "minecraft:tall_seagrass", "minecraft:bubble_column"]);
const isAirish = (b) => !!b && (b.isAir || ["minecraft:short_grass", "minecraft:tall_grass", "minecraft:fern", "minecraft:snow_layer", "minecraft:large_fern"].includes(b.typeId));

export function openRtp(player) {
  const c = rtcfg();
  if (!c.rtpOn) return fail(player, "/rtp is turned off.");
  const f = new ChestForm("§8§l🌍 Random Teleport");
  for (let i = 0; i < 9; i++) f.set(i, { icon: "textures/smp/pane_lime", name: "" });
  for (let i = 45; i < 54; i++) f.set(i, { icon: "textures/smp/pane_lime", name: "" });
  const r = range();
  const free = freeRtps(player);
  f.set(4, { icon: getIcon("minecraft:compass"), name: "§a§lRandom Teleport", green: free > 0, lore: [`§7Anywhere up to §f${r.toLocaleString()}§7 blocks`, "§7from the center of the world.", "§7Always a safe place.", "", `§7Wait between teleports: §f${c.rtpCooldown}s`, ...(free > 0 ? ["", `§a§l🎁 ${free} FREE teleport${free > 1 ? "s" : ""} left!`] : [])] });
  const priceLine = (pr) => (free > 0 ? `§a§lFREE §r§7(${free} left)` : pr > 0 ? `Price: ${priceFor(player, pr)}` : "§aFree");
  f.set(20, {
    icon: getIcon("minecraft:grass_block"),
    name: "§a§lSurface",
    lore: ["§7A random place on the ground,", "§7never in lava or a cactus.", "§7Water only sometimes.", "", priceLine(c.rtpPrice), "§eClick to teleport"],
    onClick: (p) => startRtp(p, false),
  });
  f.set(24, {
    icon: getIcon("minecraft:deepslate_diamond_ore") ?? getIcon("minecraft:diamond_ore"),
    name: "§b§lCave",
    lore: ["§7A random safe cave underground:", "§7solid floor, room to stand,", "§7no lava next to you.", "", priceLine(c.rtpCavePrice), "§eClick to teleport"],
    onClick: (p) => startRtp(p, true),
  });
  f.set(22, { icon: getIcon("minecraft:ender_pearl"), name: "§7§lHow it works", lore: ["§7You float high in the air for", "§7a moment while the place loads.", "§7If nothing safe is found you", "§7go back and get your money back."] });
  f.set(45, balanceItem(player));
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function range() {
  const b = borderInfo();
  return Math.max(200, (b.on ? b.radius : rtcfg().rtpMax) - 64);
}
function randomPoint() {
  const b = borderInfo();
  const R = range();
  const cx = b.on ? b.cx : 0, cz = b.on ? b.cz : 0;
  // uniform over the whole square, but not right at the center (spawn)
  for (;;) {
    const x = Math.floor(cx + (Math.random() * 2 - 1) * R), z = Math.floor(cz + (Math.random() * 2 - 1) * R);
    if (Math.abs(x - cx) > 150 || Math.abs(z - cz) > 150) return { x, z };
  }
}

export function startRtp(player, cave) {
  // quick checks, the countdown, then the search
  const c = rtcfg();
  if (!c.rtpOn) return fail(player, "/rtp is turned off.");
  if (busy.has(player.id)) return fail(player, "Already looking for a place...");
  if (blockedByCombat(player)) return;
  const wait = c.rtpCooldown * 1000 - (Date.now() - (last.get(player.id) ?? 0));
  if (wait > 0) return fail(player, `Wait §e${Math.ceil(wait / 1000)}s§r before the next /rtp.`);
  const price = freeRtps(player) > 0 ? 0 : discounted(player, cave ? c.rtpCavePrice : c.rtpPrice);
  if (price > 0 && getMoney(player) < price) return fail(player, `/rtp costs ${fmt(price)}`);
  afterCountdown(player, cave ? "a §a§lrandom cave" : "a §a§lrandom place", () => doRtp(player, cave));
}
function doRtp(player, cave) {
  const c = rtcfg();
  if (!c.rtpOn) return fail(player, "/rtp is turned off.");
  if (busy.has(player.id)) return fail(player, "Already looking for a place...");
  if (blockedByCombat(player)) return;
  const wait = c.rtpCooldown * 1000 - (Date.now() - (last.get(player.id) ?? 0));
  if (wait > 0) return fail(player, `Wait §e${Math.ceil(wait / 1000)}s§r before the next /rtp.`);
  const isFree = freeRtps(player) > 0; // new players: the first ones are free
  const price = isFree ? 0 : discounted(player, cave ? c.rtpCavePrice : c.rtpPrice);
  if (price > 0 && !takeMoney(player, price)) return fail(player, `/rtp costs ${fmt(price)}`);
  busy.add(player.id);
  const from = { ...player.location }, fromDim = player.dimension;
  rememberBack(player, "teleport");
  const allowWater = !cave && Math.random() * 100 < c.rtpWater;
  const ow = world.getDimension("overworld");
  let tries = 0, ticks = 0, pt = randomPoint(), scan = null;
  const hover = () => {
    try {
      player.teleport({ x: pt.x + 0.5, y: 300, z: pt.z + 0.5 }, { dimension: ow });
      player.addEffect("slow_falling", 200, { amplifier: 0, showParticles: false });
      player.addEffect("resistance", 200, { amplifier: 4, showParticles: false });
    } catch {}
  };
  const giveUp = (why) => {
    system.clearRun(job);
    busy.delete(player.id);
    try {
      player.teleport(from, { dimension: fromDim });
      player.removeEffect("slow_falling");
    } catch {}
    if (price > 0) addMoney(player, price);
    fail(player, why);
  };
  hover();
  player.sendMessage(`§a🌍 Looking for a safe ${cave ? "cave" : "place"}...`);
  const job = system.runInterval(() => {
    if (!player.isValid) {
      system.clearRun(job);
      busy.delete(player.id);
      return;
    }
    ticks++;
    actionBar(player, `§a🌍 Finding a safe ${cave ? "cave" : "place"}${".".repeat(1 + (ticks % 3))}`);
    let spot;
    try {
      ow.getTopmostBlock({ x: pt.x, z: pt.z }); // throws while the chunk is not loaded yet
      if (cave) {
        if (!ow.getBlock({ x: pt.x, y: -58, z: pt.z })) throw new Error("not loaded");
        if (!scan) {
          scan = { done: false, spot: undefined };
          system.runJob(caveJob(ow, pt, scan));
          return;
        }
        if (!scan.done) {
          if (ticks > 60) scan.stop = true;
          return;
        }
        spot = scan.spot;
        scan = null;
      } else spot = findSurface(ow, pt, allowWater);
    } catch {
      if (ticks > 40) giveUp("The area didn't load. Try again.");
      else hover();
      return;
    }
    if (!spot) {
      if (++tries >= (cave ? 8 : 6)) return giveUp(`No safe ${cave ? "cave" : "place"} found. You got your money back.`);
      pt = randomPoint();
      ticks = 0;
      hover();
      return;
    }
    system.clearRun(job);
    busy.delete(player.id);
    try {
      player.teleport(spot, { dimension: ow });
      player.removeEffect("slow_falling");
      player.addEffect("resistance", 60, { amplifier: 4, showParticles: false });
    } catch {}
    last.set(player.id, Date.now());
    player.playSound("mob.endermen.portal");
    const freeLeft = isFree ? useFreeRtp(player) : -1; // used only when it worked
    ok(player, `🌍 Teleported to §e${Math.floor(spot.x)} ${Math.floor(spot.y)} ${Math.floor(spot.z)}${price > 0 ? `§r for ${fmt(price)}` : ""}${isFree ? `§r §a(free — ${freeLeft > 0 ? `${freeLeft} free left` : "that was your last free one"})` : ""}`);
    log("PAY", player.name, `rtp${cave ? " cave" : ""} to ${Math.floor(spot.x)} ${Math.floor(spot.y)} ${Math.floor(spot.z)}${price > 0 ? ` for $${price}` : ""}`);
  }, 10);
}

/** around the point: a safe spot on top of the ground */
function findSurface(dim, pt, allowWater) {
  let water;
  for (let r = 0; r <= 24; r += 4) {
    for (let dx = -r; dx <= r; dx += 4) {
      for (let dz = -r; dz <= r; dz += 4) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; // ring by ring
        const x = pt.x + dx, z = pt.z + dz;
        const top = dim.getTopmostBlock({ x, z });
        if (!top) continue;
        const id = top.typeId;
        if (WATER.has(id)) {
          if (allowWater && !water) water = { x: x + 0.5, y: top.location.y + 1, z: z + 0.5 };
          continue;
        }
        if (BAD.has(id) || id.endsWith("_leaves") || top.isLiquid) continue;
        const feet = dim.getBlock({ x, y: top.location.y + 1, z }), head = dim.getBlock({ x, y: top.location.y + 2, z });
        if (!isAirish(feet) || !isAirish(head)) continue;
        if (top.location.y < 50) continue; // a ravine / hole, not the surface
        return { x: x + 0.5, y: top.location.y + 1, z: z + 0.5 };
      }
    }
  }
  return water;
}

/** around the point (up to 24 blocks away, every 2nd column, from 6 below the ground down to
 *  y -54): a cave spot with a solid floor, 2 blocks of air, room around, no lava / fire /
 *  magma / water close, not on sculk (the deep dark). A little every tick (runJob). */
const NO_FLOOR = new Set(["minecraft:sculk", "minecraft:sculk_vein", "minecraft:sculk_catalyst", "minecraft:sculk_shrieker", "minecraft:sculk_sensor",
  "minecraft:pointed_dripstone", "minecraft:powder_snow", "minecraft:bedrock", "minecraft:leaves", "minecraft:scaffolding", "minecraft:sweet_berry_bush"]);
function* caveJob(dim, pt, out) {
  const at = (x, y, z) => {
    try {
      return dim.getBlock({ x, y, z });
    } catch {
      return undefined;
    }
  };
  const danger = (b) => !b || b.isLiquid || BAD.has(b.typeId) || WATER.has(b.typeId) || b.typeId === "minecraft:powder_snow";
  const solid = (b) => b && !b.isAir && !b.isLiquid && !danger(b) && !NO_FLOOR.has(b.typeId) && !isAirish(b) && !b.typeId.endsWith("_leaves");
  const cols = [];
  for (let dx = -24; dx <= 24; dx += 2) for (let dz = -24; dz <= 24; dz += 2) cols.push([dx, dz]);
  cols.sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]) + (Math.random() - 0.5) * 6);
  for (const [dx, dz] of cols) {
    if (out.stop) break;
    const x = pt.x + dx, z = pt.z + dz;
    let roof = 64;
    try {
      roof = dim.getTopmostBlock({ x, z })?.location.y ?? 64;
    } catch {}
    let up2 = at(x, Math.min(60, roof - 6) + 1, z), up1 = at(x, Math.min(60, roof - 6), z);
    for (let y = Math.min(60, roof - 6); y > -54; y--) {
      const floor = at(x, y - 1, z);
      // feet = up1 (at y), head = up2 (y + 1)
      if (up1?.isAir && up2?.isAir && solid(floor)) {
        let ok = true, open = 0;
        for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const f = at(x + ax, y, z + az), h = at(x + ax, y + 1, z + az), under = at(x + ax, y - 1, z + az);
          if (danger(f) || danger(h) || (under && (under.typeId.includes("lava") || under.typeId === "minecraft:magma"))) {
            ok = false;
            break;
          }
          if (f.isAir && h.isAir && Math.abs(ax) + Math.abs(az) === 1) open++;
        }
        const below = at(x, y - 2, z), top = at(x, y + 2, z);
        if (ok && open >= 2 && !danger(below) && !(top && top.typeId.includes("lava"))) {
          out.spot = { x: x + 0.5, y, z: z + 0.5 };
          out.done = true;
          return;
        }
      }
      up2 = up1;
      up1 = floor;
    }
    yield;
  }
  out.done = true;
}

// ---------------------------------------------------------------- admin
export function openRtpAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = rtcfg();
  const f = new ChestForm("§8§lEdit » Random Teleport");
  f.set(20, {
    icon: c.rtpOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§a§l/rtp: ${c.rtpOn ? "ON" : "§cOFF"}`,
    lore: ["§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), rtpOn: !c.rtpOn });
      openRtpAdmin(p, goBack);
    },
  });
  f.set(22, {
    icon: getIcon("minecraft:compass"),
    name: "§e§lSettings",
    lore: [`Surface price: ${fmt(c.rtpPrice)}`, `Cave price: ${fmt(c.rtpCavePrice)}`, `Wait: §f${c.rtpCooldown}s`, `Water chance: §f${c.rtpWater}%`,
      `Range: §f${range().toLocaleString()} §7(${borderInfo().on ? "world border" : "no border: " + c.rtpMax}`, "", "§eClick to edit"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Random Teleport")
        .textField("Surface price ($)", String(c.rtpPrice), { defaultValue: String(c.rtpPrice) })
        .textField("Cave price ($)", String(c.rtpCavePrice), { defaultValue: String(c.rtpCavePrice) })
        .slider("Wait between teleports (seconds)", 0, 600, { valueStep: 10, defaultValue: c.rtpCooldown })
        .slider("Chance to land in water (%)", 0, 50, { valueStep: 1, defaultValue: c.rtpWater })
        .slider("Range without a world border", 1000, 30000, { valueStep: 1000, defaultValue: Math.min(30000, c.rtpMax) }));
      if (res && !res.canceled) {
        const [a, b, cd, w, mx] = res.formValues;
        saveSettings({ ...getSettings(), rtpPrice: Math.max(0, Math.floor(Number(a)) || 0), rtpCavePrice: Math.max(0, Math.floor(Number(b)) || 0), rtpCooldown: Number(cd), rtpWater: Number(w), rtpMax: Number(mx) });
        log("ADMIN", p.name, "rtp settings changed");
      }
      openRtpAdmin(p, goBack);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border(GLASS_DARK).show(admin);
}
