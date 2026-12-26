import * as Fx from '../fx/fx';
import { GRID_H, GRID_W } from '../data/config';
import { DIGGABLE, DIG_COST, MAT, SOLID } from '../data/materials';
import { HH, HW, crumb } from './clonk';
import { at } from './grid';
import { roadbed } from './lorry';
import { BTN, type InputFrame } from './input';
import { hash2 } from './rng';
import { nearestHome, homeFloor, EF, type World } from './world';

/**
 * Finding a way through a world that is mostly solid.
 *
 * A route is searched on a coarse map, eight cells to a node. Every node can be
 * entered: open space is cheap, earth costs what it takes to dig, and only
 * bedrock and buildings are closed. So a worker takes the tunnel that exists
 * when there is one, and digs its own when that is shorter.
 *
 * Only the next waypoint is kept between ticks, in the entity, where the
 * snapshot and the hash can see it. The search itself is scratch.
 */
const SH = 3;
const NW = GRID_W >> SH;
const NH = GRID_H >> SH;
const COUNT = NW * NH;
const CLOSED = 1 << 28;
const REPLAN = 12;

const enter = new Int32Array(COUNT);
/** Whether a node has anything to hold on to. */
const grip = new Uint8Array(COUNT);
/**
 * Rows of a node closed from side to side by something no shovel moves, a bit
 * for each sampled row from the top. A floor slab is only three cells thick:
 * one can stand on it or walk under it, but never pass through it.
 */
const slab = new Uint8Array(COUNT);
/**
 * What it costs to dig out the floor in the last row of a node. Whoever walks
 * through stands on it and digs nothing; only going down or coming up does.
 */
const floor = new Int32Array(COUNT);
const seen = new Int32Array(COUNT);
const dist = new Int32Array(COUNT);
const next = new Int32Array(COUNT);
let run = 0;
/** Ground a lorry of the planning team is to roll over, by column. */
const road = new Int16Array(GRID_W);
let roads = false;
/** Dearer than any way round. */
const BARRED = 100000;

const heapN: number[] = [];
const heapD: number[] = [];

function push(n: number, d: number): void {
  let i = heapN.length;
  heapN.push(n);
  heapD.push(d);
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heapD[p] <= d) break;
    heapN[i] = heapN[p];
    heapD[i] = heapD[p];
    i = p;
  }
  heapN[i] = n;
  heapD[i] = d;
}

function pop(): number {
  const top = heapN[0];
  const n = heapN.pop()!;
  const d = heapD.pop()!;
  const len = heapN.length;
  if (len > 0) {
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= len) break;
      if (c + 1 < len && heapD[c + 1] < heapD[c]) c++;
      if (heapD[c] >= d) break;
      heapN[i] = heapN[c];
      heapD[i] = heapD[c];
      i = c;
    }
    heapN[i] = n;
    heapD[i] = d;
  }
  return top;
}

/** Cost of entering a node, worked out the first time a search touches it. */
function survey(w: World, n: number, digWeight: number): void {
  const x0 = (n % NW) << SH;
  const y0 = (n >> 7) << SH;
  let work = 0;
  let solid = 0;
  let hard = 0;
  let danger = 0;
  let wet = 0;
  let rungs = 0;
  let rows = 0;
  let above = 0;
  let last = 0;
  let lastHard = 0;
  let track = 0;
  for (let y = y0 + 1; y < y0 + 8; y += 2) {
    let across = 0;
    if (y === y0 + 7) {
      above = solid;
      last = work;
      lastHard = hard;
    }
    for (let x = x0 + 1; x < x0 + 8; x += 2) {
      const m = w.mat[y * GRID_W + x];
      if (SOLID[m] === 1) {
        solid++;
        if (DIGGABLE[m] === 1) work += DIG_COST[m];
        else {
          hard++;
          across++;
        }
      } else if (m === MAT.LAVA || m === MAT.FIRE || m === MAT.ACID) danger++;
      else if (m === MAT.WATER || m === MAT.OIL) wet++;
      else if (m === MAT.LADDER) rungs = 1;
      else if (m === MAT.RAIL) track = 1;
    }
    if (across >= 2) rows |= 1 << ((y - y0) >> 1);
  }
  // Feet hang lower than the middle a route is planned for.
  for (let y = y0 + 9; y < y0 + 14; y += 2) {
    const m = at(w, x0 + 4, y);
    if (m === MAT.LAVA || m === MAT.ACID) danger++;
  }
  grip[n] = solid > 0 || rungs > 0 ? 1 : 0;
  floor[n] = 0;
  if (above === 0) {
    floor[n] = (work - last) * digWeight;
    work = last;
  }
  // Nobody digs through the lorry's road: there is always a way round, and a
  // hole in it stops the lorry for good.
  let barred = false;
  if (track === 1 || (roads && road[x0 + 4] >= y0 && road[x0 + 4] < y0 + 12)) {
    if (floor[n] > 0) floor[n] = BARRED;
    barred = work > 0;
  }
  // Digging out what a building stands on leaves the crew under its floor.
  if (work > 0) {
    for (let up = 1; up <= 4; up++) {
      if (at(w, x0 + 4, y0 + 7 - up * 6) === MAT.STRUCT) {
        work *= 5;
        break;
      }
    }
  }
  slab[n] = rows;
  // A slab across the middle leaves no room for a body above or below it.
  const shut = barred || (rows & 6) !== 0 || rows === 9 || hard >= 8;
  enter[n] = shut ? CLOSED : 8 + work * digWeight + danger * 160 + wet * 2 + (above === 0 ? lastHard : hard) * 20;
  dist[n] = CLOSED;
  next[n] = -1;
  seen[n] = run;
}

