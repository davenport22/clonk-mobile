import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MAT } from '../src/data/materials';
import { HH, HW } from '../src/sim/clonk';
import { GEAR, giveGear, setCharge } from '../src/sim/gear';
import { setCell } from '../src/sim/grid';
import { BTN, makeInput } from '../src/sim/input';
import { countOf } from '../src/sim/settle';
import { startRound, tickWorld } from '../src/sim/sim';
import { EF, EK, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

function charge(w: World): number {
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.DYNAMITE) return i;
  return -1;
}

describe('digging free', () => {
  it('shovels away a single crumb at the knee that the stroke itself passes over', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    const id = w.playerEnt[0];
    moveToSite(w, id);
    for (let i = 0; i < 10; i++) tickWorld(w, [makeInput()]);
    const x = Fx.floor(w.ents.x[id]) - HW - 1;
    const y = Fx.floor(w.ents.y[id]) + 2;
    // Resting on a pillar nobody can dig, so it does not simply fall.
    for (let yy = y + 1; yy <= y + HH; yy++) setCell(w, x, yy, MAT.GRANITE);
    setCell(w, x, y, MAT.EARTH);
    for (let i = 0; i < 40; i++) tickWorld(w, [{ ...makeInput(), ax: -64, buttons: BTN.ACTION }]);
    expect(w.mat[y * 1024 + x]).not.toBe(MAT.EARTH);
  });
});

describe('charges', () => {
  it('set from a wall hold there until they go off', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    // A shaft down through the platform, the worker hanging at its side.
    for (let x = s.x - 6; x <= s.x + 6; x++) for (let y = s.y; y < s.y + 55; y++) setCell(w, x, y, MAT.SKY);
    w.ents.x[id] = Fx.of(s.x);
    w.ents.y[id] = Fx.of(s.y + 12);
    w.ents.flags[id] &= ~EF.GROUNDED;
    giveGear(w, id, GEAR.STICK);
    expect(setCharge(w, id, GEAR.STICK, 40)).toBe(true);
    const c = charge(w);
    const y = w.ents.y[c];
    for (let i = 0; i < 30; i++) tickWorld(w, [makeInput()]);
    expect(charge(w)).toBe(c);
    expect(w.ents.y[c]).toBe(y);
  });
});

describe('the rival', () => {
  // Maps on which it used to sit on its hands for want of a powder house, or
  // got stuck beneath its own floor.
  for (const seed of [6, 8, 19]) {
    it(`settles, blasts and banks gold on map ${seed}`, () => {
      const w = startRound({ seed, playerCount: 2, teamCount: 2, goldToWin: 15, bots: [false, true] }).world;
      const frames = [makeInput(), makeInput()];
      while (w.phase === 0 && w.tick < 18000) tickWorld(w, frames);
      expect(countOf(w, 1, EK.LAB)).toBeGreaterThan(0);
      expect(w.gold[1]).toBeGreaterThanOrEqual(6);
    }, 30000);
  }
});
