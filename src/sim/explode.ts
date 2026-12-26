import { unload } from './load';
import { SKILL, knows } from './skill';
import * as Fx from '../fx/fx';
import {
  BLAST_HURT_RADIUS,
  BLAST_RADIUS,
  FLAG_RADIUS,
  RESPAWN_TICKS,
  GRID_H,
  GRID_W,
} from '../data/config';
import { BLAST_PROOF, CELLS_PER_ITEM, CHUNK_KIND, CHUNK_KIND_COUNT, FLAMMABLE, LIQUID, MAT, YIELD } from '../data/materials';
import { at, ignite, markCell, roll, setCell } from './grid';
import { SPECIES } from './animal';
import { wound } from './gnawer';
import { SIZE, costOf } from './settle';
import { EF, EK, EV, despawn, pushEvent, type World } from './world';

/**
 * Terrain-reshaping explosion.
 *
 * This is the mechanic PRD 5.3 calls the interference edge: collapsing someone
 * else's tunnel, flooding their shaft, or blowing their foundry off the hill.
 * Everything about it is integer and order-independent-by-construction, because
 * it runs inside a tick like anything else.
 */
export function explode(w: World, cx: number, cy: number, team: number, r = BLAST_RADIUS): void {
  const reach = r + BLAST_HURT_RADIUS - BLAST_RADIUS;
  const rSq = r * r;

  // Flags are indestructible, and so is the ground they stand on. Without this
  // a charge under a flag leaves it hanging in mid air over a crater, and a
  // team can be locked out of its own deposit point.
  const flagX: number[] = [];
  const flagY: number[] = [];
  for (let t = 0; t < w.teamCount; t++) {
    const f = w.teamFlag[t];
    if (f < 0 || w.ents.kind[f] !== EK.FLAG) continue;
    flagX.push(Fx.floor(w.ents.x[f]));
    flagY.push(Fx.floor(w.ents.y[f]) + 12);
  }
  const nearFlag = (x: number, y: number): boolean => {
    for (let i = 0; i < flagX.length; i++) {
      const dx = x - flagX[i];
      const dy = y - flagY[i];
      if (dx * dx + dy * dy < FLAG_RADIUS * FLAG_RADIUS) return true;
    }
    return false;
  };

  // 1. Remove material. Bedrock survives, so the world keeps its floor.
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 1 || y >= GRID_H - 1) continue;
    for (let dx = -r; dx <= r; dx++) {
      const d = dx * dx + dy * dy;
      if (d > rSq) continue;
      const x = cx + dx;
      if (x < 1 || x >= GRID_W - 1) continue;
      const m = at(w, x, y);
      if (m === MAT.SKY || LIQUID[m] === 1 || BLAST_PROOF[m] === 1) continue;
      // A tree is not blown away, it catches fire and burns down.
      if (m === MAT.WOOD || m === MAT.LEAVES) {
        if (roll(w, x, y, 37) < 110) ignite(w, x, y);
        continue;
      }
      // The rim is chewed rather than cut, which reads as an explosion instead
      // of a stamped circle.
      if (d > rSq - r * 3 && ((x * 7 + y * 13 + w.tick) & 3) === 0) continue;
      if (nearFlag(x, y)) continue;
      const yk = YIELD[m];
      if (yk !== 255) w.digRemainder[yk]++;
      setCell(w, x, y, MAT.SKY);
    }
  }

  // Fire: the blast sets alight whatever will burn just past its edge, oil
  // pools included, and leaves a few embers in the crater.
  const outer = (r + 4) * (r + 4);
  for (let dy = -r - 4; dy <= r + 4; dy++) {
    for (let dx = -r - 4; dx <= r + 4; dx++) {
      const d = dx * dx + dy * dy;
      if (d > outer) continue;
      const x = cx + dx;
      const y = cy + dy;
      const m = at(w, x, y);
      if (FLAMMABLE[m] > 0 && d > (r - 4) * (r - 4)) {
        if (roll(w, x, y, 29) < 90 + FLAMMABLE[m]) ignite(w, x, y);
      } else if (m === MAT.SKY && d < rSq && roll(w, x, y, 31) < 5) {
        ignite(w, x, y);
      }
    }
  }

  // Blasted-out veins still pay, at the usual rate.
  for (let k = 0; k < CHUNK_KIND_COUNT; k++) {
    const per = CELLS_PER_ITEM[k];
    if (per <= 0 || k === CHUNK_KIND.WOOD) continue;
    while (w.digRemainder[k] >= per) {
      w.digRemainder[k] -= per;
      const id = spawnBlastChunk(w, cx, cy, k);
      if (id < 0) break;
    }
  }

  // 2. Throw and hurt everything nearby.
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    const kind = e.kind[i];
    if (kind === EK.NONE || kind === EK.FLAG) continue;
    const ex = Fx.floor(e.x[i]);
    const ey = Fx.floor(e.y[i]);
    const dist = Fx.ilen(ex - cx, ey - cy);
    if (dist > reach || kind === EK.HAZARD || kind === EK.SAPLING) continue;

    if (kind === EK.ANIMAL) {
      if (dist <= r + 6) {
        if (e.aux[i] === SPECIES.GNAWER) wound(w, i, 100);
        else despawn(w, i);
      }
      continue;
    }

    if (kind === EK.ELEVATOR || kind === EK.SITE || SIZE[kind] !== undefined) {
      if (dist <= r) wreck(w, i);
      else if (dist <= r + 14 && roll(w, ex, ey, 43) < 150) kindle(w, i);
      continue;
    }

    if ((kind === EK.BOAT || kind === EK.BALLOON || kind === EK.CATAPULT) && dist <= r + 4) {
      pushEvent(w, EV.WRECK, ex, ey, kind, team);
      despawn(w, i);
      continue;
    }

    if (kind === EK.TRUNK && dist <= r + 10 && e.breath[i] === 0 && roll(w, ex, ey, 47) < 170) e.breath[i] = 1;

    // A flint in the ground goes off a moment later, and may set off the next.
    if (kind === EK.FIND) {
      if (e.item[i] === FLINT_FIND && dist <= r + 4 && (e.timer[i] === 0 || e.timer[i] > 6)) e.timer[i] = 6;
      continue;
    }

    // Push away from the blast, hardest at the centre.
    const power = reach - dist;
    const dx = ex - cx;
    const dy = ey - cy;
    const len = dist < 1 ? 1 : dist;
    e.vx[i] += Fx.idiv(dx * power * 6553, len * 100);
    e.vy[i] += Fx.idiv((dy - 4) * power * 6553, len * 100);

    if (kind === EK.CLONK) {
      const dmg = Fx.idiv(power * 100, reach);
      hurt(w, i, dmg, team);
    } else if (kind === EK.DYNAMITE) {
      // Chain reaction: a short fuse, not an immediate detonation, so a line of
      // charges goes off as a rippling sequence.
      if (e.aux[i] > 8) e.aux[i] = 8;
    }
  }

  pushEvent(w, EV.EXPLODE, cx, cy, r, team);
}

