import { CLONK_HP, GRID_H, GRID_W, SEA_LEVEL } from '../data/config';
import { CHUNK_KIND, LIQUID, MAT, SOLID } from '../data/materials';
import * as Fx from '../fx/fx';
import { hurt } from './explode';
import { BLOW, GNAWER_HP, den, stepGnawer, wound } from './gnawer';
import { at, setCell } from './grid';
import { grounded, moveX, moveY } from './physics';
import { hash2 } from './rng';
import { EK, EV, despawn, pushEvent, spawn, type World } from './world';

/**
 * Animals.
 *
 * Hares on the hills that bolt from people, fish in the lakes, glowing beetles
 * down in the caves. A fish caught with the shovel is a meal and mends the one
 * who caught it. A hare is too quick for the shovel, but not for a thrown stone:
 * it stays lying, and feeds the first hurt worker to come by. Beetles mind their own business, unless dangers are on: then
 * they bite whoever comes close. Far down lives the gnawer (gnawer.ts). A blast is the end of any of them.
 *
 * Mushrooms grow in caves and are no animals at all, but they come back the same
 * way: out of sight, a few at a time. They mend whoever is hurt and walks by.
 *
 * Fields: aux is the species, aux2 what it is doing, timer how long it keeps
 * at it, breath how long a fish has been dry.
 */
export const SPECIES = { HARE: 0, FISH: 1, BEETLE: 2, GNAWER: 3, SHROOM: 4 } as const;
const KINDS = 5;
const CAP = [6, 8, 5, 2, 7];
/** Nothing appears closer than this to somebody who could see it happen. */
export const UNSEEN = 150;
export const MEAL = 30;
/** What a mushroom out of a cave mends. */
export const SNACK = 20;
/** Cells looked at for one animal, and how far one keeps from the next of its kind to begin with. */
const TRIES = 24;
const APART = 28;

const GRAV = Fx.ratio(22, 100);
const HOP_X = Fx.ratio(11, 10);
const HOP_Y = Fx.ratio(-13, 10);
const BOLT_X = Fx.ratio(17, 10);
const BOLT_Y = Fx.ratio(-19, 10);
const SWIM = Fx.ratio(3, 10);
const DART = Fx.ratio(11, 10);
const CRAWL = Fx.ratio(22, 100);
/** Ticks a fish lasts out of the water. */
const DRY = 360;
/** Ticks a hare that was hit stays lying there. */
const LIES = 2700;

/** Half sizes per species. */
const HW = [2, 2, 2, 5, 2];
const HH = [2, 1, 1, 4, 1];

function nearest(w: World, x: number, y: number, reach: number): number {
  const e = w.ents;
  let best = -1;
  let far = reach + 1;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK) continue;
    const d = Fx.ilen(Fx.floor(e.x[i]) - x, Fx.floor(e.y[i]) - y);
    if (d < far) {
      far = d;
      best = i;
    }
  }
  return best;
}

/** Clear space for a species, and what it needs around it. */
function fits(w: World, kind: number, x: number, y: number): boolean {
  for (let dy = -HH[kind]; dy <= HH[kind]; dy++) {
    for (let dx = -HW[kind]; dx <= HW[kind]; dx++) {
      const m = at(w, x + dx, y + dy);
      if (kind === SPECIES.FISH ? m !== MAT.WATER : m !== MAT.SKY) return false;
    }
  }
  return true;
}

/** Somewhere a species would live, tried once at a random spot. Returns the cell or -1. */
function home(w: World, kind: number, salt: number): number {
  const x = 40 + (hash2(w.tick, salt, w.seed ^ 0x51f1) % (GRID_W - 80));
  if (kind === SPECIES.HARE) {
    let y = 1;
    while (y < SEA_LEVEL && SOLID[at(w, x, y)] === 0 && LIQUID[at(w, x, y)] === 0) y++;
    const m = at(w, x, y);
    return y < SEA_LEVEL && (m === MAT.EARTH || m === MAT.SNOW || m === MAT.SAND) ? (y - 3) * GRID_W + x : -1;
  }
  let y = 100 + (hash2(salt, w.tick, w.seed ^ 0x77a3) % (GRID_H - 140));
  if (kind === SPECIES.GNAWER) return den(w, x, y) ? y * GRID_W + x : -1;
  if (kind === SPECIES.FISH) {
    // Room to swim, not a puddle.
    for (const [dx, dy] of [[0, 0], [-9, 0], [9, 0], [0, -4], [0, 4]]) if (at(w, x + dx, y + dy) !== MAT.WATER) return -1;
    return y * GRID_W + x;
  }
  if (at(w, x, y) !== MAT.SKY) return -1;
  for (let k = 0; k < 40 && SOLID[at(w, x, y + 2)] === 0; k++) y++;
  if (SOLID[at(w, x, y + 2)] === 0) return -1;
  // Underground: a good roof overhead within reach.
  let roof = 0;
  for (let k = 1; k < 90; k++) if (SOLID[at(w, x, y - k)] === 1) roof++;
  return roof > 25 ? y * GRID_W + x : -1;
}

