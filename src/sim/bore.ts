/**
 * Digging by hand, the way Clonk does it.
 *
 * A digging worker does not take bites out of the ground ahead and then walk
 * after them. It glides steadily the way it is pointed, and whatever lies in a
 * round bore about its body is cleared as it goes. The bore ends exactly at the
 * soles, so a level tunnel has a level floor, a slant is one even ramp, and the
 * worker is always in the middle of its own cut.
 *
 * Only for somebody steered by hand: workers on their own plan their paths in
 * strokes (nav.ts) and keep to them.
 */
import * as Fx from '../fx/fx';
import { DIGGABLE, DIG_COST, MAT, SOLID } from '../data/materials';
import { HH, HW } from './clonk';
import { GEAR, hasGear } from './gear';
import { at, setCell } from './grid';
import { SKILL, knows } from './skill';
import { boxSolid, moveX, stepDown } from './physics';
import { EF, type World } from './world';

/** Half widths of the bore by distance from its middle row, which is one above the body's. */
const HALF = [7, 7, 6, 6, 6, 5, 4, 1];
const TOP = -7;
const BOTTOM = 6;
/** How far ahead the shovel feels for ground. */
const FEEL = 3;
const PACE = Fx.ratio(85, 100);
const UP_PACE = Fx.ratio(60, 100);
/** Faster than this a body is falling, and no shovel stops that. */
const FALLING = Fx.of(2);

export interface Bore {
  vx: number;
  vy: number;
}
const bore: Bore = { vx: 0, vy: 0 };

/**
 * Whether there is something to stand on, or in a shaft something to lean
 * against. Whoever holds on to a wall or a roof, or is digging already, can
 * also cut out of a shaft sideways.
 */
function braced(w: World, id: number, px: number, py: number, dx: number, dy: number): boolean {
  const drop = dy < 0 ? 4 : 3;
  for (let y = py + HH + 1; y <= py + HH + drop; y++) {
    for (let x = px - HW; x <= px + HW; x++) if (SOLID[at(w, x, y)] === 1) return true;
  }
  const holds = dx !== 0 && (w.ents.flags[id] & (EF.CLIMBING | EF.HANGING | EF.DIGGING)) !== 0;
  if (dy >= 0 && !holds) return false;
  for (let y = py - HH - 4; y <= py + HH; y++) {
    for (let r = 1; r <= 6; r++) {
      if (dx <= 0 && SOLID[at(w, px - HW - r, y)] === 1) return true;
      if (dx >= 0 && SOLID[at(w, px + HW + r, y)] === 1) return true;
    }
  }
  return false;
}

/**
 * The speed at which a worker digs that way, or null when there is nothing to
 * dig or nothing to stand on. Reads the world and changes nothing, because
 * movement prediction asks too.
 */
export function planBore(w: World, id: number, dx: number, dy: number, held: boolean): Bore | null {
  const e = w.ents;
  if (e.vy[id] > FALLING) return null;
  const px = Fx.floor(e.x[id]);
  const py = Fx.floor(e.y[id]);
  // Upwards a slant climbs one for every two along, a ramp that can be walked.
  const fx = dx * FEEL;
  const fy = dx !== 0 && dy < 0 ? -2 : dy * FEEL;
  let cells = 0;
  let work = 0;
  let wood = false;
  let way = dy !== 0;
  for (let y = TOP; y <= BOTTOM; y++) {
    const half = HALF[y < 0 ? -y : y];
    for (let x = -half; x <= half; x++) {
      const m = at(w, px + x + fx, py - 1 + y + fy);
      if (m === MAT.WOOD) wood = true;
      else if (DIGGABLE[m] === 1) {
        cells++;
        // A low roof alone is no reason to dig: the body fits under it.
        if (y >= 1 - HH) way = true;
        work += DIG_COST[m];
      }
    }
  }
  if (cells === 0 || !way) return null;
  // Timber in the way of a level cut is the axe's business.
  if (wood && dy === 0 && hasGear(w, id, GEAR.AXE)) return null;
  if (!held && !braced(w, id, px, py, dx, dy)) return null;
  // Rock goes at half the speed of earth.
  const slow = (v: number): number => Fx.idiv((knows(w, id, SKILL.DIG) ? v + (v >> 2) : v) * 4 * cells, 2 * cells + work);
  if (dx === 0) bore.vx = 0;
  else bore.vx = dx * slow(PACE);
  if (dy === 0) bore.vy = 0;
  else if (dy > 0) bore.vy = slow(PACE);
  else bore.vy = -(dx === 0 ? slow(UP_PACE) : slow(PACE) >> 1);
  return bore;
}

/** Clears the bore round where the body is about to be. Returns the last ground taken, or -1. */
export function clearBore(w: World, id: number, b: Bore, took: (m: number) => void): number {
  const e = w.ents;
  const tx = Fx.floor(e.x[id] + b.vx);
  const ty = Fx.floor(e.y[id] + b.vy) - 1;
  let last = -1;
  for (let y = TOP; y <= BOTTOM; y++) {
    const half = HALF[y < 0 ? -y : y];
    for (let x = -half; x <= half; x++) {
      const m = at(w, tx + x, ty + y);
      if (m === MAT.WOOD || DIGGABLE[m] !== 1) continue;
      setCell(w, tx + x, ty + y, MAT.SKY);
      took(m);
      last = m;
    }
  }
  return last;
}

/** Moves the body on through its bore. What the shovel cannot take is stepped over or stops it. */
export function glide(w: World, id: number, b: Bore, level: boolean): void {
  const e = w.ents;
  const nx = e.x[id] + b.vx;
  const ny = e.y[id] + b.vy;
  e.vx[id] = b.vx;
  e.vy[id] = 0;
  if (!boxSolid(w, Fx.floor(nx), Fx.floor(ny), HW, HH)) {
    e.x[id] = nx;
    e.y[id] = ny;
  } else {
    if (b.vx !== 0) moveX(w, id, HW, HH, 2);
    if (b.vy !== 0 && !boxSolid(w, Fx.floor(e.x[id]), Fx.floor(ny), HW, HH)) e.y[id] = ny;
  }
  if (level) stepDown(w, id, HW, HH, 3);
}
