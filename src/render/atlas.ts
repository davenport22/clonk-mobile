import { objectSpecs, packObjects } from './objects';
import { WORKER_FRAMES, drawWorker } from './worker';
/**
 * Procedurally drawn sprite atlas, in the Clonk visual idiom: a small
 * big-headed figure in a coloured jumper with a hat, timber-and-stone
 * buildings, hard outlines, shading from the upper left.
 *
 * **Everything is drawn at three times the world resolution** and rendered back
 * down at a third scale. That is the same relationship Clonk has between its
 * sprites and its material map, and it is what allows a figure eleven world
 * pixels tall to have a hat brim, a belt, boots and a face: at the zoom the game
 * plays at, one world pixel covers about four screen pixels, so a sprite drawn
 * one-to-one with the world can only ever look like a mosaic.
 *
 * All original work. The workers are drawn from a jointed rig in worker.ts. Clonk Planet's own graphics are RedWolf Design's and are
 * only distributed as freeware, not under a free licence (PRD 3.2), so they
 * cannot be shipped. OpenClonk's CC-BY sprites are a legitimate drop-in later;
 * that would touch this file and nothing else.
 */
export const TEAM_COLORS = ['#d8453f', '#3d7fd6', '#4faa4a', '#e0b433'];
export const TEAM_COLORS_RGB: readonly number[][] = [
  [0xd8, 0x45, 0x3f],
  [0x3d, 0x7f, 0xd6],
  [0x4f, 0xaa, 0x4a],
  [0xe0, 0xb4, 0x33],
];

/** Atlas pixels per world pixel. */
export const S = 3;
export const ATLAS_SIZE = 2048;
const ATLAS_H = 3584;
const CELL = 96;
const COLS = ATLAS_SIZE / CELL;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Atlas pixels per world pixel, when it differs from S. */
  s?: number;
}

export interface Atlas {
  canvas: HTMLCanvasElement;
  sprites: Record<string, Rect>;
}





/** Fills a rect in atlas pixels. */
function px(
  g: CanvasRenderingContext2D,
  color: string,
  x: number,
  y: number,
  w = 1,
  h = 1,
): void {
  g.fillStyle = color;
  g.fillRect(x, y, w, h);
}


function drawParticle(g: CanvasRenderingContext2D, ox: number, oy: number): Rect {
  px(g, '#ffffff', ox + 44, oy + 44, 6, 6);
  return { x: ox + 44, y: oy + 44, w: 6, h: 6 };
}

/** Four crumbs of ground, lit from above, to be tinted; a drop; a spark; a leaf; a splinter. */
function drawBits(g: CanvasRenderingContext2D, ox: number, oy: number, sprites: Record<string, Rect>): void {
  const cell = (k: number): [number, number, Rect] => {
    const x = ox + 4 + (k % 4) * 23;
    const y = oy + 4 + (k >> 2) * 23;
    return [x + 9, y + 9, { x, y, w: 18, h: 18 }];
  };
  const shape = (pts: number[][], cx: number, cy: number, fill: string | CanvasGradient): void => {
    g.fillStyle = fill;
    g.beginPath();
    for (const [px_, py_] of pts) g.lineTo(cx + px_, cy + py_);
    g.closePath();
    g.fill();
  };
  const crumbs = [
    [[-7, 1], [-4, -6], [2, -7], [7, -2], [5, 5], [-2, 7]],
    [[-6, -3], [0, -7], [6, -4], [7, 3], [1, 6], [-6, 4]],
    [[-7, -1], [-2, -5], [5, -5], [6, 1], [2, 6], [-5, 5]],
    [[-5, -5], [3, -6], [7, 1], [3, 7], [-4, 5], [-7, 0]],
  ];
  crumbs.forEach((pts, k) => {
    const [cx, cy, r] = cell(k);
    const v = g.createLinearGradient(cx - 4, cy - 7, cx + 4, cy + 7);
    v.addColorStop(0, '#ffffff');
    v.addColorStop(0.45, '#c4c4c4');
    v.addColorStop(1, '#5e5e5e');
    shape(pts, cx, cy, v);
    sprites[`crumb${k}`] = r;
  });
  {
    const [cx, cy, r] = cell(4);
    const v = g.createRadialGradient(cx, cy, 0, cx, cy, 9);
    v.addColorStop(0, 'rgba(255,255,255,1)');
    v.addColorStop(0.28, 'rgba(255,255,255,0.95)');
    v.addColorStop(0.5, 'rgba(255,255,255,0.3)');
    v.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = v;
    g.fillRect(r.x, r.y, 18, 18);
    sprites.spark = r;
  }
  {
    // A drop, long along x: it is turned the way it flies.
    const [cx, cy, r] = cell(5);
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.beginPath();
    g.moveTo(cx - 8, cy);
    g.quadraticCurveTo(cx + 2, cy - 5, cx + 7, cy - 1);
    g.quadraticCurveTo(cx + 8, cy + 3, cx + 3, cy + 3.5);
    g.closePath();
    g.fill();
    g.fillStyle = '#ffffff';
    g.fillRect(cx + 2, cy - 2, 3, 2);
    sprites.drop = r;
  }
  {
    const [cx, cy, r] = cell(6);
    shape([[-8, 0], [-2, -4], [4, -3], [8, 0], [3, 4], [-3, 3]], cx, cy, '#d8d8d8');
    shape([[-8, 0], [-2, -4], [4, -3], [8, 0]], cx, cy, '#ffffff');
    sprites.leaf = r;
  }
  {
    const [cx, cy, r] = cell(7);
    shape([[-8, -1], [5, -3], [8, 0], [6, 2], [-7, 2]], cx, cy, '#d0d0d0');
    shape([[-8, -1], [5, -3], [8, 0], [-7, 0]], cx, cy, '#ffffff');
    sprites.splinter = r;
  }
}

