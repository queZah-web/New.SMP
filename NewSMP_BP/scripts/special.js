import { system, world, ItemStack, EquipmentSlot } from "@minecraft/server";
import { ModalFormData } from "./i18n.js";
import { ChestForm, showForced } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok, fmt } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { getMoney, takeMoney, addMoney } from "./economy.js";
import { isStaff } from "./ranks.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  SPECIAL RULES (One Mace)
//
//  ONE MACE — only ONE mace in the whole world. It can only be bought in
//  /shop (default $1,500,000) and only once; it carries a golden line
//  "THE ONE MACE". Any other mace (trial chamber vaults, crafting, commands)
//  and every Heavy Core disappear: from the ground and from inventories.
//  If the One Mace is lost, the admin can put it back in the shop.
//
//  (v3.42: the Netherite Lock was removed — netherite armor is always free)
//  Cheap: inventories are checked every 2 s.
// ======================================================================
export const specialDefaults = { oneMace: false, macePrice: 1500000, nethLock: false, nethStart: 0, nethDays: 7 };
const cfg = () => ({ ...specialDefaults, ...getSettings() });
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const MACE = "minecraft:mace";
const MARK = "§6§l✦ THE ONE MACE ✦";

// ---------------------------------------------------------------- one mace
// v3.7: the mace is NORMAL again (like vanilla): no One Mace rule any more
export const oneMaceOn = () => false;
function maceInfo() {
  try {
    return JSON.parse(world.getDynamicProperty("smp:mace") ?? "null");
  } catch {
    return null;
  }
}
const isTheMace = (st) => {
  try {
    return st?.typeId === MACE && st.getLore().includes(MARK);
  } catch {
    return false;
  }
};
const badItem = (st) => !!st && oneMaceOn() && ((st.typeId === MACE && !isTheMace(st)) || st.typeId === "minecraft:heavy_core");

/** the /shop page of the mace (when the rule is on) */
export function openMaceTrade(player, goBack) {
  const c = cfg();
  const sold = maceInfo();
  const f = new ChestForm("§8§l✦ The One Mace ✦");
  f.set(13, {
    icon: icon(MACE),
    name: "§6§l✦ THE ONE MACE ✦",
    lore: ["§7There is only ONE mace", "§7in the whole world.", "", sold ? `§cSOLD to §f${sold.name}` : `§7Price: §a${fmt(c.macePrice)}`],
    green: !sold,
  });
  f.set(31, sold
    ? { icon: "textures/smp/pane_red", name: "§c§lSOLD OUT", lore: [`§7Owner: §f${sold.name}`, "§7Nobody else can have one."] }
    : {
      icon: "textures/smp/pane_lime",
      name: `§a§lBUY §r§a${fmt(c.macePrice)}`,
      lore: [getMoney(player) >= c.macePrice ? "§eClick to buy" : "§cNot enough money"],
      onClick: (p) => {
        buyMace(p);
        openMaceTrade(p, goBack);
      },
    });
  f.set(4, { icon: icon("minecraft:gold_ingot"), name: `§6Your money: ${fmt(getMoney(player))}` });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass().show(player);
}
function buyMace(player) {
  const c = cfg();
  if (maceInfo()) return fail(player, "The One Mace is already sold.");
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv || inv.emptySlotsCount < 1) return fail(player, "Your inventory is full!");
  if (!takeMoney(player, c.macePrice)) return fail(player, `You need ${fmt(c.macePrice)}`);
  const st = new ItemStack(MACE, 1);
  st.setLore([MARK, "§7The only mace in this world."]);
  inv.addItem(st);
  world.setDynamicProperty("smp:mace", JSON.stringify({ name: player.name, id: player.id, at: Date.now() }));
  world.sendMessage(`§6§l✦ ${player.name}§r§6 bought §lTHE ONE MACE§r§6 for ${fmt(c.macePrice)}§6!`);
  log("BUY", player.name, `bought THE ONE MACE for $${c.macePrice}`);
}

