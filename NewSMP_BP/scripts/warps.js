import { world } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { ChestForm, showForced, centerSlots } from "./chestui.js";
import { getIcon, UNKNOWN_ICON } from "./icons.js";
import { ICON, fail, ok } from "./utils.js";
import { isStaff } from "./ranks.js";
import { blockedByCombat } from "./combat.js";
import { rememberBack } from "./extras.js";
import { afterCountdown } from "./tpwait.js";
import { notify } from "./notify.js";
import { log } from "./logs.js";

// ======================================================================
//  WARPS — /warp (menu) or /warp <name> (straight there)
//   Admins make the warp points: /opr → Warps (or the ⚙ button in /warp):
//   "Add a warp here" (name, description, icon = the item in your hand),
//   then for each warp: go there, move it here, rename, icon, hide / show,
//   move left / right in the menu, delete.
//   Like every teleport: a countdown (don't move), not in combat / events.
// ======================================================================
const KEY = "smp:warps";
const DIM = { "minecraft:overworld": "Overworld", "minecraft:nether": "Nether", "minecraft:the_end": "The End" };
const icon = (id) => getIcon(id) ?? UNKNOWN_ICON;
export function getWarps() {
  try {
    return JSON.parse(world.getDynamicProperty(KEY) ?? "[]");
  } catch {
    return [];
  }
}
const saveWarps = (w) => world.setDynamicProperty(KEY, JSON.stringify(w));
const find = (name) => getWarps().find((w) => w.name.toLowerCase() === String(name).trim().toLowerCase());
const where = (w) => `§7${DIM[w.dim] ?? w.dim} §f${Math.floor(w.x)} ${Math.floor(w.y)} ${Math.floor(w.z)}`;
const cleanName = (s) => String(s ?? "").replace(/§./g, "").replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 20);

export function goWarp(player, name) {
  const w = find(name);
  if (!w || (!w.on && !isStaff(player))) {
    const list = getWarps().filter((x) => x.on).map((x) => x.name);
    return fail(player, `No warp "${name}". ${list.length ? "Warps: §e" + list.join("§7, §e") : "There are no warps yet."}`);
  }
  if (blockedByCombat(player)) return;
  afterCountdown(player, `§b§lWarp §e${w.name}`, () => {
    const now = find(w.name);
    if (!now || blockedByCombat(player)) return;
    try {
      rememberBack(player, "teleport");
      player.teleport({ x: now.x, y: now.y, z: now.z }, { dimension: world.getDimension(now.dim), rotation: { x: 0, y: now.ry ?? 0 } });
      player.playSound("mob.endermen.portal");
      notify(player, `§bWarp: ${now.name}`);
    } catch {
      fail(player, "Teleport failed.");
    }
  });
}

/** /setwarp <name> — staff: a warp where you stand */
export function setWarpCmd(p, name) {
  if (!isStaff(p)) return fail(p, "Only staff can add warps.");
  const n = cleanName(name);
  if (!n) return fail(p, "Write: /setwarp <name>");
  if (find(n)) return fail(p, `There is already a warp "${n}" (/deletewarp ${n} first).`);
  if (getWarps().length >= 28) return fail(p, "28 warps is the most.");
  const l = p.location;
  const held = p.getComponent("minecraft:inventory")?.container?.getItem(p.selectedSlotIndex);
  const w = { name: n, desc: "", icon: held?.typeId ?? "minecraft:ender_pearl", dim: p.dimension.id, x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5, ry: Math.round(p.getRotation().y / 45) * 45, on: true };
  saveWarps([...getWarps(), w]);
  ok(p, `Warp §e${n}§a added! §7Players: /warp ${n}`);
  log("ADMIN", p.name, `added the warp ${n} at ${w.x} ${w.y} ${w.z}`);
}
/** /deletewarp <name> — staff */
export function delWarpCmd(p, name) {
  if (!isStaff(p)) return fail(p, "Only staff can delete warps.");
  const w = find(name ?? "");
  if (!w) return fail(p, `No warp "${name}".`);
  saveWarps(getWarps().filter((x) => x !== w && x.name !== w.name));
  ok(p, `Warp §e${w.name}§a deleted.`);
  log("ADMIN", p.name, `deleted the warp ${w.name}`);
}

