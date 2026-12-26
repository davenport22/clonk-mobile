import {
  FOUNDRY_H,
  FOUNDRY_W,
  LAB_H,
  LAB_W,
  SAWMILL_H,
  SAWMILL_W,
  TURBINE_H,
  TURBINE_W,
  CHUNK_COUNT,
  GRID_H,
  GRID_W,
  GOLD_TO_WIN,
  HUT_H,
  HUT_W,
  MAX_ENTITIES,
  MAX_PLAYERS,
  MAX_TEAMS,
  GOLD_COINS,
  START_COINS,
} from '../data/config';
import { CHUNK_KIND_COUNT } from '../data/materials';
import { makeInput, type InputFrame } from './input';
import { Rng } from './rng';

export const EK = {
  NONE: 0,
  CLONK: 1,
  ITEM: 2,
  FLAG: 3,
  FOUNDRY: 4,
  ELEVATOR: 5,
  DYNAMITE: 6,
  LORRY: 7,
  TREE: 8,
  /** A building marked out and waiting for material; aux2 is what it will be. */
  SITE: 9,
  TURBINE: 10,
  SAPLING: 11,
  /** The powder house, where charges are made. */
  LAB: 12,
  PUMP: 13,
  BATTERY: 14,
  /** Something about to happen: aux is what, timer how long until. */
  HAZARD: 15,
  /** Hare, fish or beetle: aux says which (animal.ts). */
  ANIMAL: 16,
  /** Carries a power line further (wires.ts). */
  MAST: 17,
  /** Lies on the water (boat.ts). */
  BOAT: 18,
  /** Flings what is thrown at it (catapult.ts). */
  CATAPULT: 19,
  /** A felled tree, lying where it fell (trunk.ts). */
  TRUNK: 20,
  /** Makes wood of trunks. */
  SAWMILL: 21,
  /** Something in the ground: a flint, a nugget, a chest (finds.ts). */
  FIND: 22,
  /** Flown by whoever stands in its basket (balloon.ts). */
  BALLOON: 23,
  /** Burns coal from the store and makes power, wind or no wind. */
  ENGINE: 24,
} as const;

export const EF = {
  GROUNDED: 1,
  IN_WATER: 2,
  CARRIED: 4,
  DIGGING: 8,
  CLIMBING: 16,
  IN_LIFT: 32,
  /** A chunk in flight from a throw; its thrower is in aux2, plus one. */
  THROWN: 64,
  /** The same bit on a worker: inside the base, out of reach of everything. */
  INSIDE: 64,
  /** The bit of HANGING on a building: a flag makes it a second base. */
  FLAGGED: 128,
  /** Hanging from a ceiling by the hands. */
  HANGING: 128,
};

/** Render-side effect events. Deterministically produced, drained every tick. */
export const EV = {
  DIG: 1,
  DEPOSIT: 2,
  BUILD: 3,
  SPLASH: 4,
  PICKUP: 5,
  DROP: 6,
  DENY: 7,
  OVER: 8,
  EXPLODE: 9,
  HURT: 10,
  DIE: 11,
  SPAWN: 12,
  FUSE: 13,
  WRECK: 14,
  LOAD: 15,
  UNLOAD: 16,
  HIT: 17,
  PLACE: 18,
  /** A chop landed on a tree. */
  CHOP: 19,
  /** A felled tree hit the ground. */
  FELL: 20,
  /** Lava met water, or water put out a fire. */
  STEAM: 21,
  /** Acid ate a cell. */
  FIZZ: 22,
  /** A player took control of another worker. */
  TAKE: 23,
  /** A player sent crew to a spot. */
  ORDER: 24,
  /** Something was bought or sold at a base. */
  TRADE: 25,
  /** A danger announcing itself. */
  WARN: 26,
  CAVE: 27,
  BOLT: 28,
  /** Somebody ate: how much it mended, and which player. */
  MEAL: 29,
  /** A worker rose to rank a, and one learned skill a; b is the player. */
  RANK: 30,
  LEARN: 31,
  /** A catapult has let go. */
  FLING: 32,
  /** Somebody found a flint in the ground. */
  FLINT: 33,
  /** A felled trunk hit the ground, with a wood in it. */
  THUD: 34,
  /** A stroke of the saw. */
  SAW: 35,
  /** A nugget came to light, or a chest was opened. */
  FIND: 36,
  /** An animal brought down by a throw: species, player. */
  HUNT: 37,
  /** A building catches fire, and is saved. */
  BURN: 38,
  QUENCH: 39,
  /** The ground shakes. */
  QUAKE: 40,
  /** Somebody goes into the base (a = 1) or comes out. */
  ENTER: 41,
  /** Healed for a coin: amount, player. */
  HEAL: 42,
  /** A team learns to build something (plans.ts). */
  PLAN: 43,
  /** A worker catches fire: team, player. */
  ALIGHT: 44,
  /** Practice pays: what (skill.ts), player. */
  TRAIN: 45,
  /** Winter draws near (1) or is over (0). */
  SEASON: 46,
  /** The gnawer: eats (0), hears somebody (1, player), is hit (2), dies (3). */
  GNAW: 47,
  /** A flag goes up on a building (kind, team). */
  RAISE: 48,
};

