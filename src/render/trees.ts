import { GRID_H, GRID_W, LAND_LEVEL } from '../data/config';
import { MAT } from '../data/materials';
import { coldness } from '../sim/season';
import { CLIMATE, climateOf } from '../sim/climate';
import { EK, type World } from '../sim/world';
import type { Atlas, Rect } from './atlas';
import type { Particles } from './particles';
import type { SpriteBatch } from './sprites';

/**
 * Trees as they are seen.
 *
 * To the rules a tree is a column of wood with leaves about its top, cells in
 * the grid like any other. Drawn cell by cell that never looked like more than
 * a lollipop, so here each one is found in the grid, by its foot, and a painted
 * tree of its size put in its place. When the foot goes the painting topples.
 */

/** Atlas pixels per world pixel. */
const TS = 7;
const TW = 48;
const TH = 57;
const FOOT = 2;
/** Height of a painted tree, foot to top, world px. */
const FULL = 50;
const OAK = [0, 1, 2];
const BIRCH = [3, 4];
const FIR = [5, 6];
const SNOWFIR = [7, 8];
const PINE = [9];
const PALM = [10, 11];
const BARE = [12, 13];
const VARIANTS = 14;
const COLS = 6;

// --- painting ----------------------------------------------------------------

type G = CanvasRenderingContext2D;
type P = [number, number];

function dice(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const hex = (c: string): number[] => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));

