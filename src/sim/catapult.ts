/**
 * The catapult.
 *
 * Shoved about like a lorry. Whoever stands at one and throws has it do the
 * throwing: a carried chunk, or a charge with its fuse already burning. The
 * stick sets the arc: up for steep, down for flat.
 */
import { BALLOON_COST } from './balloon';
import * as Fx from '../fx/fx';
import { LORRY_COST, type Cost } from './costs';
import { CHUNK_KIND, SOLID } from '../data/materials';
import { at } from './grid';
import { touching } from './lorry';
import { stepLooseBody } from './physics';
import { EF, EK, EV, pushEvent, type World } from './world';

export const CATAPULT_COST: Cost[] = [
  { kind: CHUNK_KIND.WOOD, n: 3 },
  { kind: CHUNK_KIND.METAL, n: 1 },
];
/** What the things on wheels cost. */
export const WHEELED: Record<number, Cost[]> = { [EK.LORRY]: LORRY_COST, [EK.CATAPULT]: CATAPULT_COST, [EK.BALLOON]: BALLOON_COST };

export const CATAPULT_HW = 8;
export const CATAPULT_HH = 5;
/** Ticks to wind it up again. */
export const REWIND = 40;
/** Speed out of the spoon by arc: flat, usual, steep. */
const ARC: Array<[number, number]> = [[10, 2], [8, 6], [4, 8]];

/** The catapult within reach of a worker, or -1. */
export function catapultAt(w: World, id: number): number {
  const e = w.ents;
  return touching(w, EK.CATAPULT, Fx.floor(e.x[id]), Fx.floor(e.y[id]), CATAPULT_HW + 5, CATAPULT_HH + 7);
}

export function wound(w: World, catapult: number): boolean {
  return w.ents.timer[catapult] === 0;
}

/** Where a shot leaves from and how fast: x, y, vx, vy, all fixed point. */
export function shotOf(w: World, catapult: number, dir: number, sy: number): [number, number, number, number] {
  const e = w.ents;
  const [vx, vy] = ARC[sy > 0 ? 0 : sy < 0 ? 2 : 1];
  const x = Fx.floor(e.x[catapult]);
  let y = Fx.floor(e.y[catapult]);
  // Out of the spoon, or from as high as the roof allows.
  for (let k = 0; k < 10 && SOLID[at(w, x, y - 3)] === 0; k++) y--;
  return [e.x[catapult], Fx.of(y), Fx.of(dir * vx), -Fx.of(vy)];
}

/** Sends something on its way. */
export function fling(w: World, catapult: number, shot: number, dir: number, sy: number): void {
  const e = w.ents;
  [e.x[shot], e.y[shot], e.vx[shot], e.vy[shot]] = shotOf(w, catapult, dir, sy);
  // A charge set from a ladder may have been wedged into the wall.
  e.flags[shot] &= ~EF.CLIMBING;
  e.facing[catapult] = dir;
  e.timer[catapult] = REWIND;
  pushEvent(w, EV.FLING, Fx.floor(e.x[catapult]), Fx.floor(e.y[catapult]), dir, e.team[catapult]);
}

export function stepCatapult(w: World, id: number): void {
  const e = w.ents;
  if (e.timer[id] > 0) e.timer[id]--;
  e.vx[id] = Fx.mul(e.vx[id], Fx.ratio(88, 100));
  if (Fx.abs(e.vx[id]) < 1200) e.vx[id] = 0;
  stepLooseBody(w, id, CATAPULT_HW, CATAPULT_HH, 2);
}
