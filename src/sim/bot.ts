import * as Fx from '../fx/fx';
import { BLAST_HURT_RADIUS, BLAST_RADIUS, BOT_THINK, CLONK_H, GRID_H, GRID_W, HIRE_COST, LORRY_CAPACITY, LORRY_W, MODE } from '../data/config';
import { CHUNK_KIND, MAT, SOLID } from '../data/materials';
import { GEAR, PACK, equip, hasGear, inStore, make, propSpan, stow } from './gear';
import { HAZARD, weakRoof } from './hazard';
import { roadbed, trackGap } from './lorry';
import { at } from './grid';
import { TOOL, BTN, type InputFrame } from './input';
import { navigate } from './nav';
import { dragged, handles, looseTrunk, millOf, sawsHere } from './trunk';
import { hire } from './crew';
import { BUY, SELL, costOf, countOf, drawable, lacks, openSite, placeSite, plotTrouble, SIZE, buy, sell } from './settle';
import { EF, EK, atHome, lorryLoad, teamStock, type World } from './world';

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
  /** Set a charge against a seam that no shovel moves. */
  BLAST: 8,
  /** Lay track from a lorry to the base. */
  RAIL: 9,
};

const SIGHT = 420;

const road = new Int16Array(GRID_W);

/** Half the width, and the depth, of the ground kept under a team's base. */
const KEEP_X = 36;
const KEEP_Y = 64;

/** Nearest cell of a material to work at, by walking distance as the crow digs, or -1. */
function findMaterial(w: World, cx: number, cy: number, want: number, radius: number, team: number, spare = false): number {
  const flag = w.teamFlag[team];
  const hx = flag < 0 ? -1000 : Fx.floor(w.ents.x[flag]);
  const hy = flag < 0 ? 0 : Fx.floor(w.ents.y[flag]);
  const roads = roadbed(w, team, road);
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
      // Not from under its own feet.
      if (want !== MAT.WOOD && x > hx - KEEP_X && x < hx + KEEP_X && y > hy && y < hy + KEEP_Y) continue;
      // A tree is cut at the foot, by someone standing beside it.
      if (want === MAT.WOOD && SOLID[at(w, x, y + 4)] === 0 && SOLID[at(w, x, y + 6)] === 0 && SOLID[at(w, x, y + 8)] === 0) continue;
      const d = dy + (x > cx ? x - cx : cx - x);
      if (d < bestD) {
        if (want === MAT.WOOD && buried(w, x, y)) continue;
        if (spare && (tooClose(w, team, x, y) || !worthCharge(w, x, y))) continue;
        if (hot(w, x, y)) continue;
        // Nor from under a lorry's road.
        if (roads && road[x] > 0 && y > road[x] - 3 && y < road[x] + 20) continue;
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
  const site = openSite(w, e.team[id]);
  const stones = site >= 0 && lacks(w, site, CHUNK_KIND.STONE) > 0;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.ITEM || (e.flags[i] & (EF.CARRIED | EF.THROWN)) !== 0) continue;
    if (e.item[i] === CHUNK_KIND.STONE && !stones) continue;
    let d = Fx.ilen(Fx.floor(e.x[i] - e.x[id]), Fx.floor(e.y[i] - e.y[id]));
    if (e.item[i] === CHUNK_KIND.GOLD) d >>= 1;
    if (d >= bestD || hot(w, Fx.floor(e.x[i]), Fx.floor(e.y[i]) + 6)) continue;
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
  for (let off = 32; off < 800; off += 4) {
    for (let s = -1; s <= 1; s += 2) {
      const x = bx + off * s;
      if (x < 20 || x > GRID_W - 20) continue;
      let y = Math.max(3, by - 140);
      while (y < by + 140 && (SOLID[at(w, x, y)] === 0 || at(w, x, y) === MAT.WOOD)) y++;
      if (y < by + 140 && plotTrouble(w, x, y - 1, kind) === 0) return (y - 1) * GRID_W + x;
    }
  }
  return -1;
}

/** Range of a pump, less a margin: to either side, and down. */
const PUMP_X = 70;
const PUMP_Y = 150;

