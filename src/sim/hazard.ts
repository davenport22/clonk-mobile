import * as Fx from '../fx/fx';
import { GRID_H, GRID_W } from '../data/config';
import { FLAMMABLE, MAT, SOLID } from '../data/materials';
import { CLIMATE, climateOf } from './climate';
import { explode, hurt } from './explode';
import { at, ignite, setCell } from './grid';
import { hash2 } from './rng';
import { raining } from './settle';
import { EF, EK, EV, despawn, pushEvent, spawn, type World } from './world';

/**
 * Dangers, each announced before it strikes.
 *
 * A roof with nothing under it creaks and sheds dust for some seconds before it
 * comes down; a prop set in time holds it. In a storm the air crackles over a
 * spot before the lightning hits it. Every few minutes the ground rumbles, and
 * then shakes: loose earth comes down from roofs that no prop holds. Neither happens in a quiet game.
 */
export const HAZARD = { ROOF: 1, BOLT: 2, BOMB: 3, QUAKE: 4 };

/** Open span a roof of plain earth bears without a prop, in cells. */
const SPAN = 34;
const ROOF_WARN = 180;
const BOLT_WARN = 75;
/** A lump of lava from the fire mountain: how often, how long it is seen coming, how big a hole. */
const BOMB_EVERY = 1050;
export const BOMB_WARN = 135;
const BOMB_R = 9;
/** An earthquake: how often it may come, how long it rumbles first and then shakes, how far it reaches. */
const QUAKE_EVERY = 5400;
export const QUAKE_SHAKES = 130;
const QUAKE_WARN = 110;
const QUAKE_REACH = 110;

/** How far to either side one prop carries. */
const PROP_CARRIES = 24;

/** Whether the earth roof over a cell of open space is too wide to hold. */
export function weakRoof(w: World, x: number, y: number): boolean {
  if (at(w, x, y) !== MAT.EARTH || SOLID[at(w, x, y + 1)] === 1) return false;
  let span = 0;
  for (let dir = -1; dir <= 1; dir += 2) {
    for (let k = 1; k <= SPAN; k++) {
      const m = at(w, x + dir * k, y + 3);
      if (m === MAT.PROP && k <= PROP_CARRIES) return false;
      if (m === MAT.PROP || SOLID[m] === 1) break;
      span++;
    }
  }
  return span >= SPAN;
}

function announce(w: World, kind: number, x: number, y: number, ticks: number): void {
  const id = spawn(w, EK.HAZARD);
  if (id < 0) return;
  const e = w.ents;
  e.team[id] = 255;
  e.x[id] = Fx.of(x);
  e.y[id] = Fx.of(y);
  e.aux[id] = kind;
  e.timer[id] = ticks;
}

export function stepHazards(w: World): void {
  if (w.meta[0] === 0) return;
  const e = w.ents;
  if (w.tick % 45 === 0) {
    // Roofs give way over the heads of whoever works under them: near a
    // worker is the only place where it matters, and where it can be seen.
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.CLONK || (hash2(w.tick, i, w.seed) & 3) !== 0) continue;
      const x = Fx.floor(e.x[i]) + (hash2(i, w.tick, 7) % 41) - 20;
      let y = Fx.floor(e.y[i]);
      let k = 0;
      while (k < 60 && SOLID[at(w, x, y)] === 0) {
        y--;
        k++;
      }
      if (k === 0 || k >= 60 || !weakRoof(w, x, y)) continue;
      let known = false;
      for (let j = 0; j < w.entCount; j++) if (e.kind[j] === EK.HAZARD && Math.abs(Fx.floor(e.x[j]) - x) < 40) known = true;
      if (!known) announce(w, HAZARD.ROOF, x, y, ROOF_WARN);
    }
  }
  if (climateOf(w) === CLIMATE.FIRE && w.tick % BOMB_EVERY === BOMB_EVERY - 1) {
    const x = 30 + (hash2(w.tick, 67, w.seed) % (GRID_W - 60));
    let y = 0;
    while (y < GRID_H - 1 && at(w, x, y) === MAT.SKY) y++;
    let home = false;
    for (let t = 0; t < w.teamCount; t++) if (Math.abs(Fx.floor(e.x[w.teamFlag[t]]) - x) < 60) home = true;
    if (!home) announce(w, HAZARD.BOMB, x, y, BOMB_WARN);
  }
  if (w.tick % QUAKE_EVERY === QUAKE_EVERY >> 1 && hash2(w.tick, 71, w.seed) % 3 !== 0) {
    const x = 60 + (hash2(w.tick, 73, w.seed) % (GRID_W - 120));
    announce(w, HAZARD.QUAKE, x, GRID_H >> 1, QUAKE_WARN + QUAKE_SHAKES);
  }
  if (raining(w) && w.tick % 300 === 0) {
    const x = 20 + (hash2(w.tick, 61, w.seed) % (GRID_W - 40));
    let y = 0;
    while (y < GRID_H - 1 && at(w, x, y) === MAT.SKY) y++;
    announce(w, HAZARD.BOLT, x, y, BOLT_WARN);
  }
}