function look(w: World, n: number, digWeight: number): void {
  if (seen[n] !== run) survey(w, n, digWeight);
}

/** Whether a node or one beside it offers a wall to climb. */
function held(w: World, n: number, digWeight: number): boolean {
  if (grip[n] === 1) return true;
  const x = n % NW;
  if (x > 0) {
    look(w, n - 1, digWeight);
    if (grip[n - 1] === 1) return true;
  }
  if (x < NW - 1) {
    look(w, n + 1, digWeight);
    if (grip[n + 1] === 1) return true;
  }
  return false;
}

/** Whether there is ground in a node or within so many nodes below it. */
function footing(w: World, n: number, depth: number, digWeight: number): boolean {
  for (let k = 0; k <= depth; k++) {
    const b = n + k * NW;
    if (b >= COUNT) return true;
    look(w, b, digWeight);
    if (grip[b] === 1) return true;
  }
  return false;
}

/** Searches back from the target until it meets the start. Returns the node to go to next, or -1. */
function plan(w: World, from: number, to: number, digWeight: number): number {
  run++;
  heapN.length = 0;
  heapD.length = 0;
  look(w, to, digWeight);
  dist[to] = 0;
  push(to, 0);
  while (heapN.length > 0) {
    const d = heapD[0];
    const n = pop();
    if (d > dist[n]) continue;
    if (n === from) return next[n];
    const nx = n % NW;
    const ny = n >> 7;
    // Coming into n from each side; the cost belongs to entering n.
    const into = enter[n] >= CLOSED ? (n === to ? 60 : CLOSED) : enter[n];
    if (into >= CLOSED) continue;
    for (let k = 0; k < 4; k++) {
      const ax = nx + (k === 0 ? -1 : k === 1 ? 1 : 0);
      const ay = ny + (k === 2 ? -1 : k === 3 ? 1 : 0);
      if (ax < 0 || ay < 0 || ax >= NW || ay >= NH) continue;
      const a = ay * NW + ax;
      look(w, a, digWeight);
      let down = 0;
      if (k >= 2) {
        const top = k === 2 ? a : n;
        const low = k === 2 ? n : a;
        // From one to the other means through whatever slab lies between.
        if ((slab[top] & 14) !== 0 || (slab[low] & 3) !== 0) continue;
        down = floor[top];
      }
      let c = into + down;
      if (k === 3) {
        // From below: a climb, which needs a wall in reach, or a ladder, which
        // the worker puts up as it goes.
        c += 5;
        if (!held(w, n, digWeight) && !held(w, a, digWeight)) c += LADDER_COST;
      } else if (k < 2) {
        // Sideways without ground underfoot is a leap: short ones only. Off the
        // top of a wall onto its ledge is fine, though.
        if (!footing(w, a, 1, digWeight) && !footing(w, n, 1, digWeight)) {
          c += footing(w, a, 2, digWeight) ? 14 : footing(w, a, 3, digWeight) ? 60 : 3000;
        }
      } else if (!footing(w, n, 4, digWeight) && !held(w, n, digWeight)) {
        // A drop far enough to hurt, with nothing to catch hold of.
        c += 30;
      }
      if (d + c < dist[a]) {
        dist[a] = d + c;
        next[a] = n;
        push(a, d + c);
      }
    }
  }
  return -1;
}

