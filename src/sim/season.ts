import { GRID_W, LAND_LEVEL, MODE } from '../data/config';
import { MAT, SOLID } from '../data/materials';
import * as Fx from '../fx/fx';
import { CLIMATE, climateOf } from './climate';
import { at, setCell } from './grid';
import { hash2 } from './rng';
import { skyfall, snowOn } from './settle';
import { EK, EV, pushEvent, type World } from './world';

/**
 * Winter, in settlements in the valley.
 *
 * It comes round every eight minutes and stays a good two. Showers fall as
 * snow, and water under the open sky freezes from the banks inwards, a few
 * cells deep: no more swimming, but a way across. A boat or a swimmer keeps
 * the water about them open. Afterwards it all melts again.
 */
export const YEAR = 14400;
export const WINTER_FROM = 8400;
export const WINTER_TO = 12600;
const TURN = 600;
const WARNING = 450;
const THAW = 3000;
const ICE_DEEP = 5;
const SNOW_DEEP = 2;

export function seasonal(w: World): boolean {
  return w.mode === MODE.SETTLE && climateOf(w) === CLIMATE.VALE;
}

/** How deep in winter it is, 0 to 100. */
export function coldness(w: World): number {
  if (!seasonal(w)) return 0;
  const t = w.tick % YEAR;
  if (t < WINTER_FROM || t > WINTER_TO + TURN) return 0;
  if (t < WINTER_FROM + TURN) return Fx.idiv((t - WINTER_FROM) * 100, TURN);
  return t <= WINTER_TO ? 100 : 100 - Fx.idiv((t - WINTER_TO) * 100, TURN);
}

/** Whether somebody or something keeps the water open here. */
function kept(w: World, x: number, y: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    const reach = e.kind[i] === EK.CLONK ? 7 : e.kind[i] === EK.BOAT ? 15 : 0;
    if (reach > 0 && Fx.abs(Fx.floor(e.x[i]) - x) <= reach && Fx.abs(Fx.floor(e.y[i]) - y) <= 14) return true;
  }
  return false;
}

function freeze(w: World, x: number, y: number, k: number): void {
  const m = at(w, x, y);
  if (m === MAT.WATER) {
    const bank = SOLID[at(w, x - 1, y)] === 1 || SOLID[at(w, x + 1, y)] === 1;
    if ((bank || hash2(w.tick, k, 101) % 10 === 0) && !kept(w, x, y)) setCell(w, x, y, MAT.ICE);
    return;
  }
  if (m === MAT.ICE) {
    let deep = 1;
    while (deep < ICE_DEEP && at(w, x, y + deep) === MAT.ICE) deep++;
    if (deep < ICE_DEEP && at(w, x, y + deep) === MAT.WATER && !kept(w, x, y)) setCell(w, x, y + deep, MAT.ICE);
    return;
  }
  if (k < 3 && (m === MAT.EARTH || m === MAT.SNOW || m === MAT.ROCK || m === MAT.SAND)) snowOn(w, x, y, SNOW_DEEP);
}

function thaw(w: World, x: number, y: number): void {
  // The caps of the high hills stay white all year.
  if (at(w, x, y) === MAT.SNOW && y > LAND_LEVEL - 30) return setCell(w, x, y, MAT.SKY);
  for (let k = 0; k < 9; k++) if (at(w, x, y + k) === MAT.ICE) setCell(w, x, y + k, MAT.WATER);
}

export function stepSeason(w: World): void {
  if (!seasonal(w)) return;
  const t = w.tick % YEAR;
  if (t === WINTER_FROM - WARNING || t === WINTER_TO) pushEvent(w, EV.SEASON, GRID_W >> 1, LAND_LEVEL, t === WINTER_TO ? 0 : 1, 0);
  const cold = coldness(w);
  const thaws = t > WINTER_TO + (TURN >> 1) && t < WINTER_TO + TURN + THAW;
  if (cold < 50 && !thaws) return;
  for (let k = 0; k < 10; k++) {
    const x = hash2(w.tick, k + 111, w.seed) % GRID_W;
    const y = skyfall(w, x);
    if (thaws) thaw(w, x, y);
    else freeze(w, x, y, k);
  }
}
