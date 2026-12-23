import * as Fx from '../fx/fx';
import { BOT_THINK, CLONK_H, GRID_H, GRID_W, HIRE_COST, MODE } from '../data/config';
import { CHUNK_KIND, MAT, SOLID } from '../data/materials';
import { at } from './grid';
import { TOOL, BTN, type InputFrame } from './input';
import { navigate } from './nav';
import { hire } from './crew';
import { SELL, costOf, countOf, drawable, lacks, openSite, plotTrouble, sell } from './settle';
import { EF, EK, atHome, teamStock, type World } from './world';

/**
 * Workers that find their own work.
 *
 * Drives every worker of a bot, and any worker of a person told to work on its
 * own. Runs inside the tick from world state alone, so it is as deterministic
 * as any other input and costs no bandwidth.
 *
 * What to do is decided on a slow cadence and kept in the entity: the job in
 * aux2, its place in ordX and ordY, its chunk or opponent in ordT. How to get
 * there is nav.ts.
 */
const JOB = {
  NONE: 0,
  MINE: 1,
  HAUL: 2,
  FIGHT: 3,
  FETCH: 4,
  BUILD: 5,
  /** Fetch from the base what a site lacks, and carry it there. */
  DRAW: 6,
  SUPPLY: 7,
};

const SIGHT = 420;

/** Nearest cell of a material, by walking distance as the crow digs, or -1. */
function findMaterial(w: World, cx: number, cy: number, want: number, radius: number): number {
  let best = -1;
  let bestD = radius;
  const x0 = Math.max(2, cx - radius);
  const x1 = Math.min(GRID_W - 3, cx + radius);
  const y0 = Math.max(2, cy - radius);
  const y1 = Math.min(GRID_H - 3, cy + radius);
  // Coarse: the target only has to be in the seam, not on its edge.
  for (let y = y0; y <= y1; y += 3) {
    const dy = y > cy ? y - cy : cy - y;
    if (dy >= bestD) continue;
    for (let x = x0; x <= x1; x += 3) {
      if (w.mat[y * GRID_W + x] !== want) continue;
      const d = dy + (x > cx ? x - cx : cx - x);
      if (d < bestD) {
        bestD = d;
        best = y * GRID_W + x;
      }
    }
  }
  return best;
}

function nearestEnemy(w: World, id: number, reach: number): number {
  const e = w.ents;
  let best = -1;
  let bestD = reach;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.CLONK || e.team[i] === e.team[id]) continue;
    const d = Fx.ilen(Fx.floor(e.x[i] - e.x[id]), Fx.floor(e.y[i] - e.y[id]));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Nearest loose chunk that no crewmate is already on its way to. */
function looseChunk(w: World, id: number, reach: number): number {
  const e = w.ents;
  let best = -1;
  let bestD = reach;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.ITEM || (e.flags[i] & (EF.CARRIED | EF.THROWN)) !== 0) continue;
    let d = Fx.ilen(Fx.floor(e.x[i] - e.x[id]), Fx.floor(e.y[i] - e.y[id]));
    if (e.item[i] === CHUNK_KIND.GOLD) d >>= 1;
    if (d >= bestD) continue;
    let taken = false;
    for (let k = 0; k < w.entCount; k++) {
      if (k !== id && e.kind[k] === EK.CLONK && e.team[k] === e.team[id] && e.aux2[k] === JOB.FETCH && e.ordT[k] === i) taken = true;
    }
    if (taken) continue;
    bestD = d;
    best = i;
  }
  return best;
}

