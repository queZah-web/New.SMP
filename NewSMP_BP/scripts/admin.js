import { ItemStack, world, EquipmentSlot } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, PAGE_SLOTS, showForced, itemName, GLASS } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, fmt, ok, getContainer, prettyName } from "./utils.js";
import { getMoney, setMoney } from "./economy.js";
import { catalogItem, shopCategories, invalidateShop } from "./shop.js";
import { getSettings, saveSettings, getPriceEdits, savePriceEdits } from "./settings.js";
import { getLogs, clearLogs, LOG_TYPES, log, timeAgo } from "./logs.js";
import { getOwners, getChests, removeChestAt, isContainer } from "./chests.js";
import { borderInfo, setBorder } from "./border.js";

// ======================================================================
//  /opr — ADMIN PANEL (operators only; the command itself is op-only and
//  every screen checks again)
// ======================================================================
// Only players who opened /opr (an operator-only command) get an admin session.
const sessions = new Set();
world.afterEvents.playerLeave.subscribe(({ playerId }) => sessions.delete(playerId));
const isAdmin = (p) => sessions.has(p.id);

/** called by the /opr command (the game only lets operators run it) */
export function openAdminCommand(player) {
  sessions.add(player.id);
  log("ADMIN", player.name, "opened the admin panel");
  openAdmin(player);
}
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
const back = (fn) => ({ icon: ICON.back, name: "§eBack", onClick: fn });
const close = () => ({ icon: ICON.close, name: "§cClose", close: true });
const DIM = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };

export function openAdmin(player) {
  if (!guard(player)) return;
  const f = new ChestForm("§4§lAdmin Panel");
  f.set(4, { icon: icon("minecraft:command_block") , name: "§c§lAdmin Panel", lore: [`Logged in: §f${player.name}`, `Players online: §f${world.getAllPlayers().length}`] });
  f.set(19, {
    icon: icon("minecraft:chest"),
    name: "§a§lInventory & Ender Chest",
    lore: ["See any online player's", "inventory, armor and ender chest", "", "§eClick to choose a player"],
    onClick: (p) => pickOnline(p, "§8§lChoose a player", (a, t) => playerChoice(a, t), openAdmin),
  });
  f.set(21, {
    icon: icon("minecraft:barrel"),
    name: "§6§lPlayer Chests",
    lore: ["Every chest / barrel / shulker", "a player has placed,", "and what is inside", "", "§eClick to choose a player"],
    onClick: (p) => pickOwner(p),
  });
  f.set(23, {
    icon: "textures/items/book_writable",
    name: "§b§lLogs",
    lore: ["Who bought, sold, paid,", "placed or broke chests", "", "§eClick to open"],
    onClick: (p) => openLogs(p, 0, {}),
  });
  f.set(25, {
    icon: icon("minecraft:anvil"),
    name: "§d§lEdit",
    lore: ["Item prices, player money", "and server settings", "", "§eClick to open"],
    onClick: (p) => openEdit(p),
  });
  const b = borderInfo();
  f.set(31, {
    icon: icon("minecraft:barrier") ,
    name: "§c§lWorld Border",
    lore: [b.on ? `§aON§7: ${fmt(b.radius).replace("$", "")}§7 blocks each side` : "§cOFF", "", "§eClick to set up"],
    onClick: (p) => openBorder(p),
  });
  f.set(49, close());
  f.border().show(player);
}

// ---------------------------------------------------------------- world border
const SIZES = [1000, 2500, 5000, 10000, 15000, 20000];