/** A plot for a pump over the gold this worker would go for, if that lies under water; or -1. */
function pumpSite(w: World, id: number, team: number): number {
  const cell = goldToBlast(w, id, team);
  if (cell < 0) return -1;
  const gx = cell % GRID_W;
  const gy = cell >> 10;
  let wet = 0;
  for (let dy = -30; dy <= 5; dy += 5) {
    for (let dx = -20; dx <= 20; dx += 5) if (at(w, gx + dx, gy + dy) === MAT.WATER) wet++;
  }
  if (wet < 12) return -1;
  // One that is there already just needs time.
  for (let i = 0; i < w.entCount; i++) {
    if (w.ents.kind[i] === EK.PUMP && Math.abs(Fx.floor(w.ents.x[i]) - gx) <= PUMP_X + 20) return -1;
  }
  for (let off = 0; off <= PUMP_X; off += 5) {
    for (let s = -1; s <= 1; s += 2) {
      const x = gx + off * s;
      if (x < 20 || x > GRID_W - 20) continue;
      let y = Math.max(3, gy - PUMP_Y);
      while (y < gy && SOLID[at(w, x, y)] === 0) y++;
      if (y < gy && plotTrouble(w, x, y - 1, EK.PUMP) === 0) return (y - 1) * GRID_W + x;
    }
  }
  return -1;
}

/** Which material to dig for each kind of chunk. Metal comes out of ore and coal. */
const SOURCE = [MAT.COAL, MAT.ORE, MAT.GOLD, MAT.ORE, MAT.WOOD, MAT.LOAM, MAT.BRIM, MAT.ROCK];

/** What to go and dig, best first. */
function wanted(w: World, id: number, team: number, site: number): number[] {
  if (site >= 0) {
    for (const c of costOf(w.ents.aux2[site])) {
      if (lacks(w, site, c.kind) <= teamStock(w, team, c.kind)) continue;
      if (c.kind === CHUNK_KIND.METAL && teamStock(w, team, CHUNK_KIND.ORE) >= 2) return [MAT.COAL, MAT.ORE];
      return [SOURCE[c.kind], MAT.COAL];
    }
  }
  // Coal and wood come first: they are what charges are made of, and without
  // charges nobody gets at the gold.
  if (teamStock(w, team, CHUNK_KIND.BRIM) < 2 && countOf(w, team, EK.LAB) > 0) return [MAT.BRIM, MAT.COAL];
  const coal = teamStock(w, team, CHUNK_KIND.COAL);
  const wood = teamStock(w, team, CHUNK_KIND.WOOD);
  if ((rank(w, id) & 1) === 0) return coal < wood ? [MAT.COAL, MAT.WOOD] : wood < 6 ? [MAT.WOOD, MAT.COAL] : [MAT.ORE, MAT.COAL];
  if (teamStock(w, team, CHUNK_KIND.ORE) < 3) return [MAT.ORE, MAT.COAL];
  return coal < 6 ? [MAT.COAL, MAT.ORE] : [MAT.ORE, MAT.WOOD];
}

/** Place of a worker in its crew, so jobs are shared out whatever ids fell to it. */
function rank(w: World, id: number): number {
  const e = w.ents;
  let n = 0;
  for (let i = 0; i < id; i++) if (e.kind[i] === EK.CLONK && e.player[i] === e.player[id]) n++;
  return n;
}

/** Buys one of a kind if the purse allows and keeps enough for the next worker. */
function stockUp(w: World, team: number, kind: number, want: number, keep: number): void {
  if (teamStock(w, team, kind) < want && BUY[kind] > 0 && w.coins[team] >= BUY[kind] + keep) buy(w, team, kind, 1);
}

/** Saws a team has, in the store and in packs. */
function sawsOf(w: World, team: number): number {
  let n = inStore(w, team, GEAR.SAW);
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.CLONK && w.ents.team[i] === team && hasGear(w, i, GEAR.SAW)) n++;
  return n;
}

/** What a bot keeps of each kind before it sells the rest. */
const HOLD = [5, 3, 0, 2, 5, 1, 3, 2];