const REACH = 10;
/** Ticks between progress checks, and how long to shake loose when there was none. */
const CHECK = 96;
const SHAKE = 45;
/** What climbing one node of open air is worth in walking, ladder and all. */
const LADDER_COST = 22;
/** Fall speed at which a worker reaches for the wall. */
const BRAKE = Fx.ratio(32, 10);

/** Whether there is ground right below the feet. */
function under(w: World, cx: number, cy: number): boolean {
  for (let y = cy + HH + 1; y <= cy + HH + 3; y++) {
    for (let x = cx - HW; x <= cx + HW; x++) if (SOLID[at(w, x, y)] === 1) return true;
  }
  return false;
}

/** After a plan that begins by going down: the side the route turns off to further below, or 0. */
function turnAhead(from: number, way: number): number {
  if (way !== from + NW) return 0;
  let n = way;
  for (let k = 0; k < 6 && n >= 0; k++) {
    const to = next[n];
    if (to === n + 1) return 1;
    if (to === n - 1) return -1;
    if (to !== n + NW) return 0;
    n = to;
  }
  return 0;
}

/**
 * Which way to shift to get clear of undiggable ground directly above (dir -1)
 * or below (dir 1), or 0 when the way is clear or can be dug.
 */
function sidestep(w: World, cx: number, cy: number, dir: number): number {
  const reach = dir < 0 ? 26 : 6;
  for (let k = 1; k <= reach; k++) {
    const y = cy + dir * (HH + k);
    let hard = false;
    let soft = false;
    for (let x = cx - HW; x <= cx + HW; x++) {
      const m = at(w, x, y);
      if (SOLID[m] !== 1) continue;
      if (DIGGABLE[m] === 1) soft = true;
      else hard = true;
    }
    if (hard) {
      for (let s = 1; s <= 40; s++) {
        for (let d = -1; d <= 1; d += 2) {
          let free = true;
          for (let x = cx + d * s - HW; x <= cx + d * s + HW; x++) {
            const m = at(w, x, y);
            if (SOLID[m] === 1 && DIGGABLE[m] === 0) free = false;
          }
          if (free) return d;
        }
      }
      return 0;
    }
    if (soft) return 0;
  }
  return 0;
}

/** Whether the shovel, held in this direction, would meet something diggable. Mirrors dig() in clonk.ts. */
function bites(w: World, cx: number, cy: number, dx: number, dy: number): boolean {
  const ox = cx + dx * HW;
  const oy = cy + dy * HH;
  for (let r = 1; r <= REACH; r++) {
    const m = at(w, ox + dx * r, oy + dy * r);
    if (m !== MAT.WOOD && DIGGABLE[m] === 1) return true;
  }
  return crumb(w, cx, cy, dx, dy) >= 0;
}

/** Whether a stroke that way would hit the ground a lorry rolls over. */
function spoils(cx: number, cy: number, dx: number, dy: number): boolean {
  if (!roads) return false;
  for (let r = 0; r <= REACH + 3; r += 2) {
    const y = cy + dy * (HH + r);
    for (let s = -4; s <= 4; s += 4) {
      const x = cx + dx * (HW + r) + s;
      if (x >= 0 && x < GRID_W && road[x] > 0 && y >= road[x] - 2 && y < road[x] + 7) return true;
    }
  }
  return false;
}

function swingAt(w: World, cx: number, cy: number, dx: number, dy: number, out: InputFrame): boolean {
  if (spoils(cx, cy, dx, dy)) return false;
  // Nor for a crumb lying on the line: the shovel would take the line with it.
  const bit = roads ? crumb(w, cx, cy, dx, dy) : -1;
  if (bit >= 0 && road[bit % GRID_W] > 0 && (bit >> 10) >= road[bit % GRID_W] - 7 && (bit >> 10) < road[bit % GRID_W] + 7) return false;
  if (!bites(w, cx, cy, dx, dy)) return false;
  out.ax = dx * 64;
  out.ay = dy * 64;
  out.buttons |= BTN.ACTION;
  return true;
}

function sideSolid(w: World, x: number, y0: number, y1: number): boolean {
  for (let y = y0; y <= y1; y++) if (SOLID[at(w, x, y)] === 1) return true;
  return false;
}

function roofed(w: World, cx: number, cy: number): boolean {
  for (let k = 1; k <= 3; k++) {
    for (let x = cx - HW; x <= cx + HW; x++) if (SOLID[at(w, x, cy - HH - k)] === 1) return true;
  }
  return false;
}

