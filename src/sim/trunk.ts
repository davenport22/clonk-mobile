/**
 * Felled trees, and the sawmill that makes wood of them.
 *
 * A tree that comes down stays a tree: one long trunk, too heavy to shoulder.
 * With a hand saw, bought at the base, somebody stands over it and takes one
 * log after another off its thin end. A sawmill does that by itself: drag the
 * trunk there and let go, and the wood goes into the base's store, one log more
 * than by hand.
 *
 * Fields: hp is the wood in it, facing the side its top points to, timer the
 * fall (it lies once that is over), aux how long it has lain about, aux2 how far
 * the saw is through, breath how long it has been burning. In a
 * worker's hands it hangs on the carry field like any other load.
 */
import { openSky } from './alight';
import { at, ignite, setCell } from './grid';
import { hash2 } from './rng';
import { noteGoods } from './plans';
import * as Fx from '../fx/fx';
import { CLONK_H, HAND_SAW_TICKS, SAW_PERIOD, TREE_FALL_TICKS } from '../data/config';
import { CELLS_PER_ITEM, CHUNK_KIND, CHUNK_KIND_COUNT, MAT } from '../data/materials';
import { spawnChunk } from './clonk';
import { GEAR, hasGear } from './gear';
import { roomFor, shoulder, unload } from './load';
import { boxSolid, stepLooseBody } from './physics';
import { powered, raining } from './settle';
import { EF, EK, EV, addStock, despawn, pushEvent, spawn, type World } from './world';

/** What a trunk has in its item field, one past the chunks. */
export const TRUNK_ITEM = CHUNK_KIND_COUNT;
/** Half the box it lies on the ground with. The ends stick out over humps. */
const HW = 4;
const HH = 2;
const HANDS = CLONK_H >> 1;
/** Ticks until one nobody wanted has rotted away. */
const ROT = 18000;
/** The most wood a single trunk holds. */
const MOST = 5;
/** How near the middle of a mill a trunk has to lie to be taken in. */
const MILL_X = 27;
const MILL_Y = 16;

/** How long a trunk is, in cells, by the wood in it. */
export function trunkLength(wood: number): number {
  return wood <= 1 ? 16 : wood === 2 ? 23 : 30;
}

/** Brings a tree down from its foot, to one side, with the wood cut out of it so far. */
export function layTrunk(w: World, x: number, foot: number, dir: number): number {
  const per = CELLS_PER_ITEM[CHUNK_KIND.WOOD];
  const wood = Math.min(MOST, Fx.idiv(w.digRemainder[CHUNK_KIND.WOOD], per));
  if (wood < 1) return -1;
  const id = spawn(w, EK.TRUNK);
  if (id < 0) return -1;
  w.digRemainder[CHUNK_KIND.WOOD] -= wood * per;
  const e = w.ents;
  e.item[id] = TRUNK_ITEM;
  e.hp[id] = wood;
  e.team[id] = 255;
  e.facing[id] = dir < 0 ? -1 : 1;
  // As far out as there is room for it, and on top of a rise.
  for (let off = trunkLength(wood) >> 1; off >= 0; off--) {
    for (let up = 0; up <= 10; up++) {
      if (boxSolid(w, x + e.facing[id] * off, foot - HH - up, HW, HH)) continue;
      e.x[id] = Fx.of(x + e.facing[id] * off);
      e.y[id] = Fx.of(foot - HH - up);
      return id;
    }
  }
  e.x[id] = Fx.of(x);
  e.y[id] = Fx.of(foot - HH);
  return id;
}

export function stepTrunk(w: World, id: number): void {
  const e = w.ents;
  if (burns(w, id)) return;
  if ((e.flags[id] & EF.CARRIED) !== 0) {
    e.aux[id] = 0;
    return;
  }
  if (e.timer[id] < TREE_FALL_TICKS) {
    e.timer[id]++;
    if (e.timer[id] === TREE_FALL_TICKS) pushEvent(w, EV.THUD, Fx.floor(e.x[id]), Fx.floor(e.y[id]) + HH, e.hp[id], 255);
    return;
  }
  e.aux[id]++;
  if (e.aux[id] > ROT) {
    despawn(w, id);
    return;
  }
  stepLooseBody(w, id, HW, HH, 2);
}

/** Ticks one log's worth burns for. */
const LOG_BURNS = 150;

