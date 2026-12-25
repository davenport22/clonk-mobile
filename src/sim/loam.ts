import { CLONK_H, CLONK_W, GRID_H, GRID_W, LOAM_SPAN, LOAM_THICK } from '../data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, MAT, SOLID } from '../data/materials';
import * as Fx from '../fx/fx';
import { at, setCell } from './grid';
import { BTN, TOOL, type InputFrame } from './input';
import { EK, EV, addStock, pushEvent, type World } from './world';

/**
 * Loam bridges.
 *
 * Loam is what a miner reaches for when the ground runs out: a chasm too wide
 * to jump, a shaft to get out of, a flood to dam. Holding the button aims, with
 * the worker standing still and the bridge to be drawn in outline; the stick
 * swings it to any angle; letting go lays it. Its top starts at the worker's
 * feet, so whatever comes out can be walked onto.
 *
 * While aiming, a worker's aux holds the angle as -1 - (side * 65 + step + 32),
 * where a step is a 32nd of a right angle and up is positive. The shovel uses
 * the same field for its progress, which is never negative.
 */
const STEPS = 32;
/** 1024 * sin(step). */
const SIN = [
  0, 50, 100, 150, 200, 249, 297, 345, 392, 438, 483, 526, 569, 610, 650, 688, 724, 759, 792, 822, 851, 878, 903, 926,
  946, 964, 980, 993, 1004, 1013, 1019, 1023, 1024,
];
const HW = CLONK_W >> 1;
const HH = CLONK_H >> 1;
/** Stick travel that counts as pointing somewhere. */
const DEAD = 24;

export function aimsLoam(inp: InputFrame): boolean {
  return inp.sel === TOOL.LOAM && (inp.buttons & BTN.ACTION) !== 0;
}

const stood: InputFrame = { dx: 0, dy: 0, ax: 0, ay: 0, buttons: 0, sel: 0, cmd: 0, seq: 0, cx: 0, cy: 0 };
/** What the legs get to see of an input that is busy aiming: nothing. */
export function standing(inp: InputFrame): InputFrame {
  stood.sel = inp.sel;
  stood.buttons = inp.buttons & BTN.ACTION;
  return stood;
}

/** The step whose direction comes closest to a vector; up is positive. */
function stepOf(dx: number, dy: number): number {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  let best = 0;
  let most = -1;
  for (let k = 0; k <= STEPS; k++) {
    const d = ax * SIN[STEPS - k] + ay * SIN[k];
    if (d > most) {
      most = d;
      best = k;
    }
  }
  return dy > 0 ? -best : best;
}

function encode(side: number, step: number): number {
  return -1 - ((side > 0 ? 65 : 0) + step + STEPS);
}

/** Aims while the button is held, lays when it is let go. */
export function stepLoam(w: World, id: number, inp: InputFrame): void {
  const e = w.ents;
  const aiming = e.aux[id] < 0;
  if (!aimsLoam(inp)) {
    if (aiming) lay(w, id);
    e.aux[id] = 0;
    return;
  }
  const v = -1 - e.aux[id];
  let side = aiming ? (v >= 65 ? 1 : -1) : e.facing[id] < 0 ? -1 : 1;
  let step = aiming ? (v % 65) - STEPS : 0;

  const mouse = inp.ax !== 0 || inp.ay !== 0;
  const dx = mouse ? inp.ax : inp.dx;
  const dy = mouse ? inp.ay : inp.dy;
  if (Math.abs(dx) > DEAD || Math.abs(dy) > DEAD) {
    if (Math.abs(dx) > DEAD) side = dx < 0 ? -1 : 1;
    const to = stepOf(dx, dy);
    // A cursor says exactly where, and so does a stick already leaning when the
    // button goes down. After that it swings, so a key can stop at any angle.
    if (mouse || !aiming) step = to;
    else step += to > step ? 1 : to < step ? -1 : 0;
  }
  e.facing[id] = side;
  e.aux[id] = encode(side, step);
}

const cells: number[] = [];

/** The cells a bridge would fill right now, at the angle being aimed or straight ahead. */
export function loamCells(w: World, id: number): number[] {
  cells.length = 0;
  const e = w.ents;
  const v = -1 - e.aux[id];
  const side = v >= 0 ? (v >= 65 ? 1 : -1) : e.facing[id] < 0 ? -1 : 1;
  const step = v >= 0 ? (v % 65) - STEPS : 0;
  const s = step < 0 ? -SIN[-step] : SIN[step];
  const c = SIN[STEPS - Math.abs(step)];
  const feet = Fx.floor(e.y[id]) + HH;
  const ox = Fx.floor(e.x[id]) + side * (HW + 1);
  const oy = feet + 1;
  // It starts a little behind, under the feet, so no gap opens at a brink.
  const back = -(CLONK_W * c);
  for (let ry = -LOAM_SPAN - 1; ry <= LOAM_SPAN + LOAM_THICK; ry++) {
    const y = oy + ry;
    if (y < 1 || y >= GRID_H - 1 || (step <= 0 && y <= feet)) continue;
    for (let r = -CLONK_W - 1; r <= LOAM_SPAN + LOAM_THICK; r++) {
      const along = r * c - ry * s;
      const across = r * s + ry * c;
      if (along < back || along >= LOAM_SPAN * 1024 || across <= -512 || across >= LOAM_THICK * 1024 - 512) continue;
      const x = ox + side * r;
      if (x < 1 || x >= GRID_W - 1 || SOLID[at(w, x, y)] === 1 || taken(w, x, y)) continue;
      cells.push(y * GRID_W + x);
    }
  }
  return cells;
}

/** Nobody gets walled in, friend or foe. */
function taken(w: World, x: number, y: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK) continue;
    if (Math.abs(Fx.floor(e.x[i]) - x) <= HW && Math.abs(Fx.floor(e.y[i]) - y) <= HH) return true;
  }
  return false;
}

export function hasLoam(w: World, team: number): boolean {
  return w.stock[team * CHUNK_KIND_COUNT + CHUNK_KIND.LOAM] > 0;
}

function lay(w: World, id: number): void {
  const e = w.ents;
  const team = e.team[id];
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  if (!hasLoam(w, team)) {
    pushEvent(w, EV.DENY, x, y, 0, 0);
    return;
  }
  const list = loamCells(w, id);
  if (list.length === 0) {
    pushEvent(w, EV.DENY, x, y, 1, 0);
    return;
  }
  for (const c of list) setCell(w, c % GRID_W, c >> 10, MAT.LOAM);
  addStock(w, team, CHUNK_KIND.LOAM, -1);
  const mid = list[list.length >> 1];
  pushEvent(w, EV.PLACE, mid % GRID_W, mid >> 10, CHUNK_KIND.LOAM, team);
}
