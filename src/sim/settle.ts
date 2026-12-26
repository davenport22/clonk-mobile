import { coldness, stepSeason } from './season';
import { noteBuilt } from './plans';
import { loadOf, roomFor, shoulder, unload } from './load';
import { XP, gain } from './skill';
import * as Fx from '../fx/fx';
import {
  ENGINE_COAL, ENGINE_H, ENGINE_POWER, ENGINE_W, BATTERY_CHARGE, BATTERY_H, BATTERY_W, CLONK_H, ELEVATOR_LEN, ELEVATOR_W, FOUNDRY_H, FOUNDRY_W, GRID_H, GRID_W, LAB_H, LAB_W, LAND_LEVEL, SAWMILL_H, SAWMILL_W,
  MAST_H, MAST_W, PUMP_H, PUMP_W,  TURBINE_H, TURBINE_W,
} from '../data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, DIGGABLE, LIQUID, MAT, SOLID } from '../data/materials';
import { CLIMATE, climateOf } from './climate';
import { gridOf } from './wires';
import { hosed, pumpThrough, stepHose } from './hose';
import { BATTERY_COST, ENGINE_COST, ELEVATOR_COST, FOUNDRY_COST, LAB_COST, MAST_COST, PUMP_COST, SAWMILL_COST, TURBINE_COST, type Cost } from './costs';
import { GEAR, hasGear, stepBench } from './gear';
import { at, setCell } from './grid';
import { hash2 } from './rng';
import { EK, EV, addStock, atHome, despawn, pushEvent, spawn, teamStock, type World } from './world';

/**
 * Settling: construction sites, trade, power, weather and the forest.
 *
 * A building is not bought, it is put up. Marking one out costs nothing and
 * leaves a site; whoever is free carries the material there from the base, a
 * chunk at a time, and when the last piece arrives the building stands.
 */

const COSTS: Record<number, Cost[]> = {
  [EK.SAWMILL]: SAWMILL_COST,
  [EK.FOUNDRY]: FOUNDRY_COST,
  [EK.TURBINE]: TURBINE_COST,
  [EK.LAB]: LAB_COST,
  [EK.PUMP]: PUMP_COST,
  [EK.BATTERY]: BATTERY_COST,
  [EK.ENGINE]: ENGINE_COST,
  [EK.MAST]: MAST_COST,
};

/** Width and height of each building that stands on a plot. */
export const SIZE: Record<number, [number, number]> = {
  [EK.SAWMILL]: [SAWMILL_W, SAWMILL_H],
  [EK.FOUNDRY]: [FOUNDRY_W, FOUNDRY_H],
  [EK.TURBINE]: [TURBINE_W, TURBINE_H],
  [EK.LAB]: [LAB_W, LAB_H],
  [EK.PUMP]: [PUMP_W, PUMP_H],
  [EK.BATTERY]: [BATTERY_W, BATTERY_H],
  [EK.ENGINE]: [ENGINE_W, ENGINE_H],
  [EK.MAST]: [MAST_W, MAST_H],
};

/** Everything a hammer can mark out, in the order it makes sense. */
export const BUILDINGS: number[] = [EK.SAWMILL, EK.FOUNDRY, EK.TURBINE, EK.ENGINE, EK.LAB, EK.ELEVATOR, EK.PUMP, EK.BATTERY, EK.MAST];
export const BUILDING_NAMES: Record<number, string> = {
  [EK.SAWMILL]: 'Sawmill',
  [EK.FOUNDRY]: 'Foundry',
  [EK.TURBINE]: 'Wind turbine',
  [EK.LAB]: 'Powder house',
  [EK.ELEVATOR]: 'Lift',
  [EK.PUMP]: 'Pump',
  [EK.BATTERY]: 'Battery',
  [EK.ENGINE]: 'Steam engine',
  [EK.MAST]: 'Power mast',
  [EK.LORRY]: 'Lorry',
  [EK.BOAT]: 'Boat',
  [EK.BALLOON]: 'Balloon',
  [EK.CATAPULT]: 'Catapult',
};
/** The ones that run on power. */
export const CONSUMERS: number[] = [EK.SAWMILL, EK.FOUNDRY, EK.LAB, EK.ELEVATOR, EK.PUMP];

export function costOf(kind: number): Cost[] {
  return COSTS[kind] ?? ELEVATOR_COST;
}

