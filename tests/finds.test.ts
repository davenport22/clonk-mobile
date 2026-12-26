import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CHEST_COINS, GOLD_COINS, START_COINS } from '../src/data/config';
import { CHUNK_KIND, MAT, SOLID } from '../src/data/materials';
import { CMD } from '../src/sim/crew';
import { FIND } from '../src/sim/finds';
import { GEAR, PACK, RECIPES, hasGear } from '../src/sim/gear';
import { at, setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { spawnChunk } from '../src/sim/clonk';
import { shoulder } from '../src/sim/load';
import { startRound, tickWorld } from '../src/sim/sim';
import { EK, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

const start = (seed = 3): World => startRound({ seed, playerCount: 1, teamCount: 1, hazards: false }).world;
const run = (w: World, n: number, over: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...over }]);
};
const all = (w: World, what: number): number[] => Array.from(w.ents.kind).flatMap((k, i) => (k === EK.FIND && w.ents.item[i] === what ? [i] : []));

/** Puts a find of one kind into the earth right in front of the worker. */
function facing(what: number): { w: World; id: number; f: number } {
  const w = start();
  const id = w.playerEnt[0];
  const { x, y } = moveToSite(w, id);
  for (let yy = y - 20; yy < y; yy++) for (let xx = x + 8; xx < x + 24; xx++) setCell(w, xx, yy, MAT.EARTH);
  const f = all(w, what)[0];
  w.ents.x[f] = Fx.of(x + 14);
  w.ents.y[f] = Fx.of(y - 6);
  run(w, 5);
  return { w, id, f };
}
const dig = (w: World, n: number): void => run(w, n, { ax: 127, dx: 64, buttons: BTN.ACTION });

describe('what lies in the ground', () => {
  it('is there on every island, in the earth, some of it near the base', () => {
    for (const seed of [1, 5, 12, 31, 77]) {
      const w = start(seed);
      const hx = Fx.floor(w.ents.x[w.teamFlag[0]]);
      expect(all(w, FIND.FLINT).length, `flints ${seed}`).toBeGreaterThan(8);
      expect(all(w, FIND.NUGGET).length, `nuggets ${seed}`).toBeGreaterThan(3);
      expect(all(w, FIND.CHEST).length, `chests ${seed}`).toBeGreaterThan(0);
      expect(all(w, FIND.FLINT).some((i) => Math.abs(Fx.floor(w.ents.x[i]) - hx) <= 120)).toBe(true);
      const where = all(w, FIND.FLINT).map((i) => w.ents.y[i]);
      for (const i of all(w, FIND.FLINT)) expect(SOLID[at(w, Fx.floor(w.ents.x[i]), Fx.floor(w.ents.y[i]))]).toBe(1);
      run(w, 60);
      expect(all(w, FIND.FLINT).map((i) => w.ents.y[i])).toEqual(where);
    }
  });

  it('gives a flint to whoever digs it out, if there is room', () => {
    const { w, id, f } = facing(FIND.FLINT);
    const n = all(w, FIND.FLINT).length;
    w.pack.fill(GEAR.PROP, id * PACK, (id + 1) * PACK);
    dig(w, 60);
    expect(all(w, FIND.FLINT).length).toBe(n);
    w.pack[id * PACK] = GEAR.NONE;
    w.ents.x[id] = w.ents.x[f];
    w.ents.y[id] = w.ents.y[f] - Fx.of(4);
    run(w, 3);
    expect(w.ents.kind[f]).not.toBe(EK.FIND);
    expect(hasGear(w, id, GEAR.FLINT)).toBe(true);
  });

  it('gives gold that is carried home, and coins out of a chest', () => {
    const a = facing(FIND.NUGGET);
    dig(a.w, 60);
    expect(a.w.ents.item[a.w.ents.carry[a.id]]).toBe(CHUNK_KIND.GOLD);
    const b = facing(FIND.CHEST);
    dig(b.w, 60);
    expect(b.w.coins[0]).toBe(START_COINS + CHEST_COINS);
  });
});

describe('digging', () => {
  it('brings something to light in every material worth having', () => {
    for (const [mat, kind] of [[MAT.COAL, CHUNK_KIND.COAL], [MAT.ORE, CHUNK_KIND.ORE], [MAT.LOAM, CHUNK_KIND.LOAM], [MAT.BRIM, CHUNK_KIND.BRIM], [MAT.ROCK, CHUNK_KIND.STONE]]) {
      const { w, id } = facing(FIND.FLINT);
      for (const f of all(w, FIND.FLINT)) w.ents.kind[f] = EK.NONE;
      const x = Fx.floor(w.ents.x[id]);
      const y = Fx.floor(w.ents.y[id]);
      for (let yy = y - 14; yy < y + 7; yy++) for (let xx = x + 7; xx < x + 40; xx++) setCell(w, xx, yy, mat);
      dig(w, 160);
      const n = Array.from(w.ents.kind).filter((k, i) => k === EK.ITEM && w.ents.item[i] === kind).length;
      expect(n, `material ${mat}`).toBeGreaterThan(0);
      // Stones stay where they fall until somebody wants one.
      const carry = w.ents.carry[id];
      if (kind !== CHUNK_KIND.STONE) expect(w.ents.item[carry]).toBe(kind);
      else {
        expect(carry).toBe(-1);
        const s = Array.from(w.ents.kind).findIndex((k, i) => k === EK.ITEM && w.ents.item[i] === kind);
        w.ents.x[id] = w.ents.x[s];
        run(w, 1, { buttons: BTN.THROW });
        expect(w.ents.item[w.ents.carry[id]]).toBe(kind);
      }
    }
  });
});

describe('gold at home', () => {
  it('counts, and pays for things at the base', () => {
    const w = start();
    const id = w.playerEnt[0];
    run(w, 10);
    shoulder(w, id, spawnChunk(w, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), CHUNK_KIND.GOLD));
    run(w, 1, { buttons: BTN.THROW });
    expect(w.gold[0]).toBe(1);
    expect(w.coins[0]).toBe(START_COINS + GOLD_COINS);
    const had = w.gear[GEAR.STICK];
    run(w, 1, { cmd: CMD.MAKE, seq: 1, cx: GEAR.STICK, cy: 2 });
    // One into the pack, the other on the shelf.
    expect(hasGear(w, id, GEAR.STICK)).toBe(true);
    expect(w.gear[GEAR.STICK]).toBe(had + 1);
    expect(w.coins[0]).toBe(START_COINS + GOLD_COINS - RECIPES[GEAR.STICK].coins);
  });
});
