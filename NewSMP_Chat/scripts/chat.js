import { system, world } from "@minecraft/server";

// ======================================================================
//  CHAT RANKS — "♛ OWNER name: message" (purple), "ADMIN name: message" (red)
//  The main add-on puts the rank on every player as a tag "smpchat:<text>"
//  (ranks.js), so the rank texts from /opr → Ranks & Owner are used here too.
//  Changing chat needs the "Beta APIs" experiment; without it only this
//  pack stops, the main add-on keeps working.
// ======================================================================
const CHAT = "smpchat:";
function prefixOf(p) {
  try {
    const t = p.getTags().find((x) => x.startsWith(CHAT));
    if (t !== undefined) return decodeURIComponent(t.slice(CHAT.length));
    if (p.hasTag("smp_owner")) return "§5§l♛ §dOWNER ";
    if (p.hasTag("smp_admin")) return "§c§lADMIN ";
  } catch {}
  return "";
}

world.beforeEvents.chatSend.subscribe((ev) => {
  const p = ev.sender;
  const prefix = prefixOf(p);
  const staff = prefix.includes("OWNER") || prefix.includes("ADMIN") || p.hasTag("smp_admin");
  let msg = ev.message;
  if (!staff) msg = msg.replace(/§./g, ""); // only staff can write in colors
  if (!msg.trim()) return;
  const line = `${prefix}§r§f${p.name}§7: §r${msg}`;
  const targets = ev.targets;
  ev.cancel = true;
  system.run(() => {
    if (targets && targets.length) for (const t of targets) try { t.sendMessage(line); } catch {}
    else world.sendMessage(line);
  });
});