// any other mace / heavy core on the ground: gone at once
world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  if (entity.typeId !== "minecraft:item" || !oneMaceOn()) return;
  try {
    const st = entity.getComponent("minecraft:item")?.itemStack;
    if (badItem(st)) entity.remove();
  } catch {}
});

// ---------------------------------------------------------------- the check (every 2 s)
const ARMOR_SLOTS = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand];
system.runInterval(() => {
  const mace = oneMaceOn();
  if (!mace) return;
  for (const p of world.getAllPlayers()) {
    try {
      const inv = p.getComponent("minecraft:inventory")?.container;
      const eq = p.getComponent("minecraft:equippable");
      let lostMace = false;
      if (inv) {
        for (let i = 0; i < inv.size; i++) {
          const st = inv.getItem(i);
          if (!st) continue;
          if (mace && badItem(st)) {
            inv.setItem(i, undefined);
            lostMace = true;
          }
        }
      }
      if (eq) {
        for (const s of ARMOR_SLOTS) {
          const st = eq.getEquipment(s);
          if (!st) continue;
          if (mace && badItem(st)) {
            eq.setEquipment(s, undefined);
            lostMace = true;
          }
        }
      }
      if (lostMace) {
        p.sendMessage("§6There is only ONE mace in this world (buy it in §e/shop§6). Other maces and Heavy Cores disappear.");
        notify(p, "§6Only one mace in this world");
      }
    } catch {}
  }
}, 40);

// ---------------------------------------------------------------- admin pages
export function openMaceAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const c = cfg();
  const sold = maceInfo();
  const f = new ChestForm("§8§l✦ One Mace");
  const reopen = (p) => openMaceAdmin(p, goBack);
  f.set(13, { icon: icon(MACE), name: "§6§l✦ THE ONE MACE ✦", lore: [c.oneMace ? "§aRule ON" : "§cRule OFF", sold ? `§7Owner: §f${sold.name}` : "§7Not sold yet", `§7Price: §f${fmt(c.macePrice)}`] });
  f.set(29, {
    icon: c.oneMace ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: c.oneMace ? "§a§lON" : "§c§lOFF",
    lore: ["§7ON: only one mace in the world,", "§7bought in /shop; other maces and", "§7Heavy Cores disappear.", "§7OFF: maces are normal.", "", "§eClick to switch"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), oneMace: !c.oneMace });
      log("ADMIN", p.name, `one mace ${!c.oneMace ? "on" : "off"}`);
      reopen(p);
    },
  });
  f.set(31, {
    icon: icon("minecraft:gold_ingot"),
    name: "§e§lPrice",
    lore: [`§7Now: §f${fmt(c.macePrice)}`, "", "§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Mace price").textField("Price ($)", String(c.macePrice), { defaultValue: String(c.macePrice) }));
      const v = Math.floor(Number(res?.formValues?.[0]));
      if (res && !res.canceled && v > 0) saveSettings({ ...getSettings(), macePrice: v });
      reopen(p);
    },
  });
  f.set(33, {
    icon: icon("minecraft:barrier"),
    name: "§c§lBack in the Shop",
    lore: ["§7If the One Mace was lost:", "§7it can be bought again.", sold ? `§7(now owned by ${sold.name})` : "§7(not sold now)", "", "§eClick to reset"],
    onClick: (p) => {
      world.setDynamicProperty("smp:mace", undefined);
      ok(p, "The One Mace can be bought again.");
      log("ADMIN", p.name, "put the One Mace back in the shop");
      reopen(p);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.fillGlass().show(admin);
}

void addMoney;

// v3.42: the Netherite Lock is gone — switch it off in old worlds
system.runTimeout(() => {
  try {
    const s = getSettings();
    if (s.nethLock) saveSettings({ ...s, nethLock: false });
  } catch {}
}, 40);
