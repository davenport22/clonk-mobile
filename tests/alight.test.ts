import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { predictLocal } from '../src/game/predict';
import { ALIGHT } from '../src/sim/alight';
import { explode } from '../src/sim/explode';
import { at, setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { makeInput, type InputFrame } from '../src/sim/input';
import { burnOf, setBurn } from '../src/sim/skill';
import { startRound, tickWorld } from '../src/sim/sim';
import { lies } from '../src/sim/trunk';
import { EK, spawn, type World } from '../src/sim/world';

const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
function field(): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, hazards: false }).world;
  for (let y = 100; y < 340; y++) for (let x = 300; x < 700; x++) setCell(w, x, y, y >= 300 ? MAT.GRANITE : MAT.SKY);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(480);
  w.ents.y[id] = Fx.of(294);
  tick(w, 3);
  return { w, id };
}
function trunk(w: World, x: number, wood = 3): number {
  const t = spawn(w, EK.TRUNK);
  w.ents.item[t] = 8;
  w.ents.hp[t] = wood;
  w.ents.timer[t] = 1000;
  w.ents.x[t] = Fx.of(x);
  w.ents.y[t] = Fx.of(297);
  return t;
}

describe('somebody in flames', () => {
  it('catches fire, is hurt by it, and it burns out', () => {
    const { w, id } = field();
    for (let t = 0; t < 120 && burnOf(w, id) === 0; t++) {
      for (let y = 288; y < 300; y++) for (let x = 474; x < 487; x++) setCell(w, x, y, MAT.FIRE);
      tick(w, 1);
    }
    expect(burnOf(w, id)).toBeGreaterThan(0);
    for (let y = 270; y < 300; y++) for (let x = 460; x < 500; x++) setCell(w, x, y, MAT.SKY);
    w.ents.hp[id] = 100;
    tick(w, ALIGHT + 20);
    expect(burnOf(w, id)).toBe(0);
    expect(w.ents.hp[id]).toBeLessThan(85);
    expect(w.ents.hp[id]).toBeGreaterThan(60);
  });

  it('is put out by water', () => {
    const { w, id } = field();
    setBurn(w, id, ALIGHT);
    for (let y = 280; y < 300; y++) for (let x = 440; x < 520; x++) setCell(w, x, y, MAT.WATER);
    tick(w, 3);
    expect(burnOf(w, id)).toBe(0);
  });
});

describe('a felled trunk', () => {
  it('catches from flames, cannot be taken, and leaves coal', () => {
    const { w } = field();
    const t = trunk(w, 560, 2);
    for (let k = 0; k < 200 && w.ents.breath[t] === 0; k++) {
      setCell(w, 556, 294, MAT.FIRE);
      tick(w, 1);
    }
    expect(w.ents.breath[t]).toBeGreaterThan(0);
    expect(lies(w, t)).toBe(false);
    tick(w, 320);
    expect(w.ents.kind[t]).not.toBe(EK.TRUNK);
    expect(Array.from(w.ents.kind).some((k, i) => k === EK.ITEM && w.ents.item[i] === CHUNK_KIND.COAL)).toBe(true);
  });

  it('catches from a blast, and water saves it', () => {
    let lit = 0;
    for (let k = 0; k < 8; k++) {
      const { w } = field();
      const t = trunk(w, 560 + k);
      w.tick += k * 7;
      explode(w, 540, 290, 0);
      lit += w.ents.breath[t] > 0 ? 1 : 0;
    }
    expect(lit).toBeGreaterThan(2);
    const { w } = field();
    const t = trunk(w, 560);
    w.ents.breath[t] = 20;
    for (let k = 0; k < 40; k++) {
      for (let x = 540; x < 580; x++) for (let y = 294; y < 300; y++) if (at(w, x, y) !== MAT.GRANITE) setCell(w, x, y, MAT.WATER);
      tick(w, 1);
    }
    expect(w.ents.breath[t]).toBe(0);
    expect(w.ents.hp[t]).toBe(3);
  });
});

describe('movement prediction', () => {
  it('changes nothing in the world, not under water and not in a hard fall', () => {
    for (const wet of [true, false]) {
      const { w, id } = field();
      if (wet) for (let y = 200; y < 300; y++) for (let x = 440; x < 520; x++) setCell(w, x, y, MAT.WATER);
      else w.ents.vy[id] = Fx.of(6);
      w.ents.y[id] = Fx.of(wet ? 250 : 285);
      const before = stateHash(w);
      predictLocal(w, id, makeInput(), 6, { x: 0, y: 0, valid: false });
      expect(stateHash(w)).toBe(before);
    }
  });
});
