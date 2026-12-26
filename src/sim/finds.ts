/**
 * What lies in the ground: flints, stones, loam, lumps of coal and ore, nuggets
 * of gold, and now and then a chest.
 *
 * As in Clonk the whole of the earth is sown with single things, at any depth
 * and in an even mix, so that a tunnel through plain earth turns something up.
 *
 * They are put there with the island and can be seen in the earth, so digging
 * is going after something. Each sits tight until the earth around it is gone.
 * Then a nugget is gold like any other, a stone a stone and so on, a flint goes into the pack of whoever
 * walks over it, and a chest gives up its coins.
 *
 * A flint dug loose by somebody whose pack is full slips through their hands.
 * If it drops any way it lights as it strikes, and goes off a moment later.
 *
 * Fields: item is which of them, aux a pause between two complaints; of a flint
 * aux2 is the height it slipped from (0 while it does not) and timer its fuse.
 */
import { CHEST_COINS, GRID_W } from '../data/config';
import { CHUNK_KIND, MAT, SOLID } from '../data/materials';
import { Rng } from './rng';
import * as Fx from '../fx/fx';
import { spawnChunk } from './clonk';
import { explode } from './explode';
import { GEAR, YIELD_RADIUS, giveGear } from './gear';
import { at } from './grid';
import { grounded, stepLooseBody } from './physics';
import { EF, EK, EV, byHand, despawn, pushEvent, spawn, type World } from './world';

export const FIND = { FLINT: 0, NUGGET: 1, CHEST: 2, STONE: 3, LOAM: 4, COAL: 5, ORE: 6 } as const;

/** What a find turns into once it is dug loose. The rest stay what they are. */
export const LOOSE: Record<number, number> = {
  [FIND.NUGGET]: CHUNK_KIND.GOLD,
  [FIND.STONE]: CHUNK_KIND.STONE,
  [FIND.LOAM]: CHUNK_KIND.LOAM,
  [FIND.COAL]: CHUNK_KIND.COAL,
  [FIND.ORE]: CHUNK_KIND.ORE,
};

/** How far a flint has to drop to light, and the ticks to get away in. */
const SLIP = 3;
const SLIP_FUSE = 45;

/** How many of each the island holds. */
const MANY = [28, 15, 4, 34, 22, 14, 14];
/** How far they keep from each other, and from the ground under a base. */
const APART = 14;
const BASE_X = 38;

/** Whether it would lie in earth all round, with a roof of it overhead. */
function snug(w: World, x: number, y: number): boolean {
  for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) if (at(w, x + dx, y + dy) !== MAT.EARTH) return false;
  return SOLID[at(w, x, y - 9)] === 1;
}

function lone(w: World, x: number, y: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    const dx = Math.abs(Fx.floor(e.x[i]) - x);
    if (e.kind[i] === EK.FLAG && dx < BASE_X) return false;
    if (e.kind[i] === EK.FIND && dx < APART && Math.abs(Fx.floor(e.y[i]) - y) < APART) return false;
  }
  return true;
}

function bury(w: World, rng: Rng, kind: number, n: number, x0: number, x1: number, y0: number, y1: number): void {
  for (let tries = 0; tries < 900 && n > 0; tries++) {
    const x = rng.range(x0, x1);
    const y = rng.range(y0, y1);
    if (!snug(w, x, y) || !lone(w, x, y)) continue;
    const id = spawn(w, EK.FIND);
    if (id < 0) return;
    w.ents.item[id] = kind;
    w.ents.team[id] = 255;
    w.ents.x[id] = Fx.of(x);
    w.ents.y[id] = Fx.of(y);
    n--;
  }
}

/** Stocks a new island. Its own dice, so the land itself comes out as ever. */
export function buryFinds(w: World): void {
  const rng = new Rng(w.seed ^ 0x2f1d7a3b);
  const e = w.ents;
  // Two flints and a nugget that each base can see from its door.
  for (let t = 0; t < w.teamCount; t++) {
    const x = Fx.floor(e.x[w.teamFlag[t]]);
    const y = Fx.floor(e.y[w.teamFlag[t]]);
    const from = Math.max(16, x - 120);
    const to = Math.min(GRID_W - 16, x + 120);
    bury(w, rng, FIND.FLINT, 2, from, to, y + 14, y + 60);
    bury(w, rng, FIND.NUGGET, 1, from, to, y + 24, y + 80);
    bury(w, rng, FIND.STONE, 2, from, to, y + 14, y + 60);
  }
  for (let k = 0; k < MANY.length; k++) bury(w, rng, k, MANY[k], 16, GRID_W - 16, k === FIND.NUGGET || k === FIND.CHEST ? 200 : 110, 470);
}

export function stepFind(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  const kind = e.item[id];
  if (SOLID[at(w, x, y)] === 1) {
    // Lit by a blast close by, it goes off in the ground.
    if (kind === FIND.FLINT && e.timer[id] > 0 && --e.timer[id] === 0) {
      despawn(w, id);
      explode(w, x, y, 255, YIELD_RADIUS[GEAR.FLINT]);
    }
    return;
  }
  if (LOOSE[kind] !== undefined) {
    despawn(w, id);
    spawnChunk(w, x, y, LOOSE[kind]);
    if (kind === FIND.NUGGET) pushEvent(w, EV.FIND, x, y, kind, 255);
    return;
  }
  if (e.timer[id] > 0) {
    e.timer[id]--;
    stepLooseBody(w, id, 2, 2, 2);
    if (e.timer[id] > 0) return;
    const bx = Fx.floor(e.x[id]);
    const by = Fx.floor(e.y[id]);
    despawn(w, id);
    explode(w, bx, by, 255, YIELD_RADIUS[GEAR.FLINT]);
    return;
  }
  stepLooseBody(w, id, 2, 2, 2);
  const lies = grounded(w, id, 2, 2);
  if (lies && e.aux2[id] > 0) {
    const fell = Fx.floor(e.y[id]) - e.aux2[id];
    e.aux2[id] = 0;
    // In water it only gets wet.
    if (fell >= SLIP && (e.flags[id] & EF.IN_WATER) === 0) {
      e.timer[id] = SLIP_FUSE;
      pushEvent(w, EV.STEAM, x, y, 0, 0);
      return;
    }
  }
  if (e.aux[id] > 0) e.aux[id]--;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK) continue;
    if (Math.abs(Fx.floor(e.x[i]) - x) > 9 || Math.abs(Fx.floor(e.y[i]) - y) > 11) continue;
    if (kind === FIND.CHEST) {
      w.coins[e.team[i]] += CHEST_COINS;
      pushEvent(w, EV.FIND, x, y, kind, e.team[i]);
      despawn(w, id);
      return;
    }
    // The crew leaves flints for whoever can throw them.
    if (!byHand(w, i)) continue;
    if (giveGear(w, i, GEAR.FLINT)) {
      pushEvent(w, EV.FLINT, x, y, GEAR.FLINT, e.player[i]);
      despawn(w, id);
      return;
    }
    if (!lies) {
      if (e.aux2[id] === 0) {
        e.aux2[id] = y;
        e.aux[id] = 240;
        pushEvent(w, EV.DENY, x, y, 16, e.player[i]);
      }
      continue;
    }
    if (e.aux[id] === 0) {
      e.aux[id] = 240;
      pushEvent(w, EV.DENY, x, y, 13, e.player[i]);
    }
  }
}