/** /warp: every warp as a button */
export function openWarps(player, goBack) {
  const staff = isStaff(player);
  const list = getWarps().filter((w) => w.on || staff);
  const f = new ChestForm("§8§l✦ Warps");
  f.set(4, { icon: icon("minecraft:compass"), name: "§b§l✦ Warps", lore: ["§7Places of the server.", "§7Click one to go there.", "", "§7Or: §e/warp <name>"] });
  const slots = centerSlots(Math.min(28, list.length));
  list.slice(0, 28).forEach((w, i) => f.set(slots[i], {
    icon: icon(w.icon ?? "minecraft:ender_pearl"),
    name: `§b§l${w.name}${w.on ? "" : " §c(hidden)"}`,
    lore: [...(w.desc ? String(w.desc).match(/.{1,28}(\s|$)/g).map((l) => "§7" + l.trim()) : []), where(w), "", `§e/warp ${w.name}`, "§eClick to go"],
    onClick: (p) => goWarp(p, w.name),
  }));
  if (!list.length) f.set(22, { icon: icon("minecraft:paper"), name: "§7No warps yet", lore: staff ? ["§7Add one with the ⚙ button"] : ["§7The admins will add some soon"] });
  if (staff) f.set(51, { icon: icon("minecraft:comparator"), name: "§c§l⚙ Manage Warps", lore: ["§7Only admins see this", "", "§eClick to open"], onClick: (p) => openWarpAdmin(p, (q) => openWarps(q, goBack)) });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(49, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(player);
}

// ---------------------------------------------------------------- admin
export function openWarpAdmin(admin, goBack) {
  if (!isStaff(admin)) return;
  const re = (p) => openWarpAdmin(p, goBack);
  const list = getWarps();
  const f = new ChestForm("§4§l✦ Warps");
  f.set(4, { icon: icon("minecraft:compass"), name: "§b§lWarps", lore: [`§7Warps: §f${list.length}`, "§7Players: §e/warp§7 or §e/warp <name>"] });
  const slots = centerSlots(Math.min(28, list.length));
  list.slice(0, 28).forEach((w, i) => f.set(slots[i], {
    icon: icon(w.icon ?? "minecraft:ender_pearl"),
    name: `§b§l${w.name} ${w.on ? "§a●" : "§c● hidden"}`,
    lore: [where(w), "", "§eClick to edit"],
    onClick: (p) => editWarp(p, w.name, re),
  }));
  f.set(49, {
    icon: "textures/smp/pane_lime",
    name: "§a§l+ Add a Warp Here",
    lore: ["§7Where you stand and the", "§7way you look. The item in", "§7your hand becomes its icon.", "", "§eClick to add"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title("New Warp")
        .textField("Name (players write /warp <name>)", "shop")
        .textField("Description (optional)", "The best place..."));
      if (!res || res.canceled) return re(p);
      const name = cleanName(res.formValues[0]);
      if (!name) return fail(p, "Write a name."), re(p);
      if (find(name)) return fail(p, `There is already a warp "${name}".`), re(p);
      if (getWarps().length >= 28) return fail(p, "28 warps is the most."), re(p);
      const l = p.location;
      const held = p.getComponent("minecraft:inventory")?.container?.getItem(p.selectedSlotIndex);
      const w = { name, desc: String(res.formValues[1] ?? "").slice(0, 80), icon: held?.typeId ?? "minecraft:ender_pearl", dim: p.dimension.id, x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5, ry: Math.round(p.getRotation().y / 45) * 45, on: true };
      saveWarps([...getWarps(), w]);
      ok(p, `Warp §e${name}§a added! §7Players: /warp ${name}`);
      log("ADMIN", p.name, `added the warp ${name} at ${w.x} ${w.y} ${w.z}`);
      re(p);
    },
  });
  if (goBack) f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
function editWarp(admin, name, goBack) {
  if (!isStaff(admin)) return;
  const w = find(name);
  if (!w) return goBack(admin);
  const re = (p, n = w.name) => editWarp(p, n, goBack);
  const change = (fn) => {
    const all = getWarps();
    const i = all.findIndex((x) => x.name === w.name);
    if (i >= 0) {
      fn(all, i);
      saveWarps(all);
    }
  };
  const f = new ChestForm(`§4§lWarp: ${w.name}`);
  f.set(4, { icon: icon(w.icon), name: `§b§l${w.name}`, lore: [w.desc ? "§7" + w.desc : "§8no description", where(w), w.on ? "§aShown to players" : "§cHidden"] });
  f.set(19, { icon: icon("minecraft:ender_pearl"), name: "§d§lGo There", lore: ["§eClick to go"], onClick: (p) => goWarp(p, w.name) });
  f.set(20, {
    icon: icon("minecraft:compass"),
    name: "§a§lMove It Here",
    lore: ["§7To where you stand now", "", "§eClick to move"],
    onClick: (p) => {
      const l = p.location;
      change((all, i) => Object.assign(all[i], { dim: p.dimension.id, x: Math.floor(l.x) + 0.5, y: Math.floor(l.y), z: Math.floor(l.z) + 0.5, ry: Math.round(p.getRotation().y / 45) * 45 }));
      ok(p, "Warp moved here.");
      re(p);
    },
  });
  f.set(21, {
    icon: icon("minecraft:name_tag"),
    name: "§e§lName & Description",
    lore: ["§eClick to change"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title(`Warp ${w.name}`)
        .textField("Name", w.name, { defaultValue: w.name })
        .textField("Description", "", { defaultValue: w.desc ?? "" }));
      if (!res || res.canceled) return re(p);
      const n = cleanName(res.formValues[0]);
      if (!n) return fail(p, "Write a name."), re(p);
      if (n.toLowerCase() !== w.name.toLowerCase() && find(n)) return fail(p, `There is already a warp "${n}".`), re(p);
      change((all, i) => Object.assign(all[i], { name: n, desc: String(res.formValues[1] ?? "").slice(0, 80) }));
      re(p, n);
    },
  });
  f.set(22, {
    icon: icon(w.icon),
    name: "§6§lIcon = Item in Hand",
    lore: ["§7Hold an item, then click", "", "§eClick to change"],
    onClick: (p) => {
      const held = p.getComponent("minecraft:inventory")?.container?.getItem(p.selectedSlotIndex);
      if (!held) return fail(p, "Hold the item first."), re(p);
      change((all, i) => (all[i].icon = held.typeId));
      re(p);
    },
  });
  f.set(23, {
    icon: w.on ? "textures/smp/pane_lime" : "textures/smp/pane_red",
    name: w.on ? "§a§lShown" : "§c§lHidden",
    lore: ["§7Hidden warps: only admins", "§7see / use them", "", "§eClick to switch"],
    onClick: (p) => (change((all, i) => (all[i].on = !all[i].on)), re(p)),
  });
  f.set(24, {
    icon: icon("minecraft:arrow"),
    name: "§f§l◀ Move Left",
    lore: ["§7Earlier in the menu"],
    onClick: (p) => (change((all, i) => i > 0 && ([all[i - 1], all[i]] = [all[i], all[i - 1]])), re(p)),
  });
  f.set(25, {
    icon: icon("minecraft:arrow"),
    name: "§f§lMove Right ▶",
    lore: ["§7Later in the menu"],
    onClick: (p) => (change((all, i) => i < all.length - 1 && ([all[i + 1], all[i]] = [all[i], all[i + 1]])), re(p)),
  });
  f.set(40, {
    icon: icon("minecraft:barrier"),
    name: "§c§lDelete",
    lore: ["§cClick to delete for good"],
    onClick: async (p) => {
      const res = await showForced(p, new ModalFormData().title(`Delete ${w.name}?`).toggle("Yes, delete this warp", { defaultValue: false }));
      if (res && !res.canceled && res.formValues[0]) {
        saveWarps(getWarps().filter((x) => x.name !== w.name));
        log("ADMIN", p.name, `deleted the warp ${w.name}`);
        ok(p, `Warp ${w.name} deleted.`);
        return goBack(p);
      }
      re(p);
    },
  });
  f.set(45, { icon: ICON.back, name: "§eBack", onClick: goBack });
  f.set(53, { icon: ICON.close, name: "§cClose", close: true });
  f.fillGlass();
  f.show(admin);
}
