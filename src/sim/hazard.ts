import * as Fx from '../fx/fx';
import { GRID_H, GRID_W } from '../data/config';
import { FLAMMABLE, MAT, SOLID } from '../data/materials';
import { CLIMATE, climateOf } from './climate';
import { explode, hurt } from './explode';
import { at, ignite, setCell } from './grid';
import { hash2 } from './rng';
import { raining } from './settle';
import { EK, EV, despawn, pushEvent, spawn, type World } from './world';

/**
 * Dangers, each announced before it strikes.
 *
 * A roof with nothing under it creaks and sheds dust for some seconds before it
 * comes down; a prop set in time holds it. In a storm the air crackles over a
 * spot before the lightning hits it. Neither happens in a quiet game.
 */
export const HAZARD = { ROOF: 1, BOLT: 2, BOMB: 3 };

/** Open span a roof of plain earth bears without a prop, in cells. */
const SPAN = 34;
const ROOF_WARN = 180;
const BOLT_WARN = 75;
/** A lump of lava from the fire mountain: how often, how long it is seen coming, how big a hole. */
const BOMB_EVERY = 1050;
export const BOMB_WARN = 135;
const BOMB_R = 9;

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
  if (raining(w) && w.tick % 300 === 0) {
    const x = 20 + (hash2(w.tick, 61, w.seed) % (GRID_W - 40));
    let y = 0;
    while (y < GRID_H - 1 && at(w, x, y) === MAT.SKY) y++;
    announce(w, HAZARD.BOLT, x, y, BOLT_WARN);
  }
}

export function stepHazard(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  e.timer[id]--;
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
