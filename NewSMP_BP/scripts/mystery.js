import { system, world, ItemStack } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, prettyName } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { getMoney, takeMoney, addMoney, balanceItem } from "./economy.js";
import { isStaff } from "./ranks.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";
import { shopCategories, shopItem, sellCeiling } from "./shop.js";

// ======================================================================
//  RANDOM BOX & MYSTERY BOX — /ah → 🎲 Boxes
//   Pay the price, open the shulker, see what you got: sometimes more than
//   you paid, sometimes less. 4 sizes: $1,000 · $10,000 · $100,000 · $1,000,000
//   • 🎁 Random Box: calm — mostly money, from x0.4 to x2.5 the price
//   • 🟪 Mystery Box: wild — a shulker full of random items (+ some cash),
//     from x0.2 up to a x10 JACKPOT (the $1,000 box: up to $10,000)
//   SAFE / NO EXPLOIT:
//   • on average a box gives back LESS than its price (Random ~95%,
//     Mystery ~88%): over time nobody gets rich from boxes, it's for fun
//   • items are counted at the HIGHEST price anybody could sell them for
//     (rank + crown perks), so selling the items never beats that
//   • only normal shop items: no hearts, spawners, generators, maces,
//     netherite armor, crowns, nothing hidden by an admin
//   • the result is chosen and SAVED before the animation: leaving gives it
//     on the next join, opening twice at once is impossible
//   • a short wait between boxes, everything goes into the logs
// ======================================================================
export const BOXES = [
  { key: "s", price: 1000, color: "lime", c: "§a", name: "Small" },
  { key: "m", price: 10000, color: "light_blue", c: "§b", name: "Big" },
  { key: "l", price: 100000, color: "purple", c: "§d", name: "Epic" },
  { key: "x", price: 1000000, color: "red", c: "§c", name: "Insane" },
];
// [times the price, chance %]
const RANDOM = [[0.4, 22], [0.6, 20], [0.8, 18], [1.0, 12], [1.25, 13], [1.6, 9], [2.0, 4], [2.5, 2]];
const MYSTERY = [[0.2, 18], [0.4, 18], [0.6, 16], [0.85, 14], [1.1, 12], [1.5, 10], [2.2, 7], [3.5, 3.5], [5, 1], [10, 0.5]];
const ev = (t) => t.reduce((s, [m, p]) => s + (m * p) / 100, 0); // Random 0.95, Mystery 0.88
export const boxDefaults = { boxOn: true, boxOff: [] };
const cfg = () => ({ ...boxDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const money = (n) => "$" + Math.floor(n).toLocaleString("en-US");
const shulker = (b) => `minecraft:${b.color}_shulker_box`;
const KIND = { random: { name: "Random Box", table: RANDOM, icon: "🎁" }, mystery: { name: "Mystery Box", table: MYSTERY, icon: "?" } };

function roll(table) {
  let r = Math.random() * table.reduce((s, x) => s + x[1], 0);
  for (const [m, p] of table) if ((r -= p) < 0) return m;
  return table[0][0];
}

// ---------------------------------------------------------------- items the boxes can hold
const BAN = /mace|heavy_core|spawner|spawn_egg|elytra|netherite_(helmet|chestplate|leggings|boots)|shulker_box|bundle|command|barrier|bedrock|structure|light_block|crown/;
let pool = null, poolAt = 0;
/** [{ id, val (highest sell price), max }] — cached a minute (admins can change prices) */
function itemPool() {
  if (pool && Date.now() - poolAt < 60000) return pool;
  const out = [];
  const seen = new Set();
  try {
    for (const cat of shopCategories()) {
      for (const it of cat.items ?? []) {
        const def = shopItem(it.id);
        if (!def || seen.has(def.id) || def.gen || def.isHeart || !(def.sell >= 1) || BAN.test(def.id)) continue;
        seen.add(def.id);
        let max = 64;
        try {
          max = new ItemStack(def.id, 1).maxAmount;
        } catch {
          continue; // not in this game version
        }
        const val = Math.max(def.sell, sellCeiling(def)); // the most anybody could sell one for
        if (val >= 1) out.push({ id: def.id, val, max });
      }
    }
  } catch {}
  pool = out;
  poolAt = Date.now();
  return out;
}

/** what is inside: { items: [[id, n, val]], cash, total } worth about `value` */
function fill(value, kind) {
  const items = [];
  let left = value;
  const all = itemPool();
  // Random Box: mostly cash (60-90%). Mystery Box: mostly items (cash 0-30%)
  const cashPart = kind === "random" ? 0.6 + Math.random() * 0.3 : Math.random() * 0.3;
  let forItems = value * (1 - cashPart);
  const kinds = kind === "random" ? 1 + Math.floor(Math.random() * 3) : 3 + Math.floor(Math.random() * 6);
  for (let k = 0; k < kinds && forItems > 0; k++) {
    const share = k === kinds - 1 ? forItems : forItems * (0.25 + Math.random() * 0.6);
    // something that fits: at least 1, at most 3 stacks
    const fit = all.filter((x) => x.val <= share && share / x.val <= x.max * 3 && !items.some((i) => i[0] === x.id));
    if (!fit.length) continue;
    const x = fit[Math.floor(Math.random() * fit.length)];
    const n = Math.max(1, Math.floor(share / x.val));
    items.push([x.id, n, x.val]);
    forItems -= n * x.val;
    left -= n * x.val;
  }
  const cash = Math.max(0, Math.floor(left));
  return { items, cash, total: items.reduce((s, [, n, v]) => s + n * v, 0) + cash };
}

// ---------------------------------------------------------------- opening
const PEND = "smp:box_pending";
const pending = (p) => {
  try {
    return JSON.parse(p.getDynamicProperty(PEND) ?? "null");
  } catch {
    return null;
  }
};
const busy = new Set();
const lastOpen = new Map();
function give(player, r) {
  player.setDynamicProperty(PEND, undefined); // first: never twice
  if (r.cash > 0) addMoney(player, r.cash);
  const c = player.getComponent("minecraft:inventory")?.container;
  for (const [id, n0] of r.items) {
    let n = n0;
    while (n > 0) {
      let st;
      try {
        st = new ItemStack(id, 1);
      } catch {
        break;
      }
      st.amount = Math.min(n, st.maxAmount);
      n -= st.amount;
      const rest = c?.addItem(st);
      if (rest) player.dimension.spawnItem(rest, player.location);
    }
  }
}
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    const r = player.isValid && pending(player);
    if (!r) return;
    give(player, r);
    player.sendMessage(`§d✦ Your ${KIND[r.kind].name} from last time: §f${money(r.total)}§7 (paid ${money(r.price)})`);
  }, 70);
});

