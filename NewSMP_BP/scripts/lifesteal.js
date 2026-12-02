import { system, world, ItemStack } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt, headIcon } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { getMoney, takeMoney } from "./economy.js";
import { isStaff } from "./ranks.js";
import { notify, moneyFx } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  LIFESTEAL — hearts
//   • everybody starts with 10 hearts
//   • dying (killed by a player, a mob, falling, lava...) takes 1 heart, and
//     a Heart item drops where you died (with a little show). Never below the
//     minimum (default 3 hearts): then nothing is lost.
//   • the Heart item: hold use (like eating) = +1 heart (up to the maximum,
//     default 40). Anybody can pick it up. Sells for $100,000 in /sell, or
//     any price on /ah.
//   • /shop → ❤ Hearts: the first heart $500,000, every next one +$250,000,
//     up to $4,000,000 (then it stays). 3 a day.
//   • hearts are max health: entity events smp:hp_N (tools/gen_lifesteal.py),
//     put back on every join / respawn without healing anybody.
//   • the health bar shows 2 rows at most; more hearts = a small number next
//     to them (tools/gen_hud.py), hardcore-style hearts.
//  Admin: /opr → Lifesteal.
// ======================================================================
export const HEART = "smp:heart";
export const lsDefaults = { lsOn: true, lsStart: 10, lsMin: 3, lsMax: 40, lsSell: 100000, lsPrice: 500000, lsStep: 250000, lsCap: 4000000, lsDaily: 3, lsShop: true };
const cfg = () => ({ ...lsDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const HEART_ICON = "textures/items/smp_heart";

/** hearts of a player (whole hearts) */
export function heartsOf(p) {
  const v = p.getDynamicProperty("smp:hearts");
  return typeof v === "number" ? v : cfg().lsStart;
}
/** extra hearts above 20 (2 rows): shown as a small number next to the bar */
export const extraHearts = (p) => Math.max(0, heartsOf(p) - 20);

/** set the hearts and the max health — the current health stays (nobody is healed) */
export function setHearts(p, n, { heal = 0 } = {}) {
  const c = cfg();
  n = Math.max(1, Math.min(60, Math.min(c.lsMax, Math.round(n))));
  p.setDynamicProperty("smp:hearts", n);
  apply(p, heal);
  return n;
}
function apply(p, heal = 0) {
  let hp;
  try {
    hp = p.getComponent("minecraft:health")?.currentValue;
  } catch {}
  const n = heartsOf(p);
  try {
    p.triggerEvent(`smp:hp_${Math.max(1, Math.min(60, n))}`);
  } catch {}
  // the event fills the health up: put it back (+ what this change gives)
  if (hp !== undefined && hp > 0) {
    system.run(() => {
      try {
        const h = p.getComponent("minecraft:health");
        if (h) h.setCurrentValue(Math.min(h.effectiveMax, hp + heal));
      } catch {}
    });
  }
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  system.runTimeout(() => {
    if (!player.isValid) return;
    if (initialSpawn && typeof player.getDynamicProperty("smp:hearts") !== "number") player.setDynamicProperty("smp:hearts", cfg().lsStart);
    if (!initialSpawn) {
      // respawn: the new max health, full like a normal respawn
      try {
        player.triggerEvent(`smp:hp_${Math.max(1, Math.min(60, heartsOf(player)))}`);
      } catch {}
      return;
    }
    apply(player);
  }, 2);
});

// ---------------------------------------------------------------- dying
world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
  if (deadEntity?.typeId !== "minecraft:player") return;
  const c = cfg();
  if (!c.lsOn) return;
  const p = deadEntity;
  const n = heartsOf(p);
  if (n <= c.lsMin) {
    p.sendMessage(`§7You are at the lowest hearts (§c${c.lsMin}§7): no heart was lost.`);
    return;
  }
  p.setDynamicProperty("smp:hearts", n - 1);
  const loc = { ...p.location }, dim = p.dimension;
  const killer = damageSource?.damagingEntity;
  system.run(() => {
    try {
      dropHeart(dim, loc);
    } catch {}
  });
  p.sendMessage(`§c§l❤ You lost a heart! §r§7(${n - 1} left) — it dropped where you died.`);
  const by = killer?.typeId === "minecraft:player" ? killer.name : killer ? killer.typeId.replace("minecraft:", "").replace(/_/g, " ") : "";
  log("ADMIN", "Lifesteal", `${p.name} lost a heart (${n} → ${n - 1})${by ? ` — killed by ${by}` : ""}`);
});
/** a heart pops out of the ground: totem sparkles, a sound, and it jumps up a little */
function dropHeart(dim, loc) {
  const at = { x: loc.x, y: loc.y + 0.6, z: loc.z };
  const e = dim.spawnItem(new ItemStack(HEART, 1), at);
  try {
    e.clearVelocity();
    e.applyImpulse({ x: 0, y: 0.32, z: 0 });
  } catch {}
  for (let i = 0; i < 3; i++) {
    system.runTimeout(() => {
      try {
        dim.spawnParticle("minecraft:totem_particle", { x: at.x, y: at.y + 0.3 + i * 0.3, z: at.z });
        dim.spawnParticle("minecraft:heart_particle", { x: at.x, y: at.y + 0.8, z: at.z });
      } catch {}
    }, i * 4);
  }
  try {
    dim.playSound("random.totem", at, { volume: 0.6, pitch: 1.4 });
  } catch {}
}

