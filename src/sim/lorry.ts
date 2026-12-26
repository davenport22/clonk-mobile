import { noteGoods } from './plans';
import * as Fx from '../fx/fx';
import {
  GRID_W,
  LORRY_CAPACITY,
  LORRY_H,
  LORRY_PUSH,
  LORRY_W,
} from '../data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, MAT, SOLID } from '../data/materials';
import { elevatorAt } from './build';
import { at } from './grid';
import { moveY, stepLooseBody } from './physics';
import { powered } from './settle';
import { EF, EK, EV, addStock, atHome, bankGold, despawn, lorryLoad, pushEvent, type World } from './world';

export const LORRY_HW = LORRY_W >> 1;
export const LORRY_HH = LORRY_H >> 1;

/**
 * The lorry.
 *
 * Carrying one chunk at a time is the right constraint for the first minute and
 * the wrong one for the tenth: once a seam is open, the walk back is the whole
 * game and it is not interesting. The lorry is Clonk's answer - a heavy box you
 * shove along a tunnel, fill as you dig, and park in your flag ring, where it
 * empties itself.
 */
export function stepLorry(w: World, id: number): void {
  const e = w.ents;

  // Heavy: it keeps rolling, but not for long.
  const lx0 = Fx.floor(e.x[id]);
  const ly0 = Fx.floor(e.y[id]);
  const railed = onRails(w, lx0, ly0);
  e.vx[id] = Fx.mul(e.vx[id], railed ? Fx.ratio(99, 100) : Fx.ratio(88, 100));
  if (Fx.abs(e.vx[id]) < 1200) e.vx[id] = 0;

  const team = e.team[id];
  const flag = team < w.teamCount ? w.teamFlag[team] : -1;
  const lift = elevatorAt(w, lx0, ly0);
  if (flag >= 0 && lorryLoad(w, id) >= LORRY_CAPACITY >> 1) {
    if (lift >= 0 && powered(w, lift) && ly0 > Fx.floor(e.y[lift]) - 2) {
      // Half full in a powered shaft: up it goes.
      e.vx[id] = 0;
      e.vy[id] = -Fx.ratio(12, 10);
      moveY(w, id, LORRY_HW - 3, LORRY_HH);
      return;
    }
    // On track it finds its own way home, at a steady trundle.
    const dx = Fx.floor(e.x[flag]) - lx0;
    if (railed && Math.abs(dx) > 2) e.vx[id] = dx > 0 ? Fx.ratio(12, 10) : -Fx.ratio(12, 10);
  }
  stepLooseBody(w, id, LORRY_HW, LORRY_HH, railed ? 3 : 0);

  // Swallow loose chunks it is sitting on. Digging beside a parked lorry
  // therefore fills it without a single button press.
  if (lorryLoad(w, id) < LORRY_CAPACITY) {
    const lx = Fx.floor(e.x[id]);
    const ly = Fx.floor(e.y[id]);
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.ITEM || (e.flags[i] & EF.CARRIED) !== 0) continue;
      // Stones lie about everywhere: only the ones thrown in.
      if (e.item[i] === CHUNK_KIND.STONE && (e.flags[i] & EF.THROWN) === 0) continue;
      const dx = Fx.floor(e.x[i]) - lx;
      const dy = Fx.floor(e.y[i]) - ly;
      if (dx > LORRY_HW + 2 || dx < -LORRY_HW - 2) continue;
      if (dy > LORRY_HH + 4 || dy < -LORRY_HH - 6) continue;
      load(w, id, e.item[i]);
      despawn(w, i);
      if (lorryLoad(w, id) >= LORRY_CAPACITY) break;
    }
  }

  // Parked in a flag ring: unload into that team's stock, one chunk at a time
  // so it reads as unloading rather than teleporting.
  if ((w.tick & 7) !== 0) return;
  for (let t = 0; t < w.teamCount; t++) {
    const flag = w.teamFlag[t];
    if (flag < 0 || e.kind[flag] !== EK.FLAG) continue;
    if (!atHome(w, t, Fx.floor(e.x[id]), Fx.floor(e.y[id]))) continue;
    for (let k = 0; k < CHUNK_KIND_COUNT; k++) {
      if (w.lorryStore[id * CHUNK_KIND_COUNT + k] <= 0) continue;
      w.lorryStore[id * CHUNK_KIND_COUNT + k]--;
      if (k === CHUNK_KIND.GOLD) bankGold(w, t);
      addStock(w, t, k, 1);
      noteGoods(w, t, k, 1);
      pushEvent(w, EV.UNLOAD, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]), k, t);
      return;
    }
  }
}

/** Which way a lorry's base lies: -1, 1, or 0 when it has none or is there. */
export function homeward(w: World, lorry: number): number {
  const team = w.ents.team[lorry];
  const flag = team < w.teamCount ? w.teamFlag[team] : -1;
  if (flag < 0) return 0;
  const dx = Fx.floor(w.ents.x[flag]) - Fx.floor(w.ents.x[lorry]);
  return dx > 0 ? 1 : dx < 0 ? -1 : 0;
}

