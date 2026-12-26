import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CLONK_HP } from '../src/data/config';
import { MAT } from '../src/data/materials';
import { addWorker } from '../src/sim/crew';
import { setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { RANK_XP, SKILL, gain, learn } from '../src/sim/skill';
import { startRound, tickWorld } from '../src/sim/sim';
import { EF, type World } from '../src/sim/world';

/** A long hall: floor at y 300, open up to a ceiling whose lowest row is given per column. */
function hall(ceil: (x: number) => number = () => 239, x = 400, y = 294): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let yy = 150; yy < 340; yy++) for (let xx = 300; xx < 700; xx++) setCell(w, xx, yy, yy >= 300 || yy <= ceil(xx) ? MAT.GRANITE : MAT.SKY);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(x);
  w.ents.y[id] = Fx.of(y);
  w.ents.facing[id] = 1;
  gain(w, id, RANK_XP[3]);
  learn(w, id, SKILL.HANG);
  return { w, id };
}
const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
const px = (w: World, id: number): number => Fx.floor(w.ents.x[id]);
const py = (w: World, id: number): number => Fx.floor(w.ents.y[id]);
const hanging = (w: World, id: number): boolean => (w.ents.flags[id] & EF.HANGING) !== 0;
const UP = { dy: -64 };
const RIGHT = { dx: 64 };

describe('hanging from a ceiling', () => {
  it('catches hold on up, stays without a key, moves along and lets go on down', () => {
    const { w, id } = hall(() => 239, 400, 246);
    tick(w, 1, UP);
    expect(hanging(w, id)).toBe(true);
    tick(w, 60);
    expect([px(w, id), hanging(w, id)]).toEqual([400, true]);
    const y = py(w, id);
    tick(w, 60, RIGHT);
    expect(px(w, id)).toBeGreaterThan(430);
    expect(py(w, id)).toBe(y);
    tick(w, 1, { dy: 64 });
    expect(hanging(w, id)).toBe(false);
    tick(w, 60);
    expect(py(w, id)).toBe(294);
  });

  it('follows a rough ceiling and stops where it ends', () => {
    const { w, id } = hall((x) => (x > 460 ? 180 : 239 + (((x >> 3) & 1) === 0 ? 2 : 0)), 400, 248);
    tick(w, 2, UP);
    tick(w, 200, RIGHT);
    expect(hanging(w, id)).toBe(true);
    expect(px(w, id)).toBeGreaterThan(455);
    expect(px(w, id)).toBeLessThan(466);
  });

  it('is not for low tunnels, ice, or workers on their own', () => {
    const low = hall(() => 285);
    tick(low.w, 1, UP);
    for (let i = 0; i < 20; i++) {
      tick(low.w, 1, UP);
      expect(hanging(low.w, low.id)).toBe(false);
    }
    const ice = hall(() => 239, 400, 246);
    for (let x = 300; x < 700; x++) setCell(ice.w, x, 239, MAT.ICE);
    tick(ice.w, 5, UP);
    expect(hanging(ice.w, ice.id)).toBe(false);
    const { w, id } = hall(() => 239, 400, 246);
    const mate = addWorker(w, 0, 430, 246);
    tick(w, 20, UP);
    expect([hanging(w, id), hanging(w, mate)]).toEqual([true, false]);
  });

  it('ends with the jump button and when the ceiling is blasted away', () => {
    const { w, id } = hall(() => 239, 400, 246);
    tick(w, 2, UP);
    tick(w, 1, { buttons: BTN.JUMP });
    expect(hanging(w, id)).toBe(false);
    const b = hall(() => 239, 400, 246);
    tick(b.w, 2, UP);
    for (let y = 200; y < 240; y++) for (let x = 380; x < 420; x++) setCell(b.w, x, y, MAT.SKY);
    tick(b.w, 1);
    expect(hanging(b.w, b.id)).toBe(false);
  });
});

describe('momentum', () => {
  const jump = (runUp: number): number => {
    const { w, id } = hall(() => 180, 330);
    tick(w, runUp, RIGHT);
    const from = px(w, id);
    tick(w, 1, { ...RIGHT, ...UP });
    for (let i = 0; i < 80; i++) {
      tick(w, 1, RIGHT);
      if ((w.ents.flags[id] & EF.GROUNDED) !== 0) break;
    }
    return px(w, id) - from;
  };
  it('a run-up carries a jump further', () => {
    expect(jump(45)).toBeGreaterThan(jump(4) * 1.25);
  });
  it('a worker stops within three cells', () => {
    const { w, id } = hall();
    tick(w, 60, RIGHT);
    const x = px(w, id);
    tick(w, 10);
    expect(px(w, id) - x).toBeLessThanOrEqual(3);
    expect(w.ents.vx[id]).toBe(0);
  });
});

describe('landing', () => {
  it('rolling off a fall takes half the blow', () => {
    const drop = (o: Partial<InputFrame>): number => {
      const { w, id } = hall(() => 150, 400, 160);
      tick(w, 90, o);
      return CLONK_HP - w.ents.hp[id];
    };
    const still = drop({});
    expect(still).toBeGreaterThan(5);
    expect(drop(RIGHT)).toBeLessThan(still * 0.6);
  });
});
