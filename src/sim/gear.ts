import { SAW_PRICE } from '../data/config';
import * as Fx from '../fx/fx';
import { CHUNK_KIND, MAT, SOLID } from '../data/materials';
import { catapultAt, fling, wound } from './catapult';
import type { Cost } from './costs';
import { at, setCell } from './grid';
import { EF, EK, EV, addStock, atHome, byHand, pushEvent, spawn, teamStock, type World } from './world';

/**
 * What a worker takes along.
 *
 * Four places, and more than four things worth having: an axe to fell with, a
 * hammer to mark out buildings, and whatever the trip is for - charges, props
 * to hold a roof up, rails. A chunk of ore travels on the shoulder and takes no
 * place. Gear is made at the base or in the powder house, and packed at home.
 */
export const GEAR = {
  NONE: 0,
  AXE: 1,
  HAMMER: 2,
  STICK: 3,
  KEG: 4,
  PROP: 5,
  RAIL: 6,
  FLINT: 7,
  SAW: 8,
} as const;
export const GEAR_COUNT = 9;
export const GEAR_NAMES = ['', 'Axe', 'Hammer', 'Charge', 'Keg', 'Prop', 'Rails', 'Flint', 'Saw'];
export const PACK = 4;

export interface Recipe {
  cost: Cost[];
  /** How many one run makes. */
  n: number;
  /** Whether it takes a powder house. */
  powder: boolean;
  /** Bought ready made for this many coins, instead of made at the bench. */
  coins?: number;
}

export const RECIPES: Record<number, Recipe> = {
  [GEAR.AXE]: { cost: [{ kind: CHUNK_KIND.METAL, n: 1 }, { kind: CHUNK_KIND.WOOD, n: 1 }], n: 1, powder: false },
  [GEAR.HAMMER]: { cost: [{ kind: CHUNK_KIND.METAL, n: 1 }, { kind: CHUNK_KIND.WOOD, n: 1 }], n: 1, powder: false },
  [GEAR.STICK]: { cost: [{ kind: CHUNK_KIND.BRIM, n: 1 }, { kind: CHUNK_KIND.COAL, n: 1 }], n: 2, powder: true },
  [GEAR.KEG]: { cost: [{ kind: CHUNK_KIND.BRIM, n: 2 }, { kind: CHUNK_KIND.COAL, n: 1 }, { kind: CHUNK_KIND.WOOD, n: 1 }], n: 1, powder: true },
  [GEAR.PROP]: { cost: [{ kind: CHUNK_KIND.WOOD, n: 1 }], n: 2, powder: false },
  [GEAR.RAIL]: { cost: [{ kind: CHUNK_KIND.METAL, n: 1 }, { kind: CHUNK_KIND.WOOD, n: 1 }], n: 2, powder: false },
  [GEAR.FLINT]: { cost: [{ kind: CHUNK_KIND.BRIM, n: 1 }, { kind: CHUNK_KIND.COAL, n: 1 }], n: 3, powder: false },
  [GEAR.SAW]: { cost: [], n: 1, powder: false, coins: SAW_PRICE },
};

/** Blast radius of each kind of charge, in cells. */
export const YIELD_RADIUS: Record<number, number> = { [GEAR.STICK]: 18, [GEAR.KEG]: 28, [GEAR.FLINT]: 11 };

export function hasGear(w: World, id: number, g: number): boolean {
  for (let k = 0; k < PACK; k++) if (w.pack[id * PACK + k] === g) return true;
  return false;
}

export function giveGear(w: World, id: number, g: number): boolean {
  for (let k = 0; k < PACK; k++) {
    if (w.pack[id * PACK + k] !== GEAR.NONE) continue;
    w.pack[id * PACK + k] = g;
    return true;
  }
  return false;
}

export function useGear(w: World, id: number, g: number): boolean {
  for (let k = PACK - 1; k >= 0; k--) {
    if (w.pack[id * PACK + k] !== g) continue;
    w.pack[id * PACK + k] = GEAR.NONE;
    return true;
  }
  return false;
}

export function inStore(w: World, team: number, g: number): number {
  return w.gear[team * GEAR_COUNT + g];
}

function home(w: World, id: number): boolean {
  const e = w.ents;
  return atHome(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id]));
}

function deny(w: World, id: number, why: number): boolean {
  const e = w.ents;
  if (id >= 0) pushEvent(w, EV.DENY, Fx.floor(e.x[id]), Fx.floor(e.y[id]), why, 0);
  return false;
}

