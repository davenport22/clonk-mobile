import { MAT, LIQUID } from '../data/materials';
import * as Fx from '../fx/fx';
import { hurt } from './explode';
import { at, ignite, setCell } from './grid';
import { hash2 } from './rng';
import { raining } from './settle';
import { burnOf, setBurn } from './skill';
import { EF, EK, EV, pushEvent, type World } from './world';

/**
 * People on fire.
 *
 * Whoever stands in flames may catch fire, and lava always does it. It hurts
 * until it has burnt out, a good five seconds, or until there is water: a jump
 * into a lake, a pump's hose, rain, or the door of the base. Until then a
 * burning worker now and then sets light to what it runs past.
 */
export const ALIGHT = 170;
const HH = 5;

/** Whether nothing but air is overhead, so rain gets there. */
export function openSky(w: World, x: number, y: number): boolean {
  for (let yy = y; yy >= 0; yy--) if (at(w, x, yy) !== MAT.SKY && at(w, x, yy) !== MAT.FIRE) return false;
  return true;
}

export function stepAlight(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  const left = burnOf(w, id);
  let fire = false;
  let lava = false;
  let wet = (e.flags[id] & (EF.IN_WATER | EF.INSIDE)) !== 0;
  for (let k = -1; k <= 1; k++) {
    const m = at(w, x, y + k * HH);
    if (m === MAT.LAVA) lava = true;
    else if (m === MAT.FIRE) fire = true;
    else if (m === MAT.WATER && LIQUID[m] === 1) wet = true;
  }
  if (lava) wet = false;
  if (left <= 0) {
    if (wet || !(lava || (fire && (w.tick + id) % 6 === 0 && (hash2(w.tick, id, w.seed) & 1) === 0))) return;
    setBurn(w, id, ALIGHT);
    pushEvent(w, EV.ALIGHT, x, y, e.team[id], e.player[id]);
    return;
  }
  if (wet) {
    setBurn(w, id, 0);
    for (let dy = -HH; dy <= HH; dy++) for (let dx = -3; dx <= 3; dx++) if (at(w, x + dx, y + dy) === MAT.FIRE) setCell(w, x + dx, y + dy, MAT.SKY);
    pushEvent(w, EV.QUENCH, x, y, EK.CLONK, e.team[id]);
    return;
  }
  setBurn(w, id, Math.max(0, left - (raining(w) && openSky(w, x, y - HH - 1) ? 4 : 1)));
  if (left % 24 === 0 && (hash2(w.tick, id, 83) & 3) === 0) {
    for (const dx of [-4, 4]) if (at(w, x + dx, y) === MAT.WOOD || at(w, x + dx, y) === MAT.LEAVES) ignite(w, x + dx, y);
  }
  if (left % 14 === 0) hurt(w, id, 2, 255);
}