export function buyBox(player, kind, b, goBack) {
  const c = cfg();
  if (!c.boxOn || c.boxOff.includes(kind + b.key)) return fail(player, "This box is closed right now.");
  if (busy.has(player.id) || pending(player)) return fail(player, "Wait, a box is still opening!");
  const wait = 3000 - (Date.now() - (lastOpen.get(player.id) ?? 0));
  if (wait > 0) return fail(player, `Wait §e${Math.ceil(wait / 1000)}s§r before the next box.`);
  if (!itemPool().length && kind === "mystery") return fail(player, "No items for the box right now.");
  if (!takeMoney(player, b.price)) return fail(player, `You need ${fmt(b.price)} — you have ${fmt(getMoney(player))}.`);
  lastOpen.set(player.id, Date.now());
  const r = { kind, key: b.key, price: b.price, ...fill(Math.round(b.price * roll(KIND[kind].table)), kind) };
  player.setDynamicProperty(PEND, JSON.stringify(r)); // saved before the show
  busy.add(player.id);
  log("PAY", player.name, `${KIND[kind].name} ${money(b.price)} -> ${money(r.total)} (${r.items.length} items, ${money(r.cash)} cash)`);
  // the show: the shulker shakes, names fly by, slower and slower
  const names = itemPool();
  const STEPS = 18;
  let step = 0;
  const tickOne = () => {
    if (!player.isValid) return busy.delete(player.id);
    const last = step >= STEPS;
    try {
      if (!last) {
        const fake = Math.random() < 0.35 ? money(b.price * roll(KIND[kind].table)) : prettyName(names[Math.floor(Math.random() * names.length)]?.id ?? "minecraft:stone");
        notify(player, `? ${fake} ?`, ["p", "b", "y", "g"][step % 4]);
        player.playSound("note.hat", { pitch: 0.7 + (step / STEPS) * 1.3 });
        if (step % 3 === 0) player.playSound("random.shulkerboxopen", { volume: 0.4, pitch: 1.6 });
        const l = player.location;
        player.dimension.spawnParticle("minecraft:portal_reverse_particle", { x: l.x + (Math.random() - 0.5), y: l.y + 1.2, z: l.z + (Math.random() - 0.5) });
      }
    } catch {}
    if (!last) {
      step++;
      system.runTimeout(tickOne, step < 8 ? 2 : step < 13 ? 3 : step < 16 ? 5 : 8);
      return;
    }
    busy.delete(player.id);
    if (!pending(player)) return;
    give(player, r);
    reveal(player, r, b, goBack);
  };
  tickOne();
}

