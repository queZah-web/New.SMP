import { system, world } from "@minecraft/server";
import { wcfg } from "./worldrules.js";

// ======================================================================
//  JAVA SATURATION — healing + the yellow saturation bar over the food bar
//  (the way of the "Java Saturation" add-on the owner gave us, made to work
//  together with everything else).
//
//  HEALING (every 0.5 s, survival players who are hurt):
//   • saturation 3 or more and food 18+ → +½ heart, -1.5 saturation
//   • else food above 18 (19-20)        → +½ heart, -1 food
//   • Peaceful: saturation stays at 5
//   Bedrock's own regen is off (gamerule naturalRegeneration) so they never
//   add up. Admin: /opr → Edit → World Rules → Java Health Regen.
//
//  THE BAR: the HUD can only read text the script sends, so every actionbar
//  message starts with a code "!js.NN" (NN = saturation + 10). The resource
//  pack (tools/gen_hud.py) reads it, draws the yellow outlines exactly over the
//  food icons, and shows the rest of the text as a normal actionbar message.
//  So messages (teleport countdowns, auto sell, kills...) are NOT cut: every
//  actionbar of the add-on goes through actionBar() below.
// ======================================================================
// "!js." + saturation + 10 (always 2 digits: 10..30), then the message.
// The resource pack hides the normal actionbar for these and draws the
// message itself (same place and look), so the code is never seen.
const code = (v) => `!js.${Math.max(0, Math.min(20, v)) + 10}`;
const SHOW_MS = 2500; // a message is put back with the code for this long

const last = new Map(); // playerId -> { msg, at, v, sent }

/** every actionbar message of the add-on: shows the message and keeps the saturation bar */
export function actionBar(player, msg) {
  try {
    const s = last.get(player.id) ?? { sent: 0 };
    s.v = Math.max(0, Math.min(20, satValue(player)));
    s.msg = String(msg ?? "");
    s.at = Date.now();
    s.sent = Date.now();
    last.set(player.id, s);
    player.onScreenDisplay.setActionBar(code(s.v) + s.msg);
  } catch {}
}

function satValue(p) {
  try {
    return Math.ceil(p.getComponent("minecraft:player.saturation")?.currentValue ?? 0);
  } catch {
    return 0;
  }
}

let applied;
function setRule(on) {
  if (applied === on) return;
  try {
    world.gameRules.naturalRegeneration = !on;
    applied = on;
  } catch {}
}

const SURVIVAL = new Set(["Survival", "survival", "Adventure", "adventure"]);
system.runInterval(() => {
  const on = !!wcfg().javaRegen;
  setRule(on);
  let peaceful = false;
  try {
    peaceful = String(world.getDifficulty()) === "Peaceful";
  } catch {}
  const now = Date.now();
  for (const p of world.getAllPlayers()) {
    try {
      const sat = p.getComponent("minecraft:player.saturation");
      if (!sat) continue;
      let gm = "Survival";
      try {
        gm = String(p.getGameMode());
      } catch {}
      if (on && SURVIVAL.has(gm)) {
        const hp = p.getComponent("minecraft:health");
        const food = p.getComponent("minecraft:player.hunger");
        if (peaceful) sat.setCurrentValue(5);
        if (hp && food && hp.currentValue > 0 && hp.currentValue < hp.effectiveMax) {
          const s = sat.currentValue, f = food.currentValue;
          if (s >= 3 && f >= 18) {
            if (!peaceful) sat.setCurrentValue(s - 1.5);
            hp.setCurrentValue(Math.min(hp.currentValue + 1, hp.effectiveMax));
          } else if (f > 18) {
            if (!peaceful) food.setCurrentValue(f - 1);
            hp.setCurrentValue(Math.min(hp.currentValue + 1, hp.effectiveMax));
          }
        }
      }
      // the bar: send only when the value changed (or now and then), and
      // keep a message that is still showing
      const v = Math.max(0, Math.min(20, Math.ceil(sat.currentValue)));
      const st = last.get(p.id) ?? { msg: "", at: 0, v: -1, sent: 0 };
      if (st.v !== v || now - st.sent > 5000) {
        st.v = v;
        st.sent = now;
        last.set(p.id, st);
        const keep = st.msg && now - st.at < SHOW_MS ? st.msg : "";
        p.onScreenDisplay.setActionBar(code(v) + keep);
      }
    } catch {}
  }
}, 10);

world.afterEvents.playerLeave.subscribe(({ playerId }) => last.delete(playerId));
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  const st = last.get(player.id);
  if (st) st.v = -1; // draw the bar again after respawn / join
});