/** Whether another of its kind lives here already. */
function crowded(w: World, kind: number, x: number, y: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] === EK.ANIMAL && e.aux[i] === kind && Fx.ilen(Fx.floor(e.x[i]) - x, Fx.floor(e.y[i]) - y) < APART) return true;
  }
  return false;
}

/** Brings the numbers up again, one animal at a time and out of sight. */
export function stockAnimals(w: World, tries: number, unseen: number): void {
  const e = w.ents;
  const n = [0, 0, 0, 0, 0];
  for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.ANIMAL) n[e.aux[i]]++;
  for (let k = 0; k < tries; k++) {
    const kind = (k + Fx.idiv(w.tick, 50)) % KINDS;
    if (n[kind] >= CAP[kind]) continue;
    let c = -1;
    for (let t = 0; t < TRIES && c < 0; t++) c = home(w, kind, k * TRIES + t + 3);
    if (c < 0) continue;
    const x = c % GRID_W;
    const y = c >> 10;
    if ((kind !== SPECIES.GNAWER && !fits(w, kind, x, y)) || nearest(w, x, y, unseen) >= 0 || crowded(w, kind, x, y)) continue;
    const id = spawn(w, EK.ANIMAL);
    if (id < 0) return;
    e.team[id] = 255;
    e.aux[id] = kind;
    e.x[id] = Fx.of(x);
    e.y[id] = Fx.of(y);
    e.facing[id] = (hash2(k, w.tick, 5) & 1) === 0 ? 1 : -1;
    if (kind === SPECIES.GNAWER) {
      e.hp[id] = GNAWER_HP;
      for (let dy = -HH[kind]; dy <= HH[kind]; dy++) for (let dx = -HW[kind]; dx <= HW[kind]; dx++) setCell(w, x + dx, y + dy, MAT.SKY);
    }
    n[kind]++;
  }
}

export function stepAnimal(w: World, id: number): void {
  const kind = w.ents.aux[id];
  if (w.ents.timer[id] > 0) w.ents.timer[id]--;
  if (kind === SPECIES.HARE) stepHare(w, id);
  else if (kind === SPECIES.FISH) stepFish(w, id);
  else if (kind === SPECIES.GNAWER) stepGnawer(w, id);
  else if (kind === SPECIES.SHROOM) stepShroom(w, id);
  else stepBeetle(w, id);
}

/** Whether there is dry ground to land on a hop away. */
function footing(w: World, x: number, y: number): boolean {
  for (let k = -8; k <= 12; k++) {
    const m = at(w, x, y + k);
    if (LIQUID[m] === 1) return false;
    if (SOLID[m] === 1) return true;
  }
  return false;
}

function fall(w: World, id: number, hw: number, hh: number): void {
  const e = w.ents;
  e.vy[id] = Math.min(e.vy[id] + GRAV, Fx.of(4));
  moveX(w, id, hw, hh, 0);
  moveY(w, id, hw, hh);
}