/** How many of a kind a site still lacks. */
export function lacks(w: World, site: number, kind: number): number {
  for (const c of costOf(w.ents.aux2[site])) {
    if (c.kind === kind) return Math.max(0, c.n - w.lorryStore[site * CHUNK_KIND_COUNT + kind]);
  }
  return 0;
}

/** The team's oldest open site, or -1. */
export function openSite(w: World, team: number): number {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.SITE && e.team[i] === team) return i;
  return -1;
}

export function countOf(w: World, team: number, kind: number): number {
  const e = w.ents;
  let n = 0;
  for (let i = 0; i < w.entCount; i++) if (e.kind[i] === kind && e.team[i] === team) n++;
  return n;
}

function deny(w: World, x: number, y: number, why: number): boolean {
  pushEvent(w, EV.DENY, x, y, why, 0);
  return false;
}

/** How much of a rise a crew levels when it builds, in cells. */
const LEVEL = 6;

/**
 * What is wrong with a plot whose floor would lie at this height: 0 nothing,
 * 1 something in the way, 2 no ground. Humps, hollows and trees are not in the
 * way; they are cleared when the building goes up.
 */
export function plotTrouble(w: World, cx: number, feet: number, kind: number): number {
  const hw = SIZE[kind][0] >> 1;
  const h = SIZE[kind][1];
  if (cx - hw < 2 || cx + hw > GRID_W - 3 || feet - h < 2 || feet > GRID_H - 12) return 1;
  let ground = 0;
  for (let x = cx - hw; x <= cx + hw; x++) {
    let held = false;
    for (let yy = feet + 1; yy <= feet + LEVEL; yy++) if (SOLID[at(w, x, yy)] === 1) held = true;
    if (held) ground++;
    for (let yy = feet - h + 1; yy <= feet; yy++) {
      const m = at(w, x, yy);
      if (LIQUID[m] === 1) return 1;
      if (SOLID[m] === 1 && m !== MAT.WOOD && (yy <= feet - LEVEL || DIGGABLE[m] === 0)) return 1;
    }
  }
  if (ground * 10 < (hw * 2 + 1) * 7) return 2;
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    const k = e.kind[i];
    if (k !== EK.FLAG && SIZE[k] === undefined) continue;
    const other = k === EK.FLAG ? 15 : SIZE[k][0] >> 1;
    if (Math.abs(Fx.floor(e.x[i]) - cx) < hw + other + 2 && Math.abs(Fx.floor(e.y[i]) - feet) < 44) return 1;
  }
  return 0;
}

/** Marks out a building where the worker stands, or on a plot chosen beforehand, as a cell. */
export function placeSite(w: World, worker: number, kind: number, plot = -1): boolean {
  const e = w.ents;
  const team = e.team[worker];
  const cx = plot >= 0 ? plot % GRID_W : Fx.floor(e.x[worker]);
  const feet = plot >= 0 ? plot >> 10 : Fx.floor(e.y[worker]) + (CLONK_H >> 1);
  const cy = feet - (CLONK_H >> 1);
  if (kind !== EK.ELEVATOR && SIZE[kind] === undefined) return false;
  if (openSite(w, team) >= 0) return deny(w, cx, feet, 4);
  if (!hasGear(w, worker, GEAR.HAMMER)) return deny(w, cx, feet, 0);

  let y = cy;
  if (kind === EK.ELEVATOR) {
    y = cy - (CLONK_H >> 1);
    let free = 0;
    for (let yy = y; yy < y + ELEVATOR_LEN && yy < GRID_H - 1; yy++) {
      let open = true;
      for (let x = cx - (ELEVATOR_W >> 1); x <= cx + (ELEVATOR_W >> 1); x++) if (SOLID[at(w, x, yy)] === 1) open = false;
      if (open) free++;
    }
    if (free * 10 < ELEVATOR_LEN * 7) return deny(w, cx, feet, 3);
  } else {
    const why = plotTrouble(w, cx, feet, kind);
    if (why > 0) return deny(w, cx, feet, why);
    const h = SIZE[kind][1];
    y = feet - (h >> 1) + 1;
  }

  const id = spawn(w, EK.SITE);
  if (id < 0) return false;
  e.team[id] = team;
  e.x[id] = Fx.of(cx);
  e.y[id] = Fx.of(y);
  e.aux2[id] = kind;
  // Where a carrier has to stand.
  e.ordX[id] = cx;
  e.ordY[id] = cy;
  pushEvent(w, EV.PLACE, cx, feet, CHUNK_KIND.WOOD, team);
  return true;
}