/** A bot's housekeeping: sell what piles up, spend it on hands. */
export function botTrade(w: World, p: number): void {
  const team = w.playerTeam[p];
  let crew = 0;
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.CLONK && w.ents.player[i] === p) crew++;
  for (let k = 0; k < SELL.length; k++) {
    // Down to one pair of hands, another pair is worth more than any stock.
    const spare = teamStock(w, team, k) - (crew < 2 && w.coins[team] < HIRE_COST ? 0 : HOLD[k]);
    if (SELL[k] > 0 && spare > 0) sell(w, team, k, spare);
  }
  if (inStore(w, team, GEAR.STICK) < 4) make(w, team, GEAR.STICK);
  if (w.meta[0] !== 0 && inStore(w, team, GEAR.PROP) < 1 && teamStock(w, team, CHUNK_KIND.WOOD) >= 3) make(w, team, GEAR.PROP);
  // No saw, no wood. The first comes before another pair of hands, a second after.
  const saws = sawsOf(w, team);
  if (w.mode !== MODE.MELEE && saws < (crew < 3 ? 1 : 2)) make(w, team, GEAR.SAW);
  if (crew < 4 && w.coins[team] >= HIRE_COST) hire(w, p);
  if (w.mode === MODE.MELEE) return;
  // Coins lying about dig no gold: get what the next step is waiting for.
  const keep = crew < 3 ? HIRE_COST : 0;
  const site = openSite(w, team);
  if (site >= 0) for (const c of costOf(w.ents.aux2[site])) stockUp(w, team, c.kind, lacks(w, site, c.kind), 0);
  if (countOf(w, team, EK.LAB) > 0 && inStore(w, team, GEAR.STICK) < 2) {
    stockUp(w, team, CHUNK_KIND.BRIM, 1, keep);
    stockUp(w, team, CHUNK_KIND.COAL, 1, keep);
  }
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
  if (dragged(w, id) >= 0) return set(JOB.HAUL, 0, 0, millOf(w, team, cx));
  if (e.carry[id] >= 0) {
    if (site >= 0 && lacks(w, site, e.item[e.carry[id]]) > 0) return set(JOB.SUPPLY, 0, 0, site);
    return set(JOB.HAUL, 0, 0, lorryOnTheWay(w, id));
  }

  if (bot) {
    const foe = nearestEnemy(w, id, w.mode === MODE.MELEE ? 2000 : 40);
    if (foe >= 0) return set(JOB.FIGHT, 0, 0, foe);
    // The bot's own figure does the marking out; its crew does the carrying.
    if (w.mode !== MODE.MELEE && site < 0 && w.playerEnt[e.player[id]] === id && w.tick > 450) {
      // The powder house first: no charges, no gold.
      for (const next of [EK.LAB, EK.FOUNDRY, EK.TURBINE, EK.SAWMILL]) {
        if (countOf(w, team, next) > 0) continue;
        // Keep to a plot once chosen, or it wanders between two for ever.
        if (e.aux2[id] === JOB.BUILD && e.ordT[id] === next && plotTrouble(w, e.ordX[id], e.ordY[id], next) === 0) return;
        const spot = buildSite(w, team, next);
        if (spot >= 0) return set(JOB.BUILD, spot % GRID_W, spot >> 10, next);
      }
      if (e.aux2[id] === JOB.BUILD && e.ordT[id] === EK.PUMP && plotTrouble(w, e.ordX[id], e.ordY[id], EK.PUMP) === 0) return;
      const wet = countOf(w, team, EK.TURBINE) > 0 && countOf(w, team, EK.PUMP) < 2 ? pumpSite(w, id, team) : -1;
      if (wet >= 0) return set(JOB.BUILD, wet % GRID_W, wet >> 10, EK.PUMP);
    }
  }
  if (site >= 0 && drawable(w, team, site) >= 0) {
    // One carrier per chunk: whoever else is already on the way counts.
    let others = 0;
    for (let i = 0; i < w.entCount; i++) if (i !== id && e.kind[i] === EK.CLONK && e.team[i] === team && e.aux2[i] === JOB.DRAW) others++;
    if (others < 2) return set(JOB.DRAW, 0, 0, site);
  }

  // Track for a lorry that stands out there, one worker at a time.
  if (hasGear(w, id, GEAR.RAIL) || inStore(w, team, GEAR.RAIL) > 0) {
    let busy = false;
    for (let i = 0; i < w.entCount; i++) if (i !== id && e.kind[i] === EK.CLONK && e.team[i] === team && e.aux2[i] === JOB.RAIL) busy = true;
    for (let i = 0; i < w.entCount && !busy; i++) {
      if (e.kind[i] !== EK.LORRY || e.team[i] !== team) continue;
      const gap = trackGap(w, i);
      if (gap >= 0) return set(JOB.RAIL, gap % GRID_W, gap >> 10, i);
    }
  }

  // On the way to a seam with a charge: loose chunks can wait.
  if (e.aux2[id] === JOB.BLAST && at(w, e.ordX[id], e.ordY[id]) === MAT.GOLD && canBlast(w, id, team)) return;

  const item = looseChunk(w, id, 110);
  if (item >= 0) return set(JOB.FETCH, 0, 0, item);
  const timber = handles(w, id);
  if (timber) {
    const mate = (i: number): boolean => {
      for (let k = 0; k < w.entCount; k++) if (k !== id && e.kind[k] === EK.CLONK && e.team[k] === team && e.aux2[k] === JOB.FETCH && e.ordT[k] === i) return true;
      return hot(w, Fx.floor(e.x[i]), Fx.floor(e.y[i]) + 6);
    };
    const trunk = looseTrunk(w, cx, cy, 260, mate);
    if (trunk >= 0) return set(JOB.FETCH, 0, 0, trunk);
  }

  // Only a rival bot blasts unasked. A person's crew waits to be sent: nobody
  // wants a hole in their settlement they did not order.
  if (bot && (rank(w, id) & 1) === 0 && canBlast(w, id, team) && w.mode !== MODE.MELEE) {
    const cell = goldToBlast(w, id, team);
    if (cell >= 0) return set(JOB.BLAST, cell % GRID_W, cell >> 10, MAT.GOLD);
  }

  // Stay with a seam until it is worked out.
  if (e.aux2[id] === JOB.MINE && at(w, e.ordX[id], e.ordY[id]) === e.ordT[id]) return;
  for (const m of [...wanted(w, id, team, site), MAT.ORE, MAT.COAL, MAT.WOOD, MAT.BRIM, MAT.LOAM]) {
    // Without a saw or a sawmill a tree is no use.
    if (m === MAT.WOOD && !timber) continue;
    const cell = findMaterial(w, cx, cy, m, SIGHT, team);
    if (cell < 0) continue;
    let y = cell >> 10;
    // To a tree's foot, not up its trunk: no ladders for lumber.
    if (m === MAT.WOOD) while (y < GRID_H - 8 && SOLID[at(w, cell % GRID_W, y + 1)] === 0) y++;
    return set(JOB.MINE, cell % GRID_W, m === MAT.WOOD ? y - 5 : y, m);
  }
  set(JOB.NONE, 0, 0, -1);
}

