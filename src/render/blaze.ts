/**
 * Fire as the eye takes it in: the burning cells smeared into one soft heat
 * map that reaches up above them, from which the terrain shader draws
 * tongues of flame. Only for show, like falls.ts.
 */

import { GRID_H, GRID_W } from '../data/config';
import { MAT, SOLID } from '../data/materials';

/** How far flames stand above what burns. */
const RISE = 9;

export class Blaze {
  /** 0 to 255, one value per cell. */
  readonly out = new Uint8Array(GRID_W * GRID_H);
  private readonly level = new Float32Array(GRID_W * GRID_H);
  private readonly want = new Float32Array(GRID_W * GRID_H);
  /** What the last step wrote: left, top, right, bottom, the last two past the end. */
  last = [0, 0, 0, 0];

  /** Cells of burning trees that show flames on top of what the grid says burns. */
  trees: number[] = [];

  /** Looks through the view again. Returns whether anything is to be uploaded. */
  step(mat: Uint8Array, vx0: number, vy0: number, vx1: number, vy1: number): boolean {
    const x0 = Math.max(2, vx0 - 6);
    const y0 = Math.max(RISE, vy0 - 4);
    const x1 = Math.min(GRID_W - 2, vx1 + 6);
    const y1 = Math.min(GRID_H - 1, vy1 + RISE);
    let [l, t, r, b] = this.last;
    const old = r > l;
    if (!old) [l, t, r, b] = [GRID_W, GRID_H, 0, 0];
    const { want, level, out } = this;
    if (old) for (let y = t; y < b; y++) want.fill(0, y * GRID_W + l, y * GRID_W + r);
    let any = false;
    let sx = 0;
    let sy = 0;
    let n = 0;
    const alight = new Set(this.trees);
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * GRID_W + x0; x < x1; x++, i++) {
        if (mat[i] !== MAT.FIRE && (alight.size === 0 || !alight.has(i))) continue;
        any = true;
        sx += x;
        sy += y;
        n++;
        l = Math.min(l, x - 2);
        r = Math.max(r, x + 3);
        t = Math.min(t, y - RISE);
        b = Math.max(b, y + 1);
        for (let k = 0; k <= RISE; k++) {
          const j = i - k * GRID_W;
          if (k > 0 && SOLID[mat[j]] === 1) break;
          const heat = 1 - k / (RISE + 1);
          // Narrower the higher it gets.
          const wide = k < 3 ? 2 : k < 7 ? 1 : 0;
          for (let d = -wide; d <= wide; d++) {
            const v = heat * (d === 0 ? 1 : d === 1 || d === -1 ? 0.72 : 0.36);
            if (v > want[j + d]) want[j + d] = v;
          }
        }
      }
    }
    if (n > 0) {
      this.x += (sx / n - this.x) * (this.size > 1 ? 0.2 : 1);
      this.y += (sy / n - this.y) * (this.size > 1 ? 0.2 : 1);
    }
    this.size += (n - this.size) * 0.15;
    if (!any && !old) return false;
    let alive = false;
    for (let y = t; y < b; y++) {
      for (let x = l, i = y * GRID_W + l; x < r; x++, i++) {
        level[i] += (want[i] - level[i]) * (want[i] > level[i] ? 0.4 : 0.16);
        if (level[i] < 0.01) level[i] = 0;
        else alive = true;
        out[i] = level[i] * 255;
      }
    }
    // One more upload clears the last of it.
    this.box = [l, t, r, b];
    this.last = alive ? this.box : [0, 0, 0, 0];
    return true;
  }

  /** Middle of what burns in the view, and how many cells do: for the light it throws. */
  x = 0;
  y = 0;
  size = 0;

  /** The part to upload. */
  box = [0, 0, 0, 0];
}