/** A colour from a ramp of them, t from 0 to 1. */
function ramp(cols: number[][], t: number): string {
  const v = Math.max(0, Math.min(0.9999, t)) * (cols.length - 1);
  const k = Math.floor(v);
  const c = cols[k].map((a, i) => Math.round(a + (cols[k + 1][i] - a) * (v - k)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

const OAK_LEAF = ['#14301c', '#23502a', '#3a7431', '#649a3d', '#9fc256', '#d3df86'].map(hex);
const BIRCH_LEAF = ['#2a4a22', '#4b7a31', '#76a63f', '#a9c953', '#dbe688'].map(hex);
const FIR_LEAF = ['#0c2320', '#17392c', '#285640', '#437755', '#74a074'].map(hex);
const PINE_LEAF = ['#10291f', '#1e462f', '#356840', '#5b8c50', '#98b56b'].map(hex);
const PALM_LEAF = ['#24421c', '#3d6b28', '#65953a', '#9dbb52', '#d8d987'].map(hex);

interface Bark {
  dark: string;
  mid: string;
  light: string;
}
const OAK_BARK: Bark = { dark: '#2c1d13', mid: '#5b4029', light: '#94714c' };
const FIR_BARK: Bark = { dark: '#261a14', mid: '#4a3427', light: '#7a5a43' };
const PINE_BARK: Bark = { dark: '#40210f', mid: '#8a4c27', light: '#cc8347' };
const BIRCH_BARK: Bark = { dark: '#8b8a86', mid: '#d5d2c8', light: '#fbf8ee' };
const DEAD_BARK: Bark = { dark: '#1a1412', mid: '#3c312b', light: '#6f6056' };

/** A limb along a bent line, thick at the start and thin at the end, round and rough. */
function limb(g: G, r: () => number, pts: P[], w0: number, w1: number, bark: Bark): void {
  const at = (t: number): P => {
    const v = Math.min(0.9999, t) * (pts.length - 1);
    const k = Math.floor(v);
    const u = v - k;
    const p0 = pts[Math.max(0, k - 1)];
    const p1 = pts[k];
    const p2 = pts[k + 1];
    const p3 = pts[Math.min(pts.length - 1, k + 2)];
    const c = (a: number, b: number, d: number, f: number): number =>
      0.5 * (2 * b + (d - a) * u + (2 * a - 5 * b + 4 * d - f) * u * u + (3 * b - a - 3 * d + f) * u * u * u);
    return [c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])];
  };
  const n = 40;
  const left: P[] = [];
  const right: P[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const [x, y] = at(t);
    const [x2, y2] = at(Math.min(0.9999, t + 0.02));
    const [x1, y1] = at(Math.max(0, t - 0.02));
    const l = Math.hypot(x2 - x1, y2 - y1) || 1;
    const nx = -(y2 - y1) / l;
    const ny = (x2 - x1) / l;
    const w = (w0 + (w1 - w0) * Math.pow(t, 0.8)) * 0.5 * (0.94 + r() * 0.12);
    left.push([x + nx * w, y + ny * w]);
    right.push([x - nx * w, y - ny * w]);
  }
  const outline = (): void => {
    g.beginPath();
    left.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    for (let i = n; i >= 0; i--) g.lineTo(right[i][0], right[i][1]);
    g.closePath();
  };
  outline();
  g.fillStyle = bark.mid;
  g.fill();
  g.save();
  outline();
  g.clip();
  // Furrows along the limb: dark on the side away from the sun, light towards it.
  for (let s = 0; s < 26; s++) {
    const side = r();
    const from = Math.floor(r() * n * 0.9);
    const to = Math.min(n, from + 3 + Math.floor(r() * 10));
    const lit = side > 0.62 ? bark.light : side < 0.42 ? bark.dark : bark.mid;
    g.strokeStyle = lit;
    g.globalAlpha = 0.35 + r() * 0.4;
    g.lineWidth = Math.max(0.12, w0 * (0.07 + r() * 0.09));
    g.beginPath();
    for (let i = from; i <= to; i++) {
      // Whichever edge lies to the right is the sunny one.
      const [a, b] = left[i][0] < right[i][0] ? [left[i], right[i]] : [right[i], left[i]];
      const u = side + Math.sin(i * 0.9 + s) * 0.03;
      const p: P = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      if (i === from) g.moveTo(p[0], p[1]);
      else g.lineTo(p[0], p[1]);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
  g.restore();
}

/** Roots running out into the ground at the foot. */
function roots(g: G, r: () => number, w: number, bark: Bark): void {
  for (const d of [-1, 1, -0.45, 0.5]) limb(g, r, [[d * w * 0.15, -2.6], [d * w * 0.5, -0.9], [d * w * 1.15, 0.7]], w * 0.55, 0.3, bark);
}

/**
 * A ball of leaves: many small ones, the ones behind and below dark, the ones
 * up and to the right catching the sun. `high` lifts the whole ball's tone.
 */
function leaves(g: G, r: () => number, cx: number, cy: number, rx: number, ry: number, high: number, cols: number[][], size: number, thick = 1): void {
  const n = Math.round(rx * ry * 8.5 * thick);
  const all: Array<[number, number, number]> = [];
  for (let k = 0; k < n; k++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * (0.92 + r() * 0.16);
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;
    all.push([x, y, 0.4 + 0.3 * x * 0.8 - 0.42 * y + (r() - 0.5) * 0.3 + high]);
  }
  all.sort((p, q) => p[2] - q[2]);
  for (const [x, y, lit] of all) {
    g.fillStyle = ramp(cols, lit);
    g.beginPath();
    const s = size * (0.7 + r() * 0.6);
    g.ellipse(cx + x * rx, cy + y * ry, s, s * 0.58, r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
}

function oak(g: G, r: () => number): void {
  const lean = (r() - 0.5) * 5;
  const wide = 0.86 + r() * 0.3;
  const top: P = [lean, -31];
  const trunk: P[] = [[0, 0], [lean * 0.1 + (r() - 0.5) * 1.6, -9], [lean * 0.6, -19], top];
  // The far side of the crown shows between the near boughs.
  leaves(g, r, lean, -32, 13 * wide, 10, -0.36, OAK_LEAF, 0.85, 0.8);
  roots(g, r, 5, OAK_BARK);
  limb(g, r, trunk, 4.6, 1.8, OAK_BARK);
  const boughs: Array<[number, number, number]> = [[-10, -25, 13], [11, -27, 15], [-6, -36, 18], [7, -38, 20], [-13, -31, 17], [13, -33, 18]];
  for (const [x, y, from] of boughs) {
    const y0 = -from;
    limb(g, r, [[lean * (from / 31), y0], [lean * 0.7 + x * 0.45 * wide, y0 + (y - y0) * 0.35], [lean + x * wide, y]], 1.9, 0.5, OAK_BARK);
  }
  const balls: Array<[number, number, number, number, number]> = [
    [-11, -26, 6.2, 4.6, -0.12], [11.5, -27, 6.4, 4.8, -0.06], [0, -28, 6.5, 4.4, -0.2], [-13, -33, 6, 5, -0.02], [13.5, -34, 5.8, 4.8, 0.08],
    [-5, -35, 7.5, 5.6, 0], [6, -36, 7.6, 5.8, 0.06], [-7.5, -41.5, 6.4, 5, 0.1], [7, -43, 6.6, 5, 0.18], [0, -46, 6.4, 4.4, 0.2],
  ];
  for (const [x, y, rx, ry, h] of balls) {
    leaves(g, r, lean + x * wide + (r() - 0.5) * 2.4, y + (r() - 0.5) * 2, rx * (0.85 + r() * 0.3), ry * (0.9 + r() * 0.25), h, OAK_LEAF, 0.72);
  }
}

function birch(g: G, r: () => number): void {
  const lean = (r() - 0.5) * 6;
  leaves(g, r, lean, -34, 8.5, 12, -0.22, BIRCH_LEAF, 0.6, 0.45);
  roots(g, r, 3, BIRCH_BARK);
  const mid = lean * 0.3 + (r() - 0.5) * 2;
  limb(g, r, [[0, 0], [mid, -16], [lean * 0.8, -32], [lean, -47]], 2.7, 0.5, BIRCH_BARK);
  // The dark scars that make a birch a birch.
  for (let k = 0; k < 13; k++) {
    const t = 0.04 + (k / 13) * 0.62;
    const w = 2.6 - t * 2;
    const x = t < 0.35 ? (mid * t) / 0.35 : mid + (lean * 0.8 - mid) * ((t - 0.35) / 0.33);
    g.fillStyle = 'rgba(38,33,30,0.85)';
    g.beginPath();
    g.ellipse(x + (r() - 0.5) * w * 0.7, -47 * t, w * (0.18 + r() * 0.24), 0.2 + r() * 0.16, 0.05, 0, Math.PI * 2);
    g.fill();
  }
  for (let k = 0; k < 15; k++) {
    const t = k / 15;
    const side = k % 2 ? 1 : -1;
    const y = -20 - t * 26;
    const reach = (9.5 - 7 * Math.abs(t - 0.35)) * (0.75 + r() * 0.4);
    const x0 = lean * (-y / 47);
    const tip: P = [x0 + side * reach, y - 2 + r() * 3];
    limb(g, r, [[x0, y + 1], [x0 + side * reach * 0.55, y - 2.5], tip], 0.7, 0.2, { dark: '#4a4038', mid: '#7b6f62', light: '#b5a898' });
    // Twigs hang, and the leaves with them.
    leaves(g, r, tip[0] - side * 1.6, tip[1] + 1.4, 3.5 + r(), 3 + r() * 1.4, 0.02 + t * 0.2 + side * 0.05, BIRCH_LEAF, 0.5, 0.95);
  }
  leaves(g, r, lean, -47, 2.6, 3, 0.28, BIRCH_LEAF, 0.5, 0.95);
}

function fir(g: G, r: () => number, snow: boolean): void {
  roots(g, r, 3.4, FIR_BARK);
  limb(g, r, [[0, 0], [0.2, -24], [0, -48]], 3.1, 0.4, FIR_BARK);
  const tiers = 13;
  for (let k = 0; k < tiers; k++) {
    const t = k / (tiers - 1);
    const y = -8 - t * 38;
    const reach = (12.8 * Math.pow(1 - t, 0.85) + 1.5) * (0.88 + r() * 0.24);
    // Each tier is a fan of drooping sprays, the middle ones towards the viewer.
    const sprays = 7 + Math.round(reach * 1.3);
    for (let s = 0; s < sprays; s++) {
      const u = (s / (sprays - 1)) * 2 - 1;
      const ex = u * reach * (0.92 + r() * 0.14);
      const ey = y + 3.2 - Math.abs(u) * 0.9 + r() * 1.5 + (1 - Math.abs(u)) * 1.6;
      const dark = 0.18 + t * 0.12 + u * 0.13;
      const steps = 11;
      for (let q = 0; q < steps; q++) {
        const v = q / (steps - 1);
        const x = ex * v;
        const yy = y - 2.4 + (ey - y + 2.4) * v * v + v * 0.5;
        g.strokeStyle = ramp(FIR_LEAF, dark + v * 0.34 + (r() - 0.5) * 0.24);
        g.lineWidth = 0.32;
        for (const w of [-1, 1, 0.2]) {
          g.beginPath();
          g.moveTo(x, yy);
          g.lineTo(x + Math.sign(u || 1) * (0.6 + r() * 0.8) + w * 0.3, yy + (w > 0 ? 1.5 : -0.2) + r() * 0.7);
          g.stroke();
        }
      }
      if (snow && r() < 0.8) {
        g.strokeStyle = u > -0.2 ? '#ffffff' : '#d3e2f3';
        g.lineCap = 'round';
        g.lineWidth = 0.75 + r() * 0.65;
        g.beginPath();
        g.moveTo(ex * 0.45, y - 2.5 + (ey - y + 2.4) * 0.2);
        g.quadraticCurveTo(ex * 0.75, y - 2.4 + (ey - y + 2.4) * 0.5, ex * 0.95, ey - 0.4);
        g.stroke();
        g.lineCap = 'butt';
      }
    }
  }
  g.strokeStyle = snow ? '#f4f9ff' : ramp(FIR_LEAF, 0.75);
  g.lineWidth = 0.6;
  g.beginPath();
  g.moveTo(0, -45);
  g.lineTo(0, -50);
  g.stroke();
}

function pine(g: G, r: () => number): void {
  const lean = 3;
  roots(g, r, 4, PINE_BARK);
  limb(g, r, [[0, 0], [1.8, -14], [1, -28], [lean, -43]], 3.6, 1, PINE_BARK);
  const pads: Array<[number, number, number]> = [[-9, -29, 6], [10, -32, 7], [-7, -37, 7.5], [9, -40, 6.5], [1, -45, 8]];
  for (const [x, y, w] of pads) {
    limb(g, r, [[1.6, y + 7], [1.6 + x * 0.5, y + 3.5], [1.6 + x, y + 1]], 1.2, 0.4, PINE_BARK);
    leaves(g, r, 1.6 + x, y + 0.8, w, 2.6, -0.16, PINE_LEAF, 0.5, 1.1);
    leaves(g, r, 1.6 + x + 0.5, y - 0.6, w * 0.92, 2.3, 0.12, PINE_LEAF, 0.5, 1.1);
  }
}

function palm(g: G, r: () => number): void {
  const lean = 5 + r() * 5;
  const bark: Bark = { dark: '#4c3620', mid: '#8d6c44', light: '#c9a571' };
  const top: P = [lean, -37];
  roots(g, r, 3.4, bark);
  limb(g, r, [[0, 0], [0.6, -13], [lean * 0.5, -26], top], 3, 1.7, bark);
  for (let k = 1; k < 24; k++) {
    const t = k / 24;
    const x = lean * t * t * 0.96 + 0.3 * Math.sin(t * 3);
    g.strokeStyle = 'rgba(52,34,18,0.6)';
    g.lineWidth = 0.28;
    g.beginPath();
    g.moveTo(x - 1.5 + t * 0.5, -37 * t + 0.35);
    g.quadraticCurveTo(x, -37 * t + 0.9, x + 1.5 - t * 0.5, -37 * t);
    g.stroke();
  }
  const fronds = 13;
  for (let k = 0; k < fronds; k++) {
    // The ones behind first, then the ones that hang towards the viewer.
    const a = -Math.PI * (0.5 + ((k % 2 ? 1 : -1) * (k + 0.5)) / fronds / 1.15) + (r() - 0.5) * 0.15;
    const len = 13 + r() * 3.5;
    const mx = top[0] + Math.cos(a) * len * 0.6;
    const my = top[1] + Math.sin(a) * len * 0.75;
    const ex = top[0] + Math.cos(a) * len * 1.12;
    const ey = my + 6 + Math.abs(Math.cos(a)) * 5;
    for (let q = 0; q < 34; q++) {
      const t = q / 33;
      const x = (1 - t) * (1 - t) * top[0] + 2 * t * (1 - t) * mx + t * t * ex;
      const y = (1 - t) * (1 - t) * top[1] + 2 * t * (1 - t) * my + t * t * ey;
      const l = Math.sin(Math.min(1, t * 1.15 + 0.08) * Math.PI) * 3.4 + 0.4;
      for (const s of [-1, 1]) {
        g.strokeStyle = ramp(PALM_LEAF, 0.3 + (s < 0 ? 0.28 : 0) + Math.cos(a) * 0.16 + t * 0.15 + (r() - 0.5) * 0.18);
        g.lineWidth = 0.42;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.sign(Math.cos(a)) * l * 0.45, y + (s < 0 ? -l * 0.25 : l * 0.95));
        g.stroke();
      }
    }
  }
  for (const [x, y] of [[-1, 0.9], [0.9, 1.2], [0, 1.9]]) {
    g.fillStyle = '#5b3a1e';
    g.beginPath();
    g.arc(top[0] + x, top[1] + y, 1, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(214,160,104,0.7)';
    g.beginPath();
    g.arc(top[0] + x + 0.3, top[1] + y - 0.35, 0.35, 0, Math.PI * 2);
    g.fill();
  }
}

function bare(g: G, r: () => number): void {
  roots(g, r, 4, DEAD_BARK);
  const branch = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    const b = a + (r() - 0.5) * 0.5;
    const mx = x + Math.cos(a) * len * 0.5;
    const my = y + Math.sin(a) * len * 0.5;
    const ex = mx + Math.cos(b) * len * 0.5;
    const ey = my + Math.sin(b) * len * 0.5;
    limb(g, r, [[x, y], [mx, my], [ex, ey]], w, w * 0.55, DEAD_BARK);
    if (depth === 0) return;
    branch(ex, ey, b - 0.35 - r() * 0.4, len * 0.68, w * 0.55, depth - 1);
    branch(ex, ey, b + 0.3 + r() * 0.45, len * 0.62, w * 0.5, depth - 1);
    if (depth > 2) branch(mx, my, b + (r() < 0.5 ? 1 : -1) * 0.95, len * 0.5, w * 0.35, depth - 2);
  };
  branch(0, 0, -Math.PI / 2 + (r() - 0.5) * 0.2, 19, 4, 4);
}

/** All the trees there are, on a sheet of their own. */
export function treeAtlas(): Atlas {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = Math.ceil(VARIANTS / COLS) * (TH * TS + 4);
  const g = canvas.getContext('2d')!;
  const sprites: Record<string, Rect> = {};
  for (let v = 0; v < VARIANTS; v++) {
    const x = (v % COLS) * (TW * TS + 4);
    const y = Math.floor(v / COLS) * (TH * TS + 4);
    g.save();
    g.beginPath();
    g.rect(x, y, TW * TS, TH * TS);
    g.clip();
    g.translate(x + (TW / 2) * TS, y + (TH - FOOT) * TS);
    g.scale(TS, TS);
    const r = dice(v * 97 + 5);
    if (OAK.includes(v)) oak(g, r);
    else if (BIRCH.includes(v)) birch(g, r);
    else if (FIR.includes(v)) fir(g, r, false);
    else if (SNOWFIR.includes(v)) fir(g, r, true);
    else if (PINE.includes(v)) pine(g, r);
    else if (PALM.includes(v)) palm(g, r);
    else bare(g, r);
    g.restore();
    sprites[`tree${v}`] = { x, y, w: TW * TS, h: TH * TS, s: TS };
  }
  return { canvas, sprites };
}

// --- finding them --------------------------------------------------------------

interface Tree {
  x: number;
  y: number;
  /** Trunk height in cells now, and the most it has been. */
  h: number;
  most: number;
  leafy: boolean;
  kind: number;
  /** Size against the painting, eased so that growing does not jump. */
  size: number;
  flip: number;
  seen: number;
  /** Toppling: seconds since the cut, or -1, and the side. */
  fell: number;
  dir: number;
  /** How far the fire has got with it: 0 untouched, 1 burnt black. */
  char: number;
  /** Seconds the flames on it are still shown for. */
  hot: number;
}

const FALL = 0.95;
const FADE = 0.45;

export class Forest {
  private trees: Tree[] = [];
  /** Grid cells flames are to be drawn on, for the blaze. */
  readonly flames: number[] = [];
  private scans = 0;
  private wait = 0;

  /** Finds every foot of a trunk: wood with none under it. */
  private scan(w: World): void {
    this.scans++;
    const mat = w.mat;
    const wood = (i: number): boolean => mat[i] === MAT.WOOD;
    for (let i = mat.indexOf(MAT.WOOD); i >= 0; i = mat.indexOf(MAT.WOOD, i + 1)) {
      const y = i >> 10;
      const x = i % GRID_W;
      if (y < 4 || y > GRID_H - 3 || x < 3 || x > GRID_W - 6) continue;
      if (wood(i + GRID_W) || wood(i + GRID_W - 1) || wood(i + GRID_W + 1) || wood(i - 1)) continue;
      let wide = 1;
      while (wood(i + wide) && wide < 8) wide++;
      let under = false;
      for (let k = 0; k <= wide; k++) under ||= wood(i + GRID_W + k);
      if (under) continue;
      let top = y;
      let tx = x + (wide >> 1);
      for (let going = true; going && top > 2; ) {
        going = false;
        for (const d of [0, -1, 1, -2, 2]) {
          if (!wood((top - 1) * GRID_W + tx + d)) continue;
          tx += d;
          top--;
          going = true;
          break;
        }
      }
      let leaf = 0;
      for (let yy = Math.max(0, top - 9); yy < top + 9; yy += 2) for (let xx = Math.max(0, tx - 9); xx < tx + 10; xx += 2) if (mat[yy * GRID_W + xx] === MAT.LEAVES) leaf++;
      this.met(w, x + wide / 2, y + 1, y - top + 1, leaf > 3);
    }
  }

  /** Fire anywhere on a tree blackens it bit by bit. */
  private scorch(w: World, t: Tree): void {
    let fire = 0;
    for (let y = Math.max(0, Math.floor(t.y - t.most - 8)); y < t.y; y += 2) {
      for (let x = Math.max(0, Math.floor(t.x - 8)); x < Math.min(GRID_W, t.x + 9); x++) if (w.mat[y * GRID_W + x] === MAT.FIRE) fire++;
    }
    if (fire > 1) {
      t.char = Math.min(1, t.char + 0.018);
      t.hot = 0.5;
    }
  }

  private met(w: World, x: number, y: number, h: number, leafy: boolean): void {
    let t = this.trees.find((o) => o.fell < 0 && Math.abs(o.x - x) < 6 && Math.abs(o.y - y) < 9);
    // What the flames have left of a trunk is still the same tree.
    const burning = this.trees.find((o) => o.char > 0 && Math.abs(o.x - x) < 9 && y < o.y + 9 && y > o.y - o.most - 9);
    if (burning) {
      burning.seen = this.scans;
      return;
    }
    if (!t) {
      const roll = (Math.imul(Math.floor(x) * 7 + w.seed, 2654435761) >>> 8) % 1000;
      t = { x, y, h, most: h, leafy, kind: this.kindOf(w, y, roll, leafy), size: h / 34, flip: roll & 1 ? 1 : -1, seen: 0, fell: -1, dir: 1, char: 0, hot: 0 };
      this.trees.push(t);
    }
    t.seen = this.scans;
    t.h = h;
    t.most = Math.max(t.most, h);
    if (t.leafy && !leafy && t.h > t.most * 0.6) t.kind = BARE[t.kind & 1];
    t.leafy = leafy;
  }

  private kindOf(w: World, y: number, roll: number, leafy: boolean): number {
    const from = (list: number[]): number => list[roll % list.length];
    const climate = climateOf(w);
    if (!leafy) return from(BARE);
    if (climate === CLIMATE.DESERT) return from(PALM);
    if (climate === CLIMATE.FROST) return from(SNOWFIR);
    if (climate === CLIMATE.FIRE) return roll < 550 ? from(BARE) : from(PINE);
    // Up by the snow line firs, further down broad crowns and birches.
    if (y < LAND_LEVEL - 30) return from(SNOWFIR);
    if (y < LAND_LEVEL + 20) return roll < 640 ? from(FIR) : from(PINE);
    if (roll < 520) return from(OAK);
    return roll < 800 ? from(BIRCH) : roll < 900 ? from(PINE) : from(FIR);
  }

  /** What a tree looks like in winter: firs under snow, broad crowns bare. Not all turn at once. */
  private dressed(kind: number, x: number, cold: number): number {
    if (cold <= ((x * 0.618) % 1) * 0.9 + 0.05) return kind;
    if (FIR.includes(kind)) return SNOWFIR[FIR.indexOf(kind) % SNOWFIR.length];
    return OAK.includes(kind) || BIRCH.includes(kind) ? BARE[kind % BARE.length] : kind;
  }

  draw(w: World, batch: SpriteBatch, particles: Particles, time: number, dt: number, gust: number, grey: number): void {
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = 0.1;
      for (const t of this.trees) if (t.fell < 0) this.scorch(w, t);
      this.scan(w);
      for (const t of this.trees) {
        if (t.seen === this.scans || t.fell >= 0) continue;
        t.fell = 0;
        // Away from whoever cut it.
        let near = 1e9;
        t.dir = t.flip;
        for (let i = 0; i < w.entCount; i++) {
          if (w.ents.kind[i] !== EK.CLONK) continue;
          const dx = t.x - w.ents.x[i] / 65536;
          if (Math.abs(dx) + Math.abs(t.y - w.ents.y[i] / 65536) < near) {
            near = Math.abs(dx) + Math.abs(t.y - w.ents.y[i] / 65536);
            t.dir = dx < 0 ? -1 : 1;
          }
        }
      }
    }
    const cold = coldness(w) / 100;
    this.flames.length = 0;
    for (const t of this.trees) {
      if (t.hot > 0) {
        t.hot -= dt;
        const tall = FULL * t.size;
        const up = Math.min(1, 0.35 + t.char * 1.6);
        for (let k = 0; k < 9; k++) {
          // Flames wander over the tree, higher as it burns on.
          const h = ((k * 0.618 + Math.floor(time * 5 + k * 0.37) * 0.383) % 1) * up;
          const side = Math.sin(k * 2.4 + Math.floor(time * 5 + k * 0.37) * 1.7) * (h > 0.3 ? 6 * (1.2 - h) : 1);
          const y = Math.floor(t.y - 2 - h * tall * 0.85);
          if (y > 12 && y < GRID_H - 2) this.flames.push(y * GRID_W + Math.floor(t.x + side));
        }
        if (Math.random() < dt * 9) particles.burst(t.x, t.y - tall * 0.8, 1, 5, 1.6, 3.2, [70, 66, 64], -22);
      }
      const want = Math.min(1.12, Math.max(0.12, (t.most + 6) / 34));
      t.size += (want - t.size) * Math.min(1, dt * 1.5);
      let angle = Math.sin(time * 1.1 + t.x * 0.07) * 0.006 * (1 + gust);
      const bend = (Math.sin(time * 1.7 + t.x * 0.05) * 0.5 + 0.3) * (0.35 + gust * 0.5);
      let alpha = 1;
      if (t.fell >= 0) {
        const before = t.fell;
        t.fell += dt;
        // Burnt down, there is nothing left to topple: it falls to ash.
        const u = t.char > 0 ? 0 : Math.min(1, t.fell / FALL);
        // Slow to go and then all at once, with a small bounce at the end.
        const settle = Math.max(0, t.fell - FALL);
        angle = t.dir * 1.40 * (Math.pow(u, 2.6) - 0.05 * Math.exp(-settle * 9) * Math.sin(settle * 26));
        alpha = Math.max(0, 1 - settle / FADE);
        if (t.char > 0) {
          if (before === 0) for (let k = 0.1; k < 0.9; k += 0.13) particles.burst(t.x, t.y - FULL * t.size * k, 5, 16, 0.9, 2.2, [62, 56, 52], 30);
        } else if (before < FALL && t.fell >= FALL) {
          const len = FULL * t.size;
          for (let k = 0.2; k < 1.05; k += 0.16) {
            particles.burst(t.x + t.dir * len * k, t.y - 2, 5, 26, 0.7, 2.6, [126, 98, 70], 40);
            if (k > 0.45) particles.burst(t.x + t.dir * len * k, t.y - 6, 9, 34, 0.9, 1.7, [92, 142, 60], 55);
          }
        }
      }
      // Cut through halfway up, only that much of the trunk is left.
      const stump = !t.leafy && t.fell < 0 && t.h < t.most * 0.6;
      const g = (255 - 60 * grey) * (1 - 0.82 * t.char);
      batch.planted(`tree${this.dressed(t.kind, t.x, cold)}`, t.x, t.y, t.size, t.flip, angle, t.fell >= 0 ? 0 : bend, FOOT, stump ? (t.h + FOOT) / (TH * t.size) : 1, g, g, t.char > 0 ? g : Math.min(255, g + 8), alpha * 255);
    }
    this.trees = this.trees.filter((t) => t.fell < FALL + FADE);
  }
}