export interface Entities {
  kind: Uint8Array;
  x: Int32Array; // Fx pixels
  y: Int32Array; // Fx pixels
  vx: Int32Array;
  vy: Int32Array;
  team: Uint8Array;
  player: Int8Array;
  item: Uint8Array; // chunk kind for ITEM
  carry: Int32Array; // entity id being carried, or -1
  timer: Int32Array;
  aux: Int32Array; // dig progress, foundry cycle, elevator top (Fx)
  /** Second scratch slot: a bot's current job, mostly. */
  aux2: Int32Array;
  facing: Int8Array;
  flags: Uint8Array;
  hp: Int32Array;
  breath: Int32Array;
  /** Crew: the standing order of a worker nobody steers directly (crew.ts ORDER). */
  order: Uint8Array;
  /** Order target, world cells. */
  ordX: Int32Array;
  ordY: Int32Array;
  /** Order target entity (the chunk to haul), or -1. */
  ordT: Int32Array;
  /** Previous buttons and stick-Y of an autonomous worker, for edge detection. */
  /** Next route node plus one, or 0 for none (nav.ts). */
  nav: Int32Array;
  /** Where a self-steering worker was at its last progress check, and ticks left of shaking loose. */
  mark: Int32Array;
  stall: Uint8Array;
  pbtn: Uint8Array;
  pdy: Int8Array;
}

export interface World {
  mat: Uint8Array;
  chunkDirty: Uint8Array;
  /** Tick a chunk's material last changed. Read by the renderer to decide which
   *  texture regions to re-upload; never read by the simulation. */
  chunkStamp: Int32Array;
  dirtyQueue: Int32Array;
  dirtyHead: number;
  dirtyTail: number;

  rng: Rng;
  seed: number;
  tick: number;
  /** 0 = playing, 1 = round over. */
  phase: number;
  winner: number;

  playerCount: number;
  teamCount: number;
  playerEnt: Int32Array;
  playerTeam: Uint8Array;
  playerAlive: Uint8Array;
  /** Ticks until a dead player's next clonk appears, or 0. */
  respawn: Int32Array;
  /** Previous frame's buttons / stick-Y per player, for edge detection. */
  prevBtn: Uint8Array;
  prevDy: Int8Array;
  /** Sequence number of the last crew command applied per player. */
  cmdSeq: Uint8Array;
  /** Crew selection per player: bit i selects the i-th worker. 0 means all. */
  crewSel: Uint8Array;

