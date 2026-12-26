import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { shoulder } from '../src/sim/load';
import { spawnChunk } from '../src/sim/clonk';
import { startRound, tickWorld } from '../src/sim/sim';
import { EF, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

const run = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
/** Throws a stone, takes it out of the air and drops it on the thrower from above. */
function overhead(full: boolean): { w: World; id: number; rock: number; ground: number } {
  const w = startRound({ seed: 3, playerCount: 1, teamCount: 1, hazards: false }).world;
  const id = w.playerEnt[0];
  const { x, y } = moveToSite(w, id);
  for (let yy = y - 60; yy < y; yy++) for (let xx = x - 40; xx < x + 60; xx++) setCell(w, xx, yy, MAT.SKY);
  run(w, 5);
  const rock = spawnChunk(w, x, y - 6, CHUNK_KIND.STONE);
  shoulder(w, id, rock);
  run(w, 1, { buttons: BTN.THROW });
  expect(w.ents.flags[rock] & EF.THROWN).not.toBe(0);
  run(w, 5);
  // It leaves the hand without harm.
  expect(w.ents.hp[id]).toBe(100);
  expect(w.ents.carry[id]).toBe(-1);
  if (full) shoulder(w, id, spawnChunk(w, x, y - 6, CHUNK_KIND.COAL));
  w.ents.x[rock] = w.ents.x[id];
  w.ents.y[rock] = Fx.of(y - 45);
  w.ents.vx[rock] = 0;
  w.ents.vy[rock] = Fx.of(1);
  run(w, 40);
  return { w, id, rock, ground: y };
}

describe('a throw that comes back', () => {
  it('is caught with a free hand', () => {
    const { w, id, rock } = overhead(false);
    expect(w.ents.carry[id]).toBe(rock);
    expect(w.ents.hp[id]).toBe(100);
  });

  it('hits whoever has no hand free, once', () => {
    const { w, id, rock } = overhead(true);
    expect(w.ents.carry[id]).not.toBe(rock);
    expect(w.ents.hp[id]).toBeLessThan(100);
    expect(w.ents.hp[id]).toBeGreaterThan(70);
  });
});