//  Row 1: status    Row 2: sizes    Row 3: custom / center
function openBorder(admin) {
  if (!guard(admin)) return;
  const b = borderInfo();
  const n = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const f = new ChestForm("§8§lWorld Border");
  f.set(4, {
    icon: b.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: b.on ? "§a§lBORDER: ON" : "§c§lBORDER: OFF",
    lore: [
      `Size: §f${n(b.radius)}§7 blocks each side`,
      `Total: §f${n(b.radius * 2)} x ${n(b.radius * 2)}`,
      `Center: §f${b.cx}, ${b.cz}`,
      `Nether: §f${n(Math.floor(b.radius / 8))}§7 (÷8 like Minecraft)`,
      "",
      b.on ? "§eClick to turn OFF" : "§eClick to turn ON",
    ],
    onClick: (p) => {
      setBorder({ borderOn: !b.on });
      ok(p, `World border is now ${!b.on ? "§aON" : "§cOFF"}`);
      log("ADMIN", p.name, `world border ${!b.on ? "ON" : "OFF"} (${b.radius} blocks)`);
      openBorder(p);
    },
  });
  SIZES.forEach((size, i) => {
    const cur = b.radius === size;
    f.set(19 + i + (i >= 3 ? 1 : 0), {
      icon: icon(cur ? "minecraft:lime_concrete" : "minecraft:white_concrete"),
      name: `${cur ? "§a✔ " : "§f"}${n(size)} blocks`,
      lore: [`${n(size * 2)} x ${n(size * 2)} world`, `From ${-size} to ${size}`, "", cur ? "§aCurrent size" : "§eClick to use"],
      onClick: (p) => {
        setBorder({ borderRadius: size, borderOn: true });
        ok(p, `World border set to §e${n(size)}§r blocks each side`);
        log("ADMIN", p.name, `world border set to ${size} blocks`);
        openBorder(p);
      },
    });
  });
  f.set(22, { icon: GLASS, name: "" });
  f.set(30, {
    icon: icon("minecraft:name_tag") ?? "textures/items/name_tag",
    name: "§e§lCustom Size",
    lore: ["Type any size", "", "§eClick to enter"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("World Border Size")
        .textField("Blocks from the center to each side (100 - 1000000):", "10000", { defaultValue: String(b.radius) }));
      const v = Math.floor(Number(res?.formValues?.[0]));
      if (res && !res.canceled) {
        if (v >= 100 && v <= 1000000) {
          setBorder({ borderRadius: v, borderOn: true });
          ok(p, `World border set to §e${n(v)}§r blocks each side`);
          log("ADMIN", p.name, `world border set to ${v} blocks`);
        } else fail(p, "Enter a number between 100 and 1000000.");
      }
      openBorder(p);
    },
  });
  f.set(32, {
    icon: icon("minecraft:compass") ?? "textures/items/compass_item",
    name: "§b§lCenter",
    lore: [`Now: §f${b.cx}, ${b.cz}`, "", "§eClick: reset to 0, 0", "§7(or use the button on the right", "§7to center it where you stand)"],
    onClick: (p) => {
      setBorder({ borderX: 0, borderZ: 0 });
      ok(p, "Border center set to §e0, 0");
      log("ADMIN", p.name, "world border center set to 0 0");
      openBorder(p);
    },
  });
  f.set(33, {
    icon: "textures/items/ender_pearl",
    name: "§b§lCenter Here",
    lore: ["Use your current position", "as the border center", "", "§eClick to set"],
    onClick: (p) => {
      const x = Math.floor(p.location.x), z = Math.floor(p.location.z);
      setBorder({ borderX: x, borderZ: z });
      ok(p, `Border center set to §e${x}, ${z}`);
      log("ADMIN", p.name, `world border center set to ${x} ${z}`);
      openBorder(p);
    },
  });
  f.set(45, back(openAdmin));
  f.set(49, close());
  f.border().show(admin);
}

// ---------------------------------------------------------------- helpers
function guard(player) {
  if (!isAdmin(player)) {
    fail(player, "Operators only.");
    return false;
  }
  return true;
}

function pickOnline(admin, title, onPick, goBack) {
  if (!guard(admin)) return;
  const f = new ChestForm(title);
  world.getAllPlayers().slice(0, 45).forEach((t, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: "textures/items/name_tag",
      name: `§e${t.name}`,
      lore: [`Balance: ${fmt(getMoney(t))}`, `${DIM[t.dimension.id] ?? t.dimension.id}`, `${Math.floor(t.location.x)} ${Math.floor(t.location.y)} ${Math.floor(t.location.z)}`, "", "§eClick to select"],
      onClick: (p) => onPick(p, t),
    });
  });
  f.set(45, back(goBack));
  f.set(53, close());
  f.bottomBar().show(admin);
}

/** show an item with enchantments, durability and lore */
function describe(it, extra = []) {
  const lore = [];
  try {
    for (const e of it.getComponent("minecraft:enchantable")?.getEnchantments() ?? [])
      lore.push(`§b${prettyName(e.type.id)} ${e.level}`);
  } catch {}
  try {
    const d = it.getComponent("minecraft:durability");
    if (d) lore.push(`Durability: §f${d.maxDurability - d.damage}/${d.maxDurability}`);
  } catch {}
  try {
    for (const l of it.getLore()) lore.push(`§5§o${l}`);
  } catch {}
  lore.push(...contentLore(it));
  lore.push(`§8${it.typeId}`);
  return { icon: getIcon(it.typeId) ?? UNKNOWN_ICON, amount: it.amount, name: itemName(it), lore: lore.concat(extra) };
}