/** A soft round blob, used for smoke and explosion puffs. */
function drawPuff(g: CanvasRenderingContext2D, ox: number, oy: number): Rect {
  const cx = ox + 48;
  const cy = oy + 48;
  const r = 15;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > r) continue;
      const a = Math.max(0, Math.min(1, 1 - d / r));
      px(g, `rgba(255,255,255,${(a * a).toFixed(3)})`, cx + dx, cy + dy, 1, 1);
    }
  }
  return { x: cx - r, y: cy - r, w: r * 2 + 1, h: r * 2 + 1 };
}

/** Grass tufts, drawn as individual blades. */
function drawTuft(g: CanvasRenderingContext2D, ox: number, oy: number, variant: number): Rect {
  const blades = [
    [0, 9, 3, 13, 6, 7],
    [0, 7, 3, 16, 6, 10, 9, 6],
    [0, 12, 3, 7, 6, 15, 9, 9],
  ][variant];
  const green = ['#3f7a28', '#4a8c2e', '#356b22'][variant];
  const tip = ['#65b03e', '#72c04a', '#54973a'][variant];
  const baseX = ox + 40;
  const baseY = oy + 60;
  let maxH = 0;
  for (let i = 0; i < blades.length; i += 2) {
    const bx = baseX + blades[i];
    const h = blades[i + 1];
    const bend = Math.round(h / 6);
    for (let k = 0; k < h; k++) {
      const yy = baseY - k - 1;
      const xx = bx + Math.round((k / h) * bend);
      px(g, k > h - 3 ? tip : green, xx, yy, 2, 1);
    }
    if (h > maxH) maxH = h;
  }
  return { x: baseX, y: baseY - maxH - 1, w: 14, h: maxH + 2 };
}


let built: Atlas | null = null;

/** The atlas, drawn once: the menu borrows its sprites before a game needs them. */
export function buildAtlas(): Atlas {
  built ??= drawAtlas();
  return built;
}

const urls = new Map<string, string>();

/** A sprite as an image for the interface, so icons and world show the same thing. */
export function spriteUrl(name: string): string {
  const known = urls.get(name);
  if (known !== undefined) return known;
  const { canvas, sprites } = buildAtlas();
  const r = sprites[name];
  let url = '';
  if (r) {
    const c = document.createElement('canvas');
    // A little margin, because the outline is stamped just outside the rect.
    c.width = r.w + 6;
    c.height = r.h + 6;
    c.getContext('2d')!.drawImage(canvas, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 0, 0, r.w + 6, r.h + 6);
    url = c.toDataURL();
  }
  urls.set(name, url);
  return url;
}

function drawAtlas(): Atlas {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_H;
  const g = canvas.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, ATLAS_SIZE, ATLAS_H);

  const sprites: Record<string, Rect> = {};
  let cell = 0;
  const next = (): [number, number] => {
    const ox = (cell % COLS) * CELL;
    const oy = Math.floor(cell / COLS) * CELL;
    cell++;
    return [ox, oy];
  };

  for (let v = 0; v < 3; v++) {
    const [ox, oy] = next();
    sprites[`tuft${v}`] = drawTuft(g, ox, oy, v);
  }
  {
    const [ox, oy] = next();
    sprites.particle = drawParticle(g, ox, oy);
  }
  {
    const [ox, oy] = next();
    sprites.puff = drawPuff(g, ox, oy);
  }
  {
    const [ox, oy] = next();
    drawBits(g, ox, oy, sprites);
  }

  // Workers: their own band below the small sprites, packed on shelves.
  g.imageSmoothingEnabled = true;
  let wx = 0;
  let wy = WORKER_Y;
  let shelf = 0;
  const place = (w: number, h: number): [number, number] => {
    if (wx + w > ATLAS_SIZE) {
      wx = 0;
      wy += shelf;
      shelf = 0;
    }
    wx += w;
    shelf = Math.max(shelf, h);
    if (wy + shelf > OBJECT_Y) throw new Error('the workers have outgrown their band of the atlas');
    return [wx - w, wy];
  };
  for (let f = 0; f < WORKER_FRAMES; f++) {
    for (let t = 0; t < 4; t++) sprites[`worker${t}_${f}`] = drawWorker(g, TEAM_COLORS[t], f, place);
  }

  Object.assign(sprites, packObjects(g, ATLAS_SIZE, OBJECT_Y, objectSpecs(TEAM_COLORS)));

  for (const n in sprites) if (sprites[n].y + sprites[n].h + 3 > ATLAS_H) throw new Error(`no room in the atlas for ${n}`);
  return { canvas, sprites };
}

/** Top of the buildings-and-objects band, below the workers. */
const OBJECT_Y = 2300;

/** Top of the worker band in the atlas. */
const WORKER_Y = 96;