/** Turns a fully supplied site into its building. */
function finish(w: World, site: number): void {
  const e = w.ents;
  const kind = e.aux2[site];
  const cx = Fx.floor(e.x[site]);
  const cy = Fx.floor(e.y[site]);
  for (let k = 0; k < CHUNK_KIND_COUNT; k++) w.lorryStore[site * CHUNK_KIND_COUNT + k] = 0;
  e.kind[site] = kind;
  noteBuilt(w, e.team[site], kind);
  e.aux2[site] = 0;
  e.timer[site] = 0;
  if (kind === EK.ELEVATOR) {
    e.aux[site] = e.y[site];
  } else {
    const hw = SIZE[kind][0] >> 1;
    const h = SIZE[kind][1];
    const floor = e.ordY[site] + (CLONK_H >> 1);
    for (let x = cx - hw; x <= cx + hw; x++) {
      for (let y = floor - h + 1; y < floor; y++) if (at(w, x, y) !== MAT.STRUCT) setCell(w, x, y, MAT.SKY);
      setCell(w, x, floor, MAT.STRUCT);
      // Fill the hollows underneath, so it stands on something.
      for (let y = floor + 1; y <= floor + LEVEL && SOLID[at(w, x, y)] === 0; y++) setCell(w, x, y, MAT.EARTH);
    }
  }
  pushEvent(w, EV.BUILD, cx, cy, kind, e.team[site]);
}

/** Whether a worker is close enough to a site to put its load down there. */
function atSite(w: World, site: number, id: number): boolean {
  const e = w.ents;
  const dx = Fx.floor(e.x[id]) - e.ordX[site];
  const dy = Fx.floor(e.y[id]) - e.ordY[site];
  return dx >= -9 && dx <= 9 && dy >= -14 && dy <= 14;
}

/** A worker carrying something a site lacks adds it by walking up to it. */
export function supply(w: World, id: number): void {
  const e = w.ents;
  let item = e.carry[id];
  if (item < 0) return;
  const site = openSite(w, e.team[id]);
  while (item >= 0 && (site < 0 || lacks(w, site, e.item[item]) === 0)) {
    // Nothing left to build with it: an outbound load is an ordinary one again.
    e.aux[item] = 0;
    item = e.carry[item];
  }
  if (item < 0 || !atSite(w, site, id)) return;
  const kind = e.item[item];
  w.lorryStore[site * CHUNK_KIND_COUNT + kind]++;
  unload(w, id, item);
  despawn(w, item);
  gain(w, id, XP.SUPPLY);
  pushEvent(w, EV.LOAD, e.ordX[site], e.ordY[site], kind, e.team[id]);
  for (const c of costOf(e.aux2[site])) if (lacks(w, site, c.kind) > 0) return;
  finish(w, site);
  gain(w, id, XP.BUILT);
}

/** The first kind a site lacks that the base has in stock, or -1. */
export function drawable(w: World, team: number, site: number): number {
  const e = w.ents;
  for (const c of costOf(e.aux2[site])) {
    let need = lacks(w, site, c.kind);
    for (let i = 0; i < w.entCount; i++) {
      // Already on someone's shoulder, on its way.
      if (e.kind[i] !== EK.CLONK || e.team[i] !== team) continue;
      for (let item = e.carry[i]; item >= 0; item = e.carry[item]) if (e.item[item] === c.kind) need--;
    }
    if (need > 0 && teamStock(w, team, c.kind) > 0) return c.kind;
  }
  return -1;
}

/** Takes a chunk a site needs out of the base's stock, onto the worker's shoulder. */
export function takeSupply(w: World, id: number): boolean {
  const e = w.ents;
  const team = e.team[id];
  if (loadOf(w, id) >= roomFor(w, id) || !atHome(w, team, Fx.floor(e.x[id]), Fx.floor(e.y[id]))) return false;
  const site = openSite(w, team);
  if (site < 0) return false;
  const kind = drawable(w, team, site);
  if (kind < 0) return false;
  const item = spawn(w, EK.ITEM);
  if (item < 0) return false;
  addStock(w, team, kind, -1);
  e.item[item] = kind;
  e.x[item] = e.x[id];
  e.y[item] = e.y[id];
  // Marked outbound, or the base would take it straight back.
  e.aux[item] = 1;
  shoulder(w, id, item);
  pushEvent(w, EV.PICKUP, Fx.floor(e.x[id]), Fx.floor(e.y[id]), kind, team);
  return true;
}

