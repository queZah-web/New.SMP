import { world } from "@minecraft/server";

// Server settings that admins can change in /opr → Edit. Saved in the world.
const KEY = "smp:settings";
export const DEFAULTS = { startMoney: 100, maxHomes: 5, autoSell: true, tpaSeconds: 60, banBundles: true,
  borderOn: false, borderRadius: 10000, borderX: 0, borderZ: 0,
  genStackMax: 64, spRate: 150, spAnimalPct: 50, spFarmRate: 120, spHours: 12, spAnyoneBreak: false,
  ahBots: true, ahBotListings: 160, ahBotBudget: 60000, ahMaxListings: 10, ahHours: 48, ahTax: 0,
  hopperSpeed: 10, villagerRestockMin: 10 };

let cache;
export function getSettings() {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...JSON.parse(world.getDynamicProperty(KEY) ?? "{}") };
  } catch {
    cache = { ...DEFAULTS };
  }
  // one-time move from the old 20 minute default to 10 minutes
  if (!cache.restockV10) {
    if (cache.villagerRestockMin === 20) cache.villagerRestockMin = 10;
    cache.restockV10 = true;
    try {
      world.setDynamicProperty(KEY, JSON.stringify(cache));
      const t = world.getDynamicProperty("smp:restock");
      if (typeof t === "number" && t > Date.now() + cache.villagerRestockMin * 60000)
        world.setDynamicProperty("smp:restock", Date.now() + cache.villagerRestockMin * 60000);
    } catch {}
  }
  return cache;
}
export const setting = (k) => getSettings()[k];
export function saveSettings(s) {
  cache = { ...DEFAULTS, ...s };
  world.setDynamicProperty(KEY, JSON.stringify(cache));
}

// ---- price overrides / disabled items edited in game (on top of prices.js)
export function getPriceEdits() {
  try {
    const d = JSON.parse(world.getDynamicProperty("smp:priceedits") ?? "{}");
    return { prices: d.prices ?? {}, disabled: d.disabled ?? [], limits: d.limits ?? {}, order: d.order ?? {}, cats: d.cats ?? {} };
  } catch {
    return { prices: {}, disabled: [], limits: {}, order: {}, cats: {} };
  }
}
export function savePriceEdits(e) {
  world.setDynamicProperty("smp:priceedits", JSON.stringify(e));
}