function stepHare(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  if (e.aux2[id] === 1) {
    if (e.timer[id] === 0) return despawn(w, id);
    if (grounded(w, id, 2, 2) && e.vy[id] >= 0) e.vx[id] = 0;
    fall(w, id, 2, 2);
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.CLONK || e.hp[i] >= CLONK_HP) continue;
      if (Fx.abs(Fx.floor(e.x[i]) - x) <= 5 && Fx.abs(Fx.floor(e.y[i]) - y) <= 9) return eat(w, i, id);
    }
    return;
  }
  if (LIQUID[at(w, x, y)] === 1) {
    // Hares paddle: up, and on the way they were going.
    e.vx[id] = e.facing[id] * SWIM;
    e.vy[id] = -SWIM;
    if (moveX(w, id, 2, 2, 3)) e.facing[id] = -e.facing[id];
    moveY(w, id, 2, 2);
    return;
  }
  if (!grounded(w, id, 2, 2) || e.vy[id] < 0) {
    fall(w, id, 2, 2);
    return;
  }
  e.vx[id] = 0;
  e.vy[id] = 0;
  // It lets people come within a throw, closer still if they keep quiet.
  const who = nearest(w, x, y, 34);
  if (who >= 0 && (Fx.abs(e.vx[who]) > Fx.ratio(3, 10) || Fx.ilen(Fx.floor(e.x[who]) - x, Fx.floor(e.y[who]) - y) < 22)) {
    // Away from people, and past them when there is no other way.
    const away = Fx.floor(e.x[who]) < x ? 1 : -1;
    const dir = footing(w, x + away * 14, y) ? away : -away;
    if (footing(w, x + dir * 14, y)) {
      e.facing[id] = dir;
      e.vx[id] = dir * BOLT_X;
      e.vy[id] = BOLT_Y;
      e.timer[id] = 0;
    }
  } else if (e.timer[id] === 0) {
    const r = hash2(w.tick, id, w.seed);
    if ((r & 7) === 0) e.facing[id] = -e.facing[id];
    if (!footing(w, x + e.facing[id] * 10, y)) e.facing[id] = -e.facing[id];
    if ((r & 3) !== 0 && footing(w, x + e.facing[id] * 10, y)) {
      e.vx[id] = e.facing[id] * HOP_X;
      e.vy[id] = HOP_Y;
    }
    // Two or three hops, then a good look round.
    e.timer[id] = (r & 16) === 0 ? 110 + (r >>> 8) % 150 : 8 + (r >>> 8) % 10;
  }
  if (e.vy[id] < 0) fall(w, id, 2, 2);
}

function stepShroom(w: World, id: number): void {
  const e = w.ents;
  if (!grounded(w, id, 2, 1)) return fall(w, id, 2, 1);
  e.vx[id] = 0;
  e.vy[id] = 0;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK || e.hp[i] >= CLONK_HP) continue;
    if (Fx.abs(Fx.floor(e.x[i]) - x) <= 5 && Fx.abs(Fx.floor(e.y[i]) - y) <= 9) return eat(w, i, id);
  }
}

function stepFish(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  if (at(w, x, y) !== MAT.WATER) {
    // Drained, or thrown out: it flaps about, and has not got long.
    if (++e.breath[id] > DRY) {
      pushEvent(w, EV.SPLASH, x, y, 0, 0);
      despawn(w, id);
      return;
    }
    if (grounded(w, id, 2, 1) && e.vy[id] >= 0) {
      const r = hash2(w.tick, id, 11);
      e.vx[id] = 0;
      if (r % 26 === 0) {
        e.facing[id] = (r & 64) === 0 ? 1 : -1;
        e.vx[id] = e.facing[id] * SWIM;
        e.vy[id] = -Fx.of(1);
      }
    }
    fall(w, id, 2, 1);
    return;
  }
  e.breath[id] = 0;
  const who = nearest(w, x, y, 22);
  if (who >= 0 && LIQUID[at(w, Fx.floor(e.x[who]), Fx.floor(e.y[who]) + 3)] === 1) {
    e.facing[id] = Fx.floor(e.x[who]) < x ? 1 : -1;
    e.timer[id] = 40;
    e.aux2[id] = 1;
  } else if (e.timer[id] === 0) {
    const r = hash2(w.tick, id, w.seed);
    e.aux2[id] = 0;
    e.timer[id] = 40 + (r >>> 4) % 90;
    if ((r & 3) === 0) e.facing[id] = -e.facing[id];
    // Up, down or level, whatever it feels like next.
    e.ordT[id] = ((r >>> 12) % 3) - 1;
  }
  const speed = e.aux2[id] === 1 ? DART : SWIM;
  if (at(w, x + e.facing[id] * 5, y) !== MAT.WATER) {
    if (at(w, x - e.facing[id] * 5, y) === MAT.WATER) e.facing[id] = -e.facing[id];
    e.vx[id] = 0;
  } else e.vx[id] = e.facing[id] * speed;
  let vy = e.ordT[id] * (SWIM >> 1);
  if (at(w, x, y - 3) !== MAT.WATER) vy = SWIM >> 1;
  if (at(w, x, y + 3) !== MAT.WATER) vy = at(w, x, y - 4) === MAT.WATER ? -(SWIM >> 1) : 0;
  e.vy[id] = vy;
  moveX(w, id, 2, 1, 1);
  moveY(w, id, 2, 1);
}