/** A plot for a building, nearest the base, as the cell its floor goes on, or -1. */
function buildSite(w: World, team: number, kind: number): number {
  const flag = w.teamFlag[team];
  const bx = Fx.floor(w.ents.x[flag]);
  const by = Fx.floor(w.ents.y[flag]);
  for (let off = 32; off < 260; off += 6) {
    for (let s = -1; s <= 1; s += 2) {
      const x = bx + off * s;
      if (x < 20 || x > GRID_W - 20) continue;
      let y = Math.max(3, by - 70);
      while (y < by + 90 && (SOLID[at(w, x, y)] === 0 || at(w, x, y) === MAT.WOOD)) y++;
      if (y < by + 90 && plotTrouble(w, x, y - 1, kind) === 0) return (y - 1) * GRID_W + x;
    }
  }
  return -1;
}

/** Which material to dig for each kind of chunk. Metal comes out of ore and coal. */
const SOURCE = [MAT.COAL, MAT.ORE, MAT.GOLD, MAT.ORE, MAT.WOOD, MAT.LOAM];

/** What to go and dig, best first. */
function wanted(w: World, id: number, team: number, site: number): number[] {
  // Every second worker sees to supplies, the rest to gold.
  if ((id & 1) === 1 || w.mode === MODE.SETTLE) {
    if (site >= 0) {
      for (const c of costOf(w.ents.aux2[site])) {
        if (lacks(w, site, c.kind) <= teamStock(w, team, c.kind)) continue;
        if (c.kind === CHUNK_KIND.METAL && teamStock(w, team, CHUNK_KIND.ORE) >= 2) return [MAT.COAL, MAT.GOLD];
        return [SOURCE[c.kind], MAT.GOLD];
      }
    }
    if (teamStock(w, team, CHUNK_KIND.COAL) < 3) return [MAT.COAL, MAT.GOLD];
    if (teamStock(w, team, CHUNK_KIND.ORE) < 3) return [MAT.ORE, MAT.GOLD];
    if (teamStock(w, team, CHUNK_KIND.WOOD) < 4) return [MAT.WOOD, MAT.GOLD];
  }
  return w.mode === MODE.SETTLE ? [MAT.ORE, MAT.COAL, MAT.GOLD] : [MAT.GOLD, MAT.ORE, MAT.COAL];
}

/** A bot's housekeeping: sell what piles up, spend it on hands. */
export function botTrade(w: World, p: number): void {
  const team = w.playerTeam[p];
  for (let k = 0; k < SELL.length; k++) {
    const spare = teamStock(w, team, k) - 5;
    if (SELL[k] > 0 && spare > 0) sell(w, team, k, spare);
  }
  let crew = 0;
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.CLONK && w.ents.player[i] === p) crew++;
  if (crew < 4 && w.coins[team] >= HIRE_COST) hire(w, p);
}

function think(w: World, id: number, bot: boolean): void {
  const e = w.ents;
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  const team = e.team[id];
  const set = (job: number, x: number, y: number, t: number): void => {
    e.aux2[id] = job;
    e.ordX[id] = x;
    e.ordY[id] = y;
    e.ordT[id] = t;
  };

  const site = openSite(w, team);
  if (e.carry[id] >= 0) {
    if (site >= 0 && lacks(w, site, e.item[e.carry[id]]) > 0) return set(JOB.SUPPLY, 0, 0, site);
    return set(JOB.HAUL, 0, 0, -1);
  }

  if (bot) {
    const foe = nearestEnemy(w, id, w.mode === MODE.MELEE ? 2000 : 40);
    if (foe >= 0) return set(JOB.FIGHT, 0, 0, foe);
    // The bot's own figure does the marking out; its crew does the carrying.
    if (w.mode !== MODE.MELEE && site < 0 && w.playerEnt[e.player[id]] === id && w.tick > 450) {
      const next = countOf(w, team, EK.FOUNDRY) === 0 ? EK.FOUNDRY : countOf(w, team, EK.TURBINE) === 0 ? EK.TURBINE : -1;
      const spot = next < 0 ? -1 : buildSite(w, team, next);
      if (spot >= 0) return set(JOB.BUILD, spot % GRID_W, spot >> 10, next);
    }
  }
  if (site >= 0 && drawable(w, team, site) >= 0) {
    // One carrier per chunk: whoever else is already on the way counts.
    let others = 0;
    for (let i = 0; i < w.entCount; i++) if (i !== id && e.kind[i] === EK.CLONK && e.team[i] === team && e.aux2[i] === JOB.DRAW) others++;
    if (others < 2) return set(JOB.DRAW, 0, 0, site);
  }

  const item = looseChunk(w, id, 110);
  if (item >= 0) return set(JOB.FETCH, 0, 0, item);

  // Stay with a seam until it is worked out.
  if (e.aux2[id] === JOB.MINE && at(w, e.ordX[id], e.ordY[id]) === e.ordT[id]) return;
  for (const m of wanted(w, id, team, site)) {
    const cell = findMaterial(w, cx, cy, m, SIGHT);
    if (cell >= 0) return set(JOB.MINE, cell % GRID_W, cell >> 10, m);
  }
  set(JOB.NONE, 0, 0, -1);
}