// ---------------------------------------------------------------- using a heart
world.afterEvents.itemCompleteUse.subscribe(({ source, itemStack }) => {
  if (itemStack?.typeId !== HEART || source?.typeId !== "minecraft:player") return;
  const p = source, c = cfg();
  const n = heartsOf(p);
  if (n >= Math.min(60, c.lsMax)) {
    // full: give it back
    const inv = p.getComponent("minecraft:inventory")?.container;
    const left = inv?.addItem(new ItemStack(HEART, 1));
    if (left) p.dimension.spawnItem(left, p.location);
    return fail(p, `You already have the most hearts (§c${Math.min(60, c.lsMax)}§r).`);
  }
  setHearts(p, n + 1, { heal: 2 });
  notify(p, `§c+1 heart (${n + 1})`);
  try {
    p.playSound("random.levelup", { pitch: 1.6 });
    p.dimension.spawnParticle("minecraft:totem_particle", { x: p.location.x, y: p.location.y + 1, z: p.location.z });
  } catch {}
  log("ADMIN", "Lifesteal", `${p.name} used a heart (${n} → ${n + 1})`);
});

// ---------------------------------------------------------------- the shop
function shopState(p) {
  let s = {};
  try {
    s = JSON.parse(p.getDynamicProperty("smp:hshop") ?? "{}");
  } catch {}
  const today = Math.floor(Date.now() / 86400000);
  if (s.day !== today) s = { day: today, today: 0, bought: s.bought ?? 0 };
  return s;
}
/** price of this player's next heart */
export function nextPrice(p) {
  const c = cfg();
  return Math.min(c.lsCap, c.lsPrice + c.lsStep * shopState(p).bought);
}
export function openHeartShop(player, goBack) {
  const c = cfg();
  const s = shopState(player);
  const price = nextPrice(player);
  const n = heartsOf(player);
  const left = Math.max(0, c.lsDaily - s.today);
  const f = new ChestForm("§4§l❤ Hearts");
  f.set(4, {
    icon: HEART_ICON,
    name: `§c§lYour hearts: §f${n}`,
    lore: [`§7Lowest: §f${c.lsMin} §7· Most: §f${Math.min(60, c.lsMax)}`, "", "§7Lifesteal: dying takes a heart,", "§7it drops where you died.", "§7Pick hearts up and use them", "§7(hold use) for +1 heart."],
  });
  // the price ladder: the next hearts you can buy
  for (let i = 0; i < 7; i++) {
    const p = Math.min(c.lsCap, c.lsPrice + c.lsStep * (s.bought + i));
    f.set(19 + i, {
      icon: HEART_ICON,
      amount: i + 1,
      green: i === 0,
      name: i === 0 ? `§a§lNext heart: §r${fmt(p)}` : `§7Then: §f${fmt(p)}`,
      lore: i === 0 ? ["§7Every heart you buy makes", `§7the next one §f$${c.lsStep.toLocaleString("en-US")}§7 dearer,`, `§7up to §f${fmt(c.lsCap)}§7.`] : [],
    });
  }
  const can = c.lsShop && left > 0 && getMoney(player) >= price;
  f.set(40, {
    icon: can ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: can,
    name: !c.lsShop ? "§c§lClosed" : left <= 0 ? "§c§lNo more today" : `§a§lBUY A HEART §r${fmt(price)}`,
    lore: [`§7Today: §f${s.today}§7/${c.lsDaily}`, "§7(it comes as an item: use it,", "§7keep it or sell it)", "", can ? "§eClick to buy" : getMoney(player) < price ? "§cNot enough money" : "§7Come back tomorrow"],
    amount: Math.max(1, left),
    onClick: can ? (p) => { buyHeart(p); openHeartShop(p, goBack); } : undefined,
  });
  f.set(42, { icon: icon("minecraft:gold_ingot"), name: `§6Sell price: ${fmt(c.lsSell)}`, lore: ["§7A heart sells in §e/sell", "§7or any price on §e/ah"] });
  f.set(38, { icon: icon("minecraft:clock"), name: `§e§lBought: §f${s.bought}`, lore: ["§7Hearts you bought in all"] });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: icon("minecraft:gold_ingot"), name: `§6Money: ${fmt(getMoney(player))}` });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}
