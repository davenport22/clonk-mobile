/**
 * Ranks and skills.
 *
 * Whoever works learns. Digging, felling, building and bringing goods home give
 * a worker experience, enough of it a rank. Every other rank lets the player
 * choose a skill, so nobody ever knows them all, and the strong ones want a
 * higher rank. Any promotion mends whoever gets it. Besides that, climbing,
 * swimming and digging come easier the more somebody does of them. It all belongs to the one worker: a new hire starts from
 * nothing, and what a dead one knew is gone.
 *
 * Kept in the worker's own row of lorryStore, which only lorries and building
 * sites use otherwise, so saves from before there were ranks still load.
 */
import * as Fx from '../fx/fx';
import { CLONK_HP } from '../data/config';
import { CHUNK_KIND_COUNT } from '../data/materials';
import { EK, EV, pushEvent, type World } from './world';

const SLOT = { XP: 0, SKILLS: 1, NAME: 2, CELLS: 3, BURN: 4, DONE: 5 } as const;

export const SKILL = { CLIMB: 0, HANG: 1, BACK: 2, DIG: 3, RUN: 4, TOUGH: 5, LUNGS: 6 } as const;
export const SKILL_COUNT = 7;

/** Experience at which each rank begins. */
export const RANK_XP = [0, 150, 450, 900, 1500, 2300, 3300, 4500];
/** The rank each skill asks for, by its number. */
export const SKILL_RANK = [1, 3, 5, 1, 1, 3, 1];
/** What comes by doing: ticks climbed and swum, cells dug, for each of three steps. */
export const PRACTICE = { CLIMB: 0, SWIM: 1, DIG: 2 } as const;
export const PRACTICE_AT = [[450, 1500, 4000], [300, 1000, 2700], [20000, 70000, 180000]];
export const RANK_NAMES = ['Greenhorn', 'Digger', 'Miner', 'Pitman', 'Shotfirer', 'Foreman', 'Captain', 'Old hand'];
export const NAMES = [
  'Alma', 'Bo', 'Cleo', 'Dorrit', 'Edda', 'Finn', 'Greta', 'Hanno', 'Ida', 'Jonte', 'Kaja', 'Lasse',
  'Mika', 'Nele', 'Oskar', 'Pia', 'Quint', 'Rosa', 'Sven', 'Tilda', 'Ulla', 'Veit', 'Wanda', 'Yorick',
];

/** What work is worth. */
export const XP = { CHUNK: 6, GOLD: 20, TREE: 12, SUPPLY: 5, BUILT: 30, BLOW: 3 } as const;
/** Cells dug for one point. */
const CELLS_PER_XP = 128;

const row = (id: number): number => id * CHUNK_KIND_COUNT;

/** A fresh worker: a name, and everything still to learn. */
export function newcomer(w: World, id: number): void {
  const r = row(id);
  for (let k = 0; k < CHUNK_KIND_COUNT; k++) w.lorryStore[r + k] = 0;
  // Read off the generator without turning it, so names change nothing else.
  w.lorryStore[r + SLOT.NAME] = ((w.rng.s >>> 0) % NAMES.length + id * 7) % NAMES.length;
}

export function nameOf(w: World, id: number): string {
  return NAMES[w.lorryStore[row(id) + SLOT.NAME] % NAMES.length];
}

export function xpOf(w: World, id: number): number {
  return w.lorryStore[row(id) + SLOT.XP];
}

export function rankOf(w: World, id: number): number {
  const xp = xpOf(w, id);
  let r = 0;
  while (r + 1 < RANK_XP.length && xp >= RANK_XP[r + 1]) r++;
  return r;
}

export function burnOf(w: World, id: number): number {
  return w.lorryStore[row(id) + SLOT.BURN];
}

export function setBurn(w: World, id: number, ticks: number): void {
  w.lorryStore[row(id) + SLOT.BURN] = ticks;
}

/** How practised a worker is, 0 to 3. */
export function practised(w: World, id: number, what: number): number {
  const n = w.lorryStore[row(id) + SLOT.DONE + what];
  let k = 0;
  while (k < 3 && n >= PRACTICE_AT[what][k]) k++;
  return k;
}

export function practise(w: World, id: number, what: number, n: number): void {
  const at = row(id) + SLOT.DONE + what;
  const before = practised(w, id, what);
  if (before === 3) return;
  w.lorryStore[at] += n;
  if (practised(w, id, what) > before) pushEvent(w, EV.TRAIN, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), what, w.ents.player[id]);
}

/** A speed with practice in it: an eighth more for every step. */
export function eased(w: World, id: number, what: number, v: number): number {
  return v + Fx.idiv(v * practised(w, id, what), 8);
}

export function knows(w: World, id: number, skill: number): boolean {
  return (w.lorryStore[row(id) + SLOT.SKILLS] & (1 << skill)) !== 0;
}

/** Skills a worker has earned and not chosen yet. */
export function toLearn(w: World, id: number): number {
  let n = (rankOf(w, id) + 1) >> 1;
  for (let k = 0; k < SKILL_COUNT; k++) if (knows(w, id, k)) n--;
  return Math.max(0, n);
}

export function learn(w: World, id: number, skill: number): boolean {
  if (id < 0 || w.ents.kind[id] !== EK.CLONK || skill < 0 || skill >= SKILL_COUNT) return false;
  if (knows(w, id, skill) || toLearn(w, id) < 1 || rankOf(w, id) < SKILL_RANK[skill]) return false;
  w.lorryStore[row(id) + SLOT.SKILLS] |= 1 << skill;
  pushEvent(w, EV.LEARN, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), skill, w.ents.player[id]);
  return true;
}

export function gain(w: World, id: number, xp: number): void {
  const before = rankOf(w, id);
  w.lorryStore[row(id) + SLOT.XP] += xp;
  const now = rankOf(w, id);
  if (now <= before) return;
  w.ents.hp[id] = CLONK_HP;
  pushEvent(w, EV.RANK, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), now, w.ents.player[id]);
}

/** Experience for ground dug out, by the cell. */
export function dug(w: World, id: number, cells: number): void {
  practise(w, id, PRACTICE.DIG, cells);
  const at = row(id) + SLOT.CELLS;
  const n = w.lorryStore[at] + cells;
  w.lorryStore[at] = n % CELLS_PER_XP;
  if (n >= CELLS_PER_XP) gain(w, id, Fx.idiv(n, CELLS_PER_XP));
}
