import { system, world, MolangVariableMap } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, ok } from "./utils.js";

// ======================================================================
//  BLOCK SELECTION OUTLINE (/settings → Block Outline) — OFF for everybody
//  until the player switches it on. A thin frame around the block you look
//  at, in your colour / thickness / style / opacity.
//  Drawn with tiny particles that ONLY YOU see (player.spawnParticle), a new
//  frame every 2 ticks while you look at a block (12-24 little lines). No
//  entities, no blocks: nothing for the server to keep.
//  RP: particles/smp_sel_*.json, textures/smp/white.png
// ======================================================================
export const SEL_COLORS = [
  ["White", "minecraft:white_dye", [1, 1, 1]], ["Black", "minecraft:black_dye", [0.05, 0.05, 0.05]], ["Gray", "minecraft:light_gray_dye", [0.6, 0.6, 0.6]],
  ["Red", "minecraft:red_dye", [1, 0.15, 0.15]], ["Orange", "minecraft:orange_dye", [1, 0.55, 0.1]], ["Yellow", "minecraft:yellow_dye", [1, 0.95, 0.2]],
  ["Lime", "minecraft:lime_dye", [0.45, 1, 0.2]], ["Green", "minecraft:green_dye", [0.1, 0.6, 0.15]], ["Aqua", "minecraft:light_blue_dye", [0.35, 0.85, 1]],
  ["Cyan", "minecraft:cyan_dye", [0.1, 0.7, 0.75]], ["Blue", "minecraft:blue_dye", [0.2, 0.35, 1]], ["Purple", "minecraft:purple_dye", [0.6, 0.25, 1]],
  ["Pink", "minecraft:pink_dye", [1, 0.5, 0.8]], ["Magenta", "minecraft:magenta_dye", [1, 0.2, 0.9]], ["Gold", "minecraft:gold_ingot", [1, 0.78, 0.15]],
  ["Rainbow", "minecraft:nether_star", null],
];
const NAME_COLOR = ["§f", "§0", "§7", "§c", "§6", "§e", "§a", "§2", "§b", "§3", "§9", "§5", "§d", "§d", "§6", ""];
const RAINBOW = "§cR§6a§ei§an§bb§9o§dw";
export const SEL_THICK = [["Thin", 0.008], ["Normal", 0.014], ["Thick", 0.024], ["Extra Thick", 0.036]];
export const SEL_STYLE = ["Full Frame", "Corners Only"];
export const SEL_ALPHA = [["100%", 1], ["75%", 0.75], ["50%", 0.5]];
const DEF = { on: false, color: 0, thick: 1, style: 0, alpha: 0 };

export function selPref(p) {
  try {
    return { ...DEF, ...JSON.parse(p.getDynamicProperty("smp:selection") ?? "{}") };
  } catch {
    return { ...DEF };
  }
}
function setSel(p, o) {
  p.setDynamicProperty("smp:selection", JSON.stringify(o));
  if (o.on) onIds.add(p.id);
  else onIds.delete(p.id);
}
export const selOn = (p) => selPref(p).on;
export function toggleSel(p) {
  const o = selPref(p);
  setSel(p, { ...o, on: !o.on });
  ok(p, !o.on ? "Block outline: §aON" : "Block outline: §cOFF");
}
const colorText = (i) => (SEL_COLORS[i]?.[2] ? NAME_COLOR[i] + SEL_COLORS[i][0] : RAINBOW);

