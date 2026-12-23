import * as Fx from '../src/fx/fx';
import { GRID_W } from '../src/data/config';
import { MAT } from '../src/data/materials';
import { setCell } from '../src/sim/grid';
import { HH } from '../src/sim/clonk';
import type { World } from '../src/sim/world';

/**
 * Stands a worker on a level earth platform well clear of its base, whose
 * foundation can be neither dug nor built on.
 */
export function moveToSite(w: World, id: number): { x: number; y: number } {
  const e = w.ents;
  const bx = Fx.floor(e.x[id]);
  const x = bx + (bx < GRID_W >> 1 ? 90 : -90);
  const ground = Fx.floor(e.y[id]) + 10;
  for (let xx = x - 24; xx <= x + 24; xx++) {
    for (let y = ground - 40; y < ground; y++) setCell(w, xx, y, MAT.SKY);
    for (let y = ground; y < ground + 60; y++) setCell(w, xx, y, MAT.EARTH);
  }
  e.x[id] = Fx.of(x);
  e.y[id] = Fx.of(ground - HH - 1);
  e.vx[id] = 0;
  e.vy[id] = 0;
  return { x, y: ground };
}
