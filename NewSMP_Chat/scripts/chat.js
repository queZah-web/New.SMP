import { system, world } from "@minecraft/server";

// ======================================================================
//  CHAT RANKS
//    ♛ OWNER • ♛ LEGEND [CLAN] Name » message
//  The main add-on puts everything on the player as a tag
//  "smpchat:<{p: badges + clan, n: colour of the name}>" (ranks.js), so the
//  texts from /opr → Ranks & Owner and the server ranks (/ranks) show here.
//  Changing chat needs the "Beta APIs" experiment; without it only this
//  pack stops, the main add-on keeps working.
// ======================================================================
const CHAT = "smpchat:";
function styleOf(p) {
  try {
    const t = p.getTags().find((x) => x.startsWith(CHAT));
    if (t !== undefined) {
      const raw = decodeURIComponent(t.slice(CHAT.length));
      try {
        const d = JSON.parse(raw);
        return { prefix: String(d.p ?? ""), name: String(d.n ?? "§f") };
      } catch {
        return { prefix: raw, name: "§f" }; // older add-on
      }
    }
    if (p.hasTag("smp_owner")) return { prefix: "§5§l♛ §dOWNER§r ", name: "§f" };
    if (p.hasTag("smp_admin")) return { prefix: "§c§lADMIN§r ", name: "§f" };
  } catch {}
  return { prefix: "", name: "§7" };
}

world.beforeEvents.chatSend.subscribe((ev) => {
  const p = ev.sender;
  const st = styleOf(p);
  const staff = p.hasTag("smp_admin") || p.hasTag("smp_owner");
  let msg = ev.message;
  if (!staff) msg = msg.replace(/§./g, ""); // only staff can write in colours
  msg = msg.replace(/[-]/g, ""); // nobody can type the rank crowns
  if (!msg.trim()) return;
  const line = `${st.prefix}${st.name}${p.name} §8» §r§f${msg}`;
  const targets = ev.targets;
  ev.cancel = true;
  system.run(() => {
    if (targets && targets.length) for (const t of targets) try { t.sendMessage(line); } catch {}
    else world.sendMessage(line);
  });
});
