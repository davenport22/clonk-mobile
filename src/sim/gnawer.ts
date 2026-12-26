import { GRID_H, GRID_W, LAND_LEVEL, SEA_LEVEL } from '../data/config';
import { CHUNK_KIND, LIQUID, MAT, SOLID } from '../data/materials';
import * as Fx from '../fx/fx';
import { hurt } from './explode';
import { at, setCell } from './grid';
import { hash2 } from './rng';
import { EF, EK, EV, byHand, despawn, pushEvent, spawn, type World } from './world';

/**
 * The gnawer.
 *
 * Something blind that lives in the deep and eats its way through earth. It
 * hears digging a long way off and footsteps close by, comes through the
 * ground for them, and bites. Rock, water and props stop it, and it never
 * comes up. A few blows with the shovel or something thrown drive it off for a
 * while, and in the end kill it: then it gives up what it has swallowed.
 *
 * Fields, besides those of every animal: aux2 what it is at, hp, breath how
 * long it still keeps away.
 */
export const GNAWER_HP = 45;
export const HW = 5;
export const HH = 4;
const AT = { REST: 0, HUNT: 1, FLEE: 2 } as const;
const HEARS = 120;
const NEAR = 42;
const BITE = 12;
const DIGS = Fx.ratio(50, 100);
const RUNS = Fx.ratio(80, 100);
const GRAV = Fx.ratio(22, 100);
export const BLOW = 12;

/** The highest it goes. Where dangers are on that is a good deal nearer. */
export function ceilingOf(w: World): number {
  return w.meta[0] !== 0 ? LAND_LEVEL + 130 : SEA_LEVEL + 30;
}

const soft = (m: number): boolean => m === MAT.EARTH || m === MAT.EARTH_LOOSE || m === MAT.SAND;

/** Whether a gnawer could have its den here: earth all round. */
export function den(w: World, x: number, y: number): boolean {
  if (y < ceilingOf(w) + 10 || y > GRID_H - 24 || x < 24 || x > GRID_W - 24) return false;
  for (let dy = -HH - 2; dy <= HH + 2; dy += 2) for (let dx = -HW - 2; dx <= HW + 2; dx += 2) if (at(w, x + dx, y + dy) !== MAT.EARTH) return false;
  return true;
}

/** Moves the body one way and eats what is in it. Returns false when something hard is. */
function eatInto(w: World, id: number, dx: number, dy: number): boolean {
  const e = w.ents;
  const nx = Fx.floor(e.x[id] + dx);
  const ny = Fx.floor(e.y[id] + dy);
  if (nx < HW + 3 || nx > GRID_W - HW - 3 || ny < ceilingOf(w) || ny > GRID_H - HH - 4) return false;
  for (let y = ny - HH; y <= ny + HH; y++) {
    for (let x = nx - HW; x <= nx + HW; x++) {
      const m = at(w, x, y);
      if (LIQUID[m] === 1 || m === MAT.FIRE || (SOLID[m] === 1 && !soft(m))) return false;
    }
  }
  let ate = 0;
  for (let y = ny - HH; y <= ny + HH; y++) {
    for (let x = nx - HW; x <= nx + HW; x++) {
      if (!soft(at(w, x, y))) continue;
      setCell(w, x, y, MAT.SKY);
      ate++;
    }
  }
  if (ate > 3 && w.tick % 10 === 0) pushEvent(w, EV.GNAW, nx, ny, 0, 0);
  e.x[id] += dx;
  e.y[id] += dy;
  return true;
}

/** Whether there is earth about to hold on to. */
function holds(w: World, x: number, y: number): boolean {
  for (let k = -HW - 1; k <= HW + 1; k++) if (SOLID[at(w, x + k, y + HH + 1)] === 1 || SOLID[at(w, x + k, y - HH - 1)] === 1) return true;
  for (let k = -HH; k <= HH; k++) if (SOLID[at(w, x + HW + 1, y + k)] === 1 || SOLID[at(w, x - HW - 1, y + k)] === 1) return true;
  return false;
}

function prey(w: World, x: number, y: number): number {
  const e = w.ents;
  let best = -1;
  let far = 1 << 20;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK || (e.flags[i] & EF.INSIDE) !== 0) continue;
    const cy = Fx.floor(e.y[i]);
    if (cy < ceilingOf(w) - 4) continue;
    const d = Fx.ilen(Fx.floor(e.x[i]) - x, cy - y);
    if (d > ((e.flags[i] & EF.DIGGING) !== 0 ? HEARS : NEAR) || d >= far) continue;
    far = d;
    best = i;
  }
  return best;
}

