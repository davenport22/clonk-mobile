import { GRID_H, GRID_W, PUMP_H, PUMP_W } from '../data/config';
import { LIQUID, MAT, SOLID } from '../data/materials';
import * as Fx from '../fx/fx';
import { at, setCell } from './grid';
import { EK, EV, pushEvent, type World } from './world';

/**
 * Hoses.
 *
 * Every pump has two: one it draws through and one it lets out of. A worker
 * takes an end off the pump, carries it somewhere and lays it down. What goes
 * in at one end comes out at the other, cell for cell, so draining one place
 * always means flooding another, and where that is is up to whoever carries
 * the hose.
 *
 * All of it lives in fields a pump has no other use for, so saved games keep
 * their layout: mark and nav are the cells of the two ends plus one (0 while an
 * end hangs on the pump), ordT is who holds which end, timer how long ago
 * something last flowed.
 */
export const HOSE = { IN: 0, OUT: 1 } as const;
/** What a worker could do with a hose where it stands. */
export const HOSE_ACT = { TAKE: 0, LIFT: 1, LAY: 2, HANG: 3 } as const;

/** Furthest an end gets from its pump, in cells. */
export const HOSE_LEN = 150;
/** How far below the surface an outlet can lie and still push against the water. */
const HEAD = 30;
/** Cells of snow or rubble an outlet pushes through. */
const COVER = 14;
/** Most cells an outlet searches for room, which bounds the lake it can fill. */
const SPREAD = 6000;
/** Cells moved per tick. */
const FLOW = 4;
const LIFT_X = 9;
const LIFT_Y = 10;

/** Cells of a disc, nearest first. */
function disc(r: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let d = 0; d <= r * r; d++) {
    for (let dy = r; dy >= -r; dy--) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy === d) out.push([dx, dy]);
  }
  return out;
}
const MOUTH = disc(6);

/** The cell an end lies in, or -1 while it hangs on the pump. */
export function hoseEnd(w: World, pump: number, end: number): number {
  return (end === HOSE.IN ? w.ents.mark[pump] : w.ents.nav[pump]) - 1;
}

function setEnd(w: World, pump: number, end: number, cell: number): void {
  if (end === HOSE.IN) w.ents.mark[pump] = cell + 1;
  else w.ents.nav[pump] = cell + 1;
}

/** Who holds an end of this pump's, or -1. */
export function hoseHolder(w: World, pump: number): number {
  return w.ents.ordT[pump] < 0 ? -1 : w.ents.ordT[pump] >> 1;
}

export function hoseHeldEnd(w: World, pump: number): number {
  return w.ents.ordT[pump] & 1;
}

function atPump(w: World, pump: number, x: number, y: number): boolean {
  const e = w.ents;
  return Math.abs(Fx.floor(e.x[pump]) - x) <= (PUMP_W >> 1) + 5 && Math.abs(Fx.floor(e.y[pump]) - y) <= (PUMP_H >> 1) + 5;
}

export interface HoseOffer {
  pump: number;
  end: number;
  act: number;
}

/** What the hose button would do for this worker, or null when there is no hose about. */
export function hoseOffer(w: World, id: number): HoseOffer | null {
  if (id < 0) return null;
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.PUMP || hoseHolder(w, i) !== id) continue;
    return { pump: i, end: hoseHeldEnd(w, i), act: atPump(w, i, x, y) ? HOSE_ACT.HANG : HOSE_ACT.LAY };
  }
  // An end lying about comes before the pump: it may well lie next to it.
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.PUMP || e.team[i] !== e.team[id] || hoseHolder(w, i) >= 0) continue;
    for (let end = 0; end < 2; end++) {
      const c = hoseEnd(w, i, end);
      if (c >= 0 && Math.abs((c % GRID_W) - x) <= LIFT_X && Math.abs((c >> 10) - y) <= LIFT_Y) return { pump: i, end, act: HOSE_ACT.LIFT };
    }
  }
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.PUMP || e.team[i] !== e.team[id] || hoseHolder(w, i) >= 0 || !atPump(w, i, x, y)) continue;
    // With both out, the one in the water is the one nobody can walk to: reel it in.
    const end = hoseEnd(w, i, HOSE.IN) >= 0 && hoseEnd(w, i, HOSE.OUT) < 0 ? HOSE.OUT : HOSE.IN;
    return { pump: i, end, act: HOSE_ACT.TAKE };
  }
  return null;
}

/** Takes, lays, lifts or hangs up a hose, whichever fits where the worker stands. */
export function useHose(w: World, id: number): boolean {
  const o = hoseOffer(w, id);
  if (!o) return false;
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  if (o.act === HOSE_ACT.TAKE || o.act === HOSE_ACT.LIFT) {
    e.ordT[o.pump] = id * 2 + o.end;
    setEnd(w, o.pump, o.end, y * GRID_W + x);
    pushEvent(w, EV.PICKUP, x, y, 0, e.team[id]);
  } else {
    e.ordT[o.pump] = -1;
    if (o.act === HOSE_ACT.HANG) setEnd(w, o.pump, o.end, -1);
    pushEvent(w, EV.DROP, x, y, 0, e.team[id]);
  }
  return true;
}

