import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CREW_MAX, HIRE_COST, MODE } from '../src/data/config';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { CMD, addWorker } from '../src/sim/crew';
import { at, setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { BTN, TOOL, makeInput, type InputFrame } from '../src/sim/input';
import {
  BUY, SELL, buy, countOf, lacks, openSite, placeSite, powerOf, powered, raining, sell, wind, stepSapling, takeSupply,
} from '../src/sim/settle';
import { goalsMet } from '../src/sim/scenario';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EK, addStock, spawn, teamStock, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

const solo = (seed: number, mode = MODE.GOLD as number): World =>
  startRound({ seed, playerCount: 1, teamCount: 1, goldToWin: 99, mode }).world;

function run(w: World, ticks: number, over: Partial<InputFrame> = {}): void {
  for (let i = 0; i < ticks; i++) tickWorld(w, [{ ...makeInput(), ...over }]);
}

function stand(w: World, kind: number, x: number): number {
  const id = spawn(w, kind);
  w.ents.x[id] = Fx.of(x);
  w.ents.y[id] = Fx.of(60);
  return id;
}

describe('building', () => {
  it('marks out a site for nothing and stands once the crew has carried everything there', () => {
    const w = solo(3);
    const id = w.playerEnt[0];
    const base = { x: w.ents.x[id], y: w.ents.y[id] };
    moveToSite(w, id);
    run(w, 1, { sel: TOOL.FOUNDRY, buttons: BTN.ACTION });
    const site = openSite(w, 0);
    expect(site).toBeGreaterThanOrEqual(0);
    expect(lacks(w, site, CHUNK_KIND.WOOD)).toBe(4);
    w.ents.x[id] = base.x;
    w.ents.y[id] = base.y;
    addStock(w, 0, CHUNK_KIND.WOOD, 4);
    run(w, 3600, { cmd: CMD.WORK, seq: 1 });
    expect(countOf(w, 0, EK.FOUNDRY)).toBe(1);
  });

  it('hands out only what the site needs, and the base does not take it straight back', () => {
    const w = solo(3);
    const id = w.playerEnt[0];
    const home = { x: w.ents.x[id], y: w.ents.y[id] };
    moveToSite(w, id);
    expect(placeSite(w, id, EK.FOUNDRY)).toBe(true);
    w.ents.x[id] = home.x;
    w.ents.y[id] = home.y;
    addStock(w, 0, CHUNK_KIND.COAL, 3);
    expect(takeSupply(w, id)).toBe(false);
    addStock(w, 0, CHUNK_KIND.WOOD, 1);
    expect(takeSupply(w, id)).toBe(true);
    run(w, 10);
    expect(w.ents.carry[id]).toBeGreaterThanOrEqual(0);
    expect(teamStock(w, 0, CHUNK_KIND.WOOD)).toBe(0);
  });

  it('levels a bumpy plot instead of refusing it', () => {
    const w = solo(3);
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    for (let x = s.x + 6; x < s.x + 11; x++) for (let y = s.y - 4; y < s.y; y++) setCell(w, x, y, MAT.EARTH);
    expect(placeSite(w, id, EK.FOUNDRY)).toBe(true);
    const site = openSite(w, 0);
    for (let k = 0; k < 4; k++) {
      const item = spawn(w, EK.ITEM);
      w.ents.item[item] = CHUNK_KIND.WOOD;
      w.ents.x[item] = w.ents.x[id];
      w.ents.y[item] = w.ents.y[id];
      run(w, 3);
    }
    expect(w.ents.kind[site]).toBe(EK.FOUNDRY);
    expect(at(w, s.x + 8, s.y - 3)).toBe(MAT.SKY);
  });
});

describe('trade', () => {
  it('sells for less than it buys, and never deals in gold', () => {
    for (let k = 0; k < SELL.length; k++) if (SELL[k] > 0) expect(BUY[k]).toBeGreaterThan(SELL[k]);
    const w = solo(3);
    addStock(w, 0, CHUNK_KIND.GOLD, 5);
    expect(sell(w, 0, CHUNK_KIND.GOLD, 1)).toBe(false);
    expect(buy(w, 0, CHUNK_KIND.GOLD, 1)).toBe(false);
  });

  it('refuses nonsense from the wire', () => {
    const w = solo(3);
    const coins = w.coins[0];
    for (const [k, n] of [[-1, 1], [99, 1], [0, 0], [0, -5], [0, 9]]) {
      expect(sell(w, 0, k, n)).toBe(false);
    }
    expect(buy(w, 0, 0, -5)).toBe(false);
    expect(buy(w, 0, 3, 1000)).toBe(false);
    expect(w.coins[0]).toBe(coins);
  });

  it('works as a command, once', () => {
    const w = solo(3);
    addStock(w, 0, CHUNK_KIND.COAL, 4);
    const before = w.coins[0];
    run(w, 5, { cmd: CMD.SELL, seq: 1, cx: CHUNK_KIND.COAL, cy: 2 });
    expect(w.coins[0]).toBe(before + 2 * SELL[CHUNK_KIND.COAL]);
    expect(teamStock(w, 0, CHUNK_KIND.COAL)).toBe(2);
  });
});

describe('power', () => {
  it('runs as many consumers as the turbines carry', () => {
    const w = solo(3);
    // Some moment with a good wind.
    while (wind(w) < 50) w.tick++;
    const a = stand(w, EK.FOUNDRY, 100);
    expect(powered(w, a)).toBe(false);
    stand(w, EK.TURBINE, 200);
    expect(powered(w, a)).toBe(true);
    const more = [stand(w, EK.FOUNDRY, 300), stand(w, EK.FOUNDRY, 400)];
    const lit = [a, ...more].filter((i) => powered(w, i)).length;
    expect(lit).toBe(Math.min(3, powerOf(w, 0)));
  });
});

describe('weather and forest', () => {
  it('has showers and dry spells', () => {
    const w = solo(3);
    let wet = 0;
    for (w.tick = 0; w.tick < 21600; w.tick += 30) if (raining(w)) wet += 30;
    expect(wet).toBe(4800);
  });

  it('grows a sapling into a tree that can be felled', () => {
    const w = solo(3);
    const s = moveToSite(w, w.playerEnt[0]);
    const id = spawn(w, EK.SAPLING);
    w.ents.x[id] = Fx.of(s.x);
    w.ents.y[id] = Fx.of(s.y);
    for (let i = 0; i < 1400; i++) if (w.ents.kind[id] === EK.SAPLING) stepSapling(w, id);
    let wood = 0;
    for (let y = s.y - 30; y < s.y; y++) for (let x = s.x - 4; x < s.x + 6; x++) if (at(w, x, y) === MAT.WOOD) wood++;
    expect(wood).toBeGreaterThan(40);
    expect(w.ents.kind[id]).toBe(EK.NONE);
  });
});

describe('the settlement', () => {
  it('has no deadline and ends when its charter is met', () => {
    const w = solo(9, MODE.SETTLE);
    w.tick = 40000;
    run(w, 31);
    expect(w.phase).toBe(0);
    stand(w, EK.FOUNDRY, 100);
    stand(w, EK.TURBINE, 200);
    stand(w, EK.LAB, 300);
    w.gold[0] = 5;
    w.coins[0] = 130;
    const e = w.ents;
    while (goalsMet(w, 0)[3] === false) addWorker(w, 0, Fx.floor(e.x[w.playerEnt[0]]), Fx.floor(e.y[w.playerEnt[0]]));
    run(w, 31);
    expect(w.phase).toBe(1);
    expect(w.winner).toBe(0);
    expect(CREW_MAX * HIRE_COST).toBeGreaterThan(0);
  });

  it('survives a snapshot in the middle of building', () => {
    const w = startRound({ seed: 9, playerCount: 2, teamCount: 2, bots: [true, true] }).world;
    for (let i = 0; i < 1500; i++) tickWorld(w, []);
    const c = deserialize(serialize(w));
    for (let i = 0; i < 200; i++) {
      tickWorld(w, []);
      tickWorld(c, []);
    }
    expect(stateHash(c)).toBe(stateHash(w));
  });
});
