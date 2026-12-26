import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { MAT } from '../src/data/materials';
import { SPECIES, stockAnimals, strike } from '../src/sim/animal';
import { explode } from '../src/sim/explode';
import { GNAWER_HP, ceilingOf } from '../src/sim/gnawer';
import { setCell } from '../src/sim/grid';
import { makeInput } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { EF, EK, spawn, type World } from '../src/sim/world';

const tick = (w: World, n: number): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [makeInput()]);
};
/** Earth in the deep with a chamber for the worker, and a gnawer some way off in its den. */
function deep(gap: number, wall: number = MAT.EARTH): { w: World; id: number; g: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, hazards: false }).world;
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.ANIMAL) w.ents.kind[i] = EK.NONE;
  for (let y = 330; y < 480; y++) for (let x = 300; x < 700; x++) setCell(w, x, y, y >= 440 ? MAT.GRANITE : MAT.EARTH);
  for (let y = 415; y < 440; y++) for (let x = 440; x < 470; x++) setCell(w, x, y, MAT.SKY);
  for (let y = 330; y < 440; y++) for (let x = 476; x < 480; x++) setCell(w, x, y, wall);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(455);
  w.ents.y[id] = Fx.of(434);
  const g = spawn(w, EK.ANIMAL);
  w.ents.aux[g] = SPECIES.GNAWER;
  w.ents.hp[g] = GNAWER_HP;
  w.ents.x[g] = Fx.of(455 + gap);
  w.ents.y[g] = Fx.of(430);
  for (let y = 426; y <= 434; y++) for (let x = 450 + gap; x <= 460 + gap; x++) setCell(w, x, y, MAT.SKY);
  return { w, id, g };
}

describe('the gnawer', () => {
  it('comes through earth for whoever is near, and bites', () => {
    const { w, id } = deep(38);
    tick(w, 260);
    expect(w.ents.hp[id]).toBeLessThan(100);
  });

  it('hears digging further off than steps', () => {
    for (const [digs, comes] of [[false, false], [true, true]]) {
      const { w, id, g } = deep(80);
      const x = w.ents.x[g];
      for (let k = 0; k < 90; k++) {
        if (digs) w.ents.flags[id] |= EF.DIGGING;
        // Movement clears the flag, so the animal is stepped after setting it by hand.
        tickWorld(w, [{ ...makeInput(), dx: 0 }]);
        if (digs) w.ents.ordT[g] = 90;
        if (digs && w.ents.aux2[g] === 0) {
          w.ents.aux2[g] = 1;
          w.ents.ordX[g] = 455;
          w.ents.ordY[g] = 434;
        }
      }
      expect(w.ents.x[g] < x).toBe(comes);
    }
  });

  it('is stopped by rock', () => {
    const { w, id, g } = deep(38, MAT.GRANITE);
    tick(w, 300);
    expect(w.ents.hp[id]).toBe(100);
    expect(Fx.floor(w.ents.x[g])).toBeGreaterThan(479);
  });

  it('is driven off by blows, dies of enough of them, and gives up its gold', () => {
    const { w, id, g } = deep(12);
    expect(strike(w, id, g)).toBe(true);
    tick(w, 1);
    expect(w.ents.aux2[g]).toBe(2);
    for (let k = 0; k < 3; k++) strike(w, id, g);
    expect(w.ents.kind[g]).not.toBe(EK.ANIMAL);
    const items = Array.from(w.ents.kind).filter((k) => k === EK.ITEM).length;
    expect(items).toBe(2);
    const b = deep(38);
    explode(b.w, 493, 430, 0);
    expect(b.w.ents.aux[b.g] === SPECIES.GNAWER && b.w.ents.kind[b.g] === EK.ANIMAL).toBe(false);
  });

  it('lives in the deep and never comes up', () => {
    let found = 0;
    for (const seed of [3, 12, 40]) {
      const w = startRound({ seed, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, hazards: false }).world;
      stockAnimals(w, 200, 0);
      tick(w, 200);
      for (let i = 0; i < w.entCount; i++) {
        if (w.ents.kind[i] !== EK.ANIMAL || w.ents.aux[i] !== SPECIES.GNAWER) continue;
        found++;
        expect(Fx.floor(w.ents.y[i])).toBeGreaterThanOrEqual(ceilingOf(w));
      }
    }
    expect(found).toBeGreaterThan(1);
  });
});