/** Catches fire from flames along it and burns away, log by log, to a lump of coal. Returns whether it is gone. */
function burns(w: World, id: number): boolean {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  const half = trunkLength(e.hp[id]) >> 1;
  if ((w.tick + id) % 15 === 0) {
    let flames = 0;
    let water = 0;
    for (let dx = -half; dx <= half; dx++) {
      for (let dy = -4; dy <= 2; dy++) {
        const m = at(w, x + dx, y + dy);
        if (m === MAT.FIRE || m === MAT.LAVA) flames++;
        else if (m === MAT.WATER) water++;
      }
    }
    if (e.breath[id] === 0 && flames > 0 && water === 0 && (hash2(w.tick, id, w.seed) & 1) === 0) e.breath[id] = 1;
    else if (e.breath[id] > 0 && (water > 2 || (raining(w) && openSky(w, x, y - 5) && (hash2(w.tick, id, 89) & 3) === 0))) {
      e.breath[id] = 0;
      for (let dx = -half; dx <= half; dx++) for (let dy = -6; dy <= 2; dy++) if (at(w, x + dx, y + dy) === MAT.FIRE) setCell(w, x + dx, y + dy, MAT.SKY);
      pushEvent(w, EV.QUENCH, x, y, EK.TRUNK, 255);
    } else if (e.breath[id] > 0) ignite(w, x - half + (hash2(w.tick, id, 97) % (half * 2 + 1)), y - 3);
  }
  if (e.breath[id] === 0) return false;
  if ((e.flags[id] & EF.CARRIED) !== 0) {
    // Nobody holds on to that.
    for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.CLONK && e.carry[i] === id) unload(w, i, id);
  }
  e.breath[id]++;
  if (e.breath[id] % LOG_BURNS !== 0) return false;
  e.hp[id]--;
  if (e.hp[id] > 0) return false;
  spawnChunk(w, x, y, CHUNK_KIND.COAL);
  despawn(w, id);
  return true;
}

/** The trunk a worker is dragging, or -1. */
export function dragged(w: World, id: number): number {
  const item = w.ents.carry[id];
  return item >= 0 && w.ents.kind[item] === EK.TRUNK ? item : -1;
}

/** Whether a trunk lies there for the taking. */
export function lies(w: World, i: number): boolean {
  const e = w.ents;
  return e.kind[i] === EK.TRUNK && (e.flags[i] & EF.CARRIED) === 0 && e.timer[i] >= TREE_FALL_TICKS && e.breath[i] === 0;
}

/** Whether it lies there with nobody seeing to it: not in line at a sawmill already. */
export function idle(w: World, i: number): boolean {
  const e = w.ents;
  if (!lies(w, i)) return false;
  for (let k = 0; k < w.entCount; k++) if (e.kind[k] === EK.SAWMILL && before(w, k, i)) return false;
  return true;
}

function before(w: World, mill: number, trunk: number): boolean {
  const e = w.ents;
  return Math.abs(Fx.floor(e.x[trunk] - e.x[mill])) <= MILL_X && Math.abs(Fx.floor(e.y[trunk] - e.y[mill])) <= MILL_Y;
}

/** The trunk within a worker's reach, or -1. One just felled lies within it. */
export function trunkAt(w: World, id: number): number {
  const e = w.ents;
  let best = -1;
  let bestD = 1 << 20;
  for (let i = 0; i < w.entCount; i++) {
    if (!lies(w, i)) continue;
    const dx = Math.abs(Fx.floor(e.x[i] - e.x[id]));
    if (dx > (trunkLength(e.hp[i]) >> 1) + 13 || Math.abs(Fx.floor(e.y[i] - e.y[id])) > 13 || dx >= bestD) continue;
    bestD = dx;
    best = i;
  }
  return best;
}

/** Takes hold of a trunk with empty hands. */
export function grab(w: World, id: number, trunk: number): boolean {
  const e = w.ents;
  if (trunk < 0 || e.carry[id] >= 0 || roomFor(w, id) < 1) return false;
  shoulder(w, id, trunk);
  pushEvent(w, EV.PICKUP, Fx.floor(e.x[id]), Fx.floor(e.y[id]), CHUNK_KIND.WOOD, e.team[id]);
  return true;
}

/** Whether a worker can do anything with a trunk: saw it up, or bring it to a mill. */
export function handles(w: World, id: number): boolean {
  return hasGear(w, id, GEAR.SAW) || millOf(w, w.ents.team[id], 0) >= 0;
}

/** Whether a worker with a saw stands where it can set to on that trunk. */
export function sawsHere(w: World, id: number, trunk: number): boolean {
  return hasGear(w, id, GEAR.SAW) && trunkAt(w, id) === trunk;
}