// ---------------------------------------------------------------- drawing
const onIds = new Set(); // players with it on (no property reads for the others)
const E = 0.004; // just outside the block faces (no flicker with the block)
function hsv(h) {
  const f = (n) => {
    const k = (n + h * 6) % 6;
    return 1 - Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}
// one line = 2 thin crossed quads (seen from any side)
function line(p, axis, cx, cy, cz, half, t, vars) {
  const put = (id, sx, sy) => {
    vars.setFloat("variable.sx", sx);
    vars.setFloat("variable.sy", sy);
    p.spawnParticle(id, { x: cx, y: cy, z: cz }, vars);
  };
  if (axis === "x") {
    put("smp:sel_xy", half, t);
    put("smp:sel_xz", half, t);
  } else if (axis === "y") {
    put("smp:sel_xy", t, half);
    put("smp:sel_yz", half, t);
  } else {
    put("smp:sel_xz", t, half);
    put("smp:sel_yz", t, half);
  }
}
// Full Frame: the same, but the Y-Z quad the right way round (in the y-z plane the
// first size is along z). The old way put that quad across the edge: half a block of
// it stuck out of the frame on every edge ("poles"). Corners Only keeps the old way.
function edge(p, axis, cx, cy, cz, half, t, vars) {
  const put = (id, sx, sy) => {
    vars.setFloat("variable.sx", sx);
    vars.setFloat("variable.sy", sy);
    p.spawnParticle(id, { x: cx, y: cy, z: cz }, vars);
  };
  if (axis === "x") {
    put("smp:sel_xy", half, t);
    put("smp:sel_xz", half, t);
  } else if (axis === "y") {
    put("smp:sel_xy", t, half);
    put("smp:sel_yz", t, half);
  } else {
    put("smp:sel_xz", t, half);
    put("smp:sel_yz", half, t);
  }
}
function draw(p, b, o, tick) {
  const vars = new MolangVariableMap();
  const rgb = SEL_COLORS[o.color]?.[2] ?? hsv((tick / 80) % 1);
  vars.setColorRGBA("variable.color", { red: rgb[0], green: rgb[1], blue: rgb[2], alpha: SEL_ALPHA[o.alpha]?.[1] ?? 1 });
  const t = SEL_THICK[o.thick]?.[1] ?? 0.014;
  const x0 = b.x - E, y0 = b.y - E, z0 = b.z - E, x1 = b.x + 1 + E, y1 = b.y + 1 + E, z1 = b.z + 1 + E;
  const L = 1 + 2 * E, mx = b.x + 0.5, my = b.y + 0.5, mz = b.z + 0.5;
  if (o.style === 1) {
    // corners: a short piece from each corner along each edge
    const c = 0.22;
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
      line(p, "x", x === x0 ? x + c / 2 : x - c / 2, y, z, c / 2, t, vars);
      line(p, "y", x, y === y0 ? y + c / 2 : y - c / 2, z, c / 2, t, vars);
      line(p, "z", x, y, z === z0 ? z + c / 2 : z - c / 2, c / 2, t, vars);
    }
    return;
  }
  for (const y of [y0, y1]) for (const z of [z0, z1]) edge(p, "x", mx, y, z, L / 2, t, vars);
  for (const x of [x0, x1]) for (const z of [z0, z1]) edge(p, "y", x, my, z, L / 2, t, vars);
  for (const x of [x0, x1]) for (const y of [y0, y1]) edge(p, "z", x, y, mz, L / 2, t, vars);
}
let tick = 0;
system.runInterval(() => {
  if (!onIds.size) return;
  tick += 2;
  for (const p of world.getAllPlayers()) {
    if (!onIds.has(p.id)) continue;
    try {
      const hit = p.getBlockFromViewDirection({ maxDistance: 7, includePassableBlocks: true, includeLiquidBlocks: false });
      if (!hit?.block || hit.block.isAir) continue;
      draw(p, hit.block.location, selPref(p), tick);
    } catch {}
  }
}, 2);
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (initialSpawn && selPref(player).on) onIds.add(player.id);
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => onIds.delete(playerId));
system.run(() => {
  for (const p of world.getAllPlayers()) if (selPref(p).on) onIds.add(p.id);
});

