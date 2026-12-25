import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { LOAM_SPAN } from '../src/data/config';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { addWorker } from '../src/sim/crew';
import { at, setCell } from '../src/sim/grid';
import { BTN, TOOL, makeInput, type InputFrame } from '../src/sim/input';
import { loamCells } from '../src/sim/loam';
import { startRound, tickWorld } from '../src/sim/sim';
import type { World } from '../src/sim/world';

/** A ledge that ends right of x 400 above a deep drop, with somebody on its brink. */
function ledge(loam = 3): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let y = 180; y < 420; y++) for (let x = 300; x < 700; x++) setCell(w, x, y, y >= 300 && (x < 400 || y > 400) ? MAT.GRANITE : MAT.SKY);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(398);
  w.ents.y[id] = Fx.of(294);
  w.ents.facing[id] = 1;
  w.stock[CHUNK_KIND.LOAM] = loam;
  return { w, id };
}
const tick = (w: World, n: number, o: Partial<InputFrame>): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), sel: TOOL.LOAM, ...o }]);
};
const loam = (w: World): number[][] => {
  const out: number[][] = [];
  for (let y = 180; y < 420; y++) for (let x = 300; x < 700; x++) if (at(w, x, y) === MAT.LOAM) out.push([x, y]);
  return out;
};
const HOLD = { buttons: BTN.ACTION };
const px = (w: World, id: number): number => Fx.floor(w.ents.x[id]);
const py = (w: World, id: number): number => Fx.floor(w.ents.y[id]);

describe('loam bridges', () => {
  it('lay what the outline showed, once, when the button is let go', () => {
    const { w, id } = ledge();
    tick(w, 5, HOLD);
    expect(loam(w)).toHaveLength(0);
    const shown = [...loamCells(w, id)].sort((a, b) => a - b);
    tick(w, 5, {});
    expect(loam(w).map(([x, y]) => y * 1024 + x)).toEqual(shown);
    expect(w.stock[CHUNK_KIND.LOAM]).toBe(2);
  });

  it('go on flush with the ground and can be walked', () => {
    const { w, id } = ledge();
    tick(w, 1, HOLD);
    tick(w, 1, {});
    expect(Math.min(...loam(w).map(([, y]) => y))).toBe(300);
    tick(w, 20, { dx: 64 });
    expect(px(w, id)).toBeGreaterThan(412);
    expect(py(w, id)).toBe(294);
    // The next one starts where the last one ends.
    tick(w, 1, HOLD);
    tick(w, 1, {});
    expect(Math.max(...loam(w).map(([x]) => x))).toBeGreaterThan(400 + LOAM_SPAN + 8);
  });

  it('swing to any angle while the worker stands still, and a ramp leads up', () => {
    const { w, id } = ledge();
    tick(w, 1, HOLD);
    tick(w, 11, { ...HOLD, dx: 45, dy: -45 });
    expect(px(w, id)).toBe(398);
    tick(w, 1, {});
    const top = Math.min(...loam(w).map(([, y]) => y));
    expect(top).toBeGreaterThan(282);
    expect(top).toBeLessThan(292);
    tick(w, 22, { dx: 64 });
    expect(py(w, id)).toBeLessThan(288);
  });

  it('go straight up, straight down and back', () => {
    for (const [dx, dy, test] of [
      [0, -64, (c: number[]) => c[1] < 278],
      [0, 64, (c: number[]) => c[1] > 322],
      [-64, 0, (c: number[]) => c[0] < 380],
    ] as const) {
      const { w } = ledge();
      if (dx < 0) for (let y = 300; y < 420; y++) for (let x = 340; x < 396; x++) setCell(w, x, y, MAT.SKY);
      if (dy > 0) for (let y = 300; y < 400; y++) for (let x = 392; x < 396; x++) setCell(w, x, y, MAT.SKY);
      tick(w, 40, { ...HOLD, dx, dy });
      tick(w, 1, { dx, dy });
      expect(loam(w).some(test as (c: number[]) => boolean)).toBe(true);
    }
  });

  it('follow a cursor at once', () => {
    const { w, id } = ledge();
    tick(w, 1, { ...HOLD, ax: 32, ay: -55 });
    const c = loamCells(w, id);
    expect(Math.min(...c.map((i) => i >> 10))).toBeLessThan(280);
  });

  it('are called off by another tool, and never wall anybody in', () => {
    const { w, id } = ledge();
    tick(w, 3, HOLD);
    tick(w, 1, { sel: TOOL.SHOVEL });
    tick(w, 3, {});
    expect(loam(w)).toHaveLength(0);
    expect(w.stock[CHUNK_KIND.LOAM]).toBe(3);

    const mate = addWorker(w, 0, 410, 294);
    tick(w, 1, { ...HOLD, dx: 45, dy: -30 });
    for (const i of loamCells(w, id)) {
      expect(Math.abs((i & 1023) - px(w, mate)) <= 3 && Math.abs((i >> 10) - py(w, mate)) <= 5).toBe(false);
    }
  });

  it('cost nothing where nothing fits, and need loam', () => {
    const { w, id } = ledge(1);
    w.ents.x[id] = Fx.of(350);
    tick(w, 2, HOLD);
    tick(w, 1, {});
    expect(w.stock[CHUNK_KIND.LOAM]).toBe(1);
    w.stock[CHUNK_KIND.LOAM] = 0;
    w.ents.x[id] = Fx.of(398);
    tick(w, 2, HOLD);
    tick(w, 1, {});
    expect(loam(w)).toHaveLength(0);
  });
});
