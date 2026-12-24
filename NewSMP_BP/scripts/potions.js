import * as MC from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { ICON, fail, ok, fmt, getContainer } from "./utils.js";
import { getMoney, takeMoney, addMoney, balanceItem } from "./economy.js";
import { moneyFx } from "./notify.js";
import { was } from "./playerranks.js";
import { log } from "./logs.js";

// ======================================================================
//  🧪 POTIONS (v3.31) — /shop → Potions
//  20 potions, each one as a Drinkable, Splash or Lingering potion, with its
//  levels written on it (I, II, IV...) and "Long" for the extended ones.
//  Icons look like the real Minecraft bottles (textures/smp/potions).
//  Prices: Strength and Poison II are the most expensive (v3.66: Strength I only); Splash = x1.2,
//  Lingering = x1.5. Ranks / crowns give their normal discount.
//  Potions are only bought here (never sold to the shop, never on the
//  auction house), so a brewing farm can't turn into money.
// ======================================================================
export const FORMS = [
  { key: "d", item: "potion", api: "Consume", name: "Potion", label: "§b", mul: 1, desc: "Drink it yourself" },
  { key: "s", item: "splash_potion", api: "ThrownSplash", name: "Splash Potion", label: "§e", mul: 1.2, desc: "Throw it: hits everyone nearby" },
  { key: "l", item: "lingering_potion", api: "ThrownLingering", name: "Lingering Potion", label: "§d", mul: 1.5, desc: "Throw it: leaves a cloud" },
];

// variant: level shown on it, bedrock data value, the effect names the game may use, price (drinkable)
const V = (lv, label, aux, ids, price) => ({ lv, label, aux, ids, price });
const base = (n, aux, price, label = "I") => V("base", label, aux, [n, `minecraft:${snake(n)}`], price);
const long = (n, aux, price, label = "I") => V("long", `${label} §7(Long)`, aux, ["Long" + n, `minecraft:long_${snake(n)}`], price);
const strong = (n, aux, price, label = "II") => V("strong", label, aux, ["Strong" + n, `minecraft:strong_${snake(n)}`], price);
function snake(s) {
  return s.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
}

// [id, name, colour, group, variants]   (group: 0 = buffs, 1 = harmful, 2 = utility)
const RAW = [
  // ---- buffs (most expensive first)
  ["strength", "Strength", "§6", 0, [base("Strength", 31, 4000), long("Strength", 32, 6000)]], // v3.66: no Strength II
  ["regeneration", "Regeneration", "§d", 0, [base("Regeneration", 28, 2500), long("Regeneration", 29, 3500), strong("Regeneration", 30, 4500)]],
  ["turtle_master", "Turtle Master", "§5", 0, [base("TurtleMaster", 37, 3000, "IV"), long("TurtleMaster", 38, 4000, "IV"), strong("TurtleMaster", 39, 5000, "VI")]],
  ["healing", "Healing", "§c", 0, [base("Healing", 21, 1200), strong("Healing", 22, 2400)]],
  ["fire_resistance", "Fire Resistance", "§6", 0, [base("FireResistance", 12, 1500), long("FireResistance", 13, 2200)]],
  ["invisibility", "Invisibility", "§7", 0, [base("Invisibility", 7, 1500), long("Invisibility", 8, 2200)]],
  ["swiftness", "Swiftness", "§b", 0, [base("Swiftness", 14, 1000), long("Swiftness", 15, 1500), strong("Swiftness", 16, 2000)]],
  // ---- harmful
  ["poison", "Poison", "§2", 1, [base("Poison", 25, 3000), long("Poison", 26, 4000), strong("Poison", 27, 7500)]],
  ["decay", "Decay (Wither)", "§8", 1, [V("base", "II", 36, ["Wither", "Decay", "minecraft:wither"], 3500)]],
  ["harming", "Harming", "§4", 1, [base("Harming", 23, 1500), strong("Harming", 24, 3000)]],
  ["slowness", "Slowness", "§9", 1, [base("Slowness", 17, 900), long("Slowness", 18, 1300), strong("Slowness", 42, 1800, "IV")]],
  ["weakness", "Weakness", "§7", 1, [base("Weakness", 34, 900), long("Weakness", 35, 1300)]],
  ["infested", "Infested", "§7", 1, [base("Infested", 46, 2000)]],
  ["oozing", "Oozing", "§a", 1, [base("Oozing", 45, 2000)]],
  // ---- utility
  ["wind_charged", "Wind Charged", "§f", 2, [base("WindCharged", 43, 2000)]],
  ["weaving", "Weaving", "§7", 2, [base("Weaving", 44, 2000)]],
  ["slow_falling", "Slow Falling", "§f", 2, [base("SlowFalling", 40, 900), long("SlowFalling", 41, 1300)]],
  ["leaping", "Leaping", "§a", 2, [base("Leaping", 9, 600), long("Leaping", 10, 900), strong("Leaping", 11, 1200)]],
  ["water_breathing", "Water Breathing", "§3", 2, [base("WaterBreathing", 19, 600), long("WaterBreathing", 20, 900)]],
  ["night_vision", "Night Vision", "§9", 2, [base("NightVision", 5, 600), long("NightVision", 6, 900)]],
];
// the game used "WaterBreath" for a while
RAW.find((r) => r[0] === "water_breathing")[4].forEach((v) => v.ids.push(v.ids[0].replace("Breathing", "Breath")));
export const EFFECTS = RAW.map(([id, name, color, group, variants]) => ({ id, name, color, group, variants }));
const GROUP = [
  { name: "§a§lBuffs", icon: "textures/smp/potions/pot_d_strength", lore: "Make you stronger" },
  { name: "§c§lHarmful", icon: "textures/smp/potions/pot_s_poison", lore: "Throw them at enemies" },
  { name: "§b§lUtility", icon: "textures/smp/potions/pot_d_night_vision", lore: "Handy for exploring" },
];

