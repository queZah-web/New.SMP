import { system, world } from "@minecraft/server";
import { wcfg } from "./worldrules.js";

// ======================================================================
//  JAVA HEALTH REGEN — healing works exactly like Minecraft Java (1.9+):
//   • food bar FULL (20) and saturation left → 1 heart-half every 0.5 s
//     (fast healing), uses 1.5 saturation each time
//     (less saturation than 1.5 left → heals that part, uses the rest)
//   • food 18 or more (9 drumsticks) → 1 heart-half every 4 s,
//     uses 1.5 points (exhaustion 6): saturation first, then food
//   • food under 18 → no healing
//  Bedrock's own regen is switched off (gamerule naturalRegeneration) so
//  the two never add up. Admin: /opr → Edit → World Rules → Java Health Regen.
//  Turning it off gives Bedrock's normal regen back.
//  Cheap: one check per player every 2 ticks.
// ======================================================================
const STEP = 2; // ticks between checks
const timers = new Map(); // playerId -> ticks (Java's foodTickTimer)
const debts = new Map(); // playerId -> part of a food point already used
let applied; // last state written to the gamerule

function setRule(on) {
  if (applied === on) return;
  try {
    world.gameRules.naturalRegeneration = !on;
    applied = on;
  } catch {}
}

system.runInterval(() => {
  const on = !!wcfg().javaRegen;
  setRule(on);
  if (!on) return;
  for (const p of world.getAllPlayers()) {
    try {
      const hp = p.getComponent("minecraft:health");
      const food = p.getComponent("minecraft:player.hunger");
      const sat = p.getComponent("minecraft:player.saturation");
      if (!hp || !food || !sat) continue;
      const h = hp.currentValue, max = hp.effectiveMax;
      const f = food.currentValue, s = sat.currentValue;
      if (h <= 0 || h >= max) {
        timers.set(p.id, 0);
        continue;
      }
      let t = (timers.get(p.id) ?? 0) + STEP;
      if (f >= 20 && s > 0) {
        // fast healing with saturation
        if (t >= 10) {
          const use = Math.min(s, 6); // exhaustion it costs (6 = 1.5 saturation)
          hp.setCurrentValue(Math.min(max, h + use / 6));
          sat.setCurrentValue(Math.max(0, s - use / 4));
          t = 0;
        }
      } else if (f >= 18) {
        if (t >= 80) {
          hp.setCurrentValue(Math.min(max, h + 1));
          // Java: exhaustion 6 = 1.5 points, first from saturation, then from food
          // (half points are kept until they make a whole food point)
          let debt = (debts.get(p.id) ?? 0) + 1.5;
          const fromSat = Math.min(s, debt);
          if (fromSat > 0) sat.setCurrentValue(s - fromSat);
          debt -= fromSat;
          const whole = Math.floor(debt);
          if (whole > 0) food.setCurrentValue(Math.max(0, f - whole));
          debts.set(p.id, debt - whole);
          t = 0;
        }
      } else t = 0;
      timers.set(p.id, t);
    } catch {}
  }
}, STEP);

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  timers.delete(playerId);
  debts.delete(playerId);
});
