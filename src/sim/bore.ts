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
import { PRACTICE, SKILL, eased, knows } from './skill';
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

/** How far over the bore the shovel gets from where one stands. */
const REACH = 6;

export interface Bore {
  vx: number;
  vy: number;
  /** Cells above the body the bore is cut, for a worker who stands and digs at the roof. */
  lift: number;
}
const bore: Bore = { vx: 0, vy: 0, lift: 0 };

function solidIn(w: World, x0: number, x1: number, y0: number, y1: number): boolean {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (SOLID[at(w, x, y)] === 1) return true;
  return false;
}

/**
 * Whether there is something to stand on. Whoever holds on to a wall or a roof
 * can also cut out of a shaft sideways, and one who has begun to goes on for
 * the few cells until the new floor carries them. Nobody is held up by walls
 * alone: that way a shovel would fly.
 */
function braced(w: World, id: number, px: number, py: number, dx: number): boolean {
  if (solidIn(w, px - HW, px + HW, py + HH + 1, py + HH + 3)) return true;
  if (dx === 0) return false;
  const flags = w.ents.flags[id];
  const x0 = dx > 0 ? px + HW + 1 : px - HW - 6;
  if ((flags & (EF.CLIMBING | EF.HANGING)) !== 0) return solidIn(w, x0, x0 + 5, py - HH - 4, py + HH);
  return (flags & EF.DIGGING) !== 0 && solidIn(w, x0, x0 + 5, py + HH + 1, py + HH + 2);
}

/** Whether a slant upwards has ground ahead to be cut into a ramp, at the soles or just under. */
function rises(w: World, px: number, py: number, dx: number): boolean {
  const x = px + dx * (HW + 2);
  return solidIn(w, dx > 0 ? x : x - 1, dx > 0 ? x + 1 : x, py + HH - 2, py + HH + 1);
}

/**
 * The speed at which a worker digs that way, or null when there is nothing to
 * dig or nothing to stand on. Reads the world and changes nothing, because
 * movement prediction asks too.
 */
export function planBore(w: World, id: number, dx: number, dy: number, held: boolean, rungs: boolean): Bore | null {
  const e = w.ents;
  bore.lift = 0;
  if (e.vy[id] > FALLING) return null;
  const px = Fx.floor(e.x[id]);
  const py = Fx.floor(e.y[id]);
  if (dy < 0 && dx === 0 && !held && !rungs) return overhead(w, id, px, py);
  // Back over the hole just dug there is no ramp to be had: down it goes on foot.
  if (dy < 0 && dx !== 0 && !held && !rises(w, px, py, dx)) dy = 0;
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
  if (!held && !(rungs && dy < 0) && !braced(w, id, px, py, dx)) return null;
  // Rock goes at half the speed of earth.
  const slow = (v: number): number => Fx.idiv(eased(w, id, PRACTICE.DIG, knows(w, id, SKILL.DIG) ? v + (v >> 2) : v) * 4 * cells, 2 * cells + work);
  if (dx === 0) bore.vx = 0;
  else bore.vx = dx * slow(PACE);
  if (dy === 0) bore.vy = 0;
  else if (dy > 0) bore.vy = slow(PACE);
  else bore.vy = -(dx === 0 ? slow(UP_PACE) : slow(PACE) >> 1);
  return bore;
}

/**
 * Straight up: feet on the ground, shovel over the head. The roof comes down
 * as far as arms reach, and no body goes up with it.
 */
function overhead(w: World, id: number, px: number, py: number): Bore | null {
  if (!solidIn(w, px - HW, px + HW, py + HH + 1, py + HH + 1)) return null;
  for (let k = 1; k <= REACH; k++) {
    let work = 0;
    let cells = 0;
    // Only the upper half: what stands beside the legs is left alone.
    for (let y = TOP; y < 0; y++) {
      const half = HALF[-y];
      for (let x = -half; x <= half; x++) {
        const m = at(w, px + x, py - 1 + y - k);
        if (m === MAT.WOOD || DIGGABLE[m] !== 1) continue;
        cells++;
        work += DIG_COST[m];
      }
    }
    if (cells === 0) continue;
    bore.vx = 0;
    bore.vy = 0;
    // A row of earth takes two ticks, one of rock about four.
    const wait = Math.max(2, Fx.idiv(work * (knows(w, id, SKILL.DIG) ? 3 : 4), cells * 4));
    bore.lift = w.tick % wait === 0 ? k : 0;
    return bore;
  }
  return null;
}

/** Clears the bore round where the body is about to be. Returns the last ground taken, or -1. */
export function clearBore(w: World, id: number, b: Bore, took: (m: number) => void): number {
  const e = w.ents;
  const tx = Fx.floor(e.x[id] + b.vx);
  const ty = Fx.floor(e.y[id] + b.vy) - 1 - b.lift;
  let last = -1;
  for (let y = TOP; y <= (b.lift > 0 ? -1 : BOTTOM); y++) {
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