export function botInput(w: World, player: number, out: InputFrame): InputFrame {
  return botWorkerInput(w, w.playerEnt[player], out);
}

export function botWorkerInput(w: World, id: number, out: InputFrame): InputFrame {
  out.dx = 0;
  out.dy = 0;
  out.ax = 0;
  out.ay = 0;
  out.buttons = 0;
  out.sel = TOOL.SHOVEL;
  out.cmd = 0;
  out.seq = 0;
  out.cx = 0;
  out.cy = 0;
  const e = w.ents;
  if (id < 0 || e.kind[id] !== EK.CLONK) return out;

  if ((w.tick + id * 5) % BOT_THINK === 0) think(w, id, w.isBot[e.player[id]] === 1);

  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  const job = e.aux2[id];
  const t = e.ordT[id];

  if (job === JOB.HAUL) {
    const flag = w.teamFlag[e.team[id]];
    if (flag >= 0 && e.carry[id] >= 0) navigate(w, id, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]) + 6, false, out);
  } else if (job === JOB.FETCH) {
    if (t >= 0 && e.kind[t] === EK.ITEM) navigate(w, id, Fx.floor(e.x[t]), Fx.floor(e.y[t]) - 2, true, out);
  } else if (job === JOB.MINE) {
    navigate(w, id, e.ordX[id], e.ordY[id], true, out);
  } else if (job === JOB.FIGHT) {
    if (t >= 0 && e.kind[t] === EK.CLONK) {
      const fx = Fx.floor(e.x[t]);
      const fy = Fx.floor(e.y[t]);
      navigate(w, id, fx, fy, true, out);
      if (Fx.ilen(fx - cx, fy - cy) <= 10) {
        out.ax = fx >= cx ? 64 : -64;
        out.ay = 0;
        out.buttons |= BTN.ACTION;
      }
    }
  } else if (job === JOB.DRAW) {
    const flag = w.teamFlag[e.team[id]];
    if (atHome(w, e.team[id], cx, cy)) out.buttons |= BTN.TAKE;
    else if (flag >= 0) navigate(w, id, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]) + 6, false, out);
  } else if (job === JOB.SUPPLY) {
    if (t >= 0 && e.kind[t] === EK.SITE) navigate(w, id, e.ordX[t], e.ordY[t], false, out);
  } else if (job === JOB.BUILD) {
    const x = e.ordX[id];
    const y = e.ordY[id] - (CLONK_H >> 1);
    if (Math.abs(cx - x) <= 2 && Math.abs(cy - y) <= 6) {
      if ((e.flags[id] & EF.GROUNDED) !== 0) {
        out.sel = t === EK.TURBINE ? TOOL.TURBINE : TOOL.FOUNDRY;
        // A fresh press each time, or a refusal would never be retried.
        if ((w.tick & 15) === 0) out.buttons |= BTN.ACTION;
      }
    } else navigate(w, id, x, y, false, out);
  }
  return out;
}
