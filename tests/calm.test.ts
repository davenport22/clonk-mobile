import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { CMD, ORDER, crewOf } from '../src/sim/crew';
import { explode } from '../src/sim/explode';
import { at, setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { GEAR } from '../src/sim/gear';
import { EK, EV, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

function run(w: World, ticks: number, over: Partial<InputFrame> = {}): void {
  for (let i = 0; i < ticks; i++) tickWorld(w, [{ ...makeInput(), ...over }]);
}
function box(w: World, x0: number, x1: number, y0: number, y1: number, m: number): void {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setCell(w, x, y, m);
}
function count(w: World, m: number): number {
  let n = 0;
  for (const c of w.mat) if (c === m) n++;
  return n;
}

describe('a quiet start', () => {
  it('begins alone: one worker, nobody else, no clock', () => {
    const w = startRound({ seed: 9, playerCount: 1, teamCount: 1, mode: MODE.SETTLE }).world;
    let workers = 0;
    for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.CLONK) workers++;
    expect(workers).toBe(1);
  });
});

describe('trees', () => {
  it('do not stand in the way', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    box(w, s.x + 7, s.x + 11, s.y - 26, s.y, MAT.WOOD);
    run(w, 22, { dx: 64 });
    expect(Fx.floor(w.ents.x[id])).toBeGreaterThan(s.x + 14);
    expect(at(w, s.x + 8, s.y - 3)).toBe(MAT.WOOD);
  });

  it('keep standing when the ground under them is dug away', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    box(w, s.x - 1, s.x + 3, s.y - 26, s.y, MAT.WOOD);
    run(w, 60, { dy: 64, buttons: BTN.ACTION });
    expect(at(w, s.x, s.y - 20)).toBe(MAT.WOOD);
  });

  it('are never felled by digging past them, only when asked', () => {
    // A real tree of wood cells, on the flat, in a bank of earth and with nothing to dig at all.
    for (const bank of [true, false]) {
      const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
      const id = w.playerEnt[0];
      const s = moveToSite(w, id);
      if (bank) box(w, s.x + 6, s.x + 60, s.y - 7, s.y, MAT.EARTH);
      box(w, s.x + 14, s.x + 18, s.y - 30, s.y, MAT.WOOD);
      const cells = (): number => {
        let n = 0;
        for (let y = s.y - 30; y < s.y; y++) for (let x = s.x + 14; x < s.x + 18; x++) if (at(w, x, y) === MAT.WOOD) n++;
        return n;
      };
      const before = cells();
      // On the way past, held and in taps, standing and walking.
      run(w, 40, { ax: 64, buttons: BTN.ACTION });
      run(w, 40, { dx: 64, ax: 64, buttons: BTN.ACTION });
      for (let k = 0; k < 12; k++) run(w, 4, { dx: 64, ax: 64, buttons: k & 1 ? BTN.ACTION : 0 });
      expect(cells()).toBe(before);
      expect(Fx.floor(w.ents.x[id])).toBeGreaterThan(s.x + 18);
      w.ents.x[id] = Fx.of(s.x + 8);
      w.ents.y[id] = Fx.of(s.y - 6);
      run(w, 10, { dx: 1 });
      w.ents.facing[id] = 1;
      run(w, 120, { ax: 64, buttons: BTN.ACTION | BTN.CHOP });
      expect(cells()).toBeLessThan(before);
    }
  });

  it('burn down after an explosion instead of vanishing in it', () => {
    let left = 0;
    for (const seed of [3, 7, 12, 25]) {
      const w = startRound({ seed, playerCount: 1, teamCount: 1 }).world;
      const s = moveToSite(w, w.playerEnt[0]);
      box(w, s.x + 58, s.x + 74, s.y - 38, s.y, MAT.SKY);
      box(w, s.x + 60, s.x + 72, s.y - 36, s.y - 20, MAT.LEAVES);
      box(w, s.x + 64, s.x + 68, s.y - 30, s.y, MAT.WOOD);
      const wood = (): number => {
        let n = 0;
        for (let y = s.y - 38; y < s.y; y++) for (let x = s.x + 58; x < s.x + 74; x++) if (at(w, x, y) === MAT.WOOD) n++;
        return n;
      };
      explode(w, s.x + 62, s.y - 3, 0);
      expect(wood()).toBeGreaterThan(50);
      run(w, 700, {});
      left += wood();
    }
    expect(left).toBeLessThan(12);
  });
});

describe('gold', () => {
  it('does not yield to a shovel, only to a charge', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1, goldToWin: 99 }).world;
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    box(w, s.x - 20, s.x + 21, s.y, s.y + 30, MAT.GOLD);
    const before = count(w, MAT.GOLD);
    run(w, 200, { dy: 64, buttons: BTN.ACTION });
    expect(count(w, MAT.GOLD)).toBe(before);
    explode(w, s.x, s.y + 6, 0);
    expect(count(w, MAT.GOLD)).toBeLessThan(before - 200);
    let nuggets = 0;
    for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.ITEM && w.ents.item[i] === CHUNK_KIND.GOLD) nuggets++;
    expect(nuggets).toBeGreaterThan(3);
  });

  it('can be left to a crew member, who gets clear and brings it in', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1, goldToWin: 99 }).world;
    const crew: number[] = [];
    crewOf(w, 0, crew);
    const hand = crew.find((c) => c !== w.playerEnt[0])!;
    const s = moveToSite(w, hand);
    box(w, s.x - 10, s.x + 11, s.y, s.y + 16, MAT.GOLD);
    const charges = w.gear[GEAR.STICK];
    const order = { cmd: CMD.ORDER, seq: 1, cx: s.x, cy: s.y + 4 };
    run(w, 1, order);
    expect(w.ents.order[hand]).toBe(ORDER.BLAST);
    let bangs = 0;
    for (let i = 0; i < 3600 && w.gold[0] === 0; i++) {
      tickWorld(w, [{ ...makeInput(), ...order }]);
      for (let k = 0; k < w.events.length; k += 5) if (w.events[k] === EV.EXPLODE) bangs++;
    }
    expect(bangs).toBe(1);
    expect(w.ents.kind[hand]).toBe(EK.CLONK);
    expect(w.gold[0]).toBeGreaterThan(0);
    // It went back to the base for the charge.
    expect(w.gear[GEAR.STICK]).toBe(charges - 1);
  });
});