/** take / delete an item from someone else's inventory or a chest */
function itemActions(admin, label, getItem, setItem, goBack) {
  if (!guard(admin)) return;
  const it = getItem();
  if (!it) return goBack(admin);
  const f = new ChestForm("§8§lItem");
  f.set(13, describe(it, ["", `§7From: §f${label}`]));
  if (storageOf(it)) {
    f.set(31, {
      icon: icon("minecraft:chest"),
      name: "§d§lView Contents",
      lore: ["See the items inside", "this shulker box", "", "§eClick to open"],
      onClick: (p) => viewContents(p, label, getItem, setItem, () => itemActions(p, label, getItem, setItem, goBack)),
    });
  }
  f.set(29, {
    icon: icon("minecraft:hopper"),
    name: "§a§lTake",
    lore: ["Move this item to", "your inventory"],
    onClick: (p) => {
      const cur = getItem();
      if (!cur) return goBack(p);
      const c = getContainer(p);
      if (!c || c.emptySlotsCount < 1) {
        fail(p, "Your inventory is full.");
        return goBack(p);
      }
      c.addItem(cur);
      setItem(undefined);
      ok(p, `Took §e${cur.amount}x ${itemName(cur)}§r from ${label}`);
      log("ADMIN", p.name, `took ${cur.amount}x ${cur.typeId.replace("minecraft:", "")} from ${label}`);
      goBack(p);
    },
  });
  f.set(33, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lDelete",
    lore: ["Remove this item forever"],
    onClick: (p) => {
      const cur = getItem();
      if (!cur) return goBack(p);
      setItem(undefined);
      ok(p, `Deleted §e${cur.amount}x ${itemName(cur)}§r from ${label}`);
      log("ADMIN", p.name, `deleted ${cur.amount}x ${cur.typeId.replace("minecraft:", "")} from ${label}`);
      goBack(p);
    },
  });
  f.set(45, back(goBack));
  f.set(53, close());
  f.border().show(admin);
}

// ---------------------------------------------------------------- shulker box contents
/** container of a shulker box (or other storage) item, if the game exposes it */
function storageOf(item) {
  try {
    const c = item?.getComponent("minecraft:inventory")?.container;
    return c && c.size > 0 ? c : undefined;
  } catch {
    return undefined;
  }
}

function contentLore(item) {
  const c = storageOf(item);
  if (!c) return [];
  let n = 0;
  for (let i = 0; i < c.size; i++) if (c.getItem(i)) n++;
  return [`§dContains ${n} stacks §7(click to view)`];
}

