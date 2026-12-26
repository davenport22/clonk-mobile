import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { GRID_W, HAND_SAW_TICKS, SAW_PERIOD, SAW_PRICE, START_COINS } from '../src/data/config';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { GEAR, giveGear, hasGear } from '../src/sim/gear';
import { CMD, addWorker } from '../src/sim/crew';
import { setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { dragged, onSaw } from '../src/sim/trunk';
import { EK, spawn, teamStock, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

const run = (w: World, n: number, over: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...over }]);
};
const all = (w: World, kind: number): number[] => Array.from(w.ents.kind).flatMap((k, i) => (k === kind ? [i] : []));
const wood = (w: World): number => teamStock(w, 0, CHUNK_KIND.WOOD);

/** A worker on level ground beside a tree of its own. */
function grove(): { w: World; id: number; x: number; ground: number } {
  const w = startRound({ seed: 3, playerCount: 1, teamCount: 1, hazards: false }).world;
  const id = w.playerEnt[0];
  const { x, y } = moveToSite(w, id);
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.FIND) w.ents.kind[i] = EK.NONE;
  for (let xx = x - 80; xx <= x + 80; xx++) {
    for (let yy = y - 40; yy < y; yy++) setCell(w, xx, yy, MAT.SKY);
    for (let yy = y; yy < y + 30; yy++) setCell(w, xx, yy, MAT.EARTH);
  }
  for (let yy = y - 30; yy < y; yy++) for (let xx = x + 8; xx < x + 12; xx++) setCell(w, xx, yy, MAT.WOOD);
  run(w, 5);
  return { w, id, x, ground: y };
}

function felled(): ReturnType<typeof grove> & { trunk: number } {
  const g = grove();
  for (let i = 0; i < 300 && all(g.w, EK.TRUNK).length === 0; i++) run(g.w, 1, { dx: 64, ax: 64, buttons: BTN.ACTION | BTN.CHOP });
  run(g.w, 60);
  return { ...g, trunk: all(g.w, EK.TRUNK)[0] };
}

function mill(w: World, x: number, ground: number): number {
  const id = spawn(w, EK.SAWMILL);
  w.ents.x[id] = Fx.of(x);
  w.ents.y[id] = Fx.of(ground - 9);
  return id;
}

const logs = (w: World): number => all(w, EK.ITEM).filter((i) => w.ents.item[i] === CHUNK_KIND.WOOD).length;

describe('the hand saw', () => {
  it('is bought at the base for a few coins and goes straight into the pack', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1, hazards: false }).world;
    const id = w.playerEnt[0];
    run(w, 1, { cmd: CMD.MAKE, seq: 1, cx: GEAR.SAW });
    expect(hasGear(w, id, GEAR.SAW)).toBe(true);
    expect(w.coins[0]).toBe(START_COINS - SAW_PRICE);
    w.coins[0] = SAW_PRICE - 1;
    run(w, 1, { cmd: CMD.MAKE, seq: 2, cx: GEAR.SAW });
    expect(w.coins[0]).toBe(SAW_PRICE - 1);
    expect(w.gear[GEAR.SAW]).toBe(0);
  });

  it('takes one log after another off a trunk, and time for each', () => {
    const { w, id, trunk, x, ground } = felled();
    const n = w.ents.hp[trunk];
    const soil = (): number[] => Array.from({ length: 900 }, (_, i) => w.mat[(ground + Math.floor(i / 60)) * GRID_W + x - 30 + (i % 60)]);
    // Without one nothing happens, and nothing gets dug up either.
    const before = soil();
    run(w, HAND_SAW_TICKS * 2, { buttons: BTN.ACTION | BTN.CHOP });
    expect(w.ents.hp[trunk]).toBe(n);
    expect(soil()).toEqual(before);
    giveGear(w, id, GEAR.SAW);
    run(w, HAND_SAW_TICKS - 2, { buttons: BTN.ACTION | BTN.CHOP });
    expect(logs(w)).toBe(0);
    run(w, 4, { buttons: BTN.ACTION | BTN.CHOP });
    expect(logs(w)).toBe(1);
    expect(w.ents.hp[trunk]).toBe(n - 1);
    for (let i = 0; i < 40 && all(w, EK.TRUNK).length > 0; i++) run(w, HAND_SAW_TICKS >> 1, { buttons: BTN.ACTION | BTN.CHOP });
    expect(all(w, EK.TRUNK).length).toBe(0);
    expect(logs(w)).toBe(n);
  });

  it('is used by the crew without being told how', () => {
    const { w, x, ground } = felled();
    const mate = addWorker(w, 0, x, ground - 8);
    giveGear(w, mate, GEAR.SAW);
    run(w, 1500, { cmd: CMD.WORK, seq: 1 });
    expect(wood(w)).toBeGreaterThan(0);
  });
});

