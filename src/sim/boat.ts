/**
 * The boat.
 *
 * It lies on the water and takes whoever stands in it wherever they lean. The
 * boat follows its helm, not the other way round: movement prediction may move
 * a worker and nothing else, so the worker sails and the hull keeps up with
 * the same rule a moment later.
 *
 * Its y is the topmost row of water under it.
 */
import * as Fx from '../fx/fx';
import { CLONK_H } from '../data/config';
import { CHUNK_KIND, LIQUID, MAT, SOLID } from '../data/materials';
import { canAfford, payCost } from './build';
import type { Cost } from './costs';
import { at } from './grid';
import { stepLooseBody } from './physics';
import { EK, EV, despawn, pushEvent, spawn, type World } from './world';

const HH = CLONK_H >> 1;
export const BOAT_COST: Cost[] = [{ kind: CHUNK_KIND.WOOD, n: 3 }];
export const BOAT_HW = 10;
/** Where the middle of somebody standing in it is, above the water line. */
const DECK = HH + 2;
export const BOAT_SPEED = Fx.ratio(17, 10);
const HAUL = Fx.ratio(6, 100);
/** How far ahead of the builder there may be water to launch into. */
const LAUNCH = 28;

/** The topmost row of water in a column near a height, or -1. */
function waterline(w: World, x: number, y: number): number {
  if (LIQUID[at(w, x, y)] === 1) {
    for (let k = 0; k < 40; k++) if (LIQUID[at(w, x, y - k - 1)] !== 1) return y - k;
    return -1;
  }
  for (let k = 1; k < 24; k++) {
    const m = at(w, x, y + k);
    if (LIQUID[m] === 1) return y + k;
    if (SOLID[m] === 1) return -1;
  }
  return -1;
}

/** Whether there is water ahead for the bow, and nothing in its way. */
function clearAhead(w: World, boat: number, dir: number): boolean {
  const x = Fx.floor(w.ents.x[boat]) + dir * (BOAT_HW + 2);
  const y = Fx.floor(w.ents.y[boat]);
  for (let k = -2; k <= 2; k++) if (SOLID[at(w, x, y + k)] === 1) return false;
  return LIQUID[at(w, x, y + 1)] === 1 || LIQUID[at(w, x, y + 3)] === 1;
}

/**
 * The boat a worker stands in, or is climbing into out of the water, or -1.
 * Down gets out over the side.
 */
export function boatUnder(w: World, id: number, sx: number, sy: number, wet: boolean, human: boolean): number {
  const e = w.ents;
  if (sy > 0) return -1;
  const climbs = wet && human && (sx !== 0 || sy < 0);
  if (!climbs && (wet || e.vy[id] < 0)) return -1;
  const px = Fx.floor(e.x[id]);
  const py = Fx.floor(e.y[id]);
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.BOAT) continue;
    const dx = px - Fx.floor(e.x[i]);
    const up = Fx.floor(e.y[i]) - py;
    // Swimming at it is enough to climb in, swimming away from it is not.
    if (climbs && sy === 0 && dx * sx > 0) continue;
    if (climbs ? dx >= -12 && dx <= 12 && up >= -HH - 4 && up <= DECK : dx >= -8 && dx <= 8 && up >= DECK - 3 && up <= DECK + 4) return i;
  }
  return -1;
}

/** Sideways speed of somebody aboard: sailing, or a step along the deck where the boat can go no further. */
export function sail(w: World, id: number, boat: number, sx: number, human: boolean, walk: number): number {
  const v = w.ents.vx[id];
  const dir = sx !== 0 ? sx : v > 0 ? 1 : -1;
  const clear = clearAhead(w, boat, dir);
  if (!human || !clear) return sx * walk;
  if (sx === 0) return Fx.abs(v) <= HAUL ? 0 : v - (v > 0 ? HAUL : -HAUL);
  return Fx.clamp(v + sx * HAUL, -BOAT_SPEED, BOAT_SPEED);
}

/** The height at which somebody stands in it. */
export function deckOf(w: World, boat: number): number {
  return w.ents.y[boat] - Fx.of(DECK);
}

export function stepBoat(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  const s = waterline(w, x, y);
  if (s >= 0 && at(w, x, s) === MAT.LAVA && s - y <= 1) {
    pushEvent(w, EV.WRECK, x, y, EK.BOAT, e.team[id]);
    despawn(w, id);
    return;
  }
  if (s < 0 || s - y > 1) {
    // Off the water it is only a heavy thing that falls.
    stepLooseBody(w, id, BOAT_HW - 2, 2, 0);
    return;
  }
  e.vy[id] = 0;
  e.y[id] = Fx.of(y > s ? y - 1 : s);
  // Whoever stands in it by hand is at the helm, the first of them if several.
  e.vx[id] = 0;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK) continue;
    const p = e.player[i];
    if (p < 0 || w.playerEnt[p] !== i || w.isBot[p] === 1 || boatUnder(w, i, 0, 0, false, true) !== id) continue;
    const v = e.vx[i];
    if (v !== 0 && clearAhead(w, id, v > 0 ? 1 : -1)) {
      e.vx[id] = v;
      e.x[id] += v;
      e.facing[id] = v > 0 ? 1 : -1;
    }
    return;
  }
}

/** Puts a new boat on the water ahead of a worker. */
export function placeBoat(w: World, clonk: number): boolean {
  const e = w.ents;
  const team = e.team[clonk];
  const cx = Fx.floor(e.x[clonk]);
  const cy = Fx.floor(e.y[clonk]);
  if (!canAfford(w, team, BOAT_COST)) {
    pushEvent(w, EV.DENY, cx, cy, 0, 0);
    return false;
  }
  for (let k = 0; k <= LAUNCH; k++) {
    const x = cx + e.facing[clonk] * k;
    const s = waterline(w, x, cy);
    if (s < 0) continue;
    let ok = true;
    for (let dx = -BOAT_HW; dx <= BOAT_HW && ok; dx += 2) {
      ok = at(w, x + dx, s) === MAT.WATER && at(w, x + dx, s + 2) === MAT.WATER && SOLID[at(w, x + dx, s - 2)] === 0;
    }
    if (!ok) continue;
    const id = spawn(w, EK.BOAT);
    if (id < 0) return false;
    payCost(w, team, BOAT_COST);
    e.team[id] = team;
    e.x[id] = Fx.of(x);
    e.y[id] = Fx.of(s);
    e.facing[id] = e.facing[clonk];
    pushEvent(w, EV.BUILD, x, s, EK.BOAT, team);
    return true;
  }
  pushEvent(w, EV.DENY, cx, cy, 10, 0);
  return false;
}