/** Whether a lorry stands on track, with one axle at least. */
export function onRails(w: World, x: number, y: number): boolean {
  for (let dx = -LORRY_HW; dx <= LORRY_HW; dx += LORRY_HW) {
    for (let dy = 0; dy <= LORRY_HH + 2; dy++) if (at(w, x + dx, y + dy) === MAT.RAIL) return true;
  }
  return false;
}

/** Steepest step a lorry takes on track, and the shortest gap worth a length of rail. */
const RAIL_STEP = 3;
const GAP = 8;

/**
 * Follows the ground from a lorry towards its base. Returns the cell where the
 * track first breaks off, -2 when it is laid all the way (or to a lift), or -1
 * when no track could ever run there.
 */
export function trackGap(w: World, lorry: number): number {
  const e = w.ents;
  const team = e.team[lorry];
  const flag = team < w.teamCount ? w.teamFlag[team] : -1;
  if (flag < 0) return -1;
  let x = Fx.floor(e.x[lorry]);
  let y = Fx.floor(e.y[lorry]);
  const dir = Fx.floor(e.x[flag]) > x ? 1 : -1;
  let gap = -1;
  let bare = 0;
  for (let k = 0; k < GRID_W; k++, x += dir) {
    let step = 0;
    while (SOLID[at(w, x, y)] === 1 && step <= RAIL_STEP) {
      y--;
      step++;
    }
    if (step > RAIL_STEP) return -1;
    let drop = 0;
    while (SOLID[at(w, x, y + 1)] === 0 && drop < 12) {
      y++;
      drop++;
    }
    if (drop >= 12) return -1;
    if (atHome(w, team, x, y - LORRY_HH) || elevatorAt(w, x, y) >= 0) return bare >= GAP ? gap : -2;
    // What it already stands on with its other axle is no gap.
    if (at(w, x, y) === MAT.RAIL || at(w, x, y - 1) === MAT.RAIL || (k < LORRY_HW && onRails(w, x, y - LORRY_HH))) {
      if (bare >= GAP) return gap;
      bare = 0;
    } else {
      if (bare === 0) gap = y * GRID_W + x;
      bare++;
    }
  }
  return -1;
}

/**
 * Marks the ground a team's lorries would roll home on: for every column the
 * height of the floor, or 0. Returns false when the team has no lorry out.
 */
export function roadbed(w: World, team: number, out: Int16Array): boolean {
  const e = w.ents;
  const flag = team < w.teamCount ? w.teamFlag[team] : -1;
  let any = false;
  for (let i = 0; i < w.entCount && flag >= 0; i++) {
    if (e.kind[i] !== EK.LORRY || e.team[i] !== team) continue;
    let x = Fx.floor(e.x[i]);
    let y = Fx.floor(e.y[i]);
    if (atHome(w, team, x, y)) continue;
    if (!any) out.fill(0);
    any = true;
    const dir = Fx.floor(e.x[flag]) > x ? 1 : -1;
    // Its own stand too, and a little beyond.
    for (let k = 1; k <= LORRY_W && x - dir * k > 0 && x - dir * k < GRID_W; k++) out[x - dir * k] = y + LORRY_HH + 1;
    for (; x !== Fx.floor(e.x[flag]); x += dir) {
      let step = 0;
      while (SOLID[at(w, x, y)] === 1 && step <= RAIL_STEP) {
        y--;
        step++;
      }
      if (step > RAIL_STEP) break;
      let drop = 0;
      while (SOLID[at(w, x, y + 1)] === 0 && drop < 12) {
        y++;
        drop++;
      }
      if (drop >= 12) break;
      out[x] = y + 1;
    }
  }
  return any;
}

export function load(w: World, id: number, kind: number): boolean {
  if (lorryLoad(w, id) >= LORRY_CAPACITY) return false;
  w.lorryStore[id * CHUNK_KIND_COUNT + kind]++;
  pushEvent(w, EV.LOAD, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), kind, w.ents.team[id]);
  return true;
}

/** The lorry a clonk is touching, or -1. */
export function lorryAt(w: World, px: number, py: number, hw: number, hh: number): number {
  return touching(w, EK.LORRY, px, py, LORRY_HW + hw + 2, LORRY_HH + hh + 2);
}

/** The first thing of a kind whose middle is within reach of a point, or -1. */
export function touching(w: World, kind: number, px: number, py: number, rx: number, ry: number): number {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== kind) continue;
    const dx = Fx.floor(e.x[i]) - px;
    const dy = Fx.floor(e.y[i]) - py;
    if (dx <= rx && dx >= -rx && dy <= ry && dy >= -ry) return i;
  }
  return -1;
}

/** A clonk leaning into a lorry shoves it along. */
export function push(w: World, lorry: number, dir: number): void {
  w.ents.vx[lorry] += dir * LORRY_PUSH;
  const cap = Fx.of(2);
  if (w.ents.vx[lorry] > cap) w.ents.vx[lorry] = cap;
  if (w.ents.vx[lorry] < -cap) w.ents.vx[lorry] = -cap;
}