function stepQuake(w: World, id: number, x: number): void {
  const e = w.ents;
  const t = e.timer[id];
  if (t <= 0) return despawn(w, id);
  if (t > QUAKE_SHAKES) {
    if (t % 12 === 0) pushEvent(w, EV.WARN, x, Fx.floor(e.y[id]), HAZARD.QUAKE, 0);
    return;
  }
  if (t % 10 === 0) pushEvent(w, EV.QUAKE, x, Fx.floor(e.y[id]), QUAKE_REACH, 0);
  for (let k = 0; k < 40; k++) {
    const r = hash2(w.tick * 40 + k, id, w.seed);
    const cx = x - QUAKE_REACH + (r % (QUAKE_REACH * 2));
    const cy = 60 + ((r >>> 9) % (GRID_H - 90));
    if (at(w, cx, cy) !== MAT.EARTH || at(w, cx, cy + 1) !== MAT.SKY || shored(w, cx, cy)) continue;
    for (let dy = -4; dy <= 0; dy++) for (let dx = -3; dx <= 3; dx++) if (dx * dx + dy * dy < 14 && at(w, cx + dx, cy + dy) === MAT.EARTH) setCell(w, cx + dx, cy + dy, MAT.EARTH_LOOSE);
  }
  if (t % 14 !== 0) return;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK || (e.flags[i] & EF.GROUNDED) === 0 || (e.flags[i] & EF.INSIDE) !== 0) continue;
    if (Fx.abs(Fx.floor(e.x[i]) - x) > QUAKE_REACH) continue;
    e.vx[i] += (hash2(w.tick, i, 79) & 1) === 0 ? Fx.ratio(12, 10) : -Fx.ratio(12, 10);
    e.vy[i] = -Fx.ratio(6, 10);
  }
}

/** A prop holds the roof on both sides of it, and the base stands on firm ground. */
function shored(w: World, x: number, y: number): boolean {
  for (let k = 0; k <= PROP_CARRIES; k += 2) if (at(w, x + k, y + 3) === MAT.PROP || at(w, x - k, y + 3) === MAT.PROP || at(w, x + k + 1, y + 3) === MAT.PROP || at(w, x - k - 1, y + 3) === MAT.PROP) return true;
  for (let t = 0; t < w.teamCount; t++) if (Fx.abs(Fx.floor(w.ents.x[w.teamFlag[t]]) - x) < 24 && Fx.abs(Fx.floor(w.ents.y[w.teamFlag[t]]) - y) < 50) return true;
  return false;
}

export function stepHazard(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  e.timer[id]--;
  if (e.aux[id] === HAZARD.QUAKE) return stepQuake(w, id, x);
  if (e.timer[id] > 0) {
    if (e.timer[id] % 12 === 0) pushEvent(w, EV.WARN, x, y, e.aux[id], 0);
    return;
  }
  const kind = e.aux[id];
  despawn(w, id);
  if (kind === HAZARD.ROOF) {
    // Someone put a prop in: it held.
    if (!weakRoof(w, x, y)) return;
    for (let dy = -9; dy <= 1; dy++) {
      for (let dx = -11; dx <= 11; dx++) {
        if (dx * dx + dy * dy * 2 > 130) continue;
        if (at(w, x + dx, y + dy) === MAT.EARTH) setCell(w, x + dx, y + dy, MAT.EARTH_LOOSE);
      }
    }
    pushEvent(w, EV.CAVE, x, y, 0, 0);
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.CLONK) continue;
      const dx = Math.abs(Fx.floor(e.x[i]) - x);
      const dy = Fx.floor(e.y[i]) - y;
      if (dx < 11 && dy > 0 && dy < 60) hurt(w, i, 35, 255);
    }
    return;
  }
  if (kind === HAZARD.BOMB) {
    explode(w, x, y, 255, BOMB_R);
    for (let dy = -5; dy <= 6; dy++) {
      for (let dx = -4; dx <= 4; dx++) if (dx * dx + dy * dy < 22 && at(w, x + dx, y + dy) === MAT.SKY) setCell(w, x + dx, y + dy, MAT.LAVA);
    }
    return;
  }
  pushEvent(w, EV.BOLT, x, y, 0, 0);
  for (let dy = -8; dy <= 4; dy++) {
    for (let dx = -5; dx <= 5; dx++) if (FLAMMABLE[at(w, x + dx, y + dy)] > 0) ignite(w, x + dx, y + dy);
  }
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] === EK.CLONK && Fx.ilen(Fx.floor(e.x[i]) - x, Fx.floor(e.y[i]) - y) < 14) hurt(w, i, 45, 255);
  }
}