export const potionIcon = (eff, form) => `textures/smp/potions/pot_${form.key}_${eff.id}`;
export const potionName = (eff, form, v) => `${form.name} of ${eff.name} ${v.label}`;
const round50 = (n) => Math.max(50, Math.round(n / 50) * 50);
export const basePrice = (form, v) => round50(v.price * form.mul);

let perks = () => 0;
/** shop.js gives the rank + crown discount (in %) */
export const setPotionDiscount = (fn) => (perks = fn);
export function potionPrice(player, form, v) {
  const b = basePrice(form, v);
  const d = Math.max(0, Math.min(90, Number(perks(player)) || 0));
  return d > 0 ? Math.max(1, Math.ceil(b * (1 - d / 100))) : b;
}

// ---------------------------------------------------------------- giving
function makeStack(form, v) {
  try {
    const P = MC.Potions;
    if (P && typeof P.resolve === "function") {
      for (const id of v.ids) {
        try {
          const s = P.resolve(id, form.api);
          if (s && s.typeId === "minecraft:" + form.item) return s;
        } catch {}
      }
    }
  } catch {}
  return undefined;
}
function giveOne(player, form, v) {
  const s = makeStack(form, v);
  if (s) {
    try {
      return !getContainer(player).addItem(s);
    } catch {
      return false;
    }
  }
  try {
    return player.runCommand(`give @s ${form.item} 1 ${v.aux}`).successCount > 0;
  } catch {
    return false;
  }
}
const freeSlots = (player) => {
  try {
    const c = getContainer(player);
    if (!c) return 0;
    if (typeof c.emptySlotsCount === "number") return c.emptySlotsCount;
    let n = 0;
    for (let i = 0; i < c.size; i++) if (!c.getItem(i)) n++;
    return n;
  } catch {
    return 0;
  }
};

