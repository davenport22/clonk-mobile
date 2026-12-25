import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { CMD } from '../src/sim/crew';
import { explode } from '../src/sim/explode';
import { setCell } from '../src/sim/grid';
import { makeInput, type InputFrame } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { stateHash } from '../src/sim/hash';
import { EF, EK, type World } from '../src/sim/world';

/** A granite basin of water, x 400 to 600, surface at y 300, with a worker on its left shore. */
function lake(wood = 5): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let y = 180; y < 360; y++) {
    for (let x = 340; x < 660; x++) {
      const basin = x >= 400 && x <= 600 && y < 340;
      setCell(w, x, y, y < 297 ? MAT.SKY : basin ? (y >= 300 ? MAT.WATER : MAT.SKY) : MAT.GRANITE);
    }
  }
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(392);
  w.ents.y[id] = Fx.of(291);
  w.ents.facing[id] = 1;
  w.stock[CHUNK_KIND.WOOD] = wood;
  return { w, id };
}
const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
const boatOf = (w: World): number => w.ents.kind.indexOf(EK.BOAT);
const px = (w: World, id: number): number => Fx.floor(w.ents.x[id]);
const py = (w: World, id: number): number => Fx.floor(w.ents.y[id]);
const launch = { cmd: CMD.MARK, seq: 7, cx: EK.BOAT };

describe('the boat', () => {
  it('takes three wood and open water', () => {
    const { w, id } = lake();
    tick(w, 2, launch);
    expect(boatOf(w)).toBeGreaterThan(0);
    expect(w.stock[CHUNK_KIND.WOOD]).toBe(2);
    const poor = lake(2);
    tick(poor.w, 2, launch);
    expect(boatOf(poor.w)).toBe(-1);
    const dry = lake();
    dry.w.ents.facing[dry.id] = -1;
    tick(dry.w, 2, launch);
    expect([boatOf(dry.w), dry.w.stock[CHUNK_KIND.WOOD]]).toEqual([-1, 5]);
    expect(id).toBeGreaterThanOrEqual(0);
  });

  it('is boarded from the shore, crosses the lake dry and faster than a swimmer, and is left on the far side', () => {
    const { w, id } = lake();
    tick(w, 2, launch);
    const boat = boatOf(w);
    let wet = 0;
    let n = 0;
    while (px(w, id) < 580 && n < 400) {
      tick(w, 1, { dx: 64 });
      if ((w.ents.flags[id] & EF.IN_WATER) !== 0) wet++;
      n++;
    }
    expect(wet).toBe(0);
    expect(n).toBeLessThan(165);
    expect(Math.abs(px(w, boat) - px(w, id))).toBeLessThan(12);
    tick(w, 90, { dx: 64 });
    expect(px(w, id)).toBeGreaterThan(604);
    expect(py(w, id)).toBeLessThan(300);
    expect(px(w, boat)).toBeLessThan(596);
    const there = px(w, boat);
    tick(w, 60);
    expect(px(w, boat)).toBe(there);
  });

  it('is climbed into from the water, jumped off, and left over the side', () => {
    const { w, id } = lake();
    tick(w, 2, launch);
    const boat = boatOf(w);
    w.ents.x[id] = w.ents.x[boat];
    w.ents.y[id] = Fx.of(308);
    tick(w, 40, { dy: -64 });
    expect(300 - py(w, id)).toBe(7);
    tick(w, 1);
    tick(w, 4, { dy: -64 });
    expect(300 - py(w, id)).toBeGreaterThan(12);
    tick(w, 60);
    expect(300 - py(w, id)).toBe(7);
    tick(w, 40, { dy: 64 });
    expect(w.ents.flags[id] & EF.IN_WATER).not.toBe(0);
  });

  it('is boarded by swimming at it', () => {
    const { w, id } = lake();
    tick(w, 2, launch);
    const boat = boatOf(w);
    w.ents.x[boat] = Fx.of(480);
    w.ents.x[id] = Fx.of(462);
    w.ents.y[id] = Fx.of(304);
    tick(w, 60, { dx: 64 });
    expect(300 - py(w, id)).toBe(7);
    expect(px(w, boat)).toBeGreaterThan(481);
  });

  it('sinks and rises with the water, survives a save, and not a charge', () => {
    const { w } = lake();
    tick(w, 2, launch);
    const boat = boatOf(w);
    for (let y = 300; y < 306; y++) for (let x = 400; x <= 600; x++) setCell(w, x, y, MAT.SKY);
    tick(w, 60);
    expect(py(w, boat)).toBe(306);
    expect(stateHash(deserialize(serialize(w)))).toBe(stateHash(w));
    explode(w, px(w, boat), py(w, boat), 0, 12);
    expect(boatOf(w)).toBe(-1);
  });
});
