import { BlockTypes } from "@minecraft/server";
import { ChestForm } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, ok, fail, prettyName } from "./utils.js";
import { getSettings, saveSettings } from "./settings.js";
import { isStaff } from "./ranks.js";
import { log } from "./logs.js";

// ======================================================================
//  CLEAR LAG — WHAT IT REMOVES (v3.4)
//   Every item on the ground is put in one group. The admin chooses for
//   each group: KEEP (never removed) or CLEAR.
//   Normal: ores, tools, weapons, armor and valuable things are KEPT;
//   blocks, food and other cheap things are CLEARED.
//   Also: any item with enchantments or a custom name is kept, and the
//   admin can add his own items to a "always keep" list (the item in hand).
//   /opr → Edit → World Rules & Clear Lag → What to Clear
// ======================================================================
export const CL_GROUPS = [
  { k: "ores", name: "Ores & Minerals", icon: "minecraft:diamond", keep: true, lore: ["Ores, raw ores, ingots, nuggets,", "diamonds, emeralds, netherite,", "coal, lapis, redstone, quartz", "and their blocks"] },
  { k: "tools", name: "Tools & Weapons", icon: "minecraft:diamond_pickaxe", keep: true, lore: ["Swords, pickaxes, axes, shovels,", "hoes, bows, crossbows, tridents,", "maces, shields, shears..."] },
  { k: "armor", name: "Armor", icon: "minecraft:diamond_chestplate", keep: true, lore: ["Helmets, chestplates, leggings,", "boots, elytra, horse armor"] },
  { k: "valuable", name: "Valuable Things", icon: "minecraft:totem_of_undying", keep: true, lore: ["Totems, shulker boxes, spawners,", "golden apples, enchanted books,", "nether stars, beacons, templates,", "potions, server items (boxes...)"] },
  { k: "food", name: "Food", icon: "minecraft:cooked_beef", keep: false, lore: ["Anything you can eat"] },
  { k: "blocks", name: "Blocks", icon: "minecraft:cobblestone", keep: false, lore: ["Dirt, stone, cobblestone, sand,", "wood, wool, glass... every block", "(not ore blocks / shulkers)"] },
  { k: "other", name: "Other Cheap Things", icon: "minecraft:rotten_flesh", keep: false, lore: ["Rotten flesh, bones, string,", "seeds, sticks, feathers...", "everything not in a group above"] },
];
const ICONS = Object.fromEntries(CL_GROUPS.map((g) => [g.k, g.icon]));
export const clKeepDefaults = Object.fromEntries(CL_GROUPS.map((g) => [g.k, g.keep]));
export const clKeep = () => ({ ...clKeepDefaults, ...(getSettings().clKeep ?? {}) });
const keepList = () => getSettings().clKeepIds ?? [];

const TOOL = /_(sword|pickaxe|axe|shovel|hoe|spear)$|^(bow|crossbow|trident|mace|shears|fishing_rod|flint_and_steel|shield|brush|spyglass|carrot_on_a_stick|warped_fungus_on_a_stick)$/;
const ARMOR = /_(helmet|chestplate|leggings|boots|horse_armor)$|^(elytra|wolf_armor|turtle_helmet|carved_pumpkin_helmet)$/;
const ORE = /_ore$|^raw_|_ingot$|_nugget$|^(diamond|emerald|netherite_scrap|ancient_debris|coal|charcoal|lapis_lazuli|redstone|quartz|amethyst_shard|copper_ingot)$|^(diamond|emerald|netherite|gold|iron|coal|lapis|redstone|copper|raw_iron|raw_gold|raw_copper)_block$|^quartz_block$/;
const VALUABLE = /totem|shulker_box|^spawner$|mob_spawner|golden_apple|golden_carrot|enchanted_book|nether_star|beacon|smithing_template|heart_of_the_sea|heavy_core|dragon_egg|dragon_head|skull|_head$|experience_bottle|ender_eye|ender_pearl|end_crystal|^conduit$|^potion$|splash_potion|lingering_potion|^name_tag$|^saddle$|music_disc|echo_shard|trial_key|ominous|^book$|writable_book|written_book|^shulker_shell$|^blaze_rod$|^breeze_rod$/;