function buyPotion(player, eff, form, v, n) {
  const name = potionName(eff, form, v);
  const unit = potionPrice(player, form, v);
  if (freeSlots(player) < n) return fail(player, `You need §e${n}§r free inventory slots (potions don't stack).`);
  if (getMoney(player) < unit * n || !takeMoney(player, unit * n)) return fail(player, `You need ${fmt(unit * n)}§r to buy that.`);
  let got = 0;
  for (let i = 0; i < n; i++) {
    if (giveOne(player, form, v)) got++;
    else break;
  }
  if (got < n) addMoney(player, unit * (n - got)); // only pay for what arrived
  if (got < 1) return fail(player, "This potion could not be given here. You were not charged.");
  moneyFx(player, unit * got, true);
  ok(player, `Bought §e${got}x ${eff.color}${name}§r for ${fmt(unit * got)}`);
  log("BUY", player.name, `bought ${got}x ${name.replace(/§./g, "")} for $${unit * got}`);
}

// ---------------------------------------------------------------- menus
const ROWS = [[10, 11, 12, 13, 14, 15, 16], [19, 20, 21, 22, 23, 24, 25], [28, 29, 30, 31, 32, 33, 34]];
/** all the potions: buffs / harmful / utility, one row each */
export function openPotions(player, goBack) {
  const f = new ChestForm("§8§l🧪 Potions");
  const re = (p) => openPotions(p, goBack);
  f.set(4, balanceItem(player));
  GROUP.forEach((g, gi) => {
    f.set(ROWS[gi][0] - 1, { icon: g.icon, name: g.name, lore: [`§7${g.lore}`] });
    EFFECTS.filter((e) => e.group === gi).forEach((e, i) => {
      const cheap = Math.min(...e.variants.map((v) => potionPrice(player, FORMS[0], v)));
      const levels = e.variants.map((v) => v.label.replace(/§./g, "")).join(", ");
      f.set(ROWS[gi][i], {
        icon: potionIcon(e, FORMS[0]),
        name: `${e.color}§l${e.name}`,
        lore: [`§7Levels: §f${levels}`, "§7Drinkable, Splash, Lingering", "", `§7From §a${fmt(cheap)}`, "", "§eClick to choose"],
        onClick: (p) => openEffect(p, e, re),
      });
    });
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}

/** one potion: a row per bottle (drinkable / splash / lingering), a column per level */
function openEffect(player, eff, goBack) {
  const f = new ChestForm(`§8§l${eff.name}`);
  const re = (p) => openEffect(p, eff, goBack);
  f.set(4, { icon: potionIcon(eff, FORMS[0]), name: `${eff.color}§l${eff.name}`, lore: ["§7Pick the bottle and the level", "", "§7Potions can't be sold", "§7to the shop."] });
  FORMS.forEach((form, r) => {
    const row = 9 * (r + 1);
    f.set(row + 1, { icon: potionIcon(eff, form), name: `${form.label}§l${form.name}`, lore: [`§7${form.desc}`] });
    eff.variants.forEach((v, c) => {
      const price = potionPrice(player, form, v), b = basePrice(form, v);
      f.set(row + 3 + c * 2, {
        icon: potionIcon(eff, form),
        name: `${eff.color}§l${eff.name} ${v.label}`,
        lore: [`§7${form.name}`, `§7Price: ${was(b, price)}`, getMoney(player) >= price ? "§eClick to buy" : "§cNot enough money"],
        onClick: (p) => openBuy(p, eff, form, v, re),
      });
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, balanceItem(player));
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}

function openBuy(player, eff, form, v, goBack) {
  const name = potionName(eff, form, v);
  const unit = potionPrice(player, form, v);
  const f = new ChestForm(`§8§l${eff.name} ${v.label.replace(/§./g, "")}`);
  const re = (p) => openBuy(p, eff, form, v, goBack);
  f.set(4, balanceItem(player));
  f.set(13, { icon: potionIcon(eff, form), name: `${eff.color}§l${name}`, lore: [`§a§lBuy §r${was(basePrice(form, v), unit)} §7each`, `§7${form.desc}`, `§7Free slots: §f${freeSlots(player)}`] });
  [1, 2, 3, 5, 10].forEach((n, i) => {
    f.set(29 + i, {
      icon: potionIcon(eff, form),
      amount: n,
      name: `§aBuy x${n}`,
      lore: [`Cost: ${fmt(unit * n)}`, getMoney(player) >= unit * n ? "§eClick to buy" : "§cNot enough money"],
      onClick: (p) => {
        buyPotion(p, eff, form, v, n);
        re(p);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}
