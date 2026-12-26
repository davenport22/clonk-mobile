import { GRID_H, GRID_W } from '../data/config';
import { LIQUID, MAT } from '../data/materials';
import * as Fx from '../fx/fx';
import { BURNS, explode, kindle, wreck } from './explode';
import { at, ignite, setCell } from './grid';
import { hash2 } from './rng';
import { SIZE, raining } from './settle';
import { EK, EV, pushEvent, type World } from './world';

/**
 * Buildings on fire.
 *
 * Wooden ones catch from a blast close by and from flames that touch them.
 * They burn for half a minute: rain, water or somebody beating at the flames
 * puts it out, otherwise the building comes down and throws out what is left
 * of it. A powder house goes with a bang.
 *
 * Fields: breath is how long a building has been burning, 0 when it is not.
 */
export const BURN_TICKS = 900;
/** What one tick of beating takes off, and how close one has to stand. */
const BEAT = 16;
const REACH = 9;

/** Runs `f` over the cells just outside a building, floor excepted. */
function around(w: World, id: number, by: number, f: (x: number, y: number) => void): void {
  const e = w.ents;
  const [bw, bh] = SIZE[e.kind[id]];
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  const hw = (bw >> 1) + by;
  const hh = (bh >> 1) + by;
  for (let x = cx - hw; x <= cx + hw; x += 2) f(x, cy - hh);
  for (let y = cy - hh; y <= cy + (bh >> 1); y += 2) {
    f(cx - hw, y);
    f(cx + hw, y);
  }
}

export function stepFires(w: World): void {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    const kind = e.kind[i];
    if (!BURNS[kind]) continue;
    const x = Fx.floor(e.x[i]);
    const y = Fx.floor(e.y[i]);
    if (e.breath[i] === 0) {
      if ((w.tick + i) % 15 !== 0) continue;
      let flames = 0;
      for (let by = 1; by <= 3; by++) around(w, i, by, (cx, cy) => { if (at(w, cx, cy) === MAT.FIRE) flames++; });
      if (flames > 0 && (hash2(w.tick, i, w.seed) & 3) === 0) kindle(w, i);
      continue;
    }
    e.breath[i]++;
    if (raining(w)) e.breath[i] -= 4;
    if (w.tick % 15 === 0) {
      let wet = 0;
      around(w, i, 1, (cx, cy) => { if (LIQUID[at(w, cx, cy)] === 1 && at(w, cx, cy) === MAT.WATER) wet++; });
      if (wet > 3) e.breath[i] = 0;
      // Flames about the roof, which is also how it spreads.
      const [bw, bh] = SIZE[kind];
      const fx = x - (bw >> 1) + (hash2(w.tick, i, 17) % (bw + 1));
      if (fx > 2 && fx < GRID_W - 2 && y > bh && y < GRID_H) ignite(w, fx, y - (bh >> 1) - 1);
    }
    if (e.breath[i] <= 0) {
      quench(w, i);
      continue;
    }
    if (e.breath[i] < BURN_TICKS) continue;
    wreck(w, i);
    if (kind === EK.LAB) explode(w, x, y, 255, 14);
  }
}

function quench(w: World, id: number): void {
  w.ents.breath[id] = 0;
  for (let by = 0; by <= 4; by++) around(w, id, by, (x, y) => { if (at(w, x, y) === MAT.FIRE) setCell(w, x, y, MAT.SKY); });
  pushEvent(w, EV.QUENCH, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), w.ents.kind[id], w.ents.team[id]);
}

/** Beats at the flames of a burning building within reach. Returns whether there is one. */
export function beatFire(w: World, id: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    if (!BURNS[e.kind[i]] || e.breath[i] <= 0 || e.team[i] !== e.team[id]) continue;
    const [bw, bh] = SIZE[e.kind[i]];
    if (Fx.abs(e.x[i] - e.x[id]) > Fx.of((bw >> 1) + REACH) || Fx.abs(e.y[i] - e.y[id]) > Fx.of((bh >> 1) + REACH)) continue;
    e.breath[i] -= BEAT;
    if (e.breath[i] <= 0) quench(w, i);
    return true;
  }
  return false;
}