/** the group of an item on the ground */
export function groupOf(stack) {
  const full = stack.typeId;
  if (!full.startsWith("minecraft:")) return "valuable"; // server items (boxes, keys...)
  const id = full.slice(10);
  if (TOOL.test(id)) return "tools";
  if (ARMOR.test(id)) return "armor";
  if (ORE.test(id)) return "ores";
  if (VALUABLE.test(id)) return "valuable";
  try {
    if (stack.getComponent("minecraft:food")) return "food";
  } catch {}
  try {
    if (BlockTypes?.get?.(full)) return "blocks";
  } catch {}
  return "other";
}
/** true = Clear Lag leaves this item on the ground */
export function keepOnGround(stack, keep = clKeep(), list = keepList()) {
  try {
    if (!stack) return false;
    if (list.includes(stack.typeId)) return true;
    if (stack.nameTag) return true; // renamed: somebody wants it
    try {
      if (stack.getComponent("minecraft:enchantable")?.getEnchantments?.().length) return true;
    } catch {}
    return !!keep[groupOf(stack)];
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- admin page
export function openClearItems(admin, goBack) {
  if (!isStaff(admin)) return fail(admin, "Only staff.");
  const keep = clKeep();
  const list = keepList();
  const re = (p) => openClearItems(p, goBack);
  const f = new ChestForm("§8§l🧹 Clear Lag » What to Clear");
  f.set(4, {
    icon: getIcon("minecraft:lava_bucket") ?? UNKNOWN_ICON,
    name: "§e§l🧹 What Clear Lag Removes",
    lore: ["§aKEEP§7 = stays on the ground", "§cCLEAR§7 = removed by Clear Lag", "", "§7Always kept: death loot,", "§7enchanted and renamed items"],
  });
  CL_GROUPS.forEach((g, i) => {
    const on = keep[g.k];
    f.set([19, 20, 21, 22, 23, 24, 25][i], {
      icon: getIcon(ICONS[g.k]) ?? UNKNOWN_ICON,
      green: on,
      name: `§f§l${g.name}: ${on ? "§aKEEP" : "§cCLEAR"}`,
      lore: [...g.lore.map((l) => "§7" + l), "", `§eClick to ${on ? "CLEAR them" : "KEEP them"}`],
      onClick: (p) => {
        if (!isStaff(p)) return;
        saveSettings({ ...getSettings(), clKeep: { ...clKeep(), [g.k]: !on } });
        log("ADMIN", p.name, `clear lag: ${g.name} ${on ? "cleared" : "kept"}`);
        re(p);
      },
    });
  });
  f.set(31, {
    icon: "textures/smp/pane_lime",
    name: "§a§l+ Always Keep the Item in My Hand",
    lore: ["§7Hold an item and click: Clear", "§7Lag never removes it (whatever", "§7its group is)", "", `§7In the list: §f${list.length}§7/27`],
    onClick: (p) => {
      const it = p.getComponent("minecraft:inventory")?.container?.getItem(p.selectedSlotIndex);
      if (!it) return fail(p, "Hold the item first."), re(p);
      if (list.includes(it.typeId)) return fail(p, "It is already in the list."), re(p);
      if (list.length >= 27) return fail(p, "27 items is the most."), re(p);
      saveSettings({ ...getSettings(), clKeepIds: [...list, it.typeId] });
      ok(p, `Clear Lag will always keep §e${prettyName(it.typeId.replace(/^\w+:/, ""))}`);
      re(p);
    },
  });
  // the always-keep list (click = remove)
  const slots = [36, 37, 38, 39, 40, 41, 42, 43, 44];
  list.slice(0, 9).forEach((id, i) => f.set(slots[i], {
    icon: getIcon(id) ?? UNKNOWN_ICON,
    green: true,
    name: `§a§l${prettyName(id.replace(/^\w+:/, ""))}`,
    lore: ["§7Always kept", "", "§cClick to remove from the list"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), clKeepIds: keepList().filter((x) => x !== id) });
      re(p);
    },
  }));
  if (list.length > 9) f.set(35, { icon: getIcon("minecraft:paper") ?? UNKNOWN_ICON, name: `§7+${list.length - 9} more`, lore: list.slice(9).map((x) => "§7" + x.replace(/^\w+:/, "")) });
  f.set(49, {
    icon: getIcon("minecraft:clock") ?? UNKNOWN_ICON,
    name: "§e§lBack to Normal",
    lore: ["§aKeep: §7ores, tools, armor, valuables", "§cClear: §7blocks, food, other", "§7(your always-keep list stays)", "", "§eClick to reset"],
    onClick: (p) => {
      saveSettings({ ...getSettings(), clKeep: { ...clKeepDefaults } });
      re(p);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
