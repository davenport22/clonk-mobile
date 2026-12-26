import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { ENGINE_COAL, ENGINE_POWER, MODE } from '../src/data/config';
import { CHUNK_KIND } from '../src/data/materials';
import { explode } from '../src/sim/explode';
import { makeInput } from '../src/sim/input';
import { powered, stepEngine, wind } from '../src/sim/settle';
import { startRound, tickWorld } from '../src/sim/sim';
import { MAST_SPAN, SPAN, gridOf, onLine } from '../src/sim/wires';
import { EK, spawn, type World } from '../src/sim/world';

function solo(mode: number = MODE.SETTLE): World {
  const w = startRound({ seed: 42, playerCount: 1, teamCount: 1, mode }).world;
  while (wind(w) < 50) w.tick++;
  return w;
}
function stand(w: World, kind: number, x: number, y = 40): number {
  const id = spawn(w, kind);
  w.ents.x[id] = Fx.of(x);
  w.ents.y[id] = Fx.of(y);
  return id;
}

describe('power lines', () => {
  it('hang themselves between near machines, and not across a long way', () => {
    const w = solo();
    const t = stand(w, EK.TURBINE, 200);
    const near = stand(w, EK.FOUNDRY, 200 + SPAN);
    const far = stand(w, EK.PUMP, 200 + SPAN * 2 + 1);
    expect(powered(w, near)).toBe(true);
    expect(powered(w, far)).toBe(false);
    expect(gridOf(w, 0).lines).toEqual([t, near]);
    expect(onLine(w, gridOf(w, 0), far)).toBe(false);
  });

  it('a mast carries the line on, and blowing it up cuts it', () => {
    const w = solo();
    stand(w, EK.TURBINE, 200);
    const pump = stand(w, EK.PUMP, 200 + MAST_SPAN * 2 - 10);
    expect(powered(w, pump)).toBe(false);
    stand(w, EK.MAST, 200 + MAST_SPAN - 5);
    expect(powered(w, pump)).toBe(true);
    explode(w, 200 + MAST_SPAN - 5, 40, 255, 12);
    expect(gridOf(w, 0).nodes.length).toBe(2);
    expect(powered(w, pump)).toBe(false);
  });

  it('each line has its own wind and its own load', () => {
    const w = solo();
    stand(w, EK.TURBINE, 100);
    const a = [120, 140, 160].map((x) => stand(w, EK.FOUNDRY, x));
    const b = stand(w, EK.FOUNDRY, 600);
    expect(a.map((i) => powered(w, i))).toEqual([true, true, false]);
    expect(powered(w, b)).toBe(false);
    stand(w, EK.TURBINE, 640);
    expect(powered(w, b)).toBe(true);
    expect(a.map((i) => powered(w, i))).toEqual([true, true, false]);
  });

  it('a battery fills only from its own line', () => {
    const run = (x: number): number => {
      const w = solo();
      stand(w, EK.TURBINE, 100);
      stand(w, EK.BATTERY, x);
      w.charge[0] = 0;
      for (let i = 0; i < 95; i++) tickWorld(w, [makeInput()]);
      return w.charge[0];
    };
    expect(run(200)).toBeGreaterThan(0);
    expect(run(700)).toBe(0);
  });

  it('every machine but the first of its net has exactly one line, whatever the order', () => {
    const w = solo();
    for (const x of [500, 100, 300, 420, 180, 900]) stand(w, EK.BATTERY, x);
    const g = gridOf(w, 0);
    expect(g.lines.length >> 1).toBe(g.nodes.length - new Set(g.net).size);
    expect(new Set(g.net).size).toBe(2);
  });

  it('rounds against a rival need no lines', () => {
    const w = solo(MODE.GOLD);
    stand(w, EK.TURBINE, 100);
    expect(powered(w, stand(w, EK.PUMP, 900))).toBe(true);
    expect(gridOf(w, 0).lines).toEqual([]);
  });

  it('a steam engine burns coal when the wind does not do, and only then', () => {
    const w = solo();
    while (wind(w) >= 15) w.tick++;
    const engine = stand(w, EK.ENGINE, 200);
    const idle = w.stock[CHUNK_KIND.COAL] = 2;
    const fire = (): void => {
      w.tick -= w.tick % 30;
      stepEngine(w, engine);
    };
    fire();
    expect(w.stock[CHUNK_KIND.COAL]).toBe(idle);
    const mills = [120, 140, 160, 180].map((x) => stand(w, EK.FOUNDRY, x));
    expect(mills.some((i) => powered(w, i))).toBe(false);
    w.off[0] = 1 << EK.ENGINE;
    fire();
    expect(w.stock[CHUNK_KIND.COAL]).toBe(idle);
    w.off[0] = 0;
    fire();
    expect(w.stock[CHUNK_KIND.COAL]).toBe(idle - 1);
    expect(mills.filter((i) => powered(w, i)).length).toBe(ENGINE_POWER);
    for (let i = 0; i < ENGINE_COAL; i++) stepEngine(w, engine);
    expect(w.ents.timer[engine]).toBe(0);
    expect(mills.some((i) => powered(w, i))).toBe(false);
  });
});