function spawnBlastChunk(w: World, x: number, y: number, kind: number): number {
  // Local import would be circular; chunk spawning is simple enough to inline.
  const e = w.ents;
  for (let i = 0; i < e.kind.length; i++) {
    if (e.kind[i] !== EK.NONE) continue;
    e.kind[i] = EK.ITEM;
    e.item[i] = kind;
    e.x[i] = Fx.of(x + (w.rng.int(9) - 4));
    e.y[i] = Fx.of(y - 2);
    e.vx[i] = (w.rng.int(4097) - 2048) * 3;
    e.vy[i] = -Fx.of(2) - w.rng.int(65536);
    e.carry[i] = -1;
    e.timer[i] = 0;
    e.flags[i] = 0;
    e.facing[i] = 1;
    e.team[i] = 0;
    e.player[i] = -1;
    e.aux[i] = 0;
    e.hp[i] = 0;
    e.breath[i] = 0;
    if (i >= w.entCount) w.entCount = i + 1;
    return i;
  }
  return -1;
}

/** FIND.FLINT of finds.ts, which imports this file. */
const FLINT_FIND = 0;

/** Buildings of wood, which catch fire. */
export const BURNS: Record<number, boolean> = { [EK.FOUNDRY]: true, [EK.LAB]: true, [EK.SAWMILL]: true, [EK.TURBINE]: true, [EK.PUMP]: true };