function reveal(player, r, b, goBack) {
  const diff = r.total - r.price;
  const win = diff >= 0;
  const big = r.total >= r.price * 2.5;
  try {
    notify(player, win ? `WIN +${money(diff)}` : `LOSS -${money(-diff)}`, win ? (big ? "y" : "g") : "r");
    player.playSound(big ? "random.totem" : win ? "random.levelup" : "mob.villager.no", { volume: big ? 0.6 : 1 });
    if (win) {
      const l = player.location;
      for (let i = 0; i < (big ? 14 : 6); i++) player.dimension.spawnParticle(big ? "minecraft:totem_particle" : "minecraft:villager_happy", { x: l.x + Math.cos(i) * 0.9, y: l.y + 1 + (i % 3) * 0.3, z: l.z + Math.sin(i) * 0.9 });
    }
  } catch {}
  player.sendMessage(`${b.c}§l${KIND[r.kind].icon} ${b.name} ${KIND[r.kind].name}§r§7: paid §f${money(r.price)}§7, got §f${money(r.total)} ${win ? `§a(+${money(diff)})` : `§c(-${money(-diff)})`}`);
  if (big) world.sendMessage(`§d§l✦ ${player.name}§r§d hit ${r.total >= r.price * 5 ? "the §6§lJACKPOT§r§d" : "big"} in a ${b.name} ${KIND[r.kind].name}: §f${money(r.total)}§d!`);
  // the shulker, opened: what was inside
  const f = new ChestForm(`§8§l${KIND[r.kind].icon} ${b.name} ${KIND[r.kind].name}`);
  f.set(4, {
    icon: win ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    green: win,
    name: win ? `§a§l+${money(diff)} PROFIT` : `§c§l-${money(-diff)} LOSS`,
    lore: [`§7Paid: §f${money(r.price)}`, `§7Got: §f${money(r.total)} §8(x${(r.total / r.price).toFixed(2)})`, "", "§7Everything is in your", "§7inventory already."],
  });
  const SLOTS = [];
  for (let row = 1; row <= 3; row++) for (let col = 0; col <= 8; col++) SLOTS.push(row * 9 + col);
  let i = 0;
  if (r.cash > 0) f.set(SLOTS[i++], { icon: icon(r.cash >= 100000 ? "minecraft:gold_block" : "minecraft:gold_ingot"), name: `§6§lCash ${money(r.cash)}`, lore: ["§7Added to your money"] });
  for (const [id, n, val] of r.items) {
    if (i >= SLOTS.length) break;
    f.set(SLOTS[i++], { icon: icon(id), amount: Math.min(64, n), name: `§f${n}× ${prettyName(id)}`, lore: [`§7Worth up to §f${money(n * val)}`] });
  }
  f.set(48, { icon: icon(shulker(b)), name: `§a§lAgain! §r§7(${money(b.price)})`, lore: ["§eClick to open another one"], onClick: (p) => buyBox(p, r.kind, b, goBack) });
  f.set(50, { icon: ICON.back, name: "§eBack to the boxes", onClick: (p) => openBoxes(p, goBack) });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

// ---------------------------------------------------------------- the page
export function openBoxes(player, goBack) {
  const c = cfg();
  const f = new ChestForm("§8§l🎲 Random & Mystery Boxes");
  f.set(4, {
    icon: icon("minecraft:ender_chest"),
    name: "§d§l🎲 Try your luck!",
    lore: ["§7Pay, open, and see:", "§asometimes you win§7,", "§csometimes you lose§7.", "", "§7Nobody knows what's inside —", "§7not even the admins."],
  });
  const row = (y, kind, lore) => BOXES.forEach((b, i) => {
    const off = !c.boxOn || c.boxOff.includes(kind + b.key);
    const t = KIND[kind].table;
    f.set(y * 9 + [1, 3, 5, 7][i], {
      icon: icon(kind === "random" ? shulker(b) : `minecraft:${["green", "blue", "magenta", "black"][i]}_shulker_box`),
      green: !off && getMoney(player) >= b.price,
      name: `${b.c}§l${KIND[kind].icon} ${b.name} ${KIND[kind].name}`,
      lore: [`§7Price: §f${money(b.price)}`, `§7You get: §f${money(b.price * t[0][0])} §7to §f${money(b.price * t[t.length - 1][0])}`, ...lore, "", off ? "§cClosed" : getMoney(player) >= b.price ? "§eClick to open!" : "§cNot enough money"],
      onClick: (p) => (off ? (fail(p, "This box is closed right now."), openBoxes(p, goBack)) : buyBox(p, kind, b, goBack)),
    });
  });
  row(1, "random", ["§8Mostly money, calm"]);
  row(3, "mystery", ["§8A shulker full of random items", "§8+ cash. Wild — tiny jackpot", "§8chance: x10!"]);
  f.set(10 - 1, { icon: "textures/smp/pane_lime", name: "§a§l🎁 Random Box", lore: ["§7Calm: mostly money,", "§7x0.4 to x2.5 the price"] });
  f.set(27, { icon: "textures/smp/pane_purple", name: "§d§l? Mystery Box", lore: ["§7Wild: random items + cash,", "§7x0.2 up to x10 the price"] });
  f.set(40, {
    icon: icon("minecraft:book"),
    name: "§f§lFair play",
    lore: ["§7Every box is random. On", "§7average a box gives back a", `§7bit less than its price`, `§8(Random ~${Math.round(ev(RANDOM) * 100)}%, Mystery ~${Math.round(ev(MYSTERY) * 100)}%)`, "§7— it's for fun, not a", "§7money machine. Good luck!"],
  });
  f.set(49, balanceItem(player));
  if (isStaff(player)) {
    f.set(51, {
      icon: c.boxOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
      name: `§c§l⚙ Boxes: ${c.boxOn ? "§aON" : "§cOFF"}`,
      lore: ["§7Only admins see this", "§eClick to switch all boxes"],
      onClick: (p) => {
        if (!isStaff(p)) return;
        saveSettings({ ...getSettings(), boxOn: !cfg().boxOn });
        log("ADMIN", p.name, `boxes ${cfg().boxOn ? "on" : "off"}`);
        openBoxes(p, goBack);
      },
    });
  }
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}
