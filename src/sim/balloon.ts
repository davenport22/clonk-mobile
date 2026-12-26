/**
 * The balloon.
 *
 * Up beside its basket climbs in and rises, down sinks, and with neither it
 * settles slowly. The wind carries it; leaning helps a little against that.
 * It is left by landing and walking off, or by jumping out.
 *
 * As with the boat, the worker flies and the balloon keeps up: movement
 * prediction may move a worker and nothing else. aux holds whoever is aboard,
 * plus one. Its y is the floor of the basket.
 */
import * as Fx from '../fx/fx';
import { CLONK_H, GRID_W } from '../data/config';
import { CHUNK_KIND } from '../data/materials';
import type { Cost } from './costs';
import { boxSolid, grounded } from './physics';
import { hash2 } from './rng';
import { wind } from './settle';
import { EK, byHand, type World } from './world';

const HH = CLONK_H >> 1;
export const BALLOON_COST: Cost[] = [{ kind: CHUNK_KIND.WOOD, n: 3 }, { kind: CHUNK_KIND.COAL, n: 2 }];
/** Half the envelope, and how far its middle hangs above the worker's. */
export const BAG_HW = 11;
export const BAG_HH = 12;
export const BAG_UP = 31;
const NEAR = 6;
const RISE = Fx.ratio(95, 100);
const SINK = Fx.ratio(110, 100);
const SETTLE = Fx.ratio(12, 100);
const LEAN = Fx.ratio(45, 100);
const DRIFT = Fx.ratio(80, 100);
const CEILING = 46;

function near(w: World, b: number, id: number): boolean {
  const e = w.ents;
  return Fx.abs(e.x[b] - e.x[id]) <= Fx.of(NEAR) && Fx.abs(e.y[b] - Fx.of(HH) - e.y[id]) <= Fx.of(NEAR);
}

/** The balloon a worker flies, or is climbing into, or -1. */
export function balloonUnder(w: World, id: number, sx: number, sy: number, onGround: boolean): number {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.BALLOON || !near(w, i, id)) continue;
    if (e.aux[i] === id + 1) return onGround && sy >= 0 && sx !== 0 ? -1 : i;
    if (e.aux[i] === 0 && sy < 0 && sx === 0 && onGround) return i;
  }
  return -1;
}

/** Which way the wind blows, turning now and then. */
export function windSide(w: World): number {
  return (hash2(Fx.idiv(w.tick, 2700), 23, w.seed) & 1) === 0 ? 1 : -1;
}

/** Sets the speed of whoever is at the burner. */
export function fly(w: World, id: number, sx: number, sy: number, onGround: boolean): void {
  const e = w.ents;
  const vy = sy < 0 ? -RISE : sy > 0 ? SINK : SETTLE;
  e.vy[id] += Fx.clamp(vy - e.vy[id], -Fx.ratio(5, 100), Fx.ratio(5, 100));
  const vx = onGround && sy >= 0 ? 0 : Fx.mul(DRIFT, Fx.ratio(wind(w), 100)) * windSide(w) + sx * LEAN;
  e.vx[id] += Fx.clamp(vx - e.vx[id], -Fx.ratio(3, 100), Fx.ratio(3, 100));
  // The envelope bumps along ceilings and walls well before the basket does.
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]) - BAG_UP;
  if (e.vy[id] < 0 && (y - BAG_HH < CEILING || boxSolid(w, x, y - 2, BAG_HW - 3, BAG_HH))) e.vy[id] = 0;
  const dir = e.vx[id] > 0 ? 1 : -1;
  const edge = x + dir * (BAG_HW + 3);
  if (edge < 4 || edge > GRID_W - 4 || boxSolid(w, x + dir * 2, y, BAG_HW, BAG_HH - 3)) e.vx[id] = 0;
}

export function stepBalloon(w: World, id: number): void {
  const e = w.ents;
  if (e.aux[id] === 0) {
    for (let i = 0; i < w.entCount && e.aux[id] === 0; i++) {
      if (e.kind[i] !== EK.CLONK || !byHand(w, i) || !near(w, id, i) || e.vy[i] >= 0) continue;
      const f = w.frames[e.player[i]];
      if (f.dy < 0 && Fx.abs(f.dx) < 20 && Fx.abs(e.vx[i]) <= LEAN) e.aux[id] = i + 1;
    }
  }
  const p = e.aux[id] - 1;
  if (p >= 0) {
    const aboard = e.kind[p] === EK.CLONK && byHand(w, p) && near(w, id, p);
    const lands = aboard && grounded(w, p, 2, HH) && e.vy[p] >= 0;
    if (!aboard || lands || e.vy[p] < -RISE) e.aux[id] = 0;
    else {
      e.x[id] += Fx.clamp(e.x[p] - e.x[id], -Fx.of(2), Fx.of(2));
      e.y[id] = e.y[p] + Fx.of(HH);
      e.vx[id] = e.vx[p];
      e.vy[id] = e.vy[p];
      return;
    }
  }
  // Nobody at the burner: it comes down where it is.
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  e.vx[id] = 0;
  if (boxSolid(w, x, y - 1, 3, 2)) {
    e.vy[id] = 0;
    return;
  }
  e.vy[id] = Math.min(SINK, e.vy[id] + Fx.ratio(4, 100));
  e.y[id] += e.vy[id];
}
