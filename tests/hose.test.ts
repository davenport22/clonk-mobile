import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { GRID_W } from '../src/data/config';
import { MAT } from '../src/data/materials';
import { CMD, addWorker } from '../src/sim/crew';
import { at, setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { HOSE, HOSE_ACT, HOSE_LEN, hoseEnd, hoseHolder, hoseOffer, useHose } from '../src/sim/hose';
import { makeInput } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { wind } from '../src/sim/settle';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EK, spawn, type World } from '../src/sim/world';

/** Bare ground at y 300 with two pits, a pump between them, and a turbine in a steady wind. */
function yard(fill: number = MAT.WATER): { w: World; id: number; pump: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let y = 180; y < 380; y++) for (let x = 200; x < 800; x++) setCell(w, x, y, y < 300 ? MAT.SKY : MAT.GRANITE);
  for (let y = 300; y < 330; y++) {
    for (let x = 420; x < 450; x++) setCell(w, x, y, y < 306 ? MAT.SKY : fill);
    for (let x = 550; x < 590; x++) setCell(w, x, y, MAT.SKY);
  }
  const put = (kind: number, x: number, y: number): number => {
    const i = spawn(w, kind);
    w.ents.x[i] = Fx.of(x);
    w.ents.y[i] = Fx.of(y);
    return i;
  };
  put(EK.TURBINE, 520, 283);
  const pump = put(EK.PUMP, 500, 292);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(500);
  w.ents.y[id] = Fx.of(294);
  while (wind(w) < 50) w.tick++;
  return { w, id, pump };
}

const count = (w: World, m: number, x0: number, x1: number): number => {
  let n = 0;
  for (let y = 200; y < 330; y++) for (let x = x0; x < x1; x++) if (at(w, x, y) === m) n++;
  return n;
};
const run = (w: World, n: number): void => {
  for (let i = 0; i < n; i++) {
    tickWorld(w, [makeInput()]);
    while (wind(w) < 50) w.tick++;
  }
};
/** Takes the next end off the pump and lays it at x. */
function lead(w: World, id: number, x: number, y = 294): void {
  w.ents.x[id] = Fx.of(500);
  w.ents.y[id] = Fx.of(294);
  expect(hoseOffer(w, id)?.act).toBe(HOSE_ACT.TAKE);
  useHose(w, id);
  w.ents.x[id] = Fx.of(x);
  w.ents.y[id] = Fx.of(y);
  tickWorld(w, [makeInput()]);
  expect(hoseOffer(w, id)?.act).toBe(HOSE_ACT.LAY);
  useHose(w, id);
  w.ents.x[id] = Fx.of(470);
  w.ents.y[id] = Fx.of(294);
}

describe('hoses', () => {
  it.each([['water', MAT.WATER], ['oil', MAT.OIL], ['acid', MAT.ACID]])('move %s from one pit to the other and lose none of it', (_n, m) => {
    const { w, id } = yard(m);
    const all = count(w, m, 420, 590);
    lead(w, id, 435);
    lead(w, id, 570);
    run(w, 400);
    expect(count(w, m, 420, 450)).toBeLessThan(all >> 3);
    // Rain on the flat runs into the pits as well, so there may be more water.
    if (m === MAT.WATER) expect(count(w, m, 420, 590)).toBeGreaterThanOrEqual(all);
    else expect(count(w, m, 420, 590)).toBe(all);
    expect(count(w, m, 550, 590)).toBeGreaterThan((all * 7) >> 3);
  });

  it('floods where the drain is, which may be home', () => {
    const { w, id } = yard();
    lead(w, id, 435);
    // No drain laid: it comes out beside the pump, and some runs back into the pit.
    run(w, 60);
    expect(count(w, MAT.WATER, 451, 549)).toBeGreaterThan(30);
  });

  it('comes out through snow that fell on the drain, but not through rock', () => {
    for (const [cover, flows] of [[MAT.SNOW, true], [MAT.GRANITE, false]] as const) {
      const { w, id } = yard();
      lead(w, id, 435);
      lead(w, id, 570);
      run(w, 20);
      for (let y = 322; y < 330; y++) for (let x = 550; x < 590; x++) setCell(w, x, y, cover);
      const before = count(w, MAT.WATER, 420, 450);
      run(w, 40);
      expect(count(w, MAT.WATER, 420, 450) < before).toBe(flows);
    }
  });

  it('sinks to the bottom, and slips out of the hand at full length', () => {
    const { w, id, pump } = yard();
    lead(w, id, 435);
    run(w, 40);
    expect(hoseEnd(w, pump, HOSE.IN) >> 10).toBe(329);
    lead(w, id, 570);
    w.ents.x[id] = Fx.of(570);
    w.ents.y[id] = Fx.of(326);
    run(w, 20);
    expect(hoseOffer(w, id)?.act).toBe(HOSE_ACT.LIFT);
    useHose(w, id);
    w.ents.x[id] = Fx.of(500 + HOSE_LEN + 20);
    w.ents.y[id] = Fx.of(294);
    run(w, 1);
    expect(hoseHolder(w, pump)).toBe(-1);
    expect(hoseEnd(w, pump, HOSE.OUT) % GRID_W).toBeLessThan(500 + HOSE_LEN);
  });

  it('hangs up again at the pump, and is nobody else\'s to take', () => {
    const { w, id, pump } = yard();
    useHose(w, id);
    expect(hoseHolder(w, pump)).toBe(id);
    expect(hoseOffer(w, id)?.act).toBe(HOSE_ACT.HANG);
    useHose(w, id);
    expect(hoseEnd(w, pump, HOSE.IN)).toBe(-1);
    w.ents.team[pump] = 1;
    expect(hoseOffer(w, id)).toBeNull();
  });

  it('falls when whoever holds it is gone', () => {
    const { w, pump } = yard();
    const mate = addWorker(w, 0, 500, 294);
    useHose(w, mate);
    w.ents.x[mate] = Fx.of(470);
    run(w, 1);
    w.ents.kind[mate] = EK.NONE;
    run(w, 10);
    expect(hoseHolder(w, pump)).toBe(-1);
    expect(hoseEnd(w, pump, HOSE.IN) >> 10).toBe(299);
  });

  it('works by command and survives saving', () => {
    const { w, id, pump } = yard();
    tickWorld(w, [{ ...makeInput(), cmd: CMD.HOSE, seq: 1 }]);
    expect(hoseHolder(w, pump)).toBe(id);
    const copy = deserialize(serialize(w));
    for (const k of [w, copy]) for (let i = 0; i < 60; i++) tickWorld(k, [{ ...makeInput(), dx: -64, cmd: CMD.HOSE, seq: 1 }]);
    expect(stateHash(copy)).toBe(stateHash(w));
  });
});
