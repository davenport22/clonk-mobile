import * as Fx from '../fx/fx';
import { BOT_THINK, CLONK_H, FOUNDRY_W, GRID_H, GRID_W, MODE } from '../data/config';
import { CHUNK_KIND, MAT, SOLID } from '../data/materials';
import { FOUNDRY_COST, canAfford } from './build';
import { at } from './grid';
import { TOOL, BTN, type InputFrame } from './input';
import { navigate } from './nav';
import { EF, EK, teamStock, type World } from './world';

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

function hasFoundry(w: World, team: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.FOUNDRY && e.team[i] === team) return true;
  return false;
}

/** Open, level ground wide enough for a foundry, nearest the base, or -1. */
function buildSite(w: World, team: number): number {
  const flag = w.teamFlag[team];
  const bx = Fx.floor(w.ents.x[flag]);
  const by = Fx.floor(w.ents.y[flag]);
  const hw = (FOUNDRY_W >> 1) + 1;
  for (let off = 34; off < 200; off += 4) {
    for (let s = -1; s <= 1; s += 2) {
      const x = bx + off * s;
      if (x < hw + 4 || x > GRID_W - hw - 4) continue;
      let y = by - 40;
      while (y < by + 60 && SOLID[at(w, x, y)] === 0) y++;
      if (y <= by - 39 || y >= by + 60) continue;
      let good = true;
      for (let dx = -hw; dx <= hw && good; dx++) {
        for (let up = 1; up <= 18; up++) if (SOLID[at(w, x + dx, y - up)] === 1) good = false;
      }
      let ground = 0;
      for (let dx = -hw; dx <= hw; dx++) if (SOLID[at(w, x + dx, y)] === 1) ground++;
      if (good && ground * 10 > hw * 14) return (y - 1) * GRID_W + x;
    }
  }
  return -1;
}

/** What this team is short of, as the material to go and dig. */
function wanted(w: World, id: number, team: number): number[] {
  const wood = teamStock(w, team, CHUNK_KIND.WOOD);
  const coal = teamStock(w, team, CHUNK_KIND.COAL);
  const ore = teamStock(w, team, CHUNK_KIND.ORE);
  // Every second worker sees to supplies while there is something to build.
  if ((id & 1) === 1) {
    if (!hasFoundry(w, team)) {
      if (wood < FOUNDRY_COST[0].n) return [MAT.WOOD, MAT.GOLD];
    } else if (coal < 2) return [MAT.COAL, MAT.GOLD];
    else if (ore < 2) return [MAT.ORE, MAT.GOLD];
  }
  return [MAT.GOLD, MAT.ORE, MAT.COAL];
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

  if (e.carry[id] >= 0) return set(JOB.HAUL, 0, 0, -1);

  if (bot) {
    const foe = nearestEnemy(w, id, w.mode === MODE.MELEE ? 2000 : 40);
    if (foe >= 0) return set(JOB.FIGHT, 0, 0, foe);
    if (w.mode !== MODE.MELEE && w.playerEnt[e.player[id]] === id && canAfford(w, team, FOUNDRY_COST) && !hasFoundry(w, team)) {
      const site = buildSite(w, team);
      if (site >= 0) return set(JOB.BUILD, site % GRID_W, site >> 10, -1);
    }
  }

  const item = looseChunk(w, id, 110);
  if (item >= 0) return set(JOB.FETCH, 0, 0, item);

  // Stay with a seam until it is worked out.
  if (e.aux2[id] === JOB.MINE && at(w, e.ordX[id], e.ordY[id]) === e.ordT[id]) return;
  for (const m of wanted(w, id, team)) {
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
  } else if (job === JOB.BUILD) {
    const x = e.ordX[id];
    const y = e.ordY[id] - (CLONK_H >> 1);
    if (Math.abs(cx - x) <= 2 && Math.abs(cy - y) <= 6) {
      if ((e.flags[id] & EF.GROUNDED) !== 0) {
        out.sel = TOOL.FOUNDRY;
        // A fresh press each time, or a refusal would never be retried.
        if ((w.tick & 15) === 0) out.buttons |= BTN.ACTION;
      }
    } else navigate(w, id, x, y, false, out);
  }
  return out;
}
