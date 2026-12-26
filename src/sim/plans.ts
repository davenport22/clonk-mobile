import { CHUNK_KIND } from '../data/materials';
import { MODE } from '../data/config';
import * as Fx from '../fx/fx';
import { EK, EV, pushEvent, type World } from './world';

/**
 * Plans: what a settlement knows how to build.
 *
 * It starts with the simple things. Every other building has a small deed that
 * opens it, or its plan can be bought with coins, so nothing is ever out of
 * reach. Rounds against the clock have everything open.
 */
export interface Plan {
  kind: number;
  /** Goods of this kind brought home count, or, with `built`, buildings put up. */
  goods?: number;
  built?: number;
  need: number;
  say: string;
}

/** Not to be reordered: progress is stored by place in this list. */
export const PLANS: Plan[] = [
  { kind: EK.LORRY, goods: CHUNK_KIND.WOOD, need: 8, say: 'Bring home 8 wood' },
  { kind: EK.TURBINE, built: EK.FOUNDRY, need: 1, say: 'Build a foundry' },
  { kind: EK.LAB, goods: CHUNK_KIND.GOLD, need: 1, say: 'Bring home your first gold' },
  { kind: EK.ELEVATOR, goods: CHUNK_KIND.ORE, need: 3, say: 'Bring home 3 ore' },
  { kind: EK.PUMP, built: EK.TURBINE, need: 1, say: 'Build a wind turbine' },
  { kind: EK.MAST, built: EK.TURBINE, need: 1, say: 'Build a wind turbine' },
  { kind: EK.BATTERY, goods: CHUNK_KIND.BRIM, need: 3, say: 'Bring home 3 brimstone' },
  { kind: EK.CATAPULT, built: EK.LAB, need: 1, say: 'Build a powder house' },
  { kind: EK.BALLOON, goods: CHUNK_KIND.GOLD, need: 6, say: 'Bring home 6 gold' },
  { kind: EK.ENGINE, goods: CHUNK_KIND.COAL, need: 6, say: 'Bring home 6 coal' },
];
/** Places kept per team, with room for more plans. */
export const PLAN_SLOTS = 16;
export const PLAN_COINS = 25;

/** The place of a building's plan, or -1 when it never needed one. */
export function planOf(kind: number): number {
  for (let k = 0; k < PLANS.length; k++) if (PLANS[k].kind === kind) return k;
  return -1;
}

export function planDone(w: World, team: number, k: number): number {
  return Math.min(PLANS[k].need, w.plans[team * PLAN_SLOTS + k]);
}

export function knowsPlan(w: World, team: number, kind: number): boolean {
  if (w.mode !== MODE.SETTLE) return true;
  const k = planOf(kind);
  return k < 0 || planDone(w, team, k) >= PLANS[k].need;
}

function advance(w: World, team: number, k: number, n: number): void {
  const at = team * PLAN_SLOTS + k;
  if (w.mode !== MODE.SETTLE || w.plans[at] >= PLANS[k].need) return;
  w.plans[at] = Math.min(PLANS[k].need, w.plans[at] + n);
  if (w.plans[at] < PLANS[k].need) return;
  const f = w.teamFlag[team];
  if (f >= 0) pushEvent(w, EV.PLAN, Fx.floor(w.ents.x[f]), Fx.floor(w.ents.y[f]), PLANS[k].kind, team);
}

export function noteGoods(w: World, team: number, goods: number, n: number): void {
  if (n > 0) for (let k = 0; k < PLANS.length; k++) if (PLANS[k].goods === goods) advance(w, team, k, n);
}

export function noteBuilt(w: World, team: number, kind: number): void {
  for (let k = 0; k < PLANS.length; k++) if (PLANS[k].built === kind) advance(w, team, k, 1);
}

export function buyPlan(w: World, team: number, kind: number): boolean {
  const k = planOf(kind);
  if (k < 0 || knowsPlan(w, team, kind) || w.coins[team] < PLAN_COINS) return false;
  w.coins[team] -= PLAN_COINS;
  advance(w, team, k, PLANS[k].need);
  return true;
}

/** Opened without a deed: what a scenario is about, or whatever stands already. */
export function openPlan(w: World, team: number, kind: number): void {
  const k = planOf(kind);
  if (k >= 0) w.plans[team * PLAN_SLOTS + k] = PLANS[k].need;
}
