import { isStaff } from "./ranks.js";
import { system, world, ItemStack, EnchantmentTypes } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced, GLASS_DARK } from "./chestui.js";
import { addMoney, balanceItem } from "./economy.js";
import { getIcon } from "./icons.js";
import { ICON, fail, fmt, ok, getContainer } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { log } from "./logs.js";
import { isNewbie, playedMs } from "./newbie.js";

// ======================================================================
//  DAILY REWARD (/daily) — 7-day cycle with a streak
//   * one claim per day (the day changes at midnight, server time zone
//     setting rwTz, default UTC+3)
//   * claim every day → the streak grows; miss a day → back to day 1
//   * every full week of streak gives +10% money (up to +50%)
//  KITS (/kit) — free item kits with a waiting time
//   * Starter (once), Daily, Miner, Farmer, Warrior
//  Admin: /opr → Edit → Daily Reward & Kits
// ======================================================================
export const rwDefaults = {
  rwOn: true, rwTz: 3,
  rwDays: [1000, 1500, 2000, 3000, 4000, 5000, 10000],
  kitsOn: true, kitOff: [],
};
export const rcfg = () => ({ ...rwDefaults, ...getSettings() });

const DAY = 86400000;
const today = () => Math.floor((Date.now() + rcfg().rwTz * 3600000) / DAY);
const nextReset = () => (today() + 1) * DAY - rcfg().rwTz * 3600000;
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${x}s` : `${x}s`;
}
const load = (p, k, d) => {
  try {
    return { ...d, ...JSON.parse(p.getDynamicProperty(k) ?? "{}") };
  } catch {
    return { ...d };
  }
};
const save = (p, k, v) => p.setDynamicProperty(k, JSON.stringify(v));

// ---------------------------------------------------------------- daily reward
function dailyState(p) {
  const s = load(p, "smp:daily", { last: -9, streak: 0, best: 0, total: 0 });
  const t = today();
  const claimed = s.last === t;
  const alive = claimed || s.last === t - 1; // streak still running
  const streak = alive ? s.streak : 0;
  const nextStreak = claimed ? streak : streak + 1;
  const pos = ((nextStreak - 1) % 7) + 1; // day 1..7 of the cycle (claimed today: today's day)
  return { ...s, claimed, alive, streak, nextStreak, pos, lost: !alive && s.streak > 1 };
}
const weekBonus = (streak) => Math.min(50, Math.floor((streak - 1) / 7) * 10);
const dayMoney = (day, streak) => Math.floor(rcfg().rwDays[day - 1] * (1 + weekBonus(streak) / 100));

const DAY_ICON = ["minecraft:gold_nugget", "minecraft:gold_ingot", "minecraft:iron_block", "minecraft:gold_block",
  "minecraft:emerald", "minecraft:diamond", "minecraft:nether_star"];

export function openDaily(player) {
  const c = rcfg();
  if (!c.rwOn) return fail(player, "The daily reward is turned off.");
  const s = dailyState(player);
  const f = new ChestForm("§6§l✦ Daily Reward ✦");
  // gold frame
  for (const i of [0, 1, 2, 3, 5, 6, 7, 8, 9, 17, 18, 26, 27, 35, 36, 44, 45, 46, 47, 48, 50, 51, 52, 53]) f.set(i, { icon: "textures/smp/pane_yellow", name: "" });
  f.set(4, {
    icon: getIcon("minecraft:blaze_powder"),
    amount: Math.min(64, Math.max(1, s.streak)),
    name: `§6§l🔥 Streak: ${s.streak} day${s.streak === 1 ? "" : "s"}`,
    lore: [
      `§7Best streak: §e${Math.max(s.best, s.streak)} days`,
      `§7Rewards claimed: §e${s.total}`,
      weekBonus(s.nextStreak) ? `§aWeek bonus: +${weekBonus(s.nextStreak)}% money` : "§7Full weeks give §a+10%§7 money",
      "",
      s.claimed ? `§7Next reward in §e${clock(nextReset() - Date.now())}` : "§aYour reward is ready!",
      s.lost ? "§cYou missed a day — the streak restarted" : "§7Don't miss a day or the streak resets!",
    ],
  });
  // the 7 days of this cycle
  const slots = [19, 20, 21, 22, 23, 24, 25];
  for (let d = 1; d <= 7; d++) {
    const done = d < s.pos || (d === s.pos && s.claimed);
    const now = d === s.pos && !s.claimed;
    const money = dayMoney(d, s.nextStreak);
    f.set(slots[d - 1], {
      icon: done ? "textures/smp/pane_lime" : getIcon(DAY_ICON[d - 1]),
      amount: d,
      name: `${done ? "§a✔" : now ? "§e§l➤" : "§7"} Day ${d}${d === 7 ? " §6§l★ BIG" : ""}`,
      lore: [`§fReward: ${fmt(money)}`, "", done ? "§aClaimed" : now ? "§e§lClick to claim!" : "§8Locked — come back tomorrow"],
      onClick: now ? (p) => claimDaily(p) : undefined,
    });
    // a marker above the day you can claim
    f.set(slots[d - 1] - 9, { icon: now ? "textures/smp/pane_lime" : done ? "textures/smp/pane_gray" : "textures/smp/pane_black", name: "" });
    f.set(slots[d - 1] + 9, { icon: now ? "textures/smp/pane_lime" : done ? "textures/smp/pane_gray" : "textures/smp/pane_black", name: "" });
  }
  f.set(40, {
    icon: s.claimed ? getIcon("minecraft:clock") : getIcon("minecraft:chest"),
    name: s.claimed ? "§7§lAlready claimed" : "§a§l✦ CLAIM REWARD ✦",
    lore: s.claimed ? [`§7Come back in §e${clock(nextReset() - Date.now())}`] : [`§fDay ${s.pos}: ${fmt(dayMoney(s.pos, s.nextStreak))}`, "", "§eClick to claim"],
    onClick: s.claimed ? undefined : (p) => claimDaily(p),
  });
  f.set(38, { icon: getIcon("minecraft:iron_sword"), name: "§b§lKits", lore: ["Free item kits", "", "§e/kit"], onClick: (p) => openKits(p) });
  f.set(42, balanceItem(player));
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function claimDaily(player) {
  const s = dailyState(player);
  if (s.claimed) return fail(player, "You already claimed today's reward.");
  const money = dayMoney(s.pos, s.nextStreak);
  save(player, "smp:daily", { last: today(), streak: s.nextStreak, best: Math.max(s.best, s.nextStreak), total: s.total + 1 });
  addMoney(player, money);
  player.playSound("random.levelup");
  ok(player, `§6Daily reward §7(day ${s.pos}, streak §6${s.nextStreak}§7): ${fmt(money)}`);
  if (s.pos === 7) world.sendMessage(`§6✦ §e${player.name}§7 kept a §6${s.nextStreak}-day streak§7 and got the big reward!`);
  log("PAY", player.name, `daily reward day ${s.pos} (streak ${s.nextStreak}): $${money}`);
  openDaily(player);
}

// tell players when their reward is ready
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  system.runTimeout(() => {
    try {
      if (!rcfg().rwOn) return;
      const s = dailyState(player);
      if (!s.claimed) player.sendMessage(`§6✦ Your daily reward is ready! §e/daily §7(streak: ${s.streak}${s.lost ? " §c— missed a day" : ""}§7)`);
    } catch {}
  }, 80);
});

// ---------------------------------------------------------------- kits
// [id, amount, enchants?]  enchants: {name: level}
export const KITS = [
  { key: "starter", name: "§a§lStarter Kit", icon: "minecraft:wooden_pickaxe", hours: 0, once: true, color: "lime",
    desc: "For new players — once", items: [
      ["minecraft:stone_sword", 1], ["minecraft:stone_pickaxe", 1], ["minecraft:stone_axe", 1], ["minecraft:stone_shovel", 1],
      ["minecraft:leather_helmet", 1], ["minecraft:leather_chestplate", 1], ["minecraft:leather_leggings", 1], ["minecraft:leather_boots", 1],
      ["minecraft:cooked_beef", 16], ["minecraft:torch", 16], ["minecraft:oak_log", 16], ["minecraft:white_bed", 1]] },
  { key: "daily", name: "§e§lDaily Kit", icon: "minecraft:bread", hours: 24, color: "yellow",
    desc: "Every day", items: [["minecraft:bread", 16], ["minecraft:torch", 16], ["minecraft:iron_ingot", 4], ["minecraft:coal", 8]] },
  { key: "miner", name: "§b§lMiner Kit", icon: "minecraft:iron_pickaxe", hours: 72, newWait: 1, color: "cyan",
    desc: "Every 3 days", items: [
      ["minecraft:iron_pickaxe", 1, { efficiency: 2, unbreaking: 1 }], ["minecraft:iron_shovel", 1, { efficiency: 1 }],
      ["minecraft:torch", 32], ["minecraft:cooked_porkchop", 16], ["minecraft:ladder", 16]] },
  { key: "farmer", name: "§2§lFarmer Kit", icon: "minecraft:iron_hoe", hours: 72, newWait: 1, color: "lime",
    desc: "Every 3 days", items: [
      ["minecraft:iron_hoe", 1, { efficiency: 1 }], ["minecraft:wheat_seeds", 32], ["minecraft:carrot", 16], ["minecraft:potato", 16],
      ["minecraft:bone_meal", 32], ["minecraft:water_bucket", 1]] },
  { key: "warrior", name: "§c§lWarrior Kit", icon: "minecraft:iron_sword", hours: 168, newWait: 2, color: "red",
    desc: "Every 7 days", items: [
      ["minecraft:iron_sword", 1, { sharpness: 1 }], ["minecraft:shield", 1], ["minecraft:iron_helmet", 1], ["minecraft:iron_chestplate", 1],
      ["minecraft:iron_leggings", 1], ["minecraft:iron_boots", 1], ["minecraft:bow", 1], ["minecraft:arrow", 32], ["minecraft:golden_apple", 2],
      ["minecraft:cooked_beef", 16]] },
];
const ROMAN = ["", "I", "II", "III", "IV", "V"];
const nice = (id) => id.replace("minecraft:", "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());

function makeItem([id, n, ench]) {
  let it;
  try {
    it = new ItemStack(id, n);
  } catch {
    return undefined; // not in this game version
  }
  if (ench) {
    const e = it.getComponent("minecraft:enchantable");
    for (const [k, lv] of Object.entries(ench)) {
      try {
        e?.addEnchantment({ type: EnchantmentTypes.get(k), level: lv });
      } catch {}
    }
  }
  return it; // normal items: they can be sold like anything else
}

// new players: the Daily Kit at once, the 3-day kits after 1 hour of PLAYING, the 7-day kit
// after 2 hours of playing — then the normal waiting time (3 / 7 days) after each claim
function kitState(p, k) {
  const s = load(p, "smp:kits", {});
  const last = s[k.key] ?? 0;
  if (k.once) return { ready: !last, left: 0, used: !!last };
  if (!last && k.newWait && isNewbie(p)) {
    const left = k.newWait * 3600000 - playedMs(p);
    return { ready: left <= 0, left, used: false, play: left > 0 };
  }
  const left = last + k.hours * 3600000 - Date.now();
  return { ready: left <= 0, left, used: !!last };
}

export function openKits(player) {
  const c = rcfg();
  if (!c.kitsOn) return fail(player, "Kits are turned off.");
  const f = new ChestForm("§b§l⚔ Kits ⚔");
  for (let i = 0; i < 9; i++) f.set(i, { icon: "textures/smp/pane_cyan", name: "" });
  for (let i = 45; i < 54; i++) f.set(i, { icon: "textures/smp/pane_cyan", name: "" });
  f.set(4, { icon: getIcon("minecraft:chest"), name: "§b§lFree Kits", lore: ["Click a kit to see what's", "inside and to claim it."] });
  const kits = KITS.filter((k) => !c.kitOff.includes(k.key));
  const start = 22 - Math.floor(kits.length / 2);
  kits.forEach((k, i) => {
    const st = kitState(player, k);
    const slot = start + i;
    f.set(slot - 9, { icon: `textures/smp/pane_${st.ready ? k.color : "gray"}`, name: "" });
    f.set(slot + 9, { icon: `textures/smp/pane_${st.ready ? k.color : "gray"}`, name: "" });
    f.set(slot, {
      icon: getIcon(k.icon),
      name: k.name,
      lore: [`§7${k.desc}`, `§7${k.items.length} items`, "", st.ready ? "§a§lREADY — click to open" : k.once ? "§8Already claimed" : st.play ? `§cAfter §f${k.newWait}h§c of playing §7(${clock(st.left)} left)` : `§cReady in §f${clock(st.left)}`],
      onClick: (p) => openKit(p, k),
    });
  });
  f.set(45, { icon: ICON.back, name: "§eDaily Reward", onClick: (p) => openDaily(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.show(player);
}

function openKit(player, k) {
  const st = kitState(player, k);
  const f = new ChestForm(`§8§l${k.name.replace(/§./g, "")}`);
  f.set(4, { icon: getIcon(k.icon), name: k.name, lore: [`§7${k.desc}`, st.ready ? "§aReady" : k.once ? "§8Already claimed" : st.play ? `§cNew players: after §f${k.newWait}h§c of playing §7(${clock(st.left)} left)` : `§cReady in §f${clock(st.left)}`] });
  const inner = [10, 11, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30, 31, 32, 33, 34];
  k.items.forEach(([id, n, ench], i) => {
    f.set(inner[i], {
      icon: getIcon(id),
      amount: n,
      name: `§f${nice(id)}`,
      lore: ench ? Object.entries(ench).map(([e, lv]) => `§d${nice(e)} ${ROMAN[lv] ?? lv}`) : [],
    });
  });
  f.set(40, {
    icon: st.ready ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: st.ready ? "§a§l✔ CLAIM KIT" : "§c§lNot ready",
    lore: st.ready ? [`§7Needs §f${k.items.length}§7 free slots`, "", "§eClick to claim"] : [k.once ? "§8You already got it" : `§7Ready in §f${clock(st.left)}`],
    onClick: st.ready ? (p) => claimKit(p, k) : undefined,
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => openKits(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border("textures/smp/pane_" + k.color).show(player);
}

function claimKit(player, k) {
  const st = kitState(player, k);
  if (!st.ready) return fail(player, "This kit isn't ready yet.");
  const c = getContainer(player);
  if ((c?.emptySlotsCount ?? 0) < k.items.length) return fail(player, `You need §e${k.items.length}§r free slots in your inventory.`);
  const s = load(player, "smp:kits", {});
  s[k.key] = Date.now();
  save(player, "smp:kits", s);
  for (const def of k.items) {
    const it = makeItem(def);
    if (!it) continue;
    const rest = c.addItem(it);
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
  player.playSound("random.levelup");
  ok(player, `You got the ${k.name}§r!`);
  log("ADMIN", player.name, `claimed kit ${k.key}`);
  openKits(player);
}

// ---------------------------------------------------------------- admin
export async function openRewardsAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = rcfg();
  const f = new ChestForm("§8§lEdit » Daily Reward & Kits");
  f.set(20, {
    icon: c.rwOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§6§lDaily Reward: ${c.rwOn ? "§aON" : "§cOFF"}`,
    lore: ["§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), rwOn: !c.rwOn });
      openRewardsAdmin(p, goBack);
    },
  });
  f.set(21, {
    icon: getIcon("minecraft:gold_ingot"),
    name: "§6§lDaily Reward Money",
    lore: [...c.rwDays.map((m, i) => `§7Day ${i + 1}: ${fmt(m)}`), "", "§eClick to edit"],
    onClick: async (p) => {
      let form = new ModalFormData().title("Daily reward money");
      c.rwDays.forEach((m, i) => (form = form.textField(`Day ${i + 1} ($)`, String(m), { defaultValue: String(m) })));
      form = form.slider("Time zone (UTC +/-) — when the day changes", -12, 14, { valueStep: 1, defaultValue: c.rwTz });
      const res = await showForced(p, form);
      if (res && !res.canceled) {
        const v = res.formValues;
        const days = c.rwDays.map((m, i) => Math.max(0, Math.floor(Number(v[i]))) || m);
        saveSettings({ ...getSettings(), rwDays: days, rwTz: Number(v[7]) });
        log("ADMIN", p.name, `daily reward money: ${days.join(", ")}`);
      }
      openRewardsAdmin(p, goBack);
    },
  });
  f.set(23, {
    icon: c.kitsOn ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: `§b§lKits: ${c.kitsOn ? "§aON" : "§cOFF"}`,
    lore: ["§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), kitsOn: !c.kitsOn });
      openRewardsAdmin(p, goBack);
    },
  });
  KITS.forEach((k, i) => {
    const off = c.kitOff.includes(k.key);
    f.set(29 + i, {
      icon: off ? ICON.close : getIcon(k.icon),
      name: `${k.name}${off ? " §c(off)" : ""}`,
      lore: [`§7${k.desc}`, "", "§eClick to switch on / off"],
      onClick: (p) => {
        const s = new Set(rcfg().kitOff);
        if (off) s.delete(k.key);
        else s.add(k.key);
        saveSettings({ ...getSettings(), kitOff: [...s] });
        openRewardsAdmin(p, goBack);
      },
    });
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: (p) => goBack(p) });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.border(GLASS_DARK).show(admin);
}
