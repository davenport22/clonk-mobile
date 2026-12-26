import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { HUT_W } from '../src/data/config';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { spawnChunk } from '../src/sim/clonk';
import { CMD, ORDER, crewOf } from '../src/sim/crew';
import { at, setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { RANK_XP, SKILL, gain, learn } from '../src/sim/skill';
import { startRound, tickWorld } from '../src/sim/sim';
import { EV, atHome, teamStock, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

const solo = (seed: number): World => startRound({ seed, playerCount: 1, teamCount: 1, goldToWin: 99 }).world;

function run(w: World, ticks: number, over: Partial<InputFrame> = {}): void {
  for (let i = 0; i < ticks; i++) tickWorld(w, [{ ...makeInput(), ...over }]);
}

function clear(w: World, x0: number, x1: number, y0: number, y1: number, m: number): void {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setCell(w, x, y, m);
}

describe('getting about', () => {
  it('climbs out of a shaft holding nothing but up, once it has learned to climb', () => {
    const w = solo(3);
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    gain(w, id, RANK_XP[1]);
    learn(w, id, SKILL.CLIMB);
    clear(w, s.x - 6, s.x + 7, s.y, s.y + 50, MAT.SKY);
    run(w, 90);
    expect(Fx.floor(w.ents.y[id])).toBeGreaterThan(s.y + 35);
    run(w, 200, { dy: -64 });
    expect(Fx.floor(w.ents.y[id])).toBeLessThan(s.y);
  });

  it('climbs a ladder it puts up in the open, slowly and for wood, and hangs on', () => {
    const w = solo(3);
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    w.stock[CHUNK_KIND.WOOD] = 10;
    run(w, 150, { dy: -64, buttons: BTN.LADDER });
    const high = Fx.floor(w.ents.y[id]);
    expect(high).toBeLessThan(s.y - 38);
    expect(w.stock[CHUNK_KIND.WOOD]).toBeLessThan(8);
    expect(w.stock[CHUNK_KIND.WOOD]).toBeGreaterThan(3);
    run(w, 40);
    expect(Math.abs(Fx.floor(w.ents.y[id]) - high)).toBeLessThan(3);
  });

  it('gets no higher than its wood reaches', () => {
    const climb = (wood: number): number => {
      const w = solo(3);
      const id = w.playerEnt[0];
      const s = moveToSite(w, id);
      w.stock[CHUNK_KIND.WOOD] = wood;
      run(w, 300, { dy: -64, buttons: BTN.LADDER });
      expect(w.stock[CHUNK_KIND.WOOD]).toBe(0);
      return s.y - Fx.floor(w.ents.y[id]);
    };
    expect(climb(0)).toBeLessThan(24);
    expect(climb(2)).toBeLessThan(56);
    expect(climb(2)).toBeGreaterThan(25);
  });

  it('brings a chunk home from the floor of a cavern far below', () => {
    const w = solo(9);
    const crew: number[] = [];
    crewOf(w, 0, crew);
    const worker = crew.find((c) => c !== w.playerEnt[0])!;
    const flag = w.teamFlag[0];
    const bx = Fx.floor(w.ents.x[flag]);
    const by = Fx.floor(w.ents.y[flag]);
    // Wider than any reach to a wall, sixty cells under the base.
    clear(w, bx - 60, bx + 60, by + 40, by + 110, MAT.SKY);
    clear(w, bx - 60, bx + 60, by + 110, by + 114, MAT.ROCK);
    w.ents.x[worker] = Fx.of(bx);
    w.ents.y[worker] = Fx.of(by + 100);
    spawnChunk(w, bx + 10, by + 104, CHUNK_KIND.ORE);
    const before = teamStock(w, 0, CHUNK_KIND.ORE);
    run(w, 1, { cmd: CMD.ORDER, seq: 1, cx: bx + 10, cy: by + 106 });
    expect(w.ents.order[worker]).toBe(ORDER.HAUL);
    run(w, 1500, { cmd: CMD.ORDER, seq: 1 });
    expect(teamStock(w, 0, CHUNK_KIND.ORE)).toBeGreaterThan(before);
  });
});

describe('the base', () => {
  it('stands on ground nobody can dig away', () => {
    const w = solo(20260909);
    const flag = w.teamFlag[0];
    run(w, 300, { dy: 64, buttons: BTN.ACTION });
    const floor = Fx.floor(w.ents.y[flag]) + 12;
    for (let dx = -(HUT_W >> 1); dx <= HUT_W >> 1; dx++) {
      expect(at(w, Fx.floor(w.ents.x[flag]) + dx, floor)).toBe(MAT.STRUCT);
    }
    expect(atHome(w, 0, Fx.floor(w.ents.x[w.playerEnt[0]]), Fx.floor(w.ents.y[w.playerEnt[0]]))).toBe(true);
  });
});

describe('felling', () => {
  it('brings the whole tree down when its trunk is cut', () => {
    const w = solo(3);
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    clear(w, s.x + 7, s.x + 11, s.y - 26, s.y, MAT.WOOD);
    clear(w, s.x + 1, s.x + 17, s.y - 36, s.y - 26, MAT.LEAVES);
    let felled = false;
    for (let i = 0; i < 90; i++) {
      tickWorld(w, [{ ...makeInput(), ax: 64, buttons: BTN.ACTION | BTN.CHOP }]);
      for (let k = 0; k < w.events.length; k += 5) if (w.events[k] === EV.FELL) felled = true;
    }
    expect(felled).toBe(true);
    let left = 0;
    for (let y = s.y - 40; y < s.y; y++) for (let x = s.x; x < s.x + 18; x++) if (at(w, x, y) === MAT.WOOD) left++;
    expect(left).toBe(0);
  });
});

describe('crews left to themselves', () => {
  it('a person can set the crew to work and it brings things home', () => {
    const w = solo(42);
    run(w, 2700, { cmd: CMD.WORK, seq: 1 });
    let banked = 0;
    for (let k = 0; k < 6; k++) banked += teamStock(w, 0, k);
    expect(banked).toBeGreaterThan(2);
  });

  it('bots keep a round going: goods come home all through it', () => {
    for (const seed of [9, 77, 1234]) {
      const w = startRound({ seed, playerCount: 4, teamCount: 2, goldToWin: 999, bots: [true, true, true, true] }).world;
      let late = 0;
      for (let t = 0; t < 5400; t++) {
        tickWorld(w, []);
        if (t < 2700) continue;
        for (let k = 0; k < w.events.length; k += 5) if (w.events[k] === EV.DEPOSIT) late++;
      }
      // Before crews could climb out of their own shafts this was zero.
      expect(late, `seed ${seed}`).toBeGreaterThan(8);
    }
  });
});

