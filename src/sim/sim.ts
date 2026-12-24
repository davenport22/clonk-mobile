import * as Fx from '../fx/fx';
import {
  CREW_START,
  FOUNDRY_PERIOD,
  GOLD_TO_WIN,
  HUT_H,
  KILLS_TO_WIN,
  MAX_PLAYERS,
  MODE,
  ROUND_TICKS,
} from '../data/config';
import { CHUNK_KIND, SOLID } from '../data/materials';
import { botInput, botTrade, botWorkerInput } from './bot';
import { addWorker, applyCommand } from './crew';
import { HH, resetClonk, stepClonk, stepItem } from './clonk';
import { explode, hurt } from './explode';
import { stepLorry } from './lorry';
import { YIELD_RADIUS } from './gear';
import { stepHazard, stepHazards } from './hazard';
import { goalsMet, setUp } from './scenario';
import { powered, stepPump, stepSapling, stepWorld } from './settle';
import { stepTree } from './tree';
import { generate, type Spawn } from './gen';
import { at, markAllChunks, updateMaterial } from './grid';
import { NEUTRAL, copyInput, makeInput, type InputFrame } from './input';
import { crewInput } from './crew';
import { stepLooseBody } from './physics';
import { EF, EK, EV, addStock, createWorld, despawn, pushEvent, spawn, teamStock, type World } from './world';

export interface RoundOpts {
  seed: number;
  playerCount: number;
  teamCount: number;
  goldToWin?: number;
  /** One of MODE. Defaults to Gold Rush. */
  mode?: number;
  killsToWin?: number;
  /** Player slots the simulation drives itself. */
  bots?: boolean[];
  /** Index into SCENARIOS, and whether dangers are on. Rounds against others have them. */
  scenario?: number;
  hazards?: boolean;
}

export interface RoundInfo {
  world: World;
  spawns: Spawn[];
}

export function startRound(opts: RoundOpts): RoundInfo {
  const teamCount = Fx.clamp(opts.teamCount, 1, 4);
  const w = createWorld(opts.seed, opts.playerCount, teamCount);
  w.goldToWin = opts.goldToWin ?? GOLD_TO_WIN;
  w.mode = opts.mode ?? MODE.GOLD;
  w.killsToWin = opts.killsToWin ?? KILLS_TO_WIN;
  if (opts.bots) {
    for (let p = 0; p < opts.playerCount; p++) w.isBot[p] = opts.bots[p] ? 1 : 0;
  }

  const gen = generate(w, teamCount);

  for (let t = 0; t < teamCount; t++) {
    const sp = gen.spawns[t];
    // Every team starts with a hut, as in Clonk: the entity is the team's base
    // (still called the flag throughout the code) and sits at the centre of
    // the building, standing on the levelled spawn platform.
    const flag = spawn(w, EK.FLAG);
    w.teamFlag[t] = flag;
    w.ents.team[flag] = t;
    w.ents.x[flag] = Fx.of(sp.x);
    w.ents.y[flag] = Fx.of(sp.y - (HUT_H >> 1));
  }

  for (let p = 0; p < opts.playerCount; p++) {
    const team = p % teamCount;
    const sp = gen.spawns[team];
    const id = spawn(w, EK.CLONK);
    w.playerEnt[p] = id;
    w.playerTeam[p] = team;
    w.playerAlive[p] = 1;
    w.ents.team[id] = team;
    w.ents.player[id] = p;
    const off = Fx.idiv(p, teamCount) * 9 - 4;
    w.ents.x[id] = Fx.of(sp.x + off);
    w.ents.y[id] = Fx.of(sp.y - HH - 2);
    resetClonk(w, id);
    // The rest of the starting crew, standing beside the first.
    for (let k = 1; k < (w.mode === MODE.SETTLE ? 1 : CREW_START); k++) {
      addWorker(w, p, sp.x + off + k * 6 * (k & 1 ? 1 : -1), sp.y - HH - 2);
    }
  }

  setUp(w, opts.scenario ?? 0, opts.hazards ?? w.mode !== MODE.SETTLE);
  markAllChunks(w);
  return { world: w, spawns: gen.spawns };
}