/** Sets a building on fire (burn.ts), unless it burns already. */
export function kindle(w: World, id: number): void {
  const e = w.ents;
  if (!BURNS[e.kind[id]] || e.breath[id] > 0) return;
  e.breath[id] = 1;
  pushEvent(w, EV.BURN, Fx.floor(e.x[id]), Fx.floor(e.y[id]), e.kind[id], e.team[id]);
}

/** Destroys a structure, clearing the cells it stamped into the terrain. */
export function wreck(w: World, id: number): void {
  const e = w.ents;
  const kind = e.kind[id];
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  if (SIZE[kind] !== undefined) {
    const hw = SIZE[kind][0] >> 1;
    const hh = SIZE[kind][1] >> 1;
    for (let y = cy - hh - 1; y <= cy + hh + 1; y++) {
      for (let x = cx - hw - 1; x <= cx + hw + 1; x++) {
        if (at(w, x, y) === MAT.STRUCT) setCell(w, x, y, MAT.SKY);
      }
    }
  }
  pushEvent(w, EV.WRECK, cx, cy, kind, e.team[id]);
  // Half of what went into it comes out again, and whatever lay inside.
  const spill: number[] = [];
  if (SIZE[kind] !== undefined) for (const c of costOf(kind)) for (let k = 0; k < c.n >> 1; k++) spill.push(c.kind);
  for (let k = 0; k < CHUNK_KIND_COUNT; k++) for (let n = Math.min(4, w.lorryStore[id * CHUNK_KIND_COUNT + k]); n > 0; n--) spill.push(k);
  despawn(w, id);
  for (const k of spill) spawnBlastChunk(w, cx, cy, k);
  markCell(w, cx, cy);
}

/** Applies damage to a clonk, killing it if the health runs out. */
export function hurt(w: World, id: number, amount: number, byTeam: number): void {
  const e = w.ents;
  // Movement prediction looks ahead, and must not hurt anybody by that.
  if (w.silent || e.kind[id] !== EK.CLONK || amount <= 0 || (e.flags[id] & EF.INSIDE) !== 0) return;
  if (knows(w, id, SKILL.TOUGH)) amount = (amount + 1) >> 1;
  e.hp[id] -= amount;
  pushEvent(w, EV.HURT, Fx.floor(e.x[id]), Fx.floor(e.y[id]), amount, e.team[id]);
  if (e.hp[id] > 0) return;

  // Death: whatever it was carrying is dropped where it fell, which is half the
  // reason blowing up a hauler is worth doing.
  for (let item = e.carry[id]; item >= 0; item = e.carry[id]) {
    unload(w, id, item);
    e.vy[item] = -Fx.of(1);
  }
  // Credit the kill, unless the world did it (drowning, a long fall) or the
  // clonk managed it to itself.
  if (byTeam < w.teamCount && byTeam !== e.team[id]) w.kills[byTeam] += 1;
  const p = e.player[id];
  pushEvent(w, EV.DIE, Fx.floor(e.x[id]), Fx.floor(e.y[id]), e.team[id], byTeam);
  despawn(w, id);
  // Losing a worker nobody was steering costs only the worker. Losing the
  // steered one hands control to the next survivor of the crew; only a
  // player whose whole crew is gone waits for a respawn.
  if (p >= 0 && w.playerEnt[p] === id) {
    let next = -1;
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] === EK.CLONK && e.player[i] === p) {
        next = i;
        break;
      }
    }
    if (next >= 0) {
      w.playerEnt[p] = next;
      e.order[next] = 0;
    } else {
      w.playerEnt[p] = -1;
      w.playerAlive[p] = 0;
      w.respawn[p] = RESPAWN_TICKS;
    }
  }
}