// --- trade -------------------------------------------------------------------

/** Coins for one chunk sold, by kind. Gold is what the round is about, and not for sale. */
export const SELL = [2, 3, 0, 9, 2, 1, 3, 1];
/** Coins for one chunk bought. Zero: not on offer. */
export const BUY = [4, 6, 0, 15, 4, 3, 7, 2];

export function sell(w: World, team: number, kind: number, n: number): boolean {
  if (kind < 0 || kind >= CHUNK_KIND_COUNT || SELL[kind] === 0 || n < 1 || teamStock(w, team, kind) < n) return false;
  addStock(w, team, kind, -n);
  w.coins[team] += SELL[kind] * n;
  const flag = w.teamFlag[team];
  if (flag >= 0) pushEvent(w, EV.TRADE, Fx.floor(w.ents.x[flag]), Fx.floor(w.ents.y[flag]), kind, team);
  return true;
}

export function buy(w: World, team: number, kind: number, n: number): boolean {
  if (kind < 0 || kind >= CHUNK_KIND_COUNT || BUY[kind] === 0 || n < 1 || w.coins[team] < BUY[kind] * n) return false;
  w.coins[team] -= BUY[kind] * n;
  addStock(w, team, kind, n);
  const flag = w.teamFlag[team];
  if (flag >= 0) pushEvent(w, EV.TRADE, Fx.floor(w.ents.x[flag]), Fx.floor(w.ents.y[flag]), kind, team);
  return true;
}

// --- power -------------------------------------------------------------------

/** Wind, 0 to 100, drifting towards a new strength every half minute. There are lulls. */
export function wind(w: World): number {
  const span = 900;
  const k = Fx.idiv(w.tick, span);
  const f = w.tick % span;
  const a = hash2(k, 5, w.seed) % 101;
  const b = hash2(k + 1, 5, w.seed) % 101;
  return Math.min(100, Fx.idiv(a * (span - f) + b * f, span) + (raining(w) ? 25 : 0));
}

/** What one turbine makes: nothing in a lull, two units in a good wind. */
function perTurbine(w: World): number {
  const v = wind(w);
  return v < 15 ? 0 : v < 50 ? 1 : 2;
}

/** What a machine puts into its line right now, batteries aside. */
function output(w: World, id: number): number {
  const kind = w.ents.kind[id];
  return kind === EK.TURBINE ? perTurbine(w) : kind === EK.ENGINE && w.ents.timer[id] > 0 ? ENGINE_POWER : 0;
}

/** Power units all of a team's turbines and engines make. */
export function powerOf(w: World, team: number): number {
  const e = w.ents;
  let n = 0;
  for (let i = 0; i < w.entCount; i++) if (e.team[i] === team) n += output(w, i);
  return n;
}

/**
 * An engine takes a lump of coal from the store whenever the wind alone does
 * not carry the machines that are switched on. It can be switched off itself.
 */
export function stepEngine(w: World, id: number): void {
  const e = w.ents;
  if (e.timer[id] > 0) {
    e.timer[id]--;
    return;
  }
  const team = e.team[id];
  if (w.tick % 30 !== 0 || (w.off[team] & (1 << EK.ENGINE)) !== 0 || teamStock(w, team, CHUNK_KIND.COAL) < 1) return;
  const g = gridOf(w, team);
  const mine = g.net[g.nodes.indexOf(id)];
  let need = 0;
  for (let k = 0; k < g.nodes.length; k++) {
    if (g.net[k] !== mine) continue;
    const kind = e.kind[g.nodes[k]];
    if (CONSUMERS.includes(kind) && (w.off[team] & (1 << kind)) === 0) need++;
    need -= output(w, g.nodes[k]);
  }
  if (need <= 0) return;
  addStock(w, team, CHUNK_KIND.COAL, -1);
  e.timer[id] = ENGINE_COAL;
}

/** Consumers a team has switched on. */
export function demandOf(w: World, team: number): number {
  let n = 0;
  for (const k of CONSUMERS) if ((w.off[team] & (1 << k)) === 0) n += countOf(w, team, k);
  return n;
}

