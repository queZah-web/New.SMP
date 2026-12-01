import { discounted, was } from "./playerranks.js";
import { system, world, EnchantmentTypes } from "@minecraft/server";
import { ChestForm, rowCols } from "./chestui.js";
import { balanceItem, getMoney, takeMoney, addMoney } from "./economy.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, ok, getContainer, prettyName } from "./utils.js";
import { getSettings } from "./settings.js";
import { log } from "./logs.js";

// ======================================================================
//  TOOL UPGRADE (/upgrade, /menu → Upgrade) — 5 stars, like spawners
//  Each star makes the tool dig faster with a REAL Efficiency level above
//  the normal maximum (no Haste): ★ = Efficiency VI ... ★★★★★ = Efficiency X.
//  Only for a maxed diamond / netherite pickaxe, axe, shovel or hoe:
//    Mending, Unbreaking III, Efficiency V (or the last star), and
//    Fortune III or Silk Touch.
//  (scripts and loot tables can't go over Efficiency V: the tool is taken from
//   a one-chest structure in structures/smp (tools/gen_upgrade.py) and gets all its other enchantments,
//   its name and its damage back)
// ======================================================================
export const upDefaults = { upOn: true, upPrices: [25000, 50000, 90000, 150000, 250000] };
const ucfg = () => ({ ...upDefaults, ...getSettings() });
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const TOOL = /^minecraft:(diamond|netherite)_(pickaxe|axe|shovel|hoe)$/;
const STAR_LINE = "§6Speed ";

function held(player) {
  const c = getContainer(player);
  const slot = player.selectedSlotIndex;
  return { c, slot, it: c?.getItem(slot) };
}
function enchants(it) {
  const out = {};
  try {
    for (const e of it.getComponent("minecraft:enchantable")?.getEnchantments() ?? []) out[e.type.id.replace("minecraft:", "")] = e.level;
  } catch {}
  return out;
}
/** stars the tool has now (Efficiency 6 = 1 star ... 10 = 5 stars) */
const starsOf = (e) => Math.max(0, Math.min(5, (e.efficiency ?? 0) - 5));
function checks(it) {
  const e = enchants(it);
  const stars = starsOf(e);
  return {
    e, stars,
    list: [
      ["Diamond or Netherite tool", TOOL.test(it?.typeId ?? "")],
      ["Mending", !!e.mending],
      ["Unbreaking III", (e.unbreaking ?? 0) >= 3],
      [stars ? `Efficiency ${ROMAN[5 + stars]}` : "Efficiency V", (e.efficiency ?? 0) >= 5],
      ["Fortune III or Silk Touch", (e.fortune ?? 0) >= 3 || !!e.silk_touch],
    ],
  };
}

export function openUpgrade(player) {
  const cfg = ucfg();
  if (!cfg.upOn) return fail(player, "Upgrades are turned off.");
  const { it } = held(player);
  const f = new ChestForm("§8§l★ Tool Upgrade");
  if (!it || !TOOL.test(it.typeId)) {
    f.set(13, { icon: getIcon("minecraft:netherite_pickaxe"), name: "§e§lHold a tool", lore: ["§7Hold a §fdiamond§7 or §fnetherite", "§7pickaxe, axe, shovel or hoe", "§7in your hand, then open", "§7this page again.", "", "§eClick to check again"], onClick: (p) => openUpgrade(p) });
    starsRow(f, 0);
    f.set(49, { icon: ICON.close, name: "§cClose", close: true });
    return f.show(player);
  }
  const ck = checks(it);
  const ready = ck.list.every(([, okk]) => okk);
  const next = ck.stars + 1;
  f.set(13, {
    icon: getIcon(it.typeId) ?? UNKNOWN_ICON,
    name: `§f§l${it.nameTag ?? prettyName(it.typeId.replace("minecraft:", ""))}`,
    lore: [`§6${"★".repeat(ck.stars)}§8${"★".repeat(5 - ck.stars)}`, `§7Efficiency ${ROMAN[ck.e.efficiency ?? 0] || "—"}`],
  });
  // what the tool needs
  const cols = rowCols(ck.list.length);
  ck.list.forEach(([text, good], i) => {
    f.set(18 + cols[i], { icon: good ? "textures/smp/pane_lime" : "textures/smp/pane_red", name: `${good ? "§a✔" : "§c✘"} ${text}`, lore: [good ? "§aDone" : "§cNeeded"] });
  });
  starsRow(f, ck.stars);
  // upgrade button
  if (ck.stars >= 5) {
    f.set(40, { icon: getIcon("minecraft:nether_star"), name: "§6§l★★★★★ MAX", lore: ["§7This tool is fully upgraded!"] });
  } else {
    const price = discounted(player, cfg.upPrices[ck.stars]);
    f.set(40, {
      icon: ready ? "textures/smp/pane_lime" : "textures/smp/pane_gray",
      name: ready ? `§a§lUPGRADE TO ${"★".repeat(next)}` : "§7§lNot ready",
      lore: [`§7Efficiency ${ROMAN[4 + next]} §f→ §a${ROMAN[5 + next]}`, `§7Price: ${was(cfg.upPrices[ck.stars], price)}`, "", ready ? (getMoney(player) >= price ? "§eClick to upgrade" : "§cNot enough money") : "§cThe tool needs everything above"],
      onClick: ready ? (p) => upgrade(p) : undefined,
    });
  }
  f.set(45, balanceItem(player));
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}
function starsRow(f, stars) {
  for (let i = 0; i < 5; i++) {
    const on = i < stars;
    f.set(29 + i, {
      icon: on ? getIcon("minecraft:nether_star") : "textures/smp/pane_gray",
      name: `${on ? "§6" : "§8"}§l★ ${i + 1}`,
      lore: [`§7Efficiency ${ROMAN[6 + i]}`, `§7Price: ${fmt(ucfg().upPrices[i])}`, on ? "§aDone" : "§8Locked"],
    });
  }
}

