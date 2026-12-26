import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, MAT } from '../src/data/materials';
import { CMD } from '../src/sim/crew';
import { setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { PLANS, PLAN_COINS, buyPlan, knowsPlan, noteBuilt, noteGoods } from '../src/sim/plans';
import { SCENARIOS } from '../src/sim/scenario';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EK, spawn, type World } from '../src/sim/world';

const begin = (mode: number = MODE.SETTLE, scenario = 0): World => startRound({ seed: 5, playerCount: 1, teamCount: 1, mode, scenario, hazards: false }).world;
const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};

describe('building plans', () => {
  it('start with the simple things and open by deeds', () => {
    const w = begin();
    expect(knowsPlan(w, 0, EK.FOUNDRY)).toBe(true);
    expect(knowsPlan(w, 0, EK.SAWMILL)).toBe(true);
    expect(knowsPlan(w, 0, EK.ELEVATOR)).toBe(false);
    noteGoods(w, 0, CHUNK_KIND.ORE, 2);
    expect(knowsPlan(w, 0, EK.ELEVATOR)).toBe(false);
    noteGoods(w, 0, CHUNK_KIND.ORE, 1);
    expect(knowsPlan(w, 0, EK.ELEVATOR)).toBe(true);
    noteBuilt(w, 0, EK.FOUNDRY);
    expect(knowsPlan(w, 0, EK.TURBINE)).toBe(true);
  });

  it('can be bought instead, once, for coins', () => {
    const w = begin();
    w.coins[0] = PLAN_COINS + 5;
    expect(buyPlan(w, 0, EK.BALLOON)).toBe(true);
    expect(w.coins[0]).toBe(5);
    expect(knowsPlan(w, 0, EK.BALLOON)).toBe(true);
    expect(buyPlan(w, 0, EK.BALLOON)).toBe(false);
    expect(buyPlan(w, 0, EK.PUMP)).toBe(false);
  });

  it('are needed to build in a settlement, not in a round for gold', () => {
    for (const [mode, n] of [[MODE.SETTLE, 0], [MODE.GOLD, 1]] as const) {
      const w = begin(mode);
      for (let k = 0; k < CHUNK_KIND_COUNT; k++) w.stock[k] = 20;
      for (let y = 200; y < 340; y++) for (let x = 300; x < 700; x++) setCell(w, x, y, y >= 300 ? MAT.GRANITE : MAT.SKY);
      w.ents.x[w.playerEnt[0]] = Fx.of(500);
      w.ents.y[w.playerEnt[0]] = Fx.of(293);
      tick(w, 5);
      tick(w, 2, { cmd: CMD.MARK, seq: 1, cx: EK.LORRY });
      expect(Array.from(w.ents.kind).filter((k) => k === EK.LORRY).length).toBe(n);
    }
  });

  it('are open where a scenario asks for the building', () => {
    SCENARIOS.forEach((s, i) => {
      const w = begin(MODE.SETTLE, i);
      for (const k of s.plans ?? []) expect(knowsPlan(w, 0, k)).toBe(true);
    });
  });

  it('are kept in a save', () => {
    const w = begin();
    noteGoods(w, 0, CHUNK_KIND.ORE, 2);
    const back = deserialize(serialize(w));
    expect(Array.from(back.plans)).toEqual(Array.from(w.plans));
    expect(stateHash(back)).toBe(stateHash(w));
    expect(PLANS.length).toBeLessThanOrEqual(16);
  });
});

/** A wide open sky over rock, with a balloon beside the worker. */
function field(): { w: World; id: number; b: number } {
  const w = begin();
  for (let y = 60; y < 340; y++) for (let x = 200; x < 800; x++) setCell(w, x, y, y >= 300 ? MAT.GRANITE : MAT.SKY);
  const id = w.playerEnt[0];
  const b = spawn(w, EK.BALLOON);
  w.ents.x[id] = Fx.of(500);
  w.ents.y[id] = Fx.of(293);
  w.ents.x[b] = Fx.of(502);
  w.ents.y[b] = Fx.of(298);
  tick(w, 10);
  return { w, id, b };
}

describe('the balloon', () => {
  it('rises with up, comes down again, and is left on foot', () => {
    const { w, id, b } = field();
    const floor = w.ents.y[id];
    tick(w, 120, { dy: -64 });
    expect(Fx.floor(floor - w.ents.y[id])).toBeGreaterThan(80);
    expect(w.ents.aux[b]).toBe(id + 1);
    expect(Math.abs(Fx.floor(w.ents.x[b] - w.ents.x[id]))).toBeLessThan(3);
    const hp = w.ents.hp[id];
    tick(w, 200, { dy: 64 });
    expect(Fx.floor(Math.abs(floor - w.ents.y[id]))).toBeLessThan(3);
    expect(w.ents.hp[id]).toBe(hp);
    const x = w.ents.x[b];
    tick(w, 40, { dx: 64 });
    expect(w.ents.x[id]).toBeGreaterThan(x + Fx.of(15));
    expect(w.ents.x[b]).toBe(x);
  });

  it('settles slowly when nobody steers, and drifts with the wind', () => {
    const { w, id } = field();
    tick(w, 120, { dy: -64 });
    const y = w.ents.y[id];
    const x = w.ents.x[id];
    tick(w, 100);
    const sunk = Fx.floor(w.ents.y[id] - y);
    expect(sunk).toBeGreaterThan(-6);
    expect(sunk).toBeLessThan(25);
    expect(w.ents.x[id]).not.toBe(x);
  });

  it('can be jumped out of, and comes down by itself', () => {
    const { w, id, b } = field();
    tick(w, 60, { dy: -64 });
    tick(w, 1, { buttons: BTN.JUMP });
    tick(w, 200);
    expect(w.ents.aux[b]).toBe(0);
    expect(Fx.floor(w.ents.y[b])).toBeGreaterThan(290);
    expect(Fx.floor(w.ents.y[id])).toBeGreaterThan(285);
  });

  it('stops under a ceiling', () => {
    const { w, id } = field();
    for (let x = 200; x < 800; x++) for (let y = 200; y < 210; y++) setCell(w, x, y, MAT.GRANITE);
    tick(w, 300, { dy: -64 });
    expect(Fx.floor(w.ents.y[id])).toBeGreaterThan(245);
  });
});