/** Scratch frame for workers that compute their own input. Rewritten before every use. */
const crewFrame = makeInput();

/** Advances the world by exactly one tick. The only mutator of world state. */
export function tickWorld(w: World, inputs: InputFrame[]): void {
  w.events.length = 0;
  const e = w.ents;

  // Resolve what each player actually does this tick. A bot's input is
  // computed from world state rather than received, so every client derives the
  // same frame from the same world: bots cost no bandwidth and stay in lockstep
  // for free.
  for (let p = 0; p < MAX_PLAYERS; p++) {
    if (p < w.playerCount && w.isBot[p] === 1) botInput(w, p, w.frames[p]);
    else copyInput(inputs[p] ?? NEUTRAL, w.frames[p]);
  }

  if (w.phase === 0) {
    for (let p = 0; p < w.playerCount; p++) {
      if (w.isBot[p] === 0) applyCommand(w, p, w.frames[p]);
      else if ((w.tick + p * 40) % 300 === 0 && w.phase === 0) botTrade(w, p);
    }
    // Every worker, lowest id first: the steered one takes its player's frame,
    // the rest compute their own from their orders (or, for a bot's crew,
    // from the bot's logic).
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.CLONK) continue;
      const p = e.player[i];
      if (p < 0) continue;
      if (w.playerEnt[p] === i) stepClonk(w, i, w.frames[p]);
      else if (w.isBot[p] === 1) stepClonk(w, i, botWorkerInput(w, i, crewFrame));
      else stepClonk(w, i, crewInput(w, i, crewFrame));
    }

    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] === EK.ITEM) stepItem(w, i);
      else if (e.kind[i] === EK.FOUNDRY) stepFoundry(w, i);
      else if (e.kind[i] === EK.DYNAMITE) stepDynamite(w, i);
      else if (e.kind[i] === EK.LORRY) stepLorry(w, i);
      else if (e.kind[i] === EK.TREE) stepTree(w, i);
      else if (e.kind[i] === EK.SAPLING) stepSapling(w, i);
      else if (e.kind[i] === EK.PUMP) stepPump(w, i);
      else if (e.kind[i] === EK.TOWER) stepTower(w, i);
      else if (e.kind[i] === EK.HAZARD) stepHazard(w, i);
    }

    respawnPlayers(w);
    stepWorld(w);
    stepHazards(w);
  }

  updateMaterial(w);

  if (w.phase === 0) checkRoundEnd(w);

  for (let p = 0; p < MAX_PLAYERS; p++) {
    w.prevBtn[p] = w.frames[p].buttons;
    w.prevDy[p] = w.frames[p].dy;
  }

  w.tick++;
}

/** A lit charge falls, rolls and goes off. */
function stepDynamite(w: World, id: number): void {
  const e = w.ents;
  // Wedged into a wall it stays, as long as the wall does.
  if ((e.flags[id] & EF.CLIMBING) !== 0) {
    const cx = Fx.floor(e.x[id]);
    const cy = Fx.floor(e.y[id]);
    if (SOLID[at(w, cx - 1, cy)] === 0 && SOLID[at(w, cx + 1, cy)] === 0) e.flags[id] &= ~EF.CLIMBING;
  }
  if ((e.flags[id] & EF.CLIMBING) === 0) stepLooseBody(w, id, 2, 3);
  e.aux[id]--;
  if (e.aux[id] > 0) return;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  const team = e.team[id];
  const r = YIELD_RADIUS[e.item[id]];
  despawn(w, id);
  explode(w, x, y, team, r);
}

/**
 * A dead player gets a new clonk at their flag. Elimination inside a 15 minute
 * round would leave someone watching, which is worse than a short penalty.
 */
function respawnPlayers(w: World): void {
  for (let p = 0; p < w.playerCount; p++) {
    if (w.playerEnt[p] >= 0) continue;
    if (w.respawn[p] > 0) {
      w.respawn[p]--;
      continue;
    }
    const team = w.playerTeam[p];
    const flag = w.teamFlag[team];
    if (flag < 0) continue;
    const id = spawn(w, EK.CLONK);
    if (id < 0) continue;
    w.playerEnt[p] = id;
    w.playerAlive[p] = 1;
    w.ents.team[id] = team;
    w.ents.player[id] = p;
    w.ents.x[id] = w.ents.x[flag];
    w.ents.y[id] = w.ents.y[flag] - Fx.of(2);
    resetClonk(w, id);
    pushEvent(w, EV.SPAWN, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), team, p);
  }
}

