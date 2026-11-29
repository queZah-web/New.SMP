import { world } from "@minecraft/server";
import { ICON, fmt } from "./utils.js";

import { setting } from "./settings.js";
export const startMoney = () => setting("startMoney");
const OBJECTIVE = "money";
const MAX = 2000000000;

function objective() {
  return world.scoreboard.getObjective(OBJECTIVE) ?? world.scoreboard.addObjective(OBJECTIVE, "§6Money");
}

export function getMoney(player) {
  try {
    return objective().getScore(player) ?? 0;
  } catch {
    return 0;
  }
}

export function setMoney(player, value) {
  objective().setScore(player, Math.max(0, Math.min(MAX, Math.floor(value))));
  rememberName(player);
}

export function addMoney(player, value) {
  setMoney(player, getMoney(player) + value);
}

export function takeMoney(player, value) {
  const bal = getMoney(player);
  if (bal < value) return false;
  setMoney(player, bal - value);
  return true;
}

// Scoreboard shows offline players with a placeholder name, so we cache real names.
export function rememberName(player) {
  const id = player.scoreboardIdentity?.id;
  if (id !== undefined) world.setDynamicProperty(`smp:name:${id}`, player.name);
}

export function topBalances(limit = 10) {
  return objective()
    .getScores()
    .map((s) => ({
      name: world.getDynamicProperty(`smp:name:${s.participant.id}`) ?? s.participant.displayName,
      money: s.score,
    }))
    .sort((a, b) => b.money - a.money)
    .slice(0, limit);
}

export function balanceItem(player) {
  return {
    icon: ICON.money,
    name: "§6Your Balance",
    lore: [fmt(getMoney(player))],
  };
}