  teamFlag: Int32Array;
  stock: Int32Array;
  gold: Int32Array;
  /** Money per team, from selling goods. */
  coins: Int32Array;
  /** Four places per entity, a GEAR each (gear.ts). */
  pack: Uint8Array;
  /** Gear in each base's store, and on order. */
  gear: Int32Array;
  queue: Int32Array;
  /** Progress of the piece being made, per team. */
  bench: Int32Array;
  /** Power saved up per team, and which kinds of building are switched off, as bits. */
  charge: Int32Array;
  off: Int32Array;
  /** Whether dangers are on, and which scenario this is. */
  meta: Uint8Array;
  /** Progress towards each building plan, PLAN_SLOTS per team (plans.ts). */
  plans: Uint8Array;
  /** Kills per team, which is the score in Melee. */
  kills: Int32Array;
  /** One of MODE. Decides what ends the round. */
  mode: number;
  killsToWin: number;
  /** Per lorry, how many chunks of each kind it holds. */
  lorryStore: Int32Array;
  /** Players driven by the simulation itself rather than by a person. */
  isBot: Uint8Array;
  goldToWin: number;
  digRemainder: Int32Array;

  ents: Entities;
  entCount: number;

  events: number[];
  /** Set while the client predicts local movement: suppresses render events.
   *  Never true during a real tick, so it stays out of the state hash. */
  silent: boolean;
  /**
   * Scratch: the input frame actually applied to each player this tick, which
   * is the received frame for a person and a computed one for a bot. Rewritten
   * every tick before it is read, so it carries no state between ticks and
   * stays out of the hash.
   */
  frames: InputFrame[];
}

function makeEntities(): Entities {
  return {
    kind: new Uint8Array(MAX_ENTITIES),
    x: new Int32Array(MAX_ENTITIES),
    y: new Int32Array(MAX_ENTITIES),
    vx: new Int32Array(MAX_ENTITIES),
    vy: new Int32Array(MAX_ENTITIES),
    team: new Uint8Array(MAX_ENTITIES),
    player: new Int8Array(MAX_ENTITIES),
    item: new Uint8Array(MAX_ENTITIES),
    carry: new Int32Array(MAX_ENTITIES).fill(-1),
    timer: new Int32Array(MAX_ENTITIES),
    aux: new Int32Array(MAX_ENTITIES),
    aux2: new Int32Array(MAX_ENTITIES),
    facing: new Int8Array(MAX_ENTITIES).fill(1),
    flags: new Uint8Array(MAX_ENTITIES),
    hp: new Int32Array(MAX_ENTITIES),
    breath: new Int32Array(MAX_ENTITIES),
    order: new Uint8Array(MAX_ENTITIES),
    ordX: new Int32Array(MAX_ENTITIES),
    ordY: new Int32Array(MAX_ENTITIES),
    ordT: new Int32Array(MAX_ENTITIES).fill(-1),
    nav: new Int32Array(MAX_ENTITIES),
    mark: new Int32Array(MAX_ENTITIES),
    stall: new Uint8Array(MAX_ENTITIES),
    pbtn: new Uint8Array(MAX_ENTITIES),
    pdy: new Int8Array(MAX_ENTITIES),
  };
}