/**
 * places the one-chest structure for a moment high above the player, takes the
 * tool out of the chest and puts the old block back. Returns the tool or undefined.
 */
function takeFromStructure(player, id, typeId, level) {
  const dim = player.dimension;
  const l = player.location;
  const top = (dim.heightRange?.max ?? 320) - 2;
  // an EMPTY (air) spot above the player — never over somebody's block
  let at, block, old;
  for (let y = Math.min(top, Math.floor(l.y) + 40); y > Math.floor(l.y) + 2 && !at; y--) {
    try {
      const b = dim.getBlock({ x: Math.floor(l.x), y, z: Math.floor(l.z) });
      if (b?.isAir) {
        at = b.location;
        block = b;
        old = b.permutation;
      }
    } catch {}
  }
  if (!block) return undefined;
  let tool;
  try {
    world.structureManager.place(id, dim, at);
    const c = dim.getBlock(at)?.getComponent("minecraft:inventory")?.container;
    for (let i = 0; c && i < c.size; i++) {
      const x = c.getItem(i);
      if (x?.typeId === typeId && !tool) tool = x;
      if (x) c.setItem(i, undefined); // the chest is emptied first: nothing can drop
    }
  } catch {}
  try {
    dim.getBlock(at).setPermutation(old);
  } catch {}
  if (!tool || (enchants(tool).efficiency ?? 0) !== level) return undefined;
  return tool;
}

function upgrade(player) {
  const cfg = ucfg();
  const { c, slot, it } = held(player);
  if (!it || !TOOL.test(it.typeId)) return fail(player, "Hold the tool you want to upgrade.");
  const ck = checks(it);
  if (!ck.list.every(([, good]) => good)) return fail(player, "The tool doesn't have everything it needs yet.");
  if (ck.stars >= 5) return fail(player, "This tool is already ★★★★★.");
  const next = ck.stars + 1;
  const price = discounted(player, cfg.upPrices[ck.stars]);
  if (!takeMoney(player, price)) return fail(player, `You need ${fmt(price)}`);
  const tool = takeFromStructure(player, `smp:up_${it.typeId.replace("minecraft:", "")}_${next}`, it.typeId, 5 + next);
  if (!tool) {
    addMoney(player, price);
    return fail(player, "The upgrade didn't work. You got your money back.");
  }
  // everything else comes back: enchantments, name, damage, lore
  const en = tool.getComponent("minecraft:enchantable");
  for (const [id, lv] of Object.entries(ck.e)) {
    if (id === "efficiency") continue;
    try {
      en.addEnchantment({ type: EnchantmentTypes.get(id), level: lv });
    } catch {}
  }
  try {
    if (it.nameTag) tool.nameTag = it.nameTag;
  } catch {}
  try {
    const d0 = it.getComponent("minecraft:durability"), d1 = tool.getComponent("minecraft:durability");
    if (d0 && d1) d1.damage = d0.damage;
  } catch {}
  try {
    const keep = it.getLore().filter((l) => !l.startsWith(STAR_LINE));
    tool.setLore([...keep, `${STAR_LINE}§e${"★".repeat(next)}§8${"★".repeat(5 - next)}`]);
  } catch {}
  c.setItem(slot, tool);
  player.playSound("random.anvil_use");
  player.playSound("random.levelup");
  ok(player, `§6${"★".repeat(next)}§r Your tool now has §bEfficiency ${ROMAN[5 + next]}§r! (${fmt(price)})`);
  if (next === 5) world.sendMessage(`§6★ §e${player.name}§7 upgraded a tool to §6★★★★★§7!`);
  log("BUY", player.name, `upgraded ${it.typeId.replace("minecraft:", "")} to ${next} stars for $${price}`);
  system.run(() => openUpgrade(player));
}
