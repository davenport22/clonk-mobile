import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { MAT } from '../src/data/materials';
import { setCell } from '../src/sim/grid';
import { BTN, makeInput } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { EF, EK, spawn } from '../src/sim/world';
import { moveToSite } from './helpers';

describe('footing', () => {
  it('a standing worker does not move at all', () => {
    const w = startRound({ seed: 9, playerCount: 1, teamCount: 1, mode: MODE.SETTLE }).world;
    const id = w.playerEnt[0];
    for (let i = 0; i < 60; i++) tickWorld(w, [makeInput()]);
    const y = w.ents.y[id];
    for (let i = 0; i < 90; i++) {
      tickWorld(w, [makeInput()]);
      expect(w.ents.y[id]).toBe(y);
    }
  });

  it('walks down a gentle slope without hopping off it', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    const x0 = s.x + 4;
    // One cell down for every four across.
    const floor = (x: number): number => s.y + (x < x0 ? 0 : Math.floor((x - x0) / 4));
    for (let x = s.x - 12; x < s.x + 70; x++)
      for (let y = s.y - 30; y < s.y + 40; y++) setCell(w, x, y, y >= floor(x) ? MAT.EARTH : MAT.SKY);
    for (let i = 0; i < 20; i++) tickWorld(w, [makeInput()]);
    let air = 0;
    let last = Fx.floor(w.ents.y[id]);
    const startX = Fx.floor(w.ents.x[id]);
    for (let i = 0; i < 45; i++) {
      tickWorld(w, [{ ...makeInput(), dx: 127 }]);
      if (w.ents.vy[id] !== 0) air++;
      const y = Fx.floor(w.ents.y[id]);
      expect(y).toBeGreaterThanOrEqual(last);
      last = y;
    }
    expect(Fx.floor(w.ents.x[id])).toBeGreaterThan(startX + 15);
    expect(air).toBe(0);
  });
});

describe('aimed digging', () => {
  it('keeps hold of the load when the stroke meets thin air', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    const id = w.playerEnt[0];
    moveToSite(w, id);
    for (let i = 0; i < 5; i++) tickWorld(w, [makeInput()]);
    const item = spawn(w, EK.ITEM);
    w.ents.carry[id] = item;
    w.ents.flags[item] |= EF.CARRIED;
    tickWorld(w, [{ ...makeInput(), ay: -64, buttons: BTN.ACTION }]);
    expect(w.ents.carry[id]).toBe(item);
    tickWorld(w, [makeInput()]);
    tickWorld(w, [{ ...makeInput(), buttons: BTN.THROW }]);
    expect(w.ents.carry[id]).toBe(-1);
  });
});
