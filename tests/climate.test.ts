import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { GRID_W, MODE, SEA_LEVEL } from '../src/data/config';
import { CHUNK_KIND, MAT, SOLID } from '../src/data/materials';
import { CLIMATE, climateOf } from '../src/sim/climate';
import { at, setCell } from '../src/sim/grid';
import { HAZARD } from '../src/sim/hazard';
import { makeInput } from '../src/sim/input';
import { raining } from '../src/sim/settle';
import { startRound, tickWorld } from '../src/sim/sim';
import { EK, type World } from '../src/sim/world';

const SEEDS = [21, 4, 90, 1234];
const DRY_SEA = 4;
const ICE = 5;
const FIRE = 6;
const start = (seed: number, scenario: number): World =>
  startRound({ seed, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, scenario, hazards: scenario === FIRE }).world;
const count = (w: World, m: number): number => {
  let n = 0;
  for (const c of w.mat) if (c === m) n++;
  return n;
};
const tick = (w: World, n: number): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [makeInput()]);
};

describe('other countries', () => {
  it('are what they say, on any seed, with the first goods in reach', () => {
    for (const seed of SEEDS) {
      const vale = start(seed, 0);
      const desert = start(seed, DRY_SEA);
      const frost = start(seed, ICE);
      const fire = start(seed, FIRE);
      expect([vale, desert, frost, fire].map(climateOf)).toEqual([CLIMATE.VALE, CLIMATE.DESERT, CLIMATE.FROST, CLIMATE.FIRE]);
      expect(count(desert, MAT.SAND)).toBeGreaterThan(count(vale, MAT.SAND) * 2);
      expect(count(desert, MAT.WATER)).toBeLessThan(count(vale, MAT.WATER) >> 1);
      expect(count(frost, MAT.SNOW)).toBeGreaterThan(2500);
      expect(count(fire, MAT.LAVA)).toBeGreaterThan(count(vale, MAT.LAVA));
      for (const w of [desert, frost, fire]) {
        // Loam can be scarce under the mountain, so that crew brings some.
        if (w === fire) expect(w.stock[CHUNK_KIND.LOAM]).toBeGreaterThan(0);
        for (const m of [MAT.GOLD, MAT.COAL, MAT.ORE, MAT.WOOD, ...(w === fire ? [] : [MAT.LOAM])]) {
          const f = w.teamFlag[0];
          const bx = Fx.floor(w.ents.x[f]);
          const by = Fx.floor(w.ents.y[f]);
          let near = 0;
          for (let y = by - 60; y < by + 110; y++) for (let x = bx - 110; x < bx + 110; x++) if (at(w, x, y) === m) near++;
          expect(near, `${m} on ${seed}`).toBeGreaterThan(40);
        }
      }
    }
  });

  it('leave the base standing and the crew well for half a minute', () => {
    for (const scenario of [DRY_SEA, ICE, FIRE]) {
      const w = start(21, scenario);
      const f = w.teamFlag[0];
      const x = Fx.floor(w.ents.x[f]);
      const y = Fx.floor(w.ents.y[f]) + 12;
      tick(w, 1000);
      expect(w.ents.hp[w.playerEnt[0]]).toBeGreaterThan(90);
      for (let dx = -40; dx <= 40; dx += 4) {
        let solid = 0;
        for (let k = -6; k < 16; k++) solid += SOLID[at(w, x + dx, y + k)];
        expect(solid, `${scenario} at ${dx}`).toBeGreaterThan(4);
      }
    }
  });

  it('the frozen sea carries: ice lies on the open water', () => {
    const w = start(21, ICE);
    let lid = 0;
    let open = 0;
    for (let x = 0; x < GRID_W; x++) {
      let y = 0;
      while (at(w, x, y) === MAT.SKY) y++;
      if (at(w, x, y) === MAT.WATER) open++;
      if (at(w, x, y) === MAT.ICE && y >= SEA_LEVEL - 12) lid++;
    }
    expect(lid).toBeGreaterThan(60);
    expect(open).toBe(0);
  });

  it('it snows on the ice, up to a depth, and never rains on the desert or the mountain', () => {
    const frost = start(21, ICE);
    const water = count(frost, MAT.WATER);
    const before = count(frost, MAT.SNOW);
    while (!raining(frost)) frost.tick++;
    tick(frost, 500);
    expect(count(frost, MAT.SNOW)).toBeGreaterThan(before + 100);
    expect(count(frost, MAT.WATER)).toBeLessThanOrEqual(water);
    for (const s of [DRY_SEA, FIRE]) {
      const w = start(21, s);
      for (let t = 0; t < 40000; t += 100) {
        w.tick = t;
        expect(raining(w)).toBe(false);
      }
    }
  });

  it('the mountain spits lava, with warning, and never at a base', () => {
    const w = start(21, FIRE);
    const bx = Fx.floor(w.ents.x[w.teamFlag[0]]);
    let seen = 0;
    let hits = 0;
    let warned = 0;
    for (let i = 0; i < 4 * 160; i++) {
      // Straight on to the next time the mountain stirs.
      if (i % 160 === 0) w.tick = 1050 * (i / 160 + 1) - 5;
      tick(w, 1);
      let now = 0;
      for (let k = 0; k < w.entCount; k++) {
        if (w.ents.kind[k] !== EK.HAZARD || w.ents.aux[k] !== HAZARD.BOMB) continue;
        now++;
        expect(Math.abs(Fx.floor(w.ents.x[k]) - bx)).toBeGreaterThanOrEqual(60);
      }
      if (now > 0) warned++;
      if (now === 0 && seen > 0) hits++;
      seen = now;
    }
    expect(hits).toBeGreaterThanOrEqual(2);
    expect(warned / hits).toBeGreaterThan(120);
    const desert = start(21, DRY_SEA);
    setCell(desert, 5, 5, MAT.SKY);
    desert.tick = 1040;
    tick(desert, 60);
    for (let k = 0; k < desert.entCount; k++) expect(desert.ents.kind[k]).not.toBe(EK.HAZARD);
  });
});
