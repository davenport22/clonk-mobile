import * as Fx from '../fx/fx';
import { GRID_H, GRID_W, HUT_W, LAND_LEVEL, SEA_LEVEL } from '../data/config';
import { CLIMATE, climateOf } from './climate';
import { MAT } from '../data/materials';
import { createMap, plugChunks, veinChunks, zoomMap } from './mapgen';
import { Rng } from './rng';
import type { World } from './world';

/**
 * Island generation.
 *
 * The landscape itself is Clonk's: a small map zoomed into chunky polygons,
 * in mapgen.ts. Everything here is what the game puts on top of it - the
 * surface line, trees, team spawns, and the veins each spawn is promised.
 */

export interface Spawn {
  x: number;
  y: number;
}

export interface GenResult {
  spawns: Spawn[];
  surface: Int32Array;
}

function surfaceOf(w: World): Int32Array {
  const out = new Int32Array(GRID_W);
  for (let x = 0; x < GRID_W; x++) {
    let y = 0;
    for (; y < GRID_H; y++) {
      if (w.mat[y * GRID_W + x] !== MAT.SKY) break;
    }
    out[x] = y;
  }
  return out;
}

/**
 * Places a starter vein below a spawn and keeps trying nearby spots until
 * enough of it actually landed.
 *
 * PRD 5.4 promises the first dig pays off within ten seconds. A single blind
 * attempt does not deliver that: drop it into a tunnel or a water pocket and
 * the player digs down to nothing on their first go, which is the worst
 * possible first impression. Drawn as zoom chunks like every other vein, so
 * the promised one does not stand out as the only round blob on the map.
 */
function starterVein(
  w: World,
  rng: Rng,
  sp: Spawn,
  minDepth: number,
  maxDepth: number,
  material: number,
  wanted: number,
  size: number,
): void {
  for (let attempt = 0; attempt < 10; attempt++) {
    const x = sp.x + rng.range(-6, 6);
    const y = sp.y + rng.range(minDepth, maxDepth);
    if (veinChunks(w, x, y, material, rng.int(1 << 20), size) >= wanted) return;
  }
  // Nowhere solid within reach - the ground under this spawn is mostly tunnel.
  // The promise is a design guarantee, not a hope, so plug the hole with earth
  // and put the vein in that. Plugged in chunks: a square of fill is the one
  // shape that never occurs in a Clonk landscape, and it shows.
  const x = sp.x;
  const y = sp.y + Fx.idiv(minDepth + maxDepth, 2);
  plugChunks(w, x, y, rng.int(1 << 20));
  veinChunks(w, x, y, material, rng.int(1 << 20), size);
}

function tree(w: World, rng: Rng, bx: number, by: number, size: number): void {
  const mat = w.mat;
  const trunkH = 15 + size * 6;
  const trunkW = size >= 2 ? 4 : 3;
  const crownR = 7 + size * 2;
  const lean = rng.range(-1, 1);

  for (let i = 0; i < trunkH; i++) {
    const y = by - i;
    if (y < 2) break;
    const x0 = bx + Fx.idiv(lean * i, 6);
    for (let dx = 0; dx < trunkW; dx++) {
      const x = x0 + dx;
      if (x < 1 || x >= GRID_W - 1) continue;
      const cur = mat[y * GRID_W + x];
      if (cur === MAT.SKY || cur === MAT.LEAVES) mat[y * GRID_W + x] = MAT.WOOD;
    }
  }

  const cy = by - trunkH + 2;
  const cx = bx + Fx.idiv(lean * trunkH, 6) + (trunkW >> 1);
  for (let dy = -crownR; dy <= crownR; dy++) {
    for (let dx = -crownR; dx <= crownR; dx++) {
      const d = dx * dx + Fx.idiv(dy * dy * 14, 10);
      if (d > crownR * crownR) continue;
      if (d > crownR * crownR - crownR * 4 && rng.chance(1, 3)) continue;
      const x = cx + dx;
      const y = cy + dy;
      if (x < 1 || x >= GRID_W - 1 || y < 2 || y >= GRID_H - 1) continue;
      if (mat[y * GRID_W + x] === MAT.SKY) mat[y * GRID_W + x] = MAT.LEAVES;
    }
  }
}