function buyHeart(p) {
  const c = cfg();
  const s = shopState(p);
  if (!c.lsShop) return fail(p, "The heart shop is closed.");
  if (s.today >= c.lsDaily) return fail(p, `You can buy ${c.lsDaily} hearts a day.`);
  const price = nextPrice(p);
  const inv = p.getComponent("minecraft:inventory")?.container;
  if (!inv || inv.emptySlotsCount < 1) return fail(p, "Your inventory is full!");
  if (!takeMoney(p, price)) return fail(p, `You need ${fmt(price)}`);
  inv.addItem(new ItemStack(HEART, 1));
  s.today++;
  s.bought++;
  p.setDynamicProperty("smp:hshop", JSON.stringify(s));
  moneyFx(p, price, true);
  ok(p, `Bought a §c❤ Heart§r for ${fmt(price)}. §7Hold use with it to get +1 heart.`);
  log("BUY", p.name, `bought a heart for $${price}`);
}

// ---------------------------------------------------------------- admin
export function openLifestealAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = cfg();
  const f = new ChestForm("§4§l❤ Lifesteal");
  const reopen = (p) => openLifestealAdmin(p, goBack);
  f.set(4, { icon: HEART_ICON, name: "§c§l❤ Lifesteal", lore: [`§7Start: §f${c.lsStart} §7· lowest: §f${c.lsMin} §7· most: §f${c.lsMax}`, `§7Shop: §f${fmt(c.lsPrice)} §7+${fmt(c.lsStep)} §7up to ${fmt(c.lsCap)}`, `§7${c.lsDaily} a day · sells for ${fmt(c.lsSell)}`] });
  const sw = (slot, key, name, lore) => f.set(slot, {
    icon: c[key] ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `${c[key] ? "§a" : "§c"}§l${name}: ${c[key] ? "ON" : "OFF"}`,
    lore: [...lore, "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), [key]: !c[key] });
      log("ADMIN", p.name, `${name} ${!c[key] ? "on" : "off"}`);
      reopen(p);
    },
  });
  sw(20, "lsOn", "Lose a heart on death", ["§7OFF: nobody loses hearts"]);
  sw(22, "lsShop", "Heart shop", ["§7/shop → Hearts"]);
  f.set(24, {
    icon: icon("minecraft:comparator"),
    name: "§e§lNumbers",
    lore: ["§7Start / lowest / most hearts,", "§7prices, daily limit, sell price", "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Lifesteal")
        .slider("Hearts at the start", 1, 30, { valueStep: 1, defaultValue: c.lsStart })
        .slider("Lowest hearts (no more loss)", 1, 20, { valueStep: 1, defaultValue: c.lsMin })
        .slider("Most hearts", 10, 60, { valueStep: 1, defaultValue: c.lsMax })
        .textField("First heart price ($)", String(c.lsPrice), { defaultValue: String(c.lsPrice) })
        .textField("Every next heart + ($)", String(c.lsStep), { defaultValue: String(c.lsStep) })
        .textField("Highest price ($)", String(c.lsCap), { defaultValue: String(c.lsCap) })
        .slider("Hearts a player can buy per day", 0, 20, { valueStep: 1, defaultValue: c.lsDaily })
        .textField("Sell price in /sell ($)", String(c.lsSell), { defaultValue: String(c.lsSell) }));
      if (res && !res.canceled) {
        const v = res.formValues;
        const num = (x, d) => (Math.floor(Number(x)) >= 0 ? Math.floor(Number(x)) : d);
        saveSettings({ ...getSettings(), lsStart: Number(v[0]), lsMin: Number(v[1]), lsMax: Number(v[2]), lsPrice: num(v[3], c.lsPrice), lsStep: num(v[4], c.lsStep),
          lsCap: num(v[5], c.lsCap), lsDaily: Number(v[6]), lsSell: num(v[7], c.lsSell) });
        log("ADMIN", p.name, "changed lifesteal numbers");
      }
      reopen(p);
    },
  });
  // players: change hearts
  world.getAllPlayers().slice(0, 9).forEach((t, i) => {
    f.set(36 + i, {
      icon: headIcon(t.name),
      name: `§f§l${t.name}`,
      lore: [`§c❤ ${heartsOf(t)} hearts`, "", "§eClick to change"],
      onClick: async (p) => {
        const res = await showForced(p, new ModalFormData().title(`Hearts of ${t.name}`).slider("Hearts", 1, 60, { valueStep: 1, defaultValue: heartsOf(t) }));
        if (res && !res.canceled && t.isValid) {
          const n = setHearts(t, Number(res.formValues[0]));
          ok(p, `§e${t.name}§r has §c${n}§r hearts now.`);
          log("ADMIN", p.name, `set ${t.name}'s hearts to ${n}`);
        }
        reopen(p);
      },
    });
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.show(admin);
}