/** A lorry with a finished track, room for more, and a shorter walk than the base; or -1. */
function lorryOnTheWay(w: World, id: number): number {
  const e = w.ents;
  const flag = w.teamFlag[e.team[id]];
  if (flag < 0) return -1;
  const far = (i: number): number => Math.abs(Fx.floor(e.x[i] - e.x[id])) + Math.abs(Fx.floor(e.y[i] - e.y[id]));
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.LORRY || e.team[i] !== e.team[id] || lorryLoad(w, i) >= LORRY_CAPACITY) continue;
    if (far(i) + 40 < far(flag) && trackGap(w, i) === -2) return i;
  }
  return -1;
}

/**
 * Whoever hears the roof creak and has a prop puts it up; whoever has none
 * steps out from under it. Returns true while seeing to that.
 */
export function mindRoof(w: World, id: number, out: InputFrame): boolean {
  if (w.meta[0] === 0) return false;
  const e = w.ents;
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.HAZARD || e.aux[i] !== HAZARD.ROOF) continue;
    const hx = Fx.floor(e.x[i]);
    const hy = Fx.floor(e.y[i]);
    const dx = hx - cx;
    if (Math.abs(dx) > 30 || cy <= hy || cy - hy > 60 || !weakRoof(w, hx, hy)) continue;
    if (hasGear(w, id, GEAR.PROP) && propSpan(w, hx, hy + 3) !== null) {
      if (Math.abs(dx) > 6) out.dx = dx > 0 ? 64 : -64;
      else if ((e.flags[id] & EF.GROUNDED) !== 0 && propSpan(w, cx, cy) !== null) {
        out.sel = TOOL.PROP;
        if ((e.pbtn[id] & BTN.ACTION) === 0) out.buttons |= BTN.ACTION;
      }
      return true;
    }
    if (Math.abs(dx) < 15) {
      out.dx = dx > 0 ? -64 : 64;
      return true;
    }
  }
  return false;
}

/** Nearest burning charge within reach of its blast and a bit, or -1. */
export function charge(w: World, x: number, y: number): number {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.DYNAMITE) continue;
    if (Fx.ilen(Fx.floor(e.x[i]) - x, Fx.floor(e.y[i]) - y) < BLAST_HURT_RADIUS + 16) return i;
  }
  return -1;
}

/**
 * Anyone acting on their own runs from a lit fuse. Returns true while running.
 * Home is the direction: the one route that is sure to exist.
 */
