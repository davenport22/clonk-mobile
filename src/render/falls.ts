/**
 * Falling water as the eye takes it in.
 *
 * The simulation moves single cells, with gaps between them that change every
 * tick. Drawn as they lie they flicker as dashes. This keeps a soft map of
 * where water is on its way down, smeared along the fall and over a few
 * frames, and the terrain shader paints one running ribbon wherever it is not
 * nought. Only for show: nothing here goes back into the simulation.
 */

import { GRID_H, GRID_W } from '../data/config';
import { MAT } from '../data/materials';

/** Cells of fall smeared together, upward and downward. */
const REACH = 5;
/** Longest run of water that can hang in the air and still count as falling. */
const RUN = 14;

export class Falls {
  /** 0 to 255, one value per cell. */
  readonly out = new Uint8Array(GRID_W * GRID_H);
  private readonly level = new Float32Array(GRID_W * GRID_H);
  private readonly now = new Float32Array(GRID_W * GRID_H);
  private readonly mid = new Float32Array(GRID_W * GRID_H);
  /** The part of the map in use: left, top, right, bottom, the last two past the end. */
  readonly box = [0, 0, 0, 0];

  /** Looks through the view again. Returns whether anything is to be uploaded. */
  step(mat: Uint8Array, vx0: number, vy0: number, vx1: number, vy1: number): boolean {
    const x0 = Math.max(4, vx0 - 8);
    const y0 = Math.max(RUN, vy0 - 8);
    const x1 = Math.min(GRID_W - 4, vx1 + 8);
    const y1 = Math.min(GRID_H - 4, vy1 + 8);
    const [bx0, by0, bx1, by1] = this.box;
    let l = GRID_W;
    let t = GRID_H;
    let r = 0;
    let b = 0;
    const found: number[] = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = y * GRID_W + x0; x < x1; x++, i++) {
        // The low end of a run, with a real gap below and not just a bubble.
        if (mat[i] !== MAT.WATER || mat[i + GRID_W] === MAT.WATER) continue;
        let n = 1;
        while (n < RUN + 30 && y - n > 0 && mat[i - n * GRID_W] === MAT.WATER) n++;
        const hangs = mat[i + GRID_W] === MAT.SKY && mat[i + 2 * GRID_W] === MAT.SKY && n <= RUN;
        // Or a thread that has come down already: tall, thin, air beside it.
        if (!hangs && !(n >= 6 && this.thin(mat, i - (n >> 1) * GRID_W))) continue;
        found.push(i, n);
        if (x < l) l = x;
        if (x >= r) r = x + 1;
        if (y - n < t) t = y - n;
        if (y >= b) b = y + 1;
      }
    }
    if (found.length === 0 && bx1 <= bx0) return false;
    l = Math.max(0, Math.min(l - 3, bx1 > bx0 ? bx0 : GRID_W));
    t = Math.max(0, Math.min(t - REACH, by1 > by0 ? by0 : GRID_H));
    r = Math.min(GRID_W, Math.max(r + 3, bx1));
    b = Math.min(GRID_H, Math.max(b + REACH, by1));
    const { now, mid, level, out } = this;
    for (let y = t; y < b; y++) now.fill(0, y * GRID_W + l, y * GRID_W + r);
    for (let k = 0; k < found.length; k += 2) for (let n = 0; n < found[k + 1]; n++) now[found[k] - n * GRID_W] = 1;
    // Along the fall first, but never through the ground.
    for (let x = l; x < r; x++) {
      for (let y = t; y < b; y++) {
        const i = y * GRID_W + x;
        const here = mat[i];
        if (here !== MAT.SKY && here !== MAT.WATER) {
          mid[i] = 0;
          continue;
        }
        let sum = now[i];
        let all = 1;
        for (let k = 1; k <= REACH && y - k >= 0; k++) {
          const m = mat[i - k * GRID_W];
          if (m !== MAT.SKY && m !== MAT.WATER) break;
          sum += now[i - k * GRID_W];
          all++;
        }
        for (let k = 1; k <= REACH && y + k < GRID_H; k++) {
          const m = mat[i + k * GRID_W];
          if (m !== MAT.SKY && m !== MAT.WATER) break;
          sum += now[i + k * GRID_W];
          all++;
        }
        mid[i] = sum / all;
      }
    }
    // Then across, and over time: quick to appear, slower to go.
    let any = false;
    for (let y = t; y < b; y++) {
      for (let x = Math.max(l, 2), i = y * GRID_W + x; x < Math.min(r, GRID_W - 2); x++, i++) {
        const want = mid[i] * 0.4 + (mid[i - 1] + mid[i + 1]) * 0.22 + (mid[i - 2] + mid[i + 2]) * 0.08;
        level[i] += (want - level[i]) * (want > level[i] ? 0.3 : 0.12);
        if (level[i] < 0.006) level[i] = 0;
        else any = true;
        out[i] = Math.min(255, level[i] * 255);
      }
    }
    this.box[0] = any ? l : 0;
    this.box[1] = any ? t : 0;
    this.box[2] = any ? r : 0;
    this.box[3] = any ? b : 0;
    this.last = [l, t, r, b];
    return true;
  }

  /** What the last step wrote. */
  last = [0, 0, 0, 0];

  private thin(mat: Uint8Array, i: number): boolean {
    let wide = 1;
    let air = false;
    for (const d of [-1, 1]) {
      let k = 1;
      while (k < 8 && mat[i + d * k] === MAT.WATER) k++;
      wide += k - 1;
      if (mat[i + d * k] === MAT.SKY) air = true;
    }
    return air && wide <= 6;
  }
}
