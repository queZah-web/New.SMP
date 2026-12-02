import { extraHearts } from "./lifesteal.js";
import { system, world } from "@minecraft/server";
import { wcfg } from "./worldrules.js";
import { notify } from "./notify.js";

// ======================================================================
//  JAVA SATURATION — healing + the yellow saturation bar over the food bar
//  (the way of the "Java Saturation" add-on the owner gave us, made to work
//  together with everything else).
//
//  HEALING (every 0.5 s, survival players who are hurt):
//   • food 18+ and saturation left → +½ heart, -1.5 saturation (or what is left)
//   • food 18+ and no saturation   → +½ heart, -1 food
//   • Peaceful: saturation stays at 5
//   Bedrock's own regen is off (gamerule naturalRegeneration) so they never
//   add up. Admin: /opr → Edit → World Rules → Java Health Regen.
//
//  THE BAR: the actionbar carries only a code "!js.NN" (NN = saturation + 10).
//  The resource pack (tools/gen_hud.py) reads it and draws the yellow outlines
//  exactly over the food icons. The normal actionbar is never drawn, so the
//  code is never seen; the add-on's messages are notifications (notify.js).
// ======================================================================
// "!js." + saturation + 10 (always 2 digits: 10..30), and nothing else.
// The normal actionbar is never drawn (resource pack), so the code is never seen;
// messages go to the notification line instead (notify.js).
// + 2 digits: hearts above 20 (lifesteal.js) for the small number next to the health bar
const code = (v, h = 0) => `!js.${Math.max(0, Math.min(20, v)) + 10}${String(Math.max(0, Math.min(99, h))).padStart(2, "0")}`;

const last = new Map(); // playerId -> { v, sent }

/** every message of the add-on that used the actionbar: now a notification
 *  above the hearts / food bar (notify.js) — the actionbar only carries the code */
export function actionBar(player, msg) {
  notify(player, msg);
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
          // food 18+ (9 drumsticks): saturation is used first (also the last bit
          // of it), then food — so the last yellow drumstick heals too
          if (s > 0 && f >= 18) {
            if (!peaceful) sat.setCurrentValue(Math.max(0, s - Math.min(1.5, s)));
            hp.setCurrentValue(Math.min(hp.currentValue + 1, hp.effectiveMax));
          } else if (f >= 18) {
            if (!peaceful) food.setCurrentValue(f - 1);
            hp.setCurrentValue(Math.min(hp.currentValue + 1, hp.effectiveMax));
          }
        }
      }
      // the bar: send only when the value changed (or now and then), and
      // keep a message that is still showing
      const v = Math.max(0, Math.min(20, Math.ceil(sat.currentValue)));
      const h = extraHearts(p);
      const st = last.get(p.id) ?? { msg: "", at: 0, v: -1, h: -1, sent: 0 };
      if (st.v !== v || st.h !== h || now - st.sent > 5000) {
        st.v = v;
        st.h = h;
        st.sent = now;
        last.set(p.id, st);
        p.onScreenDisplay.setActionBar(code(v, h));
      }
    } catch {}
  }
}, 10);

world.afterEvents.playerLeave.subscribe(({ playerId }) => last.delete(playerId));
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  const st = last.get(player.id);
  if (st) st.v = -1; // draw the bar again after respawn / join
});