/** Scatters a forest across the level, dry parts of the island. */
function forest(w: World, rng: Rng, surface: Int32Array, tries: number): void {
  const MIN_GAP = 26;
  const planted: number[] = [];
  for (let attempt = 0; attempt < tries; attempt++) {
    const x = rng.range(30, GRID_W - 30);
    const sy = surface[x];
    if (sy >= SEA_LEVEL - 10) continue;
    if (Math.abs(surface[x - 4] - sy) > 4 || Math.abs(surface[x + 4] - sy) > 4) continue;
    const m = w.mat[sy * GRID_W + x];
    if (m !== MAT.EARTH && m !== MAT.SAND) continue;
    // Not on the thin roof of an overhang.
    let solidBelow = 0;
    for (let d = 0; d < 10; d++) if (w.mat[(sy + d) * GRID_W + x] !== MAT.SKY) solidBelow++;
    if (solidBelow < 9) continue;
    let tooClose = false;
    for (let i = 0; i < planted.length; i++) {
      if (Math.abs(planted[i] - x) < MIN_GAP) tooClose = true;
    }
    if (tooClose) continue;
    planted.push(x);
    tree(w, rng, x, sy - 1, rng.range(0, 2));
  }
}

// --- spawns ----------------------------------------------------------------

/**
 * Finds dry, level ground on real rock near a target x.
 *
 * With overhangs in the world, the first solid cell in a column can be the roof
 * of an arch. A base built on one would be standing on a shell, so the ground
 * has to be solid for a good depth below as well.
 */
function findSpawn(w: World, surface: Int32Array, targetX: number): Spawn {
  for (let off = 0; off < 400; off++) {
    for (let s = 0; s < 2; s++) {
      const x = targetX + (s === 0 ? off : -off);
      if (x < 60 || x >= GRID_W - 60) continue;
      const sy = surface[x];
      if (sy >= SEA_LEVEL - 12 || sy < 20) continue;

      let flat = true;
      for (let d = -12; d <= 12; d++) {
        if (Math.abs(surface[x + d] - sy) > 7) flat = false;
      }
      if (!flat) continue;

      let solid = 0;
      for (let d = 0; d < 24; d++) if (w.mat[(sy + d) * GRID_W + x] !== MAT.SKY) solid++;
      if (solid < 22) continue;

      return { x, y: sy };
    }
  }
  return { x: targetX, y: surface[Fx.clamp(targetX, 0, GRID_W - 1)] };
}

/** Levels the ground and clears the air above a spawn so nobody starts buried. */
function prepareSpawn(w: World, surface: Int32Array, sp: Spawn): void {
  const mat = w.mat;
  for (let x = sp.x - 26; x <= sp.x + 26; x++) {
    if (x < 1 || x >= GRID_W - 1) continue;
    for (let y = sp.y - 30; y < sp.y; y++) {
      if (y < 0) continue;
      mat[y * GRID_W + x] = MAT.SKY;
    }
    for (let y = sp.y; y < sp.y + 8; y++) {
      if (mat[y * GRID_W + x] === MAT.SKY || mat[y * GRID_W + x] === MAT.WATER) {
        mat[y * GRID_W + x] = MAT.EARTH;
      }
    }
    surface[x] = sp.y;
  }
  bank(w, surface, sp, -1);
  bank(w, surface, sp, 1);
}

/**
 * Slopes the ground from the levelled patch to whatever lies beside it, so a
 * base stands in a landscape and not in a box cut out of a hill.
 */
