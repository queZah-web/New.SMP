import { system, world } from "@minecraft/server";

// ======================================================================
//  v3.42: LIFESTEAL REMOVED — everybody is back to the normal 10 hearts.
//  On every join a player who still has lifesteal hearts saved gets the
//  normal max health again (entity event smp:hp_10 in entities/player.json:
//  it removes every old max-health group), and the old saved values go.
//  Old Heart items (smp:heart) are taken out of inventories.
//  The health bars over players (hpbar.js) and the hearts bar stay.
// ======================================================================
const OLD = ["smp:hearts", "smp:heart_eat", "smp:heart_loss", "smp:df_hearts", "smp:df_nohl"];

function reset(p) {
  let had = false;
  for (const k of OLD) {
    try {
      if (p.getDynamicProperty(k) !== undefined) {
        had = true;
        p.setDynamicProperty(k, undefined);
      }
    } catch {}
  }
  if (had || !p.getDynamicProperty("smp:ls_gone")) {
    let hp;
    try {
      hp = p.getComponent("minecraft:health")?.currentValue;
    } catch {}
    try {
      p.triggerEvent("smp:hp_10");
    } catch {}
    // the event fills the health up: keep what they had (at most 20)
    if (hp !== undefined && hp > 0) {
      system.run(() => {
        try {
          const h = p.getComponent("minecraft:health");
          if (h) h.setCurrentValue(Math.min(h.effectiveMax, hp));
        } catch {}
      });
    }
    p.setDynamicProperty("smp:ls_gone", true);
  }
  // old Heart items
  try {
    const inv = p.getComponent("minecraft:inventory")?.container;
    for (let i = 0; inv && i < inv.size; i++) if (inv.getItem(i)?.typeId === "smp:heart") inv.setItem(i, undefined);
  } catch {}
}
world.afterEvents.playerSpawn.subscribe(({ player }) => {
  system.runTimeout(() => {
    if (player.isValid) reset(player);
  }, 3);
});
// the world's old lifesteal data
system.runTimeout(() => {
  for (const k of ["smp:revive_beacons", "smp:elim", "smp:heartlog"]) {
    try {
      world.setDynamicProperty(k, undefined);
    } catch {}
  }
}, 60);