export function takeCover(w: World, id: number, out: InputFrame): boolean {
  const e = w.ents;
  if (charge(w, Fx.floor(e.x[id]), Fx.floor(e.y[id])) < 0) return false;
  const flag = w.teamFlag[e.team[id]];
  if (flag < 0) return false;
  navigate(w, id, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]) + 6, false, out);
  return true;
}

/** Goes up to a seam and leaves a charge there. Returns false when it cannot be paid for. */
export function blastAt(w: World, id: number, x: number, y: number, out: InputFrame): boolean {
  const e = w.ents;
  if (!hasGear(w, id, GEAR.STICK)) {
    // Fetch one from the base first.
    const flag = w.teamFlag[e.team[id]];
    if (flag < 0 || inStore(w, e.team[id], GEAR.STICK) < 1) return false;
    if (atHome(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id]))) out.buttons |= BTN.TAKE;
    else navigate(w, id, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]) + 6, false, out);
    return true;
  }
  // Someone's charge is already burning there: keep clear and wait.
  if (charge(w, x, y) >= 0) return true;
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  const off = Fx.ilen(cx - x, cy - y);
  // Up against the seam is as good as at its heart: no shovel gets further.
  if (off <= 17 || (off <= 40 && againstGold(w, cx, cy))) {
    out.sel = TOOL.DYNAMITE;
    // Facing it, or the charge goes over the shoulder.
    if (Math.abs(x - cx) > 2) out.dx = x > cx ? 127 : -127;
    if ((e.pbtn[id] & BTN.ACTION) === 0) out.buttons |= BTN.ACTION;
    return true;
  }
  navigate(w, id, x, y, true, out);
  return true;
}

/** Whether a worker stands right at a seam worth a charge. */
function againstGold(w: World, cx: number, cy: number): boolean {
  // Touching it. Two steps short, and half the blast goes into plain earth.
  for (let dx = -5; dx <= 5; dx += 5) {
    for (let dy = -8; dy <= 8; dy += 4) if (at(w, cx + dx, cy + dy) === MAT.GOLD && worthCharge(w, cx + dx, cy + dy)) return true;
  }
  return false;
}

/** Whether this worker has a charge, or could go and get one. */
function canBlast(w: World, id: number, team: number): boolean {
  return hasGear(w, id, GEAR.STICK) || inStore(w, team, GEAR.STICK) > 0;
}

/** Nearest gold a charge would free without bringing the settlement down, or -1. */
function goldToBlast(w: World, id: number, team: number): number {
  return findMaterial(w, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), MAT.GOLD, SIGHT * 2, team, true);
}

/** Whether a trunk has ground on top of it: nobody digs up a road for a stump. */
function buried(w: World, x: number, y: number): boolean {
  let up = y;
  while (up > 0 && at(w, x, up) === MAT.WOOD) up--;
  return SOLID[at(w, x, up)] === 1 || SOLID[at(w, x, up - 2)] === 1;
}

/** Whether lava or acid stands close enough to run into the hole. */
function hot(w: World, x: number, y: number): boolean {
  for (let dy = -18; dy <= 12; dy += 6) {
    for (let dx = -18; dx <= 18; dx += 6) {
      const m = at(w, x + dx, y + dy);
      if (m === MAT.LAVA || m === MAT.ACID) return true;
    }
  }
  return false;
}

/** Whether enough gold sits together here to pay for a charge: two chunks or so. */
function worthCharge(w: World, x: number, y: number): boolean {
  let n = 0;
  for (let dy = -9; dy <= 9; dy += 3) {
    for (let dx = -9; dx <= 9; dx += 3) if (at(w, x + dx, y + dy) === MAT.GOLD) n++;
  }
  return n >= 7;
}