// ---------------------------------------------------------------- the settings page
const COLOR_SLOTS = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 28, 34];
export function openSelection(player, goBack) {
  const o = selPref(player);
  const f = new ChestForm("§8§l⬚ Block Outline");
  const re = (p) => openSelection(p, goBack);
  const change = (p, k, v, msg) => {
    setSel(p, { ...selPref(p), [k]: v });
    if (msg) ok(p, msg);
    re(p);
  };
  f.set(4, {
    icon: o.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: o.on,
    name: `§f§l⬚ Block Outline: ${o.on ? "§aON" : "§cOFF"}`,
    lore: ["§7A frame around the block", "§7you look at. Only you see it.", "", `§7Colour: ${colorText(o.color)}`, `§7Thickness: §f${SEL_THICK[o.thick][0]}`, `§7Style: §f${SEL_STYLE[o.style]}`, `§7Opacity: §f${SEL_ALPHA[o.alpha][0]}`, "", o.on ? "§cClick to switch off" : "§aClick to switch on"],
    onClick: (p) => change(p, "on", !o.on, !o.on ? "Block outline: §aON" : "Block outline: §cOFF"),
  });
  SEL_COLORS.forEach(([name, icon], i) => {
    const on = o.color === i;
    f.set(COLOR_SLOTS[i], {
      icon: getIcon(icon) ?? UNKNOWN_ICON,
      green: on,
      name: `${colorText(i)}${on ? " §r§a✔" : ""}`,
      lore: [on ? "§aChosen" : "§eClick to choose"],
      onClick: (p) => change(p, "color", i),
    });
  });
  // row 4: thickness · style · opacity (click = next one)
  f.set(37, {
    icon: getIcon("minecraft:string") ?? UNKNOWN_ICON,
    name: `§f§lThickness: §e${SEL_THICK[o.thick][0]}`,
    lore: [...SEL_THICK.map(([n], i) => (i === o.thick ? `§a▶ ${n}` : `§7  ${n}`)), "", "§eClick for the next one"],
    onClick: (p) => change(p, "thick", (o.thick + 1) % SEL_THICK.length),
  });
  f.set(40, {
    icon: getIcon("minecraft:item_frame") ?? UNKNOWN_ICON,
    name: `§f§lStyle: §e${SEL_STYLE[o.style]}`,
    lore: [...SEL_STYLE.map((n, i) => (i === o.style ? `§a▶ ${n}` : `§7  ${n}`)), "", "§eClick for the next one"],
    onClick: (p) => change(p, "style", (o.style + 1) % SEL_STYLE.length),
  });
  f.set(43, {
    icon: getIcon("minecraft:glass") ?? UNKNOWN_ICON,
    name: `§f§lOpacity: §e${SEL_ALPHA[o.alpha][0]}`,
    lore: [...SEL_ALPHA.map(([n], i) => (i === o.alpha ? `§a▶ ${n}` : `§7  ${n}`)), "", "§eClick for the next one"],
    onClick: (p) => change(p, "alpha", (o.alpha + 1) % SEL_ALPHA.length),
  });
  f.set(31, { icon: "textures/smp/pane_gray", name: "§7Reset to default", lore: ["§7White, Normal, Full Frame, 100%", "", "§eClick to reset"], onClick: (p) => {
    setSel(p, { ...DEF, on: selPref(p).on });
    re(p);
  } });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

/** v3.52: a frame around any box (owner tools: air place, the remover box), only `p` sees it.
 *  12 edges = 24 particles, each stretched to the edge's length. */
export function drawBox(p, x0, y0, z0, x1, y1, z1, rgb, t = 0.03) {
  const vars = new MolangVariableMap();
  vars.setColorRGBA("variable.color", { red: rgb[0], green: rgb[1], blue: rgb[2], alpha: 1 });
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, mz = (z0 + z1) / 2;
  try {
    for (const y of [y0, y1]) for (const z of [z0, z1]) edge(p, "x", mx, y, z, (x1 - x0) / 2, t, vars);
    for (const x of [x0, x1]) for (const z of [z0, z1]) edge(p, "y", x, my, z, (y1 - y0) / 2, t, vars);
    for (const x of [x0, x1]) for (const y of [y0, y1]) edge(p, "z", x, y, mz, (z1 - z0) / 2, t, vars);
  } catch {}
}