function bank(w: World, surface: Int32Array, sp: Spawn, dir: number): void {
  const mat = w.mat;
  for (let k = 27; k < 120; k++) {
    const x = sp.x + dir * k;
    if (x < 2 || x >= GRID_W - 2) return;
    // Gentle to start with, then as steep as a worker can still walk up.
    const most = sp.y + Fx.idiv((k - 26) * 2, 3);
    const least = sp.y - Fx.idiv((k - 26) * 2, 3);
    const s = surface[x];
    // Out over a sea or an abyss there is nothing to lean the slope on.
    if (s > most + 34) return;
    const to = Fx.clamp(s, least, most);
    if (to === s && k > 30) return;
    if (to > s) {
      uproot(w, x, s);
      for (let y = s; y < to; y++) mat[y * GRID_W + x] = MAT.SKY;
      for (let y = to; y < to + 6; y++) {
        const m = mat[y * GRID_W + x];
        if (m === MAT.SKY || m === MAT.WATER) mat[y * GRID_W + x] = MAT.EARTH;
      }
    } else if (to < s) {
      uproot(w, x, s);
      for (let y = to; y < s; y++) mat[y * GRID_W + x] = MAT.EARTH;
    }
    surface[x] = to;
  }
}

/** Takes out the tree standing on a column whose ground is about to move. */
export function uproot(w: World, x: number, ground: number): void {
  const mat = w.mat;
  if (mat[(ground - 1) * GRID_W + x] !== MAT.WOOD) return;
  const stack = [(ground - 1) * GRID_W + x];
  let top = ground;
  let tx = x;
  while (stack.length > 0) {
    const i = stack.pop()!;
    if (mat[i] !== MAT.WOOD) continue;
    mat[i] = MAT.SKY;
    const y = i >> 10;
    if (y < top) {
      top = y;
      tx = i % GRID_W;
    }
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) stack.push(i + dy * GRID_W + dx);
  }
  for (let y = Math.max(0, top - 14); y < top + 14; y++) {
    for (let xx = Math.max(0, tx - 14); xx <= Math.min(GRID_W - 1, tx + 14); xx++) if (mat[y * GRID_W + xx] === MAT.LEAVES) mat[y * GRID_W + xx] = MAT.SKY;
  }
}

/** Plants a tree with its foot in the ground, whatever way that slopes. */
function plant(w: World, rng: Rng, surface: Int32Array, x: number, size: number): void {
  let y = surface[x];
  for (let k = 1; k < 4; k++) y = Math.max(y, surface[Math.min(GRID_W - 1, x + k)]);
  tree(w, rng, x, y - 1, size);
}

/** The slab the base stands on, which nobody can dig away. */
function foundation(w: World, sp: Spawn): void {
  for (let y = sp.y; y < sp.y + 3; y++) {
    for (let x = sp.x - (HUT_W >> 1); x <= sp.x + (HUT_W >> 1); x++) w.mat[y * GRID_W + x] = MAT.STRUCT;
  }
}

/** How hard the generator tries to plant a tree, by climate. */
const FOREST = [110, 12, 110, 22];

/** A base on a dune would lose the ground beside it, so there the dune ends. */
function firmGround(w: World, sp: Spawn): void {
  for (let y = sp.y; y < sp.y + 40; y++) {
    const wide = 44 - ((y - sp.y) >> 1) + ((Math.imul(y >> 2, 0x9e3779b1) >>> 29) & 3);
    for (let x = sp.x - wide; x <= sp.x + wide; x++) if (w.mat[y * GRID_W + x] === MAT.SAND) w.mat[y * GRID_W + x] = MAT.EARTH;
  }
}

/** A lid of ice on open water, thick enough to carry a crew. */
function freezeSea(w: World): void {
  for (let x = 0; x < GRID_W; x++) {
    let y = 0;
    while (y < GRID_H && w.mat[y * GRID_W + x] === MAT.SKY) y++;
    for (let k = 0; k < 9 && w.mat[(y + k) * GRID_W + x] === MAT.WATER; k++) w.mat[(y + k) * GRID_W + x] = MAT.ICE;
  }
}