export function stepGnawer(w: World, id: number): void {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  if (e.breath[id] > 0) e.breath[id]--;
  const who = prey(w, x, y);
  const was = e.aux2[id];
  e.aux2[id] = e.breath[id] > 0 ? AT.FLEE : who >= 0 ? AT.HUNT : was === AT.HUNT && e.ordT[id] > 0 ? AT.HUNT : AT.REST;
  if (who >= 0) {
    // It goes on for a while to where it last heard something.
    e.ordX[id] = Fx.floor(e.x[who]);
    e.ordY[id] = Fx.floor(e.y[who]);
    e.ordT[id] = 90;
    if (was === AT.REST) pushEvent(w, EV.GNAW, x, y, 1, e.player[who]);
  } else if (e.ordT[id] > 0) e.ordT[id]--;

  if (!holds(w, x, y)) {
    e.vy[id] = Math.min(e.vy[id] + GRAV, Fx.of(3));
    if (!eatInto(w, id, 0, e.vy[id])) e.vy[id] = 0;
  } else e.vy[id] = 0;

  let gx = 0;
  let gy = 0;
  if (e.aux2[id] === AT.REST) {
    e.vx[id] = 0;
    // It turns over in its den now and then.
    if (e.timer[id] === 0) {
      const r = hash2(w.tick, id, w.seed);
      e.timer[id] = 160 + (r >>> 4) % 200;
      if ((r & 1) === 0) e.facing[id] = -e.facing[id];
    }
    return;
  }
  const flees = e.aux2[id] === AT.FLEE;
  const dx = e.ordX[id] - x;
  const dy = e.ordY[id] - y;
  if (!flees && who >= 0 && Fx.abs(dx) <= HW + 4 && Fx.abs(dy) <= HH + 6) {
    if (Fx.abs(dx) > 1) e.facing[id] = dx > 0 ? 1 : -1;
    e.vx[id] = 0;
    if (e.timer[id] > 0) return;
    e.timer[id] = 48;
    pushEvent(w, EV.HIT, e.ordX[id], e.ordY[id], BITE, e.team[who]);
    e.vx[who] += e.facing[id] * Fx.of(1);
    e.vy[who] -= Fx.of(1);
    const auto = !byHand(w, who);
    hurt(w, who, BITE, 255);
    // Workers on their own hit back.
    if (auto && e.kind[who] === EK.CLONK) wound(w, id, BLOW);
    return;
  }
  gx = Fx.abs(dx) > 2 ? (dx > 0 ? 1 : -1) : 0;
  gy = Fx.abs(dy) > 3 ? (dy > 0 ? 1 : -1) : 0;
  if (flees) {
    gx = gx === 0 ? e.facing[id] : -gx;
    gy = 1;
  }
  let free = true;
  for (let yy = -HH; yy <= HH; yy++) if (gx !== 0 && SOLID[at(w, x + gx * (HW + 1), y + yy)] === 1) free = false;
  const speed = free ? RUNS : DIGS;
  if (gx !== 0) e.facing[id] = gx;
  e.vx[id] = gx !== 0 && eatInto(w, id, gx * speed, 0) ? gx * speed : 0;
  if (gy !== 0) eatInto(w, id, 0, gy * (DIGS - (DIGS >> 2)));
}

/** Hits a gnawer. Returns true: it always minds. */
export function wound(w: World, id: number, amount: number): boolean {
  const e = w.ents;
  e.hp[id] -= amount;
  e.breath[id] = 75;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  if (e.hp[id] > 0) {
    pushEvent(w, EV.GNAW, x, y, 2, 0);
    return true;
  }
  pushEvent(w, EV.GNAW, x, y, 3, 0);
  despawn(w, id);
  for (const kind of [CHUNK_KIND.GOLD, CHUNK_KIND.BRIM]) {
    const c = spawn(w, EK.ITEM);
    if (c < 0) continue;
    e.item[c] = kind;
    e.x[c] = Fx.of(x);
    e.y[c] = Fx.of(y);
    e.vx[c] = kind === CHUNK_KIND.GOLD ? Fx.ratio(4, 10) : -Fx.ratio(4, 10);
    e.vy[c] = -Fx.of(1);
  }
  return true;
}