/** Which way to lean to reach a wall to climb: the nearer side within a node and a half, or 0. */
function wallSide(w: World, cx: number, cy: number): number {
  for (let r = 1; r <= 6; r++) {
    if (sideSolid(w, cx - HW - r, cy - HH, cy + HH - 1)) return -1;
    if (sideSolid(w, cx + HW + r, cy - HH, cy + HH - 1)) return 1;
  }
  return 0;
}

/**
 * Steers a worker one tick towards a point, by the cheapest route there is.
 * With eager set it digs as readily as it walks; without, digging is the last
 * resort when no open way exists.
 */
export function navigate(w: World, id: number, tx: number, ty: number, eager: boolean, out: InputFrame): void {
  const e = w.ents;
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  tx = Fx.clamp(tx, 1, GRID_W - 2);
  ty = Fx.clamp(ty, 1, GRID_H - 2);
  const here = (Fx.clamp(cy, 0, GRID_H - 1) >> SH) * NW + (Fx.clamp(cx, 0, GRID_W - 1) >> SH);
  const goal = (ty >> SH) * NW + (tx >> SH);
  roads = roadbed(w, e.team[id], road);

  let dx = tx - cx;
  let dy = ty - cy;
  // Within arm's length of what it came to dig: just dig it.
  if (eager && e.stall[id] === 0 && Math.abs(dx) <= 16 && Math.abs(dy) <= 18) {
    const ax = dx > 3 ? 1 : dx < -3 ? -1 : 0;
    const ay = dy > 5 ? 1 : dy < -5 ? -1 : 0;
    // Not down from a ladder's end with only air below: the shovel meets nothing there, and it would hang for ever.
    if ((ax !== 0 || ay !== 0) && (ay < 1 || under(w, cx, cy)) && swingAt(w, cx, cy, ax, ay, out)) return;
  }
  if (here !== goal) {
    let way = (e.nav[id] & 0xffff) - 1;
    let lean = (e.nav[id] >> 16) - 1;
    // A waypoint is only good from the node it was given for. Leaning over to a
    // wall can cross into the next one, and the old waypoint would pull straight
    // back: a worker shivering on the spot beside a lit fuse.
    const off = Math.abs((way % NW) - (here % NW)) + Math.abs((way >> 7) - (here >> 7));
    if (way < 0 || off !== 1 || (w.tick + id) % REPLAN === 0) {
      way = plan(w, here, goal, eager ? 1 : 4);
      lean = way < 0 ? 0 : turnAhead(here, way);
      e.nav[id] = way < 0 ? 0 : ((lean + 1) << 16) | (way + 1);
    }
    if (way >= 0) {
      const col = (way % NW) - (here % NW);
      const row = (way >> 7) - (here >> 7);
      dy = row * 8;
      if (col !== 0) dx = col * 8;
      else if (row < 0) {
        dx = wallSide(w, cx, cy) * 8;
        if (dx === 0) {
          // The middle of the node is where its ladder is, or will be.
          dx = ((way % NW) << SH) + 4 - cx;
          if (dx <= 1 && dx >= -1 && !roofed(w, cx, cy)) out.buttons |= BTN.LADDER;
        }
      }
      else {
        // Down from about the middle will do. Insisting on the very centre
        // pulls a worker back under the ledge it has just stepped clear of.
        dx = ((way % NW) << SH) + 4 - cx;
        if (dx <= 3 && dx >= -3) dx = 0;
        // In mid-air, steer for where the route turns off below: dropping
        // straight down first ends up back in the ditch it leapt out of.
        if (
          lean !== 0 && (e.flags[id] & (EF.GROUNDED | EF.CLIMBING)) === 0 &&
          !sideSolid(w, cx + lean * (HW + 1), cy - HH, cy + HH) && !sideSolid(w, cx + lean * (HW + 3), cy - HH, cy + HH)
        ) dx = lean * 8;
      }
    }
  } else {
    e.nav[id] = 0;
  }

  let sx = dx > 1 ? 1 : dx < -1 ? -1 : 0;
  let up = dy < -3;
  const down = dy > 3;

  // No headway since the last look: shake loose for a second and a half, up
  // and to a side drawn by lot, digging. Crude, and it gets a worker out of
  // corners no route describes.
  if ((w.tick + id) % CHECK === 0) {
    const ox = e.mark[id] >> 12;
    const oy = e.mark[id] & 4095;
    if (Math.abs(ox - cx) + Math.abs(oy - cy) < 14 && Math.abs(tx - cx) + Math.abs(ty - cy) > 8) e.stall[id] = SHAKE;
    e.mark[id] = (cx << 12) | cy;
  }
  if (e.stall[id] > 0) {
    e.stall[id]--;
    const lot = hash2(id, e.mark[id], Fx.idiv(w.tick + id, CHECK));
    sx = (lot & 1) === 0 ? 1 : -1;
    up = (lot & 6) !== 0;
    e.nav[id] = 0;
  } else if (up || down) {
    // Straight up or down past the lip of something that cannot be dug.
    const side = sidestep(w, cx, cy, up ? -1 : 1);
    if (side !== 0) sx = side;
  }
  if (e.stall[id] > 0) {
    // Wedged, perhaps on a lip a cell high: dig at whatever is in reach.
    out.dx = sx * 64;
    out.dy = up ? -64 : 64;
    if ((w.tick & 31) === 0) out.buttons |= BTN.JUMP;
    // On open ground nothing holds it, it only turned round: no digging up the
    // floor it stands on.
    if (
      (e.flags[id] & EF.GROUNDED) !== 0 && !roofed(w, cx, cy) &&
      !sideSolid(w, cx - HW - 2, cy - HH, cy + HH - 1) && !sideSolid(w, cx + HW + 2, cy - HH, cy + HH - 1)
    ) return;
    if (
      swingAt(w, cx, cy, sx, up ? -1 : 0, out) || swingAt(w, cx, cy, sx, 0, out) ||
      swingAt(w, cx, cy, sx, 1, out) || swingAt(w, cx, cy, -sx, 1, out)
    ) return;
    swingAt(w, cx, cy, 0, up ? -1 : 1, out);
    return;
  }

  // Falling fast enough to be hurt: grab the wall if there is one.
  if (e.vy[id] > BRAKE && (e.flags[id] & EF.IN_WATER) === 0) {
    const side = wallSide(w, cx, cy);
    if (side !== 0) {
      out.dx = side * 64;
      out.dy = -64;
      return;
    }
  }

  if (sx !== 0) out.dx = sx * 64;
  if (up) out.dy = -64;

  if (up && (out.buttons & BTN.LADDER) !== 0) return;
  if (up) {
    // Climbing does it in most places. The odd jump is for a ledge out of
    // reach, seldom enough that a crew at work does not look like popcorn.
    // Never at a wall: that is climbed, and a leap only overshoots.
    if ((e.flags[id] & EF.GROUNDED) !== 0 && (w.tick & 31) === 0 && wallSide(w, cx, cy) === 0) out.buttons |= BTN.JUMP;
    if (roofed(w, cx, cy)) {
      const side = sx !== 0 ? sx : e.facing[id];
      if (
        swingAt(w, cx, cy, 0, -1, out) ||
        swingAt(w, cx, cy, side, -1, out) ||
        swingAt(w, cx, cy, -side, -1, out)
      ) {
        return;
      }
    }
  }
  if (sx !== 0) {
    const edge = cx + sx * (HW + 1);
    // Up to two cells is a step, not a wall.
    const wall = sideSolid(w, edge, cy - HH, cy + HH - 2) || sideSolid(w, edge + sx, cy - HH, cy + HH - 2);
    if (wall && !up) {
      if (swingAt(w, cx, cy, sx, 0, out) || swingAt(w, cx, cy, sx, -1, out) || swingAt(w, cx, cy, sx, 1, out)) return;
      // Bedrock, gold or a building in the way: over the top, or under it when
      // it only catches the head.
      const low = sideSolid(w, edge, cy, cy + HH - 2) || sideSolid(w, edge + sx, cy, cy + HH - 2);
      out.dy = low ? -64 : 64;
    } else if (!up && (e.flags[id] & EF.GROUNDED) === 0 && sideSolid(w, edge, cy + HH - 1, cy + HH)) {
      // Hanging just below a lip: with ground underfoot that is a step, from
      // a ladder it takes a pull.
      out.dy = -64;
    }
  }
  if (down) {
    out.dy = 64;
    // Only what it has come down to: still dropping, it would hack at a floor
    // it merely means to land on.
    if ((sx === 0 || here === goal) && under(w, cx, cy)) {
      const side = e.facing[id];
      if (!swingAt(w, cx, cy, 0, 1, out) && !swingAt(w, cx, cy, side, 1, out)) swingAt(w, cx, cy, -side, 1, out);
    }
  }
}

/** Walks to the nearest base of one's own. */
export function goHome(w: World, id: number, out: InputFrame): void {
  const e = w.ents;
  const hut = nearestHome(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id]));
  if (hut >= 0) navigate(w, id, Fx.floor(e.x[hut]), homeFloor(w, hut), false, out);
}