/** What a team can draw right now: wind, topped up from batteries while they last. */
export function supplyOf(w: World, team: number): number {
  return powerOf(w, team) + (w.charge[team] > 0 ? countOf(w, team, EK.BATTERY) * 2 : 0);
}

/** Whether a consumer gets power. Shared out along its line, oldest first among those switched on. */
export function powered(w: World, id: number): boolean {
  const e = w.ents;
  const team = e.team[id];
  if ((w.off[team] & (1 << e.kind[id])) !== 0) return false;
  const g = gridOf(w, team);
  const mine = g.net[g.nodes.indexOf(id)];
  let left = 0;
  let ahead = 0;
  for (let k = 0; k < g.nodes.length; k++) {
    if (g.net[k] !== mine) continue;
    const kind = e.kind[g.nodes[k]];
    left += output(w, g.nodes[k]);
    if (kind === EK.BATTERY) left += w.charge[team] > 0 ? 2 : 0;
    else if (g.nodes[k] < id && CONSUMERS.includes(kind) && (w.off[team] & (1 << kind)) === 0) ahead++;
  }
  return left > ahead;
}

/**
 * Once a second: batteries take what is left over on their line and give what
 * is missing on it. A line without a battery keeps nothing.
 */
function stepPower(w: World, team: number): void {
  const e = w.ents;
  const g = gridOf(w, team);
  const made: number[] = [];
  const store: number[] = [];
  g.nodes.forEach((id, k) => {
    const n = g.net[k];
    const kind = e.kind[id];
    made[n] = made[n] ?? 0;
    store[n] = store[n] ?? 0;
    made[n] += output(w, id);
    if (kind === EK.BATTERY) store[n]++;
    else if (CONSUMERS.includes(kind) && (w.off[team] & (1 << kind)) === 0) made[n]--;
  });
  let net = 0;
  let room = 0;
  for (let n = 0; n < made.length; n++) {
    if (store[n] === 0) continue;
    net += made[n];
    room += store[n] * BATTERY_CHARGE;
  }
  w.charge[team] = Fx.clamp(w.charge[team] + net, 0, room);
}

/**
 * A running pump lifts water out of everything open below and around it. With
 * no hose on it the water is sprayed off, slowly and to nobody's use; with one,
 * it goes where the hose leads (hose.ts).
 */
export function stepPump(w: World, id: number): void {
  stepHose(w, id);
  if (!powered(w, id)) return;
  const e = w.ents;
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  if (hosed(w, id)) {
    pumpThrough(w, id, (k) => {
      const x = cx + (hash2(w.tick, k * 2 + 1, id) % 181) - 90;
      const y = cy + (hash2(w.tick, k * 2 + 2, id) % 170);
      return x > 0 && x < GRID_W && y > 0 && y < GRID_H ? y * GRID_W + x : -1;
    });
    return;
  }
  for (let k = 0; k < 40; k++) {
    const x = cx + (hash2(w.tick, k * 2 + 1, id) % 181) - 90;
    const y = cy + (hash2(w.tick, k * 2 + 2, id) % 170);
    if (x > 0 && x < GRID_W && y > 0 && y < GRID_H && at(w, x, y) === MAT.WATER) setCell(w, x, y, MAT.SKY);
  }
}

// --- weather and forest --------------------------------------------------------

const SKY_CYCLE = 5400;
const SHOWER = 1200;

/** Showers come round every three minutes or so, at a moment that differs each time. */
export function raining(w: World): boolean {
  const climate = climateOf(w);
  if (climate === CLIMATE.DESERT || climate === CLIMATE.FIRE) return false;
  const k = Fx.idiv(w.tick, SKY_CYCLE);
  const start = 1800 + (hash2(k, 11, w.seed) % (SKY_CYCLE - SHOWER - 1800));
  const t = w.tick - k * SKY_CYCLE;
  return t >= start && t < start + SHOWER;
}

/** First cell from the sky down that rain would hit. */
export function skyfall(w: World, x: number): number {
  let y = 0;
  while (y < GRID_H - 1 && (at(w, x, y) === MAT.SKY || at(w, x, y) === MAT.LADDER)) y++;
  return y;
}

