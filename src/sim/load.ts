/**
 * What a worker carries: one chunk, or up to three on a strong back.
 *
 * The chunks hang on one another. The worker's carry field names the first,
 * and each chunk's own carry field the next, so nothing new needs saving.
 */
import { EF, type World } from './world';
import { SKILL, knows } from './skill';

export function roomFor(w: World, id: number): number {
  return knows(w, id, SKILL.BACK) ? 3 : 1;
}

export function loadOf(w: World, id: number): number {
  let n = 0;
  for (let k = w.ents.carry[id]; k >= 0 && n < 8; k = w.ents.carry[k]) n++;
  return n;
}

export function shoulder(w: World, id: number, item: number): void {
  const e = w.ents;
  e.carry[item] = e.carry[id];
  e.carry[id] = item;
  e.flags[item] |= EF.CARRIED;
  e.vx[item] = 0;
  e.vy[item] = 0;
}

/** Takes one chunk out of the load, leaving the rest. */
export function unload(w: World, id: number, item: number): void {
  const e = w.ents;
  let at = id;
  for (let n = 0; n < 8 && e.carry[at] >= 0; n++) {
    if (e.carry[at] === item) {
      e.carry[at] = e.carry[item];
      break;
    }
    at = e.carry[at];
  }
  e.carry[item] = -1;
  e.flags[item] &= ~EF.CARRIED;
}