function stepFoundry(w: World, id: number): void {
  const e = w.ents;
  e.timer[id]++;
  if (e.timer[id] < (powered(w, id) ? FOUNDRY_PERIOD : FOUNDRY_PERIOD * 4)) return;
  e.timer[id] = 0;
  const team = e.team[id];
  if (teamStock(w, team, CHUNK_KIND.ORE) < 1 || teamStock(w, team, CHUNK_KIND.COAL) < 1) return;
  addStock(w, team, CHUNK_KIND.ORE, -1);
  addStock(w, team, CHUNK_KIND.COAL, -1);
  addStock(w, team, CHUNK_KIND.METAL, 1);
  pushEvent(w, EV.BUILD, Fx.floor(e.x[id]), Fx.floor(e.y[id]), EK.FOUNDRY, team);
}

/**
 * Ends the round when the mode says so.
 *
 * Both modes also end on the clock with the leader winning, because a fifteen
 * minute round that can run long is not a fifteen minute round (PRD principle
 * 3), and a draw is a better outcome than an open-ended one.
 */
function checkRoundEnd(w: World): void {
  if (w.mode === MODE.SETTLE) {
    if (w.tick % 30 === 0 && goalsMet(w, 0).every(Boolean)) endRound(w, 0);
    return;
  }
  const score = w.mode === MODE.MELEE ? w.kills : w.gold;
  const target = w.mode === MODE.MELEE ? w.killsToWin : w.goldToWin;

  for (let t = 0; t < w.teamCount; t++) {
    if (score[t] >= target) {
      endRound(w, t);
      return;
    }
  }
  if (w.tick + 1 >= ROUND_TICKS) {
    let best = -1;
    let bestScore = -1;
    let tie = false;
    for (let t = 0; t < w.teamCount; t++) {
      if (score[t] > bestScore) {
        bestScore = score[t];
        best = t;
        tie = false;
      } else if (score[t] === bestScore) {
        tie = true;
      }
    }
    endRound(w, tie ? -1 : best);
  }
}

function endRound(w: World, winner: number): void {
  w.phase = 1;
  w.winner = winner;
  pushEvent(w, EV.OVER, 0, 0, winner, 0);
}

export function ticksRemaining(w: World): number {
  return ROUND_TICKS - w.tick > 0 ? ROUND_TICKS - w.tick : 0;
}

/** Nearest visible rival in range. Sample every cell along the dominant axis. */
export function stepTower(w: World, i: number): void {
  const e = w.ents;
  if (e.timer[i] > 0) { e.timer[i]--; return; }
  e.timer[i] = 5;
  const x = Fx.floor(e.x[i]);
  const y = Fx.floor(e.y[i]) - 7;
  let best = 111 * 111;
  let target = -1;
  for (let id = 0; id < w.entCount; id++) {
    if (e.kind[id] !== EK.CLONK || e.team[id] === e.team[i]) continue;
    const dx = Fx.floor(e.x[id]) - x;
    const dy = Fx.floor(e.y[id]) - y;
    const distance = dx * dx + dy * dy;
    if (distance >= best) continue;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    let clear = true;
    for (let j = 1; j < steps; j++) {
      if (SOLID[at(w, x + Fx.idiv(dx * j, steps), y + Fx.idiv(dy * j, steps))]) {
        clear = false;
        break;
      }
    }
    if (clear) { best = distance; target = id; }
  }
  if (target < 0) return;
  e.timer[i] = 44;
  e.aux[i] = Fx.floor(e.x[target]);
  e.aux2[i] = Fx.floor(e.y[target]);
  e.facing[i] = e.aux[i] < x ? -1 : 1;
  hurt(w, target, 25, e.team[i]);
  pushEvent(w, EV.HIT, e.aux[i], e.aux2[i], 25, e.team[i]);
}