export function createWorld(seed: number, playerCount: number, teamCount: number): World {
  const w: World = {
    mat: new Uint8Array(GRID_W * GRID_H),
    chunkDirty: new Uint8Array(CHUNK_COUNT),
    chunkStamp: new Int32Array(CHUNK_COUNT).fill(-1),
    dirtyQueue: new Int32Array(CHUNK_COUNT + 1),
    dirtyHead: 0,
    dirtyTail: 0,

    rng: new Rng(seed),
    seed: seed | 0,
    tick: 0,
    phase: 0,
    winner: -1,

    playerCount,
    teamCount,
    playerEnt: new Int32Array(MAX_PLAYERS).fill(-1),
    playerTeam: new Uint8Array(MAX_PLAYERS),
    playerAlive: new Uint8Array(MAX_PLAYERS),
    respawn: new Int32Array(MAX_PLAYERS),
    prevBtn: new Uint8Array(MAX_PLAYERS),
    prevDy: new Int8Array(MAX_PLAYERS),
    cmdSeq: new Uint8Array(MAX_PLAYERS),
    crewSel: new Uint8Array(MAX_PLAYERS),

    teamFlag: new Int32Array(MAX_TEAMS).fill(-1),
    stock: new Int32Array(MAX_TEAMS * CHUNK_KIND_COUNT),
    gold: new Int32Array(MAX_TEAMS),
    pack: new Uint8Array(MAX_ENTITIES * 4),
    // GEAR_COUNT of them, which gear.ts holds and checks in its test.
    gear: new Int32Array(MAX_TEAMS * 9),
    queue: new Int32Array(MAX_TEAMS * 9),
    bench: new Int32Array(MAX_TEAMS),
    charge: new Int32Array(MAX_TEAMS),
    off: new Int32Array(MAX_TEAMS),
    meta: new Uint8Array(2),
    plans: new Uint8Array(MAX_TEAMS * 16),
    coins: new Int32Array(MAX_TEAMS).fill(START_COINS),
    kills: new Int32Array(MAX_TEAMS),
    mode: 0,
    killsToWin: 12,
    lorryStore: new Int32Array(MAX_ENTITIES * CHUNK_KIND_COUNT),
    isBot: new Uint8Array(MAX_PLAYERS),
    goldToWin: GOLD_TO_WIN,
    digRemainder: new Int32Array(CHUNK_KIND_COUNT),

    ents: makeEntities(),
    entCount: 0,

    events: [],
    silent: false,
    frames: [],
  };
  for (let p = 0; p < MAX_PLAYERS; p++) w.frames.push(makeInput());
  return w;
}

/** Allocate an entity slot. Lowest free id wins, so allocation order is a pure
 *  function of simulation history (PRD 6.3 rule 4). */
export function spawn(w: World, kind: number): number {
  const k = w.ents.kind;
  for (let i = 0; i < MAX_ENTITIES; i++) {
    if (k[i] === EK.NONE) {
      const e = w.ents;
      k[i] = kind;
      e.x[i] = 0;
      e.y[i] = 0;
      e.vx[i] = 0;
      e.vy[i] = 0;
      e.team[i] = 0;
      e.player[i] = -1;
      e.item[i] = 0;
      e.carry[i] = -1;
      e.timer[i] = 0;
      e.aux[i] = 0;
      e.aux2[i] = 0;
      e.facing[i] = 1;
      e.flags[i] = 0;
      e.hp[i] = 0;
      e.breath[i] = 0;
      e.order[i] = 0;
      e.ordX[i] = 0;
      e.ordY[i] = 0;
      e.ordT[i] = -1;
      e.nav[i] = 0;
      for (let k = 0; k < 4; k++) w.pack[i * 4 + k] = 0;
      e.mark[i] = 0;
      e.stall[i] = 0;
      e.pbtn[i] = 0;
      e.pdy[i] = 0;
      for (let k = 0; k < CHUNK_KIND_COUNT; k++) w.lorryStore[i * CHUNK_KIND_COUNT + k] = 0;
      if (i >= w.entCount) w.entCount = i + 1;
      return i;
    }
  }
  return -1;
}

export function despawn(w: World, id: number): void {
  if (id < 0) return;
  w.ents.kind[id] = EK.NONE;
  w.ents.carry[id] = -1;
  while (w.entCount > 0 && w.ents.kind[w.entCount - 1] === EK.NONE) w.entCount--;
}

export function pushEvent(w: World, type: number, x: number, y: number, a: number, b: number): void {
  if (w.silent || w.events.length > 512) return;
  w.events.push(type, x, y, a, b);
}

export function teamStock(w: World, team: number, kind: number): number {
  return w.stock[team * CHUNK_KIND_COUNT + kind];
}

/**
 * Whether a point is inside a team's hut.
 *
 * The hut entity sits at the centre of the building. Inside means within its
 * walls and from its roof down to a little below its floor, so a clonk
 * standing in the doorway counts and one that has dug a few cells under the
 * hut no longer does - the gold has to be carried up and in, as in Clonk.
 */
export function atHome(w: World, team: number, x: number, y: number): boolean {
  return homeAt(w, team, x, y) >= 0;
}