/** Packs one piece of gear from the base's store. */
export function equip(w: World, id: number, g: number): boolean {
  if (g <= GEAR.NONE || g >= GEAR_COUNT || id < 0) return false;
  const slot = w.ents.team[id] * GEAR_COUNT + g;
  if (!home(w, id) || w.gear[slot] < 1 || !giveGear(w, id, g)) return deny(w, id, 6);
  w.gear[slot]--;
  pushEvent(w, EV.PICKUP, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), CHUNK_KIND.METAL, w.ents.team[id]);
  return true;
}

/** Puts what is in a place of the pack back into the store. */
export function stow(w: World, id: number, place: number): boolean {
  if (id < 0 || place < 0 || place >= PACK) return false;
  const g = w.pack[id * PACK + place];
  if (g === GEAR.NONE) return false;
  if (!home(w, id)) return deny(w, id, 6);
  w.pack[id * PACK + place] = GEAR.NONE;
  w.gear[w.ents.team[id] * GEAR_COUNT + g]++;
  return true;
}

function standing(w: World, team: number, kind: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) if (e.kind[i] === kind && e.team[i] === team) return true;
  return false;
}

/** Orders a piece of gear made. The material is taken now, the work takes a while. */
export function make(w: World, team: number, g: number): boolean {
  const r = RECIPES[g];
  if (r === undefined || w.queue[team * GEAR_COUNT + g] >= 5) return false;
  if (r.coins !== undefined) {
    if (w.coins[team] < r.coins) return false;
    w.coins[team] -= r.coins;
    w.gear[team * GEAR_COUNT + g] += r.n;
    const flag = w.teamFlag[team];
    if (flag >= 0) pushEvent(w, EV.TRADE, Fx.floor(w.ents.x[flag]), Fx.floor(w.ents.y[flag]), g, team);
    return true;
  }
  if (r.powder && !standing(w, team, EK.LAB)) return false;
  for (const c of r.cost) if (teamStock(w, team, c.kind) < c.n) return false;
  for (const c of r.cost) addStock(w, team, c.kind, -c.n);
  w.queue[team * GEAR_COUNT + g]++;
  return true;
}

const WORK = 150;

/** One tick of a team's bench. A powder house with power works three times as fast. */
export function stepBench(w: World, team: number, fast: boolean): void {
  for (let g = 1; g < GEAR_COUNT; g++) {
    const q = team * GEAR_COUNT + g;
    if (w.queue[q] === 0) continue;
    w.bench[team] += RECIPES[g].powder && fast ? 3 : 1;
    if (w.bench[team] < WORK) return;
    w.bench[team] = 0;
    w.queue[q]--;
    w.gear[q] += RECIPES[g].n;
    const flag = w.teamFlag[team];
    if (flag >= 0) pushEvent(w, EV.TRADE, Fx.floor(w.ents.x[flag]), Fx.floor(w.ents.y[flag]), g, team);
    return;
  }
}

/** A flint that never strikes anything, sunk in a deep lake say, is spent after this. */
const FLINT_LIFE = 600;

/** Cells of ground dug by hand for each flint found in it, on average. */
const FLINT_IN_ROCK = 700;
const FLINT_IN_EARTH = 2200;

/** Whoever digs by hand now and then turns up a flint, if there is room in the pack. */
export function findFlint(w: World, id: number, material: number, cells: number): void {
  const per = material === MAT.ROCK ? FLINT_IN_ROCK : material === MAT.EARTH ? FLINT_IN_EARTH : 0;
  if (per === 0 || cells <= 0 || !byHand(w, id) || w.rng.int(per) >= cells) return;
  if (giveGear(w, id, GEAR.FLINT)) pushEvent(w, EV.FLINT, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), GEAR.FLINT, w.ents.player[id]);
}

// --- using it ------------------------------------------------------------------

