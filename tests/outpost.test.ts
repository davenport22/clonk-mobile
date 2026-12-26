import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { FLAG_COINS, FLAG_NEAR, MODE } from '../src/data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, MAT } from '../src/data/materials';
import { CMD, ORDER, addWorker } from '../src/sim/crew';
import { wreck } from '../src/sim/explode';
import { setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { shoulder } from '../src/sim/load';
import { spawnChunk } from '../src/sim/clonk';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EF, EK, atHome, nearestHome, spawn, type World } from '../src/sim/world';

const run = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
/** Level ground, and a foundry that far from the base with the worker in it. */
function far(gap: number): { w: World; id: number; b: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, hazards: false }).world;
  const hx = Fx.floor(w.ents.x[w.teamFlag[0]]);
  const x = hx < 512 ? hx + gap : hx - gap;
  const floor = Fx.floor(w.ents.y[w.teamFlag[0]]) + 12;
  for (let y = 60; y < floor + 30; y++) for (let k = -60; k <= 60; k++) setCell(w, x + k, y, y >= floor ? MAT.GRANITE : MAT.SKY);
  // Nothing but the ground itself.
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.FIND) w.ents.kind[i] = EK.NONE;
  const b = spawn(w, EK.FOUNDRY);
  w.ents.team[b] = 0;
  w.ents.x[b] = Fx.of(x);
  w.ents.y[b] = Fx.of(floor - 9);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(x);
  w.ents.y[id] = Fx.of(floor - 6);
  w.coins[0] = 50;
  run(w, 3);
  return { w, id, b };
}
const raise = (w: World): void => run(w, 1, { cmd: CMD.FLAG, seq: (w.tick & 255) || 1 });

describe('a second base', () => {
  it('goes up for coins on a building far enough from home, once', () => {
    const { w, id, b } = far(200);
    const at = (): boolean => atHome(w, 0, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]));
    expect(at()).toBe(false);
    raise(w);
    expect(w.ents.flags[b] & EF.FLAGGED).not.toBe(0);
    expect(at()).toBe(true);
    expect(w.coins[0]).toBe(50 - FLAG_COINS);
    raise(w);
    expect(w.coins[0]).toBe(50 - FLAG_COINS);
    const c = deserialize(serialize(w));
    expect(nearestHome(c, 0, Fx.floor(c.ents.x[b]), Fx.floor(c.ents.y[b]))).toBe(b);
  });

  it('is refused close to home, without coins, and in the open', () => {
    const near = far(FLAG_NEAR - 20);
    raise(near.w);
    expect(near.w.ents.flags[near.b] & EF.FLAGGED).toBe(0);
    const poor = far(200);
    poor.w.coins[0] = FLAG_COINS - 1;
    raise(poor.w);
    expect(poor.w.ents.flags[poor.b] & EF.FLAGGED).toBe(0);
    const out = far(200);
    out.w.ents.x[out.id] += Fx.of(40);
    raise(out.w);
    expect(out.w.ents.flags[out.b] & EF.FLAGGED).toBe(0);
    expect(out.w.coins[0]).toBe(50);
  });

  it('takes gold, is entered, and puts whoever is inside out when it falls', () => {
    const { w, id, b } = far(200);
    raise(w);
    shoulder(w, id, spawnChunk(w, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), CHUNK_KIND.GOLD));
    run(w, 1, { buttons: BTN.THROW });
    expect(w.gold[0]).toBe(1);
    run(w, 4, { dy: -64 });
    expect(w.ents.flags[id] & EF.INSIDE).not.toBe(0);
    wreck(w, b);
    run(w, 2);
    expect(w.ents.flags[id] & EF.INSIDE).toBe(0);
    expect(atHome(w, 0, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]))).toBe(false);
  });

  it('is where the crew and a lorry bring things when it is nearer', () => {
    const { w, id, b } = far(200);
    raise(w);
    const mate = addWorker(w, 0, Fx.floor(w.ents.x[b]) + 45, Fx.floor(w.ents.y[id]));
    shoulder(w, mate, spawnChunk(w, Fx.floor(w.ents.x[mate]), Fx.floor(w.ents.y[mate]), CHUNK_KIND.COAL));
    w.ents.order[mate] = ORDER.HAUL;
    w.ents.ordT[mate] = -2;
    const l = spawn(w, EK.LORRY);
    w.ents.team[l] = 0;
    w.ents.x[l] = w.ents.x[b];
    w.ents.y[l] = w.ents.y[id];
    w.lorryStore[l * CHUNK_KIND_COUNT + CHUNK_KIND.ORE] = 2;
    const had = [w.stock[CHUNK_KIND.COAL], w.stock[CHUNK_KIND.ORE]];
    run(w, 200);
    expect([w.stock[CHUNK_KIND.COAL], w.stock[CHUNK_KIND.ORE]]).toEqual([had[0] + 1, had[1] + 2]);
  });
});