function reaches(w: World, pump: number, x: number, y: number): boolean {
  const dx = x - Fx.floor(w.ents.x[pump]);
  const dy = y - Fx.floor(w.ents.y[pump]);
  return dx * dx + dy * dy <= HOSE_LEN * HOSE_LEN;
}

/** Ends in a hand go with the hand, ends let go of sink to the ground. */
export function stepHose(w: World, pump: number): void {
  const e = w.ents;
  const by = hoseHolder(w, pump);
  const held = by >= 0 ? hoseHeldEnd(w, pump) : -1;
  if (by >= 0) {
    const x = Fx.floor(e.x[by]);
    const y = Fx.floor(e.y[by]);
    if (e.kind[by] !== EK.CLONK || e.team[by] !== e.team[pump]) {
      e.ordT[pump] = -1;
    } else if (!reaches(w, pump, x, y)) {
      // At its full length it slips out of the hand.
      e.ordT[pump] = -1;
      pushEvent(w, EV.DENY, x, y, 7, e.player[by]);
    } else {
      setEnd(w, pump, held, y * GRID_W + x);
    }
  }
  for (let end = 0; end < 2; end++) {
    if (end === held && e.ordT[pump] >= 0) continue;
    const c = hoseEnd(w, pump, end);
    if (c < 0) continue;
    const x = c % GRID_W;
    let y = c >> 10;
    for (let k = 0; k < 2 && y < GRID_H - 2 && SOLID[at(w, x, y + 1)] === 0 && reaches(w, pump, x, y + 1); k++) y++;
    if (y !== c >> 10) setEnd(w, pump, end, y * GRID_W + x);
  }
  if (e.timer[pump] > 0) e.timer[pump]--;
}

/** Whether a pump works through its hoses rather than just spraying water off. */
export function hosed(w: World, pump: number): boolean {
  return hoseEnd(w, pump, HOSE.IN) >= 0 || hoseEnd(w, pump, HOSE.OUT) >= 0;
}

function loose(m: number): boolean {
  return m === MAT.SNOW || m === MAT.ICE || m === MAT.SAND || m === MAT.EARTH_LOOSE;
}

/** Scratch for the search below: which search last saw a cell, and the cells to look at. */
const seen = new Int32Array(GRID_W * GRID_H);
let search = 0;
const queue = new Int32Array(SPREAD);

/**
 * The empty cells the next drops come out in, nearest first. Under water the
 * search goes through the water to its surface, so an outlet at the bottom of a
 * pit fills it evenly instead of heaping the water up over itself.
 */
function spouts(w: World, pump: number, out: number[]): void {
  out.length = 0;
  const e = w.ents;
  const c = hoseEnd(w, pump, HOSE.OUT);
  let x = Fx.floor(e.x[pump]) + (PUMP_W >> 1) + 3;
  let y = Fx.floor(e.y[pump]);
  if (c >= 0) {
    x = c % GRID_W;
    y = c >> 10;
    const by = hoseHolder(w, pump);
    // In a hand it is a jet, and it goes where the worker looks.
    if (by >= 0 && hoseHeldEnd(w, pump) === HOSE.OUT) x += e.facing[by] * 9;
  }
  // Snow and rubble that came down on it do not stop it, solid ground does.
  for (let k = 0; k < COVER && loose(at(w, x, y)); k++) y--;
  const top = y - HEAD;
  search++;
  let head = 0;
  let tail = 0;
  const look = (cx: number, cy: number): void => {
    if (cx < 1 || cx >= GRID_W - 1 || cy < 1 || cy < top || cy >= GRID_H - 1 || tail >= SPREAD || out.length >= FLOW) return;
    const i = cy * GRID_W + cx;
    if (seen[i] === search) return;
    seen[i] = search;
    const m = w.mat[i];
    if (SOLID[m] === 1) return;
    if (m === MAT.SKY || m === MAT.FIRE) out.push(i);
    queue[tail++] = i;
  };
  look(x, y);
  while (head < tail && out.length < FLOW) {
    const i = queue[head++];
    const cx = i % GRID_W;
    const cy = i >> 10;
    look(cx, cy + 1);
    look(cx - 1, cy);
    look(cx + 1, cy);
    look(cx, cy - 1);
  }
}

const drops: number[] = [];

/** Lava would be the end of any hose. */
function drawn(m: number): boolean {
  return LIQUID[m] === 1 && m !== MAT.LAVA;
}

/** One tick of a powered pump with a hose on it. The draw function finds liquid when no intake is laid. */
export function pumpThrough(w: World, pump: number, below: (k: number) => number): void {
  const c = hoseEnd(w, pump, HOSE.IN);
  let moved = 0;
  spouts(w, pump, drops);
  const n = c >= 0 ? MOUTH.length : 40;
  for (let k = 0; k < n && moved < drops.length; k++) {
    const from = c >= 0 ? ((c >> 10) + MOUTH[k][1]) * GRID_W + (c % GRID_W) + MOUTH[k][0] : below(k);
    if (from < 0 || from >= GRID_W * GRID_H) continue;
    const m = at(w, from % GRID_W, from >> 10);
    if (!drawn(m)) continue;
    const to = drops[moved];
    setCell(w, from % GRID_W, from >> 10, MAT.SKY);
    setCell(w, to % GRID_W, to >> 10, m);
    moved++;
  }
  if (moved > 0) w.ents.timer[pump] = 8;
}