/** Buildings a flag can go up on, with their width and height. */
export const FLAG_ON: Record<number, [number, number]> = {
  [EK.SAWMILL]: [SAWMILL_W, SAWMILL_H],
  [EK.FOUNDRY]: [FOUNDRY_W, FOUNDRY_H],
  [EK.LAB]: [LAB_W, LAB_H],
  [EK.TURBINE]: [TURBINE_W, TURBINE_H],
};

/** Whether a point is within the walls of a building a flag can go up on. */
export function within(w: World, b: number, x: number, y: number): boolean {
  const size = FLAG_ON[w.ents.kind[b]];
  if (size === undefined) return false;
  const dx = x - (w.ents.x[b] >> 16);
  const dy = y - (w.ents.y[b] >> 16);
  const hw = (size[0] >> 1) + 1;
  const hh = size[1] >> 1;
  return dx >= -hw && dx <= hw && dy >= -hh - 4 && dy <= hh + 2;
}

const flagged = (w: World, i: number, team: number): boolean =>
  (w.ents.flags[i] & EF.FLAGGED) !== 0 && FLAG_ON[w.ents.kind[i]] !== undefined && w.ents.team[i] === team;

/** The base a point is inside of: the team's hut, a building under its flag, or -1. */
export function homeAt(w: World, team: number, x: number, y: number): number {
  const hut = w.teamFlag[team];
  if (hut >= 0 && inHut(w, hut, x, y)) return hut;
  for (let i = 0; i < w.entCount; i++) if (flagged(w, i, team) && within(w, i, x, y)) return i;
  return -1;
}

/** The base nearest to a point, or -1 for a team without any. */
export function nearestHome(w: World, team: number, x: number, y: number): number {
  let best = team < w.teamCount ? w.teamFlag[team] : -1;
  if (best < 0) return -1;
  const far = (i: number): number => Math.abs((w.ents.x[i] >> 16) - x) + Math.abs((w.ents.y[i] >> 16) - y);
  let d = far(best);
  for (let i = 0; i < w.entCount; i++) {
    if (!flagged(w, i, team) || far(i) >= d) continue;
    d = far(i);
    best = i;
  }
  return best;
}

/** The height at which a worker stands in a base. */
export function homeFloor(w: World, hut: number): number {
  const size = FLAG_ON[w.ents.kind[hut]];
  return (w.ents.y[hut] >> 16) + (size === undefined ? 6 : (size[1] >> 1) - 6);
}

function inHut(w: World, hut: number, x: number, y: number): boolean {
  if (w.ents.kind[hut] !== EK.FLAG) return false;
  const dx = x - (w.ents.x[hut] >> 16);
  const dy = y - (w.ents.y[hut] >> 16);
  const hw = HUT_W >> 1;
  const hh = HUT_H >> 1;
  return dx >= -hw && dx <= hw && dy >= -hh - 4 && dy <= hh + 6;
}

export function addStock(w: World, team: number, kind: number, n: number): void {
  w.stock[team * CHUNK_KIND_COUNT + kind] += n;
}

/** Gold home: it counts towards the round, and the base is paid for it. */
export function bankGold(w: World, team: number): void {
  w.gold[team]++;
  w.coins[team] += GOLD_COINS;
}

/** How much a lorry is carrying, in total. */
export function lorryLoad(w: World, id: number): number {
  let n = 0;
  for (let k = 0; k < CHUNK_KIND_COUNT; k++) n += w.lorryStore[id * CHUNK_KIND_COUNT + k];
  return n;
}

/** Settlement state kept outside the entities, for the snapshot and the hash to walk through alike. */
export function settlementState(w: World): Array<Int32Array | Uint8Array> {
  return [w.pack, w.gear, w.queue, w.bench, w.charge, w.off, w.meta, w.plans];
}

/** Somebody steered by hand, not a bot and not a worker on its own. */
export function byHand(w: World, id: number): boolean {
  const p = w.ents.player[id];
  return p >= 0 && w.playerEnt[p] === id && w.isBot[p] === 0;
}
