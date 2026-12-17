import { system, world } from "@minecraft/server";
// v1.6: Minecraft 26.70 shows Arabic by itself (joined letters, right-to-left): nothing is shaped any more
const isArabicScript = (t) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(t);
/** text shaped by the old pack (reversed + joined letter forms) back to normal text */
function unshape(t) {
  return [...t].reverse().map((c) => (/[\uFB50-\uFDFF\uFE70-\uFEFF]/.test(c) ? c.normalize("NFKC") : c)).join("");
}

// ======================================================================
//  CHAT RANKS
//    ♛ OWNER • ♛ LEGEND [CLAN] Name » message
//  The main add-on puts everything on the player as a tag
//  "smpchat:<{p: badges + clan, n: colour of the name}>" (ranks.js), so the
//  texts from /opr → Ranks & Owner and the server ranks (/ranks) show here.
//  Muted players (tag smpmute:...) can't send anything.
//  Changing chat needs the "Beta APIs" experiment; without it only this
//  pack stops, the main add-on keeps working.
// ======================================================================
const CHAT = "smpchat:";
function styleOf(p) {
  try {
    const t = p.getTags().find((x) => x.startsWith(CHAT));
    if (t !== undefined) {
      let raw = t.slice(CHAT.length);
      if (!raw.startsWith("{")) raw = decodeURIComponent(raw); // older add-on
      try {
        const d = JSON.parse(raw);
        return { prefix: String(d.p ?? ""), name: String(d.n ?? "§f"), color: String(d.m ?? "") };
      } catch {
        return { prefix: raw, name: "§f" }; // older add-on
      }
    }
    if (p.hasTag("smp_owner")) return { prefix: "§5§l♛ §dOWNER§r ", name: "§f" };
    if (p.hasTag("smp_admin")) return { prefix: "§c§lADMIN§r ", name: "§f" };
  } catch {}
  return { prefix: "", name: "§7" };
}

// muted players (main add-on, /opr → Punishments) carry a tag "smpmute:<end time | -1>"
function muteEnd(p) {
  try {
    const t = p.getTags().find((x) => x.startsWith("smpmute:"));
    if (!t) return 0;
    const until = Number(t.slice(8));
    return until === -1 || until > Date.now() ? until : 0;
  } catch {
    return 0;
  }
}
function left(until) {
  if (until === -1) return "forever";
  const s = Math.max(1, Math.round((until - Date.now()) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.ceil((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

world.beforeEvents.chatSend.subscribe((ev) => {
  const p = ev.sender;
  // muted: nothing goes out, whatever they write (any language, any text)
  const mute = muteEnd(p);
  if (mute) {
    ev.cancel = true;
    system.run(() => {
      try {
        p.sendMessage(`§6§l🔇 You are muted §r§7(${left(mute)} left). Your message was not sent.`);
        p.playSound("note.bass");
      } catch {}
    });
    return;
  }
  const st = styleOf(p);
  const staff = p.hasTag("smp_admin") || p.hasTag("smp_owner");
  let msg = ev.message;
  if (!staff) msg = msg.replace(/§./g, ""); // only staff can write in colours
  // nobody can type the rank crowns (glyph pages E5 / E6). v1.8: the chat emoji
  // (page E9, the emoji button in the chat) are allowed and keep the rank
  msg = msg.replace(/[\uE500-\uE6FF]/g, "");
  // Arabic: the game joins the letters (26.70); the bold white pixel font is in the resource pack (font/glyph_06, FB, FE)
  if (!msg.trim()) {
    ev.cancel = true; // nothing left: never let the plain "<name> ..." line through
    return;
  }
  // the player's chat colour (/settings → Chat Color)
  let body = "§f" + msg;
  if (st.color === "rainbow") {
    const R = ["§c", "§6", "§e", "§a", "§b", "§9", "§d"];
    let i = 0;
    body = [...msg].map((ch) => (ch.trim() ? R[i++ % R.length] + ch : ch)).join("");
  } else if (/^§[0-9a-fg-u]$/.test(st.color ?? "")) body = st.color + msg;
  const line = `${st.prefix}${st.name}${p.name} §8» §r${body}`;
  const targets = ev.targets;
  ev.cancel = true;
  system.run(() => {
    if (targets && targets.length) for (const t of targets) try { t.sendMessage(line); } catch {}
    else world.sendMessage(line);
  });
});

// Signs and item names shaped by the OLD version (they start with the hidden mark "؀") are
// turned back to normal text once, so the game can show them right. Light: every 10 ticks,
// only the sign you look at and the item in your hand.
const DONE = "\u0600";
system.runInterval(() => {
  for (const p of world.getAllPlayers()) {
    try {
      const block = p.getBlockFromViewDirection({ maxDistance: 6, includeLiquidBlocks: false, includePassableBlocks: true })?.block;
      if (block?.typeId?.includes("sign")) {
        const sign = block.getComponent("minecraft:sign");
        for (const side of ["Front", "Back"]) {
          const t = sign?.getText(side);
          if (t && t.charAt(0) === DONE) sign.setText(unshape(t.slice(1)), side);
        }
      }
    } catch {}
    try {
      // the slot itself is changed (no copy of the item: a shulker keeps its contents)
      const slot = p.getComponent("minecraft:inventory")?.container?.getSlot(p.selectedSlotIndex);
      const name = slot?.hasItem() ? slot.nameTag : undefined;
      if (name && name.charAt(0) === DONE) slot.nameTag = unshape(name.slice(1));
    } catch {}
  }
}, 10);