/** Snow settles where it falls, up to a depth, and leaves a base its doorstep. */
export function snowOn(w: World, x: number, y: number, most = 9): void {
  if (y < 2 || SOLID[at(w, x, y)] === 0) return;
  let deep = 0;
  while (at(w, x, y + deep) === MAT.SNOW) deep++;
  if (deep >= most) return;
  for (let t = 0; t < w.teamCount; t++) if (Math.abs(Fx.floor(w.ents.x[w.teamFlag[t]]) - x) < 40) return;
  // Nobody is snowed in for standing still.
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.CLONK && Math.abs(Fx.floor(e.x[i]) - x) < 6 && Math.abs(Fx.floor(e.y[i]) - y) < 12) return;
  setCell(w, x, y - 1, MAT.SNOW);
}

function stepRain(w: World): void {
  const snow = climateOf(w) === CLIMATE.FROST || coldness(w) >= 50;
  for (let k = 0; k < 6; k++) {
    const x = hash2(w.tick, k + 21, w.seed) % GRID_W;
    const y = skyfall(w, x);
    const m = at(w, x, y);
    if (m === MAT.FIRE) setCell(w, x, y, MAT.SKY);
    else if (m === MAT.LAVA) setCell(w, x, y, MAT.ROCK);
    // A drop in six stays: enough to fill a shaft left open for an hour's
    // rain, not enough to drown a base in one shower.
    else if (snow) snowOn(w, x, y, coldness(w) > 0 ? 2 : 9);
    else if (k === 0 && y > 1 && y > LAND_LEVEL - 34 && SOLID[m] === 1) setCell(w, x, y - 1, MAT.WATER);
  }
}

/** Height a sapling grows to, in cells. */
const TRUNK = 22;

/** Puts a sapling down now and then where a forest would have one. */
function seedForest(w: World): void {
  const x = 30 + (hash2(w.tick, 31, w.seed) % (GRID_W - 60));
  const y = skyfall(w, x);
  if (at(w, x, y) !== MAT.EARTH || at(w, x - 3, y) !== MAT.EARTH || at(w, x + 3, y) !== MAT.EARTH) return;
  for (let yy = y - 40; yy < y + 4; yy += 2) {
    for (let xx = x - 24; xx <= x + 24; xx += 2) {
      const m = at(w, xx, yy);
      if (m === MAT.WOOD || m === MAT.LEAVES || m === MAT.STRUCT) return;
    }
  }
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    const k = e.kind[i];
    if (k !== EK.FLAG && k !== EK.SITE && k !== EK.SAPLING && SIZE[k] === undefined) continue;
    if (Math.abs(Fx.floor(e.x[i]) - x) < 34) return;
  }
  const id = spawn(w, EK.SAPLING);
  if (id < 0) return;
  e.x[id] = Fx.of(x);
  e.y[id] = Fx.of(y);
  e.team[id] = 255;
}

/** A sapling grows a cell at a time, faster in the rain, and stops if it is cut. */
export function stepSapling(w: World, id: number): void {
  const e = w.ents;
  e.timer[id] += raining(w) ? 3 : 1;
  if (e.timer[id] < 60) return;
  e.timer[id] = 0;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  const h = e.aux[id] + 1;
  if (SOLID[at(w, x, y)] === 0 || (h > 1 && at(w, x, y - 1) !== MAT.WOOD)) {
    despawn(w, id);
    return;
  }
  e.aux[id] = h;
  for (let dx = 0; dx < (h > 8 ? 3 : 2); dx++) {
    for (let yy = y - h; yy < y; yy++) {
      const m = at(w, x + dx, yy);
      if (m === MAT.SKY || m === MAT.LEAVES) setCell(w, x + dx, yy, MAT.WOOD);
    }
  }
  const r = 2 + (h >> 2);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r || (hash2(x + dx, y - h + dy, 3) & 7) === 0) continue;
      if (at(w, x + dx, y - h + dy) === MAT.SKY) setCell(w, x + dx, y - h + dy, MAT.LEAVES);
    }
  }
  if (h >= TRUNK) despawn(w, id);
}

export function stepWorld(w: World): void {
  if (raining(w)) stepRain(w);
  stepSeason(w);
  if (w.tick % 240 === 0) seedForest(w);
  for (let t = 0; t < w.teamCount; t++) {
    if (w.tick % 30 === 0) stepPower(w, t);
    let fast = false;
    for (let i = 0; i < w.entCount && !fast; i++) if (w.ents.kind[i] === EK.LAB && w.ents.team[i] === t && powered(w, i)) fast = true;
    stepBench(w, t, fast);
  }
}