/** Whether a charge set here would shake one of the team's own buildings. */
function tooClose(w: World, team: number, x: number, y: number): boolean {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    const k = e.kind[i];
    if (e.team[i] !== team || (k !== EK.FLAG && k !== EK.ELEVATOR && SIZE[k] === undefined)) continue;
    if (Fx.ilen(Fx.floor(e.x[i]) - x, Fx.floor(e.y[i]) - y) < BLAST_RADIUS + 16) return true;
  }
  return false;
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

  // A prop goes along on every trip, where roofs can come down.
  if (
    w.meta[0] !== 0 && (w.tick & 15) === 0 && !hasGear(w, id, GEAR.SAW) && !hasGear(w, id, GEAR.PROP) && inStore(w, e.team[id], GEAR.PROP) > 0 &&
    hasGear(w, id, GEAR.NONE) && atHome(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id]))
  ) equip(w, id, GEAR.PROP);

  // A saw lying in the store goes along with whoever has none.
  if (
    (w.tick & 15) === 0 && inStore(w, e.team[id], GEAR.SAW) > 0 && !hasGear(w, id, GEAR.SAW) &&
    hasGear(w, id, GEAR.NONE) && atHome(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id]))
  ) equip(w, id, GEAR.SAW);

  if (takeCover(w, id, out) || mindRoof(w, id, out)) return out;
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  const job = e.aux2[id];
  const t = e.ordT[id];

  if (job === JOB.HAUL) {
    const flag = w.teamFlag[e.team[id]];
    if (t >= 0 && e.kind[t] === EK.SAWMILL && dragged(w, id) >= 0) navigate(w, id, Fx.floor(e.x[t]), Fx.floor(e.y[t]) + 3, false, out);
    else if (t >= 0 && e.kind[t] === EK.LORRY && e.carry[id] >= 0) {
      const lx = Fx.floor(e.x[t]);
      const ly = Fx.floor(e.y[t]);
      if (Math.abs(lx - cx) <= LORRY_W >> 1 && Math.abs(ly - cy) <= 10) {
        // Let go right over it: it takes what lands on it.
        if ((e.pbtn[id] & BTN.THROW) === 0) out.buttons |= BTN.THROW;
      } else navigate(w, id, lx, ly - 4, false, out);
    } else if (flag >= 0 && e.carry[id] >= 0) navigate(w, id, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]) + 6, false, out);
  } else if (job === JOB.FETCH) {
    if (t >= 0 && e.kind[t] === EK.TRUNK && sawsHere(w, id, t)) out.buttons |= BTN.CHOP;
    else if (t >= 0 && (e.kind[t] === EK.ITEM || e.kind[t] === EK.TRUNK)) navigate(w, id, Fx.floor(e.x[t]), Fx.floor(e.y[t]) - 2, true, out);
  } else if (job === JOB.MINE) {
    const x = e.ordX[id];
    const y = e.ordY[id];
    if (t === MAT.WOOD && Math.abs(x - cx) <= 9 && Math.abs(y - cy) <= 10) {
      // Up to the trunk, then the axe, level.
      out.ax = x === cx ? e.facing[id] * 64 : x > cx ? 64 : -64;
      out.buttons |= BTN.ACTION;
      if ((e.flags[id] & EF.GROUNDED) === 0) out.dy = 64;
    } else navigate(w, id, x, y, true, out);
  } else if (job === JOB.BLAST) {
    blastAt(w, id, e.ordX[id], e.ordY[id], out);
  } else if (job === JOB.RAIL) {
    const flag = w.teamFlag[e.team[id]];
    if (flag < 0) return out;
    const home = atHome(w, e.team[id], cx, cy);
    if (!hasGear(w, id, GEAR.RAIL)) {
      if (!home) navigate(w, id, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]) + 6, false, out);
      else if ((w.tick & 15) === 0) {
        if (!hasGear(w, id, GEAR.NONE)) stow(w, id, PACK - 1);
        equip(w, id, GEAR.RAIL);
      }
      return out;
    }
    // From the base's side, back towards the lorry: whoever walks up to it to
    // begin there only shoves it along.
    const hx = Fx.floor(e.x[flag]);
    const dir = hx > e.ordX[id] ? -1 : 1;
    const x = e.ordX[id] - dir * Math.min(46, Math.max(4, Math.abs(hx - e.ordX[id]) - 12));
    const y = e.ordY[id] - (CLONK_H >> 1);
    if (Math.abs(cx - x) > 3 || Math.abs(cy - y) > 8) navigate(w, id, x, y, false, out);
    else {
      // Aimed, not walked: a step to turn round would lead off the spot.
      out.ax = dir * 64;
      out.sel = TOOL.RAIL;
      if ((e.pbtn[id] & BTN.ACTION) === 0) out.buttons |= BTN.ACTION;
    }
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
        // Its own hammer: marked out on the spot, no tool to choose.
        if ((w.tick & 15) === 0) placeSite(w, id, t, e.ordY[id] * GRID_W + e.ordX[id]);
      } else out.dy = 64;
    } else navigate(w, id, x, y, false, out);
  }
  return out;
}