function stepBeetle(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  if (LIQUID[at(w, x, y)] === 1) {
    e.vx[id] = 0;
    e.vy[id] = -SWIM;
    moveY(w, id, 2, 1);
    return;
  }
  if (!grounded(w, id, 2, 1)) {
    fall(w, id, 2, 1);
    return;
  }
  e.vy[id] = 0;
  const who = w.meta[0] === 0 ? -1 : nearest(w, x, y, 34);
  if (who >= 0) {
    const dx = Fx.floor(e.x[who]) - x;
    const dy = Fx.floor(e.y[who]) - y;
    if (Math.abs(dx) > 2) e.facing[id] = dx > 0 ? 1 : -1;
    if (Math.abs(dx) <= 6 && Math.abs(dy) <= 7) {
      e.vx[id] = 0;
      if (e.timer[id] === 0) {
        e.timer[id] = 45;
        hurt(w, who, 6, 255);
      }
      return;
    }
    e.vx[id] = e.facing[id] * CRAWL * 2;
  } else {
    if (e.timer[id] === 0) {
      const r = hash2(w.tick, id, w.seed);
      e.timer[id] = 60 + (r >>> 4) % 120;
      e.aux2[id] = r & 1;
      if ((r & 6) === 0) e.facing[id] = -e.facing[id];
    }
    e.vx[id] = e.aux2[id] === 1 ? e.facing[id] * CRAWL : 0;
  }
  let drop = 0;
  while (drop < 8 && SOLID[at(w, x + e.facing[id] * 4, y + 2 + drop)] === 0) drop++;
  if (drop >= 8 || (e.vx[id] !== 0 && moveX(w, id, 2, 1, 3))) {
    e.facing[id] = -e.facing[id];
    e.vx[id] = 0;
  }
}

function eat(w: World, id: number, animal: number): void {
  const e = w.ents;
  e.hp[id] = Math.min(CLONK_HP, e.hp[id] + (e.aux[animal] === SPECIES.SHROOM ? SNACK : MEAL));
  pushEvent(w, EV.MEAL, Fx.floor(e.x[animal]), Fx.floor(e.y[animal]), e.aux[animal], e.player[id]);
  despawn(w, animal);
}

/** Something thrown by `thrower` comes down on an animal. Returns whether it hit one that minds. */
export function pelt(w: World, item: number, thrower: number, animal: number): boolean {
  const e = w.ents;
  const x = Fx.floor(e.x[animal]);
  const y = Fx.floor(e.y[animal]);
  if (e.aux[animal] === SPECIES.GNAWER) return wound(w, animal, BLOW + 4);
  if (e.aux[animal] === SPECIES.BEETLE) return thrower >= 0 && strike(w, thrower, animal);
  if (e.aux[animal] !== SPECIES.HARE || e.aux2[animal] === 1) return false;
  e.aux2[animal] = 1;
  e.timer[animal] = LIES;
  e.vx[animal] = e.vx[item] >> 1;
  e.vy[animal] = -Fx.of(1);
  pushEvent(w, EV.HUNT, x, y, SPECIES.HARE, thrower >= 0 ? e.player[thrower] : 255);
  return true;
}

/** What the shovel does to an animal: a fish is caught and eaten, a beetle cracked. Hares are too quick. */
export function strike(w: World, id: number, animal: number): boolean {
  const e = w.ents;
  const x = Fx.floor(e.x[animal]);
  const y = Fx.floor(e.y[animal]);
  if (e.aux[animal] === SPECIES.FISH) {
    eat(w, id, animal);
    return true;
  }
  if (e.aux[animal] === SPECIES.GNAWER) {
    pushEvent(w, EV.HIT, x, y, BLOW, e.team[id]);
    return wound(w, animal, BLOW);
  }
  if (e.aux[animal] !== SPECIES.BEETLE || w.meta[0] === 0) return false;
  pushEvent(w, EV.HIT, x, y, 0, e.team[id]);
  despawn(w, animal);
  // The glow in its shell is what charges are made of.
  const drop = spawn(w, EK.ITEM);
  if (drop >= 0) {
    e.item[drop] = CHUNK_KIND.BRIM;
    e.x[drop] = Fx.of(x);
    e.y[drop] = Fx.of(y - 1);
    e.vy[drop] = -Fx.of(1);
  }
  return true;
}