/** Lights a charge out of the pack and lets it drop in front of the worker. */
export function setCharge(w: World, id: number, g: number, fuse: number, sx = 0, sy = 0): boolean {
  if (!hasGear(w, id, g)) return deny(w, id, 0);
  const engine = byHand(w, id) ? catapultAt(w, id) : -1;
  // Still winding up: better no charge than one at your feet.
  if (engine >= 0 && !wound(w, engine)) return false;
  const d = spawn(w, EK.DYNAMITE);
  if (d < 0) return false;
  useGear(w, id, g);
  const e = w.ents;
  e.team[d] = e.team[id];
  e.item[d] = g;
  e.x[d] = e.x[id] + e.facing[id] * Fx.of(5);
  e.y[d] = e.y[id];
  e.vx[d] = e.facing[id] * Fx.ratio(6, 10);
  e.vy[d] = -Fx.ratio(4, 10);
  e.aux[d] = g === GEAR.KEG ? fuse + 60 : fuse;
  if (g === GEAR.FLINT) {
    // Thrown, not laid: it has no fuse and goes off on whatever it strikes.
    const dir = sx !== 0 ? sx : e.facing[id];
    e.x[d] = e.x[id];
    e.y[d] = e.y[id] - Fx.of(1);
    e.vx[d] = dir * Fx.ratio(42, 10);
    e.vy[d] = sy > 0 ? Fx.ratio(15, 10) : sy < 0 ? -Fx.ratio(38, 10) : -Fx.ratio(21, 10);
    e.aux[d] = FLINT_LIFE;
    if (engine >= 0) fling(w, engine, d, dir, sy);
    pushEvent(w, EV.DROP, Fx.floor(e.x[d]), Fx.floor(e.y[d]), CHUNK_KIND.COAL, e.team[id]);
    return true;
  }
  // Set from a wall or a ladder it is wedged into the rock, not dropped down
  // the shaft to go off where it does nobody any good.
  if ((e.flags[id] & EF.GROUNDED) === 0) {
    const cx = Fx.floor(e.x[id]);
    const cy = Fx.floor(e.y[id]);
    for (let r = 4; r <= 10 && e.vx[d] !== 0; r++) {
      for (let k = 1; k >= -1; k -= 2) {
        if (SOLID[at(w, cx + e.facing[id] * k * r, cy)] === 0) continue;
        e.x[d] = Fx.of(cx + e.facing[id] * k * (r - 1));
        e.vx[d] = 0;
        e.vy[d] = 0;
        e.flags[d] |= EF.CLIMBING;
        break;
      }
    }
  }
  if (engine >= 0) fling(w, engine, d, sx !== 0 ? sx : e.facing[id], sy);
  pushEvent(w, EV.FUSE, Fx.floor(e.x[d]), Fx.floor(e.y[d]), e.aux[d], e.team[id]);
  return true;
}

const PROP_REACH = 44;

/** Roof and floor a prop would reach from a point, or null where none would fit. */
export function propSpan(w: World, x: number, y: number): [number, number] | null {
  let top = y;
  let bot = y;
  while (y - top < PROP_REACH && SOLID[at(w, x, top)] === 0) top--;
  while (bot - y < PROP_REACH && SOLID[at(w, x, bot)] === 0) bot++;
  // Under the open sky there is nothing to hold up.
  if (SOLID[at(w, x, top)] === 0 || SOLID[at(w, x, bot)] === 0 || bot - top > PROP_REACH) return null;
  return [top, bot];
}

/** Wedges a timber prop between floor and roof where the worker stands. */
export function setProp(w: World, id: number): boolean {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  if (!hasGear(w, id, GEAR.PROP)) return deny(w, id, 0);
  const span = propSpan(w, x, Fx.floor(e.y[id]));
  if (span === null) return deny(w, id, 3);
  const [top, bot] = span;
  useGear(w, id, GEAR.PROP);
  for (let yy = top + 1; yy < bot; yy++) {
    for (let xx = x - 1; xx <= x + 1; xx++) if (SOLID[at(w, xx, yy)] === 0) setCell(w, xx, yy, MAT.PROP);
  }
  pushEvent(w, EV.PLACE, x, bot, CHUNK_KIND.WOOD, e.team[id]);
  return true;
}

const RAIL_LEN = 48;

/** Lays a length of track along the floor, the way the worker faces, over small steps. */
export function layRails(w: World, id: number): boolean {
  const e = w.ents;
  if (!hasGear(w, id, GEAR.RAIL)) return deny(w, id, 0);
  const dir = e.facing[id];
  let y = Fx.floor(e.y[id]);
  let laid = 0;
  for (let k = 0; k < RAIL_LEN; k++) {
    const x = Fx.floor(e.x[id]) + dir * k;
    while (SOLID[at(w, x, y)] === 1 && k > 0) y--;
    let drop = 0;
    while (SOLID[at(w, x, y + 1)] === 0 && drop < 12) {
      y++;
      drop++;
    }
    if (drop >= 12) break;
    if (at(w, x, y) !== MAT.RAIL) {
      setCell(w, x, y, MAT.RAIL);
      laid++;
    }
  }
  if (laid < 6) return deny(w, id, 3);
  useGear(w, id, GEAR.RAIL);
  pushEvent(w, EV.PLACE, Fx.floor(e.x[id]), y, CHUNK_KIND.METAL, e.team[id]);
  return true;
}