describe('a tree', () => {
  it('is not brought down by digging past it or under it', () => {
    const { w, id, x, ground } = grove();
    giveGear(w, id, GEAR.SAW);
    const trunk = (): number => {
      let n = 0;
      for (let y = ground - 30; y < ground; y++) for (let xx = x + 8; xx < x + 12; xx++) if (w.mat[y * GRID_W + xx] === MAT.WOOD) n++;
      return n;
    };
    expect(trunk()).toBe(120);
    run(w, 40, { dx: 64, ax: 64, ay: 64, buttons: BTN.ACTION });
    run(w, 60, { dx: 64, ax: 64, buttons: BTN.ACTION });
    let gone = 0;
    for (let xx = x + 6; xx < x + 14; xx++) for (let y = ground; y < ground + 20; y++) if (w.mat[y * GRID_W + xx] === MAT.SKY) gone++;
    expect(gone).toBeGreaterThan(20);
    expect(trunk()).toBe(120);
    expect(all(w, EK.TRUNK).length).toBe(0);
  });
});

describe('a felled tree', () => {
  it('stays lying as one trunk, away from the axe, and is no wood yet', () => {
    const { w, x, trunk } = felled();
    expect(all(w, EK.TRUNK).length).toBe(1);
    expect(all(w, EK.ITEM).length).toBe(0);
    expect(wood(w)).toBe(0);
    expect(w.ents.hp[trunk]).toBeGreaterThanOrEqual(2);
    expect(Fx.floor(w.ents.x[trunk])).toBeGreaterThan(x + 8);
    // Walking over it leaves it where it is.
    const at = w.ents.x[trunk];
    run(w, 60, { dx: 64 });
    expect(w.ents.x[trunk]).toBe(at);
  });

  it('is taken hold of and let go with one key, and drags along at a walk', () => {
    const { w, id, trunk } = felled();
    run(w, 1, { buttons: BTN.THROW });
    expect(dragged(w, id)).toBe(trunk);
    const from = Fx.floor(w.ents.x[id]);
    run(w, 60, { dx: -64 });
    const went = from - Fx.floor(w.ents.x[id]);
    expect(went).toBeGreaterThan(40);
    expect(went).toBeLessThanOrEqual(62);
    run(w, 1, { buttons: BTN.THROW });
    expect(dragged(w, id)).toBe(-1);
    run(w, 20);
    expect(Math.abs(Fx.floor(w.ents.x[trunk] - w.ents.x[id]))).toBeLessThan(20);
  });

  it('becomes wood at a sawmill, piece by piece', () => {
    const { w, x, ground, trunk } = felled();
    const n = w.ents.hp[trunk];
    const m = mill(w, x - 50, ground);
    run(w, 60);
    expect(all(w, EK.TRUNK).length).toBe(1);
    run(w, 1, { buttons: BTN.THROW });
    run(w, 60, { dx: -64 });
    // Only once it is let go.
    expect(onSaw(w, m)).toBe(0);
    run(w, 1, { buttons: BTN.THROW });
    run(w, 10);
    expect(onSaw(w, m)).toBe(n + 1);
    expect(all(w, EK.TRUNK).length).toBe(0);
    run(w, SAW_PERIOD * 3 * (n + 1) + 10);
    expect(wood(w)).toBe(n + 1);
  });

  it('is brought in by the crew, and is the same after a save', () => {
    const { w, x, ground } = felled();
    mill(w, x - 50, ground);
    addWorker(w, 0, x, ground - 8);
    const c = deserialize(serialize(w));
    for (const v of [w, c]) run(v, 900, { cmd: CMD.WORK, seq: 1 });
    expect(wood(w)).toBeGreaterThan(0);
    expect(stateHash(c)).toBe(stateHash(w));
  });
});