//  Rows 1-3: the 27 slots of the shulker box
function viewContents(admin, label, getShulker, setShulker, goBack) {
  if (!guard(admin)) return;
  const sh = getShulker();
  const c = storageOf(sh);
  const name = sh ? itemName(sh) : "Shulker Box";
  const reopen = (p) => viewContents(p, label, getShulker, setShulker, goBack);
  const f = new ChestForm(`§8§l${name}`);
  for (let i = 0; i < 9; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(4, sh ? describe(sh, ["", `§7In: §f${label}`]) : { icon: UNKNOWN_ICON, name: "§cGone" });
  if (!c) {
    f.set(22, { icon: UNKNOWN_ICON, name: "§cCan't read this item's contents" });
  } else {
    for (let i = 0; i < Math.min(c.size, 27); i++) {
      const it = c.getItem(i);
      if (!it) continue;
      // read/write one slot inside the shulker, then save the shulker back where it was
      const get = () => storageOf(getShulker())?.getItem(i);
      const set = (v) => {
        const s = getShulker();
        const sc = storageOf(s);
        if (!sc) return;
        sc.setItem(i, v);
        setShulker(s);
      };
      f.set(9 + i, { ...describe(it, ["", "§eClick to take / delete"]), onClick: (p) => itemActions(p, `${name} in ${label}`, get, set, reopen) });
    }
  }
  for (let i = 36; i < 45; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(45, back(goBack));
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- inventory & ender chest
function playerChoice(admin, target) {
  if (!guard(admin)) return;
  const f = new ChestForm(`§8§l${target.name}`);
  f.set(4, { icon: "textures/items/name_tag", name: `§e${target.name}`, lore: [`Balance: ${fmt(getMoney(target))}`] });
  f.set(21, {
    icon: icon("minecraft:chest"),
    name: "§a§lInventory",
    lore: ["Armor, offhand, inventory", "and hotbar", "", "§eClick to open"],
    onClick: (p) => viewInventory(p, target),
  });
  f.set(23, {
    icon: icon("minecraft:ender_chest"),
    name: "§5§lEnder Chest",
    lore: ["Everything in their", "ender chest", "", "§eClick to open"],
    onClick: (p) => viewEnder(p, target),
  });
  f.set(45, back(openAdmin));
  f.set(53, close());
  f.border().show(admin);
}

const ARMOR = [
  ["Head", "Helmet"],
  ["Chest", "Chestplate"],
  ["Legs", "Leggings"],
  ["Feet", "Boots"],
];

//  Row 0: helmet chestplate leggings boots | offhand | info refresh
//  Rows 1-3: inventory   Row 4: hotbar   Row 5: buttons
function viewInventory(admin, target) {
  if (!guard(admin)) return;
  if (!target.isValid) return fail(admin, "That player is offline.");
  const f = new ChestForm(`§8§l${target.name}'s Inventory`);
  const eq = target.getComponent("minecraft:equippable");
  const reopen = (p) => viewInventory(p, target);
  ARMOR.forEach(([slot, label], i) => {
    const it = eq?.getEquipment(EquipmentSlot[slot]);
    f.set(i, it
      ? { ...describe(it, ["", "§eClick to take / delete"]), onClick: (p) => itemActions(p, `${target.name}'s ${label}`, () => eq.getEquipment(EquipmentSlot[slot]), (v) => eq.setEquipment(EquipmentSlot[slot], v), reopen) }
      : { icon: GLASS, name: `§7${label}: §8empty` });
  });
  const off = eq?.getEquipment(EquipmentSlot.Offhand);
  f.set(5, off
    ? { ...describe(off, ["", "§eClick to take / delete"]), onClick: (p) => itemActions(p, `${target.name}'s offhand`, () => eq.getEquipment(EquipmentSlot.Offhand), (v) => eq.setEquipment(EquipmentSlot.Offhand, v), reopen) }
    : { icon: GLASS, name: "§7Offhand: §8empty" });
  f.set(7, {
    icon: "textures/items/name_tag",
    name: `§e${target.name}`,
    lore: [
      `Balance: ${fmt(getMoney(target))}`,
      `Health: §f${Math.round(target.getComponent("minecraft:health")?.currentValue ?? 0)}`,
      `${DIM[target.dimension.id] ?? target.dimension.id}: §f${Math.floor(target.location.x)} ${Math.floor(target.location.y)} ${Math.floor(target.location.z)}`,
    ],
  });
  f.set(4, { icon: GLASS, name: "" });
  f.set(6, { icon: GLASS, name: "" });
  f.set(8, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });

  const c = getContainer(target);
  const place = (chestSlot, invSlot, extra = []) => {
    const it = c?.getItem(invSlot);
    if (!it) return;
    f.set(chestSlot, {
      ...describe(it, extra.concat(["", "§eClick to take / delete"])),
      onClick: (p) => itemActions(p, `${target.name}'s inventory`, () => c.getItem(invSlot), (v) => c.setItem(invSlot, v), reopen),
    });
  };
  for (let i = 9; i < 36; i++) place(i, i);
  for (let i = 0; i < 9; i++) place(36 + i, i, i === target.selectedSlotIndex ? ["§a(holding)"] : []);

  f.set(45, back((p) => playerChoice(p, target)));
  f.set(47, { icon: icon("minecraft:ender_chest"), name: "§5Ender Chest", onClick: (p) => viewEnder(p, target) });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(51, {
    icon: "textures/items/ender_pearl",
    name: "§bTeleport to player",
    onClick: (p) => {
      p.teleport(target.location, { dimension: target.dimension });
      log("ADMIN", p.name, `teleported to ${target.name}`);
    },
  });
  f.set(53, close());
  f.bottomBar().show(admin);
}

//  Row 0: info   Rows 1-3: the 27 ender chest slots
function viewEnder(admin, target) {
  if (!guard(admin)) return;
  if (!target.isValid) return fail(admin, "That player is offline.");
  const f = new ChestForm(`§8§l${target.name}'s Ender Chest`);
  const reopen = (p) => viewEnder(p, target);
  let c;
  try {
    c = target.getComponent("minecraft:ender_inventory")?.container;
  } catch {}
  for (let i = 0; i < 9; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(4, { icon: icon("minecraft:ender_chest"), name: `§5§l${target.name}'s Ender Chest` });
  if (!c) {
    f.set(22, {
      icon: UNKNOWN_ICON,
      name: "§cNot available",
      lore: ["Could not read this", "player's ender chest."],
    });
  } else {
    for (let i = 0; i < Math.min(27, c.size); i++) {
      const it = c.getItem(i);
      if (!it) continue;
      f.set(9 + i, {
        ...describe(it, ["", "§eClick to take / delete"]),
        onClick: (p) => itemActions(p, `${target.name}'s ender chest`, () => c.getItem(i), (v) => c.setItem(i, v), reopen),
      });
    }
  }
  for (let i = 36; i < 45; i++) f.set(i, { icon: GLASS, name: "" });
  f.set(45, back((p) => playerChoice(p, target)));
  f.set(47, { icon: icon("minecraft:chest"), name: "§aInventory", onClick: (p) => viewInventory(p, target) });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- placed chests
function pickOwner(admin) {
  if (!guard(admin)) return;
  const owners = Object.entries(getOwners()).map(([id, name]) => ({ id, name, count: getChests(id).length }))
    .filter((o) => o.count > 0).sort((a, b) => b.count - a.count);
  const f = new ChestForm("§8§lPlayer Chests");
  owners.slice(0, 45).forEach((o, i) => {
    f.set(PAGE_SLOTS[i], {
      icon: "textures/items/name_tag",
      amount: Math.min(o.count, 99),
      name: `§e${o.name}`,
      lore: [`${o.count} containers placed`, "", "§eClick to see them"],
      onClick: (p) => listChests(p, o, 0),
    });
  });
  if (!owners.length) f.set(22, { icon: icon("minecraft:chest"), name: "§7No chests placed yet", lore: ["Chests are tracked from now on"] });
  f.set(45, back(openAdmin));
  f.set(53, close());
  f.bottomBar().show(admin);
}

function listChests(admin, owner, page) {
  if (!guard(admin)) return;
  const list = getChests(owner.id).slice().reverse(); // newest first
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§l${owner.name}'s Chests §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach((e, i) => {
    const [x, y, z, dim, type] = e;
    f.set(PAGE_SLOTS[i], {
      icon: icon("minecraft:" + type),
      name: `§f${prettyName(type)}`,
      lore: [`${DIM[dim] ?? dim}`, `§f${x} ${y} ${z}`, "", "§eClick to look inside"],
      onClick: (p) => viewChest(p, owner, e, 0, () => (q) => listChests(q, owner, page)),
    });
  });
  if (!list.length) f.set(22, { icon: icon("minecraft:chest"), name: "§7No containers" });
  f.set(45, back(pickOwner));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => listChests(p, owner, page - 1) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => listChests(p, owner, page + 1) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

function viewChest(admin, owner, entry, page, goBack) {
  if (!guard(admin)) return;
  const [x, y, z, dim, type] = entry;
  const reopen = (p) => viewChest(p, owner, entry, page, goBack);
  const tp = {
    icon: "textures/items/ender_pearl",
    name: "§bTeleport here",
    lore: [`${DIM[dim] ?? dim}: ${x} ${y} ${z}`],
    onClick: (p) => {
      p.teleport({ x: x + 0.5, y: y + 1, z: z + 0.5 }, { dimension: world.getDimension(dim) });
      log("ADMIN", p.name, `teleported to ${owner.name}'s ${type} at ${x} ${y} ${z}`);
    },
  };
  let block;
  try {
    block = world.getDimension(dim).getBlock({ x, y, z });
  } catch {}
  const f = new ChestForm(`§8§l${owner.name}'s ${prettyName(type)}`);
  if (!block) {
    f.set(22, { icon: UNKNOWN_ICON, name: "§cArea not loaded", lore: ["Nobody is near this chest,", "so it can't be read right now.", "", "§eTeleport there, then try again"] });
    f.set(45, back(goBack()));
    f.set(49, tp);
    f.set(53, close());
    return f.bottomBar().show(admin);
  }
  if (!isContainer(block.typeId)) {
    removeChestAt(x, y, z, dim);
    fail(admin, "That container is gone (it was removed or destroyed).");
    return goBack()(admin);
  }
  const c = block.getComponent("minecraft:inventory")?.container;
  const size = c?.size ?? 0;
  const pages = Math.max(1, Math.ceil(size / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  let used = 0;
  for (let i = 0; i < size; i++) if (c.getItem(i)) used++;
  for (let i = page * 45; i < Math.min(size, page * 45 + 45); i++) {
    const it = c.getItem(i);
    const slot = i - page * 45;
    if (!it) continue;
    f.set(slot, {
      ...describe(it, ["", "§eClick to take / delete"]),
      onClick: (p) => itemActions(p, `${owner.name}'s ${type}`, () => c.getItem(i), (v) => c.setItem(i, v), reopen),
    });
  }
  f.set(45, back(goBack()));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => viewChest(p, owner, entry, page - 1, goBack) });
  f.set(48, {
    icon: icon("minecraft:" + type),
    name: `§f${prettyName(type)}`,
    lore: [`Owner: §f${owner.name}`, `${DIM[dim] ?? dim}: §f${x} ${y} ${z}`, `Slots used: §f${used}/${size}`],
  });
  f.set(49, { icon: icon("minecraft:clock"), name: "§eRefresh", onClick: reopen });
  f.set(50, tp);
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => viewChest(p, owner, entry, page + 1, goBack) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

// ---------------------------------------------------------------- logs
const TYPE_ORDER = ["ALL", ...Object.keys(LOG_TYPES)];

function openLogs(admin, page, filter) {
  if (!guard(admin)) return;
  let list = getLogs();
  if (filter.type && filter.type !== "ALL") list = list.filter((e) => e[1] === filter.type);
  if (filter.name) list = list.filter((e) => e[2] === filter.name);
  const pages = Math.max(1, Math.ceil(list.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§lLogs §r§8(${page + 1}/${pages})`);
  list.slice(page * 45, page * 45 + 45).forEach(([t, type, name, text], i) => {
    const T = LOG_TYPES[type] ?? LOG_TYPES.ADMIN;
    f.set(PAGE_SLOTS[i], {
      icon: T.icon,
      name: `${T.color}${type} §f${name}`,
      lore: [...wrap(text, 32).map((l) => "§f" + l), "", `§7${timeAgo(t)}`],
    });
  });
  if (!list.length) f.set(22, { icon: "textures/items/paper", name: "§7No logs" });

  f.set(45, back(openAdmin));
  if (page > 0) f.set(46, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => openLogs(p, page - 1, filter) });
  const curType = filter.type ?? "ALL";
  f.set(47, {
    icon: (LOG_TYPES[curType] ?? { icon: "textures/items/book_normal" }).icon,
    name: `§eType: §f${curType}`,
    lore: [...TYPE_ORDER.map((t) => (t === curType ? "§a» " : "§7  ") + t), "", "§eClick to change"],
    onClick: (p) => openLogs(p, 0, { ...filter, type: TYPE_ORDER[(TYPE_ORDER.indexOf(curType) + 1) % TYPE_ORDER.length] }),
  });
  f.set(49, {
    icon: "textures/items/name_tag",
    name: `§ePlayer: §f${filter.name ?? "everyone"}`,
    lore: ["§eClick to choose a player"],
    onClick: (p) => pickLogPlayer(p, filter),
  });
  f.set(52, {
    icon: icon("minecraft:lava_bucket"),
    name: "§cClear all logs",
    onClick: (p) => confirm(p, "Clear all logs?", (q) => {
      clearLogs();
      log("ADMIN", q.name, "cleared the logs");
      ok(q, "Logs cleared.");
      openLogs(q, 0, {});
    }, (q) => openLogs(q, page, filter)),
  });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => openLogs(p, page + 1, filter) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

function pickLogPlayer(admin, filter) {
  const names = [...new Set(getLogs().map((e) => e[2]))].slice(0, 44);
  const f = new ChestForm("§8§lLogs » Player");
  f.set(0, { icon: icon("minecraft:chest"), name: "§aEveryone", onClick: (p) => openLogs(p, 0, { ...filter, name: undefined }) });
  names.forEach((n, i) => f.set(i + 1, { icon: "textures/items/name_tag", name: `§e${n}`, onClick: (p) => openLogs(p, 0, { ...filter, name: n }) }));
  f.set(45, back((p) => openLogs(p, 0, filter)));
  f.set(53, close());
  f.bottomBar().show(admin);
}

function wrap(text, width) {
  const out = [];
  let line = "";
  for (const w of String(text).split(" ")) {
    if ((line + " " + w).trim().length > width) {
      if (line) out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}

function confirm(admin, question, yes, no) {
  const f = new ChestForm(`§8§l${question}`);
  f.set(21, { icon: "textures/smp/pane_lime", name: "§a§lYES", onClick: yes });
  f.set(23, { icon: "textures/smp/pane_red", name: "§c§lNO", onClick: no });
  f.border().show(admin);
}

// ---------------------------------------------------------------- edit
function openEdit(admin) {
  if (!guard(admin)) return;
  const f = new ChestForm("§8§lEdit");
  f.set(20, {
    icon: icon("minecraft:emerald"),
    name: "§a§lItem Prices",
    lore: ["Change buy / sell prices", "or hide items from the shop", "", "§eClick to open"],
    onClick: (p) => editCategories(p),
  });
  f.set(22, {
    icon: icon("minecraft:gold_ingot"),
    name: "§6§lPlayer Money",
    lore: ["Set an online player's balance", "", "§eClick to choose a player"],
    onClick: (p) => pickOnline(p, "§8§lPlayer Money", editMoney, openEdit),
  });
  f.set(24, {
    icon: icon("minecraft:comparator"),
    name: "§b§lServer Settings",
    lore: ["Start money, max homes,", "teleport time, auto sell", "", "§eClick to edit"],
    onClick: (p) => editSettings(p),
  });
  const edits = getPriceEdits();
  f.set(31, {
    icon: icon("minecraft:lava_bucket"),
    name: "§c§lReset All Prices",
    lore: [`${Object.keys(edits.prices).length} edited, ${edits.disabled.length} hidden`, "", "§eClick to reset to default"],
    onClick: (p) => confirm(p, "Reset all prices?", (q) => {
      savePriceEdits({ prices: {}, disabled: [] });
      invalidateShop();
      log("ADMIN", q.name, "reset all prices to default");
      ok(q, "All prices reset.");
      openEdit(q);
    }, openEdit),
  });
  f.set(45, back(openAdmin));
  f.set(49, close());
  f.border().show(admin);
}

function editCategories(admin) {
  const f = new ChestForm("§8§lEdit » Item Prices");
  shopCategories().slice(0, 44).forEach((c, i) => {
    const edited = c.all.filter((x) => x.edited).length, hidden = c.all.filter((x) => x.disabled).length;
    f.set(i, {
      icon: c.icon,
      name: c.name,
      lore: [`${c.all.length} items`, edited ? `§e${edited} edited` : "", hidden ? `§c${hidden} hidden` : "", "§eClick to open"].filter(Boolean),
      onClick: (p) => editItems(p, c, 0),
    });
  });
  f.set(49, {
    icon: icon("minecraft:spyglass"),
    name: "§e§lSearch",
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("Find item").textField("Item name:", "e.g. diamond"));
      const q = String(res?.formValues?.[0] ?? "").trim().toLowerCase();
      if (!q) return editCategories(p);
      const all = shopCategories().flatMap((c) => c.all).filter((x) => (x.name.toLowerCase() + " " + x.id).includes(q));
      editItems(p, { name: `§eSearch: ${q}`, all: all }, 0);
    },
  });
  f.set(45, back(openEdit));
  f.set(53, close());
  f.bottomBar().show(admin);
}

function editItems(admin, cat, page) {
  const pages = Math.max(1, Math.ceil(cat.all.length / 45));
  page = Math.min(Math.max(page, 0), pages - 1);
  const f = new ChestForm(`§8§lEdit » ${cat.name.replace(/§./g, "")} §r§8(${page + 1}/${pages})`);
  cat.all.slice(page * 45, page * 45 + 45).forEach((it, i) => {
    f.set(i, {
      icon: it.icon,
      name: (it.disabled ? "§c✘ §7" : it.edited ? "§e✎ §f" : "§f") + it.name,
      lore: [
        `Buy: ${fmt(it.buy)}${it.edited ? ` §8(default $${it.defBuy})` : ""}`,
        `Sell: ${fmt(it.sell)}${it.edited ? ` §8(default $${it.defSell})` : ""}`,
        it.disabled ? "§cHidden from the shop" : "§aIn the shop",
        "",
        "§eClick to edit",
      ],
      onClick: (p) => editItem(p, it.id, () => editItems(p, cat, page)),
    });
  });
  f.set(45, back(editCategories));
  if (page > 0) f.set(47, { icon: ICON.prev, name: "§ePrevious Page", onClick: (p) => editItems(p, cat, page - 1) });
  if (page < pages - 1) f.set(51, { icon: ICON.next, name: "§eNext Page", onClick: (p) => editItems(p, cat, page + 1) });
  f.set(53, close());
  f.bottomBar().show(admin);
}

async function editItem(admin, id, goBack) {
  if (!guard(admin)) return;
  const it = catalogItem(id);
  if (!it) return goBack();
  const form = new ModalFormData()
    .title(`Edit ${it.name}`)
    .textField(`Buy price (default $${it.defBuy})`, "buy", { defaultValue: String(it.buy) })
    .textField(`Sell price (default $${it.defSell}, 0 = can't sell)`, "sell", { defaultValue: String(it.sell) })
    .toggle("Hide from shop", { defaultValue: it.disabled })
    .toggle("Reset to default price", { defaultValue: false });
  const res = await showForced(admin, form);
  if (!res || res.canceled) return goBack();
  const [b, s, hide, reset] = res.formValues;
  const edits = getPriceEdits();
  if (reset) delete edits.prices[id];
  else {
    const buy = Math.floor(Number(b)), sell = Math.floor(Number(s));
    if (!(buy >= 1)) {
      fail(admin, "Buy price must be 1 or more.");
      return goBack();
    }
    if (!(sell >= 0) || sell >= buy) {
      fail(admin, "Sell price must be lower than the buy price (anti-cheat).");
      return goBack();
    }
    edits.prices[id] = [buy, sell];
  }
  edits.disabled = edits.disabled.filter((x) => x !== id);
  if (hide) edits.disabled.push(id);
  savePriceEdits(edits);
  invalidateShop();
  const now = catalogItem(id);
  ok(admin, `§e${it.name}§r: buy ${fmt(now.buy)}§r, sell ${fmt(now.sell)}${hide ? " §c(hidden)" : ""}`);
  log("ADMIN", admin.name, `edited ${it.name}: buy $${now.buy}, sell $${now.sell}${hide ? ", hidden" : ""}`);
  goBack();
}

async function editMoney(admin, target) {
  if (!guard(admin)) return;
  const res = await showForced(admin, new ModalFormData()
    .title(`${target.name}'s money`)
    .textField(`Current balance: $${getMoney(target)}\nNew balance:`, "amount", { defaultValue: String(getMoney(target)) }));
  if (!res || res.canceled) return openEdit(admin);
  const v = Math.floor(Number(res.formValues[0]));
  if (!(v >= 0)) {
    fail(admin, "Enter a number (0 or more).");
    return openEdit(admin);
  }
  if (!target.isValid) return fail(admin, "That player left.");
  const before = getMoney(target);
  setMoney(target, v);
  ok(admin, `§e${target.name}§r now has ${fmt(v)}`);
  log("ADMIN", admin.name, `set ${target.name}'s money $${before} -> $${v}`);
  openEdit(admin);
}

async function editSettings(admin) {
  if (!guard(admin)) return;
  const s = getSettings();
  const res = await showForced(admin, new ModalFormData()
    .title("Server Settings")
    .textField("Start money for new players", "100", { defaultValue: String(s.startMoney) })
    .slider("Max homes per player", 1, 20, { valueStep: 1, defaultValue: s.maxHomes })
    .slider("Teleport request time (seconds)", 10, 300, { valueStep: 10, defaultValue: s.tpaSeconds })
    .toggle("Allow Auto Sell", { defaultValue: s.autoSell })
    .toggle("Ban bundles (remove them everywhere)", { defaultValue: s.banBundles }));
  if (!res || res.canceled) return openEdit(admin);
  const [start, homes, tpa, auto, bundles] = res.formValues;
  const startMoney = Math.floor(Number(start));
  const next = { ...s, startMoney: startMoney >= 0 ? startMoney : s.startMoney, maxHomes: Number(homes), tpaSeconds: Number(tpa), autoSell: !!auto, banBundles: !!bundles };
  saveSettings(next);
  ok(admin, "Settings saved.");
  log("ADMIN", admin.name, `settings: start $${next.startMoney}, homes ${next.maxHomes}, tpa ${next.tpaSeconds}s, autosell ${next.autoSell ? "on" : "off"}, bundle ban ${next.banBundles ? "on" : "off"}`);
  openEdit(admin);
}