/** One tick at the hand saw. Whoever else saws at the same trunk helps along. */
export function sawTrunk(w: World, id: number, trunk: number): void {
  const e = w.ents;
  const len = trunkLength(e.hp[trunk]);
  const tip = Fx.floor(e.x[trunk]) + e.facing[trunk] * ((len >> 1) - 4);
  const y = Fx.floor(e.y[trunk]);
  e.aux[trunk] = 0;
  e.aux2[trunk]++;
  if (e.aux2[trunk] % 15 === 1) pushEvent(w, EV.SAW, tip, y, 1, e.team[id]);
  if (e.aux2[trunk] < HAND_SAW_TICKS) return;
  e.aux2[trunk] = 0;
  spawnChunk(w, tip, y - 3, CHUNK_KIND.WOOD);
  pushEvent(w, EV.DIG, tip, y, MAT.WOOD, e.team[id]);
  if (--e.hp[trunk] < 1) {
    despawn(w, trunk);
    return;
  }
  // The butt stays where it is, the thin end has gone.
  e.x[trunk] -= Fx.of(e.facing[trunk] * ((len - trunkLength(e.hp[trunk])) >> 1));
}

/** Lets go of a trunk, which is left lying behind the worker. */
export function letGo(w: World, id: number): boolean {
  const e = w.ents;
  const trunk = dragged(w, id);
  if (trunk < 0) return false;
  unload(w, id, trunk);
  const px = Fx.floor(e.x[id]);
  const floor = Fx.floor(e.y[id]) + HANDS - HH;
  e.facing[trunk] = e.facing[id];
  e.x[trunk] = Fx.of(px);
  e.y[trunk] = Fx.of(floor);
  for (let off = trunkLength(e.hp[trunk]) >> 1; off > 0; off--) {
    let up = 0;
    while (up < 6 && boxSolid(w, px - e.facing[id] * off, floor - up, HW, HH)) up++;
    if (up === 6) continue;
    e.x[trunk] = Fx.of(px - e.facing[id] * off);
    e.y[trunk] = Fx.of(floor - up);
    break;
  }
  pushEvent(w, EV.DROP, px, floor, CHUNK_KIND.WOOD, e.team[id]);
  return true;
}

/** A team's sawmill, the nearest one to a point, or -1. */
export function millOf(w: World, team: number, x: number): number {
  const e = w.ents;
  let best = -1;
  let bestD = 1 << 20;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.SAWMILL || e.team[i] !== team) continue;
    const d = Math.abs(Fx.floor(e.x[i]) - x);
    if (d >= bestD) continue;
    bestD = d;
    best = i;
  }
  return best;
}

/** Whether a worker stands where a mill would take what it lets go of. */
export function atMill(w: World, mill: number, id: number): boolean {
  const e = w.ents;
  return mill >= 0 && Math.abs(Fx.floor(e.x[mill] - e.x[id])) <= 9 && Math.abs(Fx.floor(e.y[mill] - e.y[id])) <= MILL_Y;
}

/** The nearest trunk lying about that no crewmate is after, or -1. */
export function looseTrunk(w: World, x: number, y: number, reach: number, taken: (i: number) => boolean): number {
  const e = w.ents;
  let best = -1;
  let bestD = reach;
  for (let i = 0; i < w.entCount; i++) {
    if (!idle(w, i)) continue;
    const d = Fx.ilen(Fx.floor(e.x[i]) - x, Fx.floor(e.y[i]) - y);
    if (d >= bestD || taken(i)) continue;
    bestD = d;
    best = i;
  }
  return best;
}

/** Wood still in the saw. */
export function onSaw(w: World, mill: number): number {
  return w.lorryStore[mill * CHUNK_KIND_COUNT + CHUNK_KIND.WOOD];
}

/** Takes in what lies at its door and saws it up, by hand or, much faster, with power. */
export function stepSawmill(w: World, id: number): void {
  const e = w.ents;
  const slot = id * CHUNK_KIND_COUNT + CHUNK_KIND.WOOD;
  if (w.lorryStore[slot] === 0) {
    e.timer[id] = 0;
    if ((w.tick & 7) !== 0) return;
    for (let i = 0; i < w.entCount; i++) {
      if (!lies(w, i) || !before(w, id, i)) continue;
      w.lorryStore[slot] = e.hp[i] + 1;
      pushEvent(w, EV.LOAD, Fx.floor(e.x[id]), Fx.floor(e.y[id]), CHUNK_KIND.WOOD, e.team[id]);
      despawn(w, i);
      return;
    }
    return;
  }
  e.timer[id]++;
  if (e.timer[id] % 15 === 1) pushEvent(w, EV.SAW, Fx.floor(e.x[id]), Fx.floor(e.y[id]), 0, e.team[id]);
  if (e.timer[id] < (powered(w, id) ? SAW_PERIOD : SAW_PERIOD * 3)) return;
  e.timer[id] = 0;
  w.lorryStore[slot]--;
  addStock(w, e.team[id], CHUNK_KIND.WOOD, 1);
  noteGoods(w, e.team[id], CHUNK_KIND.WOOD, 1);
  pushEvent(w, EV.UNLOAD, Fx.floor(e.x[id]), Fx.floor(e.y[id]), CHUNK_KIND.WOOD, e.team[id]);
}