export function generate(w: World, teamCount: number): GenResult {
  const rng = new Rng(w.seed ^ 0x5bf03635);
  const climate = climateOf(w);
  zoomMap(w, createMap(rng, climate), rng.int(1 << 30));
  const surface = surfaceOf(w);
  forest(w, rng, surface, FOREST[climate]);

  const spawns: Spawn[] = [];
  const half = GRID_W >> 1;
  const spread = teamCount > 1 ? Fx.idiv(GRID_W - 400, teamCount - 1) : 0;
  for (let t = 0; t < teamCount; t++) {
    const target = teamCount > 1 ? 200 + spread * t : half;
    const sp = findSpawn(w, surface, target);
    if (climate === CLIMATE.DESERT) firmGround(w, sp);
    prepareSpawn(w, surface, sp);
    spawns.push(sp);
    // A pair of trees within sight of the base: the first foundry costs wood,
    // so the first thing to do must be visible from the spawn. Planted clear of
    // the levelled platform, which has to stay free for building on.
    plant(w, rng, surface, sp.x - rng.range(30, 36), 2);
    plant(w, rng, surface, sp.x + rng.range(30, 36), 1);
    // Deepest first: a vein never overwrites another, so the shallowest - the
    // one the player is meant to find first - goes last only to keep it clear
    // of the others' fallback rock.
    // To either side of the base rather than under it: its foundation is not
    // for digging through, and a base with its floor mined out looks absurd.
    const east = { x: sp.x + 26, y: sp.y };
    const west = { x: sp.x - 26, y: sp.y };
    starterVein(w, rng, east, 54, 74, MAT.ORE, 45, 8);
    starterVein(w, rng, west, 30, 46, MAT.COAL, 60, 8);
    // Gold needs blasting, so it lies far enough off for the base to stand.
    const seam = { x: sp.x + (sp.x < GRID_W >> 1 ? 62 : -62), y: sp.y };
    starterVein(w, rng, { x: sp.x - 52, y: sp.y }, 24, 34, MAT.BRIM, 100, 11);
    starterVein(w, rng, seam, 34, 46, MAT.GOLD, 160, 14);
    starterVein(w, rng, west, 10, 18, MAT.LOAM, 40, 8);
    foundation(w, sp);
  }

  if (climate === CLIMATE.VALE) snowCaps(w, surface, spawns, LAND_LEVEL - 34, 16);
  else if (climate === CLIMATE.FROST) {
    snowCaps(w, surface, spawns, SEA_LEVEL, 7);
    freezeSea(w);
  }
  return { spawns, surface };
}

/**
 * Snow on the high ground, with a crust of ice under the thickest of it.
 *
 * Purely a function of altitude and position, so it costs no Rng draws and
 * leaves the rest of the island exactly as it was. Spawns are kept clear:
 * a base is built on earth.
 */
function snowCaps(w: World, surface: Int32Array, spawns: Spawn[], line: number, most: number): void {
  const bare = (x: number): boolean => x < 0 || x >= GRID_W || surface[x] >= line || spawns.some((sp) => Math.abs(sp.x - x) < 48);
  for (let x = 0; x < GRID_W; x++) {
    const s = surface[x];
    if (bare(x)) continue;
    // It runs out to nothing at either end instead of stopping like a kerb.
    let ends = 1;
    while (ends < 28 && !bare(x - ends) && !bare(x + ends)) ends++;
    if (x < 28 || x >= GRID_W - 28) ends = 28;
    // Thicker the higher it lies, with a ragged underside.
    // The wobble is a slow hash of the column, smoothed across eight cells,
    // so the underside rolls instead of zigzagging.
    const k0 = x >> 3;
    const f = x & 7;
    const h0 = (Math.imul(k0, 2654435761) >>> 28) & 3;
    const h1 = (Math.imul(k0 + 1, 2654435761) >>> 28) & 3;
    const wobble = (h0 * (8 - f) + h1 * f) >> 3;
    const depth = Math.min(Fx.clamp(((line - s) >> 1) + 3 + wobble, 3, most), (ends + 1) >> 1);
    for (let y = s, n = 0; y < GRID_H && n < depth + 3; y++) {
      const i = y * GRID_W + x;
      const m = w.mat[i];
      if (m === MAT.SKY) continue;
      if (m !== MAT.EARTH && m !== MAT.EARTH_LOOSE && m !== MAT.SAND) break;
      w.mat[i] = n < depth ? MAT.SNOW : MAT.ICE;
      n++;
      if (n >= depth && depth < 9) break;
    }
  }
}
