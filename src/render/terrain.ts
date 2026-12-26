import { Blaze } from './blaze';
import { Falls } from './falls';
import { CHUNK, CHUNKS_X, CHUNK_COUNT, GRID_H, GRID_W, SEA_LEVEL } from '../data/config';
import { MAT, MAT_COUNT, PALETTE } from '../data/materials';
import type { World } from '../sim/world';
import { climateOf } from '../sim/climate';
import { program, uniforms } from './gl';

export const MAX_LIGHTS = 16;

const VS = `#version 300 es
precision highp float;
in vec2 aPos;
uniform vec2 uCam;      // world px at the top-left of the viewport
uniform vec2 uView;     // world px visible
out vec2 vWorld;
out vec2 vScreen;
void main() {
  vWorld = uCam + aPos * uView;
  vScreen = aPos;
  gl_Position = vec4(aPos.x * 2.0 - 1.0, 1.0 - aPos.y * 2.0, 0.0, 1.0);
}`;

/**
 * One shader draws the entire world: sky, parallax background, and every
 * material with its own texture and lighting.
 *
 * Three things do the heavy lifting for the look, and they are the three things
 * that separate a cell grid from Clonk's terrain:
 *
 *  1. **Detail finer than the grid.** Material *selection* happens per cell, but
 *     the texture is generated at three samples per cell, so earth reads as
 *     grain and grit rather than as flat squares of brown. Clonk's material
 *     bitmaps are likewise finer than its material map.
 *  2. **Chiselled edges.** A smoothed coverage field over the neighbouring cells
 *     gives a surface gradient, which is lit directionally. That turns
 *     stair-stepped cell boundaries into rounded, three-dimensional rock, and
 *     puts a contact shadow under every overhang.
 *  3. **Real light.** Point lights - a clonk's lamp, a furnace mouth, a burning
 *     fuse, an explosion - fall off through the dark. A cave lit only by what
 *     you carry into it is most of Clonk's atmosphere underground.
 */
const FS = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler2DArray;

in vec2 vWorld;
in vec2 vScreen;
out vec4 oColor;

uniform usampler2D uMat;
uniform usampler2D uBg;
uniform usampler2D uSurf;
uniform vec3 uPalette[${MAT_COUNT}];
uniform float uTime;
uniform float uRain;
/** Kind of country (sim/climate.ts): 0 valley, 1 desert, 2 frost, 3 fire. */
uniform int uClimate;
/** Winter in the valley, 0 to 1. */
uniform float uCold;
/** Night, red light, and where the sun and the moon stand (daytime.ts). */
uniform vec4 uDay;
/** How far a pixel shines by itself: it goes out as the alpha the night in post.ts reads. */
float gShine = 0.0;
uniform vec2 uGrid;
uniform vec2 uCam;
uniform vec2 uView;
/** Pixels across the picture. */
uniform float uPixels;
uniform float uSea;
/**
 * The landscape materials, one tiling bitmap per layer.
 *
 * Clonk draws its ground from tiled texture bitmaps, and no amount of noise
 * in a shader gets to the same place. These are rendered from height fields by
 * scripts/ground.py.
 */
uniform sampler2DArray uTex;
/** Mountains, hills and clouds (scripts/backdrop.py): light, snow or meadow, -, coverage. */
uniform sampler2D uBack;
/** How far into the open a cell of natural air lies: 1 under the sky, 0 deep in a cave. */
uniform sampler2D uOpen;
/** Where water is on its way down, softened (falls.ts). */
uniform sampler2D uFalls;
/** Heat of a fire, softened (blaze.ts). */
uniform sampler2D uBlaze;
/** World pixels per texture repeat, as one over. */
uniform float uTexScale;
uniform vec4 uLights[${MAX_LIGHTS}];
uniform vec3 uLightCol[${MAX_LIGHTS}];
uniform int uLightCount;

// --- integer hash noise ----------------------------------------------------

float hash1(ivec2 c) {
  uint h = uint(c.x) * 0x27d4eb2du ^ uint(c.y) * 0x165667b1u;
  h ^= h >> 15; h *= 0x85ebca6bu; h ^= h >> 13; h *= 0xc2b2ae35u; h ^= h >> 16;
  return float(h & 0xffffu) / 65535.0;
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  ivec2 b = ivec2(i);
  float a00 = hash1(b);
  float a10 = hash1(b + ivec2(1, 0));
  float a01 = hash1(b + ivec2(0, 1));
  float a11 = hash1(b + ivec2(1, 1));
  return mix(mix(a00, a10, f.x), mix(a01, a11, f.x), f.y);
}

/** Two octaves. A third costs four more hashes per call for detail that the
 *  per-pixel grain already provides. */
float fbm(vec2 p) {
  return vnoise(p) * 0.66 + vnoise(p * 2.23) * 0.34;
}

uint matAt(ivec2 c) {
  if (c.x < 0 || c.y < 0 || c.x >= int(uGrid.x) || c.y >= int(uGrid.y)) return 8u;
  uint m = texelFetch(uMat, c, 0).r;
  // Trees are painted over this (trees.ts): where they stand there is air.
  return m == 11u || m == 12u ? 0u : m;
}

/** Passable to a clonk. Used by the shading that asks "is there open space". */
bool isAir(uint m) { return m == 0u || m == 7u || (m >= 14u && m <= 16u) || (m >= 19u && m != 21u); }
bool isLiquidM(uint m) { return m == 7u || (m >= 14u && m <= 16u); }
/**
 * Empty space, as far as the eye is concerned. Only sky. Water and leaves are
 * passable but visible, so they are drawn as materials and get an antialiased
 * outline against the sky like anything else.
 */
bool isVoid(uint m) { return m == 0u || (m >= 19u && m != 21u); }
bool isSoil(uint m) { return m == 1u || m == 9u || m == 6u; }

/** Texture layer for a material, or -1 for the ones still drawn by hand. */
int texLayer(uint m) {
  if (m == 1u || m == 9u || m == 13u) return 0;  // earth, loose earth, loam
  if (m == 2u) return 1;                          // rock
  if (m == 3u) return 2;                          // coal
  if (m == 21u) return 3;                         // brimstone, ore's grain in its own colour
  if (m == 4u) return 3;                          // ore
  if (m == 5u) return 4;                          // gold
  if (m == 6u) return 5;                          // sand
  if (m == 8u) return 6;                          // granite
  return -1;
}
const float TUNNEL_LAYER = 7.0;

/**
 * The pattern at a world position: mid-grey on average, carrying only the
 * structure of the material.
 *
 * This is Clonk's own model, from the Clonk Rage engine source (ISC): the
 * landscape texture is not the colour of the ground but a pattern that
 * modulates the material's colour, sampled nearest-neighbour at one texel per
 * landscape pixel. The engine multiplies colour by pattern and then doubles
 * the result, which is why a pattern normalised to mid-grey leaves the
 * material at its own colour on average. That separation is what keeps coal,
 * earth and tunnel apart: each keeps its own colour, and the texture only adds
 * grain.
 */
vec3 texAt(vec2 w, float layer) {
  vec2 uv = w * uTexScale;
  vec3 a = texture(uTex, vec3(uv, layer)).rgb;
  // The same square every 128 cells would show, so patches of it come from
  // elsewhere on the sheet.
  float k = smoothstep(0.44, 0.56, vnoise(w * 0.021 + layer * 7.0));
  if (k <= 0.0) return a;
  return mix(a, texture(uTex, vec3(uv + vec2(0.37, 0.61), layer)).rgb, k);
}

vec3 modulate(vec3 base, vec3 pattern) {
  return clamp(base * pattern * 2.0, 0.0, 1.0);
}

/** Clonk's Tunnel material has no cell of its own here, so its colour lives in the shader. */
const vec3 TUNNEL_COL = vec3(0.285, 0.212, 0.162);

// --- surface shape ---------------------------------------------------------

float solidF(ivec2 c) { uint m = matAt(c); return isVoid(m) || isLiquidM(m) ? 0.0 : 1.0; }

/**
 * The material to draw at a point inside solid ground, with how clear-cut the
 * choice is. A weighted vote of the nine cells around it rounds the corners of
 * veins and boulders, which the raw grid draws as stairs.
 */
uint votedMaterial(uint m, ivec2 c, vec2 w, out float margin) {
  margin = 1.0;
  // Inside a vein, which is nearly everywhere, there is nothing to decide.
  if (matAt(c + ivec2(1, 0)) == m && matAt(c - ivec2(1, 0)) == m
      && matAt(c + ivec2(0, 1)) == m && matAt(c - ivec2(0, 1)) == m) return m;
  uint around[9];
  float wt[9];
  vec2 f = fract(w) - 0.5;
  for (int k = 0; k < 9; k++) {
    ivec2 o = ivec2(k % 3 - 1, k / 3 - 1);
    around[k] = matAt(c + o);
    vec2 d = vec2(o) - f;
    wt[k] = exp(-dot(d, d) * 1.1);
  }
  float top = 0.0;
  float second = 0.0;
  uint pick = m;
  for (int k = 0; k < 9; k++) {
    uint n = around[k];
    if (isVoid(n) || isLiquidM(n) || n == 10u) continue;
    bool seen = false;
    float sum = 0.0;
    for (int j = 0; j < 9; j++) {
      if (around[j] != n) continue;
      if (j < k) { seen = true; break; }
      sum += wt[j];
    }
    if (seen) continue;
    if (sum > top) { second = top; top = sum; pick = n; }
    else if (sum > second) second = sum;
  }
  margin = second <= 0.0 ? 1.0 : clamp((top - second) / (top + second), 0.0, 1.0);
  return pick;
}

/**
 * Smoothed solidity and its slope, from the nine cells round a point under a
 * quadratic B-spline. Wide enough that a dug slant, one cell up for two along,
 * comes out as a straight line and not as a flight of stairs.
 */
vec3 coverage(vec2 w) {
  ivec2 b = ivec2(floor(w));
  vec2 f = fract(w);
  vec2 g = 1.0 - f;
  vec3 wx = vec3(0.5 * g.x * g.x, 0.75 - (f.x - 0.5) * (f.x - 0.5), 0.5 * f.x * f.x);
  vec3 wy = vec3(0.5 * g.y * g.y, 0.75 - (f.y - 0.5) * (f.y - 0.5), 0.5 * f.y * f.y);
  vec3 dx = vec3(-g.x, 1.0 - 2.0 * f.x, f.x);
  vec3 dy = vec3(-g.y, 1.0 - 2.0 * f.y, f.y);
  vec3 r = vec3(0.0);
  for (int k = 0; k < 3; k++) {
    vec3 row = vec3(solidF(b + ivec2(-1, k - 1)), solidF(b + ivec2(0, k - 1)), solidF(b + ivec2(1, k - 1)));
    float s = dot(row, wx);
    r += vec3(s * wy[k], dot(row, dx) * wy[k], s * dy[k]);
  }
  return r;
}

/**
 * Liquid at a point: how far inside it lies (0 dry, 1 well in), which liquid,
 * and in z the same for gas. The ground counts as wet here, so that a pool
 * runs in under its banks and only its surface has an edge of its own.
 */
vec3 wetness(vec2 w) {
  ivec2 b = ivec2(floor(w));
  vec2 f = fract(w);
  vec2 g = 1.0 - f;
  vec3 wx = vec3(0.5 * g.x * g.x, 0.75 - (f.x - 0.5) * (f.x - 0.5), 0.5 * f.x * f.x);
  vec3 wy = vec3(0.5 * g.y * g.y, 0.75 - (f.y - 0.5) * (f.y - 0.5), 0.5 * f.y * f.y);
  float wet = 0.0;
  float gas = 0.0;
  float kind = 0.0;
  for (int k = 0; k < 9; k++) {
    ivec2 o = ivec2(k % 3, k / 3);
    uint m = matAt(b + o - 1);
    float wt = wx[o.x] * wy[o.y];
    if (m == 22u) gas += wt;
    if (isLiquidM(m)) kind = float(m);
    if (!isVoid(m)) wet += wt;
  }
  // A bubble one cell wide on its way up through a pool is not worth a hole.
  if (kind > 0.5 && wet < 0.98) {
    for (int k = 0; k < 9; k++) {
      ivec2 o = ivec2(k % 3, k / 3);
      ivec2 q = b + o - 1;
      if (isVoid(matAt(q)) && isLiquidM(matAt(q + ivec2(1, 0))) && isLiquidM(matAt(q - ivec2(1, 0)))) wet += wx[o.x] * wy[o.y];
    }
  }
  return vec3(wet, kind, gas);
}

/** How closely a column is roofed over at this height: 1 right under the roof, 0 four cells below. */
float roofed(int x, int y) {
  for (int k = 1; k <= 4; k++) {
    if (!isAir(matAt(ivec2(x, y - k)))) return clamp(1.0 - (vWorld.y - float(y - k + 1)) / 4.0, 0.0, 1.0);
  }
  return 0.0;
}


/**
 * Clonk's Tunnel material.
 *
 * A dug tunnel and a natural cavern are the same stuff in Clonk - both are
 * Tunnel - and both read as a mid brown, clearly darker than the earth around
 * them but nowhere near black. Caverns used to be drawn near black, and at
 * Clonk's viewing distance every one of them became an ink blot.
 */
vec3 tunnelColour(ivec2 c) {
  vec3 col = modulate(TUNNEL_COL, texAt(vWorld, TUNNEL_LAYER)) * 1.05;
  // Ambient occlusion: open space hemmed in by rock is darker than a wide
  // cavern, and the corners are darkest of all. Two rings of samples.
  float occ = 0.0;
  for (int k = 0; k < 8; k++) {
    vec2 d = vec2(cos(float(k) * 0.785), sin(float(k) * 0.785));
    occ += isVoid(matAt(c + ivec2(d * 3.0))) ? 0.0 : 1.0;
    occ += isVoid(matAt(c + ivec2(d * 7.0))) ? 0.0 : 0.6;
  }
  occ /= 12.8;
  // Big shoulders of rock in the back wall, and darkness gathering in the corners.
  float bulk = fbm(vWorld * vec2(0.035, 0.05) + 40.0);
  col *= 0.68 + 0.68 * smoothstep(0.25, 0.75, bulk);
  col *= 1.0 - 0.58 * occ;
  // The ceiling casts a soft shadow on the back wall below it.
  int side = int(floor(vWorld.x - 0.5));
  float over = mix(roofed(side, c.y), roofed(side + 1, c.y), fract(vWorld.x - 0.5));
  return col * (1.0 - 0.25 * over);

}


/**
 * Hard shadow cast by the sun, marched towards the light.
 *
 * Only near the surface: deeper than this the ambient darkening has taken over
 * and the march would cost eight texture fetches for nothing.
 */
float sunShadow(ivec2 c, float surf) {
  float reach = 1.0 - smoothstep(14.0, 34.0, float(c.y) - surf);
  if (reach <= 0.0) return 0.0;
  const int STEPS[8] = int[8](2, 4, 7, 11, 16, 22, 30, 40);
  for (int i = 0; i < 8; i++) {
    float d = float(STEPS[i]);
    ivec2 q = c + ivec2(int(-0.48 * d), int(-0.88 * d));
    if (!isVoid(matAt(q))) return (1.0 - float(i) / 9.0) * reach;
  }
  return 0.0;
}

/** Material of the nearest solid neighbour, for antialiasing the silhouette. */
uint nearestSolid(ivec2 c) {
  const ivec2 AT[8] = ivec2[8](ivec2(0, 1), ivec2(0, -1), ivec2(-1, 0), ivec2(1, 0), ivec2(-1, 1), ivec2(1, 1), ivec2(-1, -1), ivec2(1, -1));
  for (int k = 0; k < 8; k++) {
    uint m = matAt(c + AT[k]);
    if (!isVoid(m) && !isLiquidM(m)) return m;
  }
  return 0u;
}

// --- lighting --------------------------------------------------------------

vec3 lightAt(vec2 p) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= uLightCount) break;
    vec4 L = uLights[i];
    float d = length(p - L.xy);
    float f = clamp(1.0 - d / max(L.z, 1.0), 0.0, 1.0);
    sum += uLightCol[i] * (f * f * L.w);
  }
  // A soft shoulder: next to a blast the ground gets bright, not bleached.
  return sum / (1.0 + 0.32 * sum);
}

// --- sky -------------------------------------------------------------------

/** A piece of the backdrop sheet, by texel. x wraps. */
vec4 back(vec2 t, float perWorld) {
  float lod = max(0.0, log2(perWorld * uView.x / uPixels));
  return textureLod(uBack, t / vec2(2048.0, 1024.0), lod);
}

vec3 sky(vec2 world, vec2 screen) {
  // A real daytime sky: deep blue overhead, pale and hazy at the horizon.
  float h = clamp(screen.y, 0.0, 1.0);
  vec3 zenith = vec3(0.30, 0.52, 0.84);
  vec3 horizon = vec3(0.76, 0.85, 0.93);
  vec3 cloudTint = vec3(1.0);
  if (uClimate == 1) {
    zenith = vec3(0.33, 0.58, 0.85); horizon = vec3(0.98, 0.88, 0.69);
  } else if (uClimate == 2) {
    zenith = vec3(0.44, 0.62, 0.84); horizon = vec3(0.90, 0.94, 0.98);
  } else if (uClimate == 3) {
    zenith = vec3(0.36, 0.27, 0.38); horizon = vec3(0.97, 0.62, 0.38);
    cloudTint = vec3(0.72, 0.52, 0.50);
  }
  zenith = mix(zenith, vec3(0.44, 0.62, 0.84), uCold);
  horizon = mix(horizon, vec3(0.90, 0.94, 0.98), uCold);
  // Morning and evening: red over the hills, violet above.
  horizon = mix(horizon, vec3(1.0, 0.60, 0.34), uDay.y * 0.85);
  zenith = mix(zenith, vec3(0.42, 0.38, 0.62), uDay.y * 0.6);
  vec3 col = mix(zenith, horizon, pow(h, 1.6));

  float aspect = uView.x / max(uView.y, 1.0);
  // The sun climbs from one side and sinks on the other.
  vec2 sunScreen = vec2(0.06 + 0.92 * uDay.z, 0.12 + 1.5 * pow(abs(uDay.z - 0.5), 2.6) * 2.0);
  if (uDay.x > 0.01) {
    // Stars, a few of them bright, that twinkle.
    vec2 g = vec2(screen.x * aspect, screen.y) * 26.0;
    ivec2 gi = ivec2(floor(g));
    float pick = hash1(gi + ivec2(11, 401));
    if (pick > 0.62) {
      vec2 off = fract(g) - vec2(0.2 + 0.6 * hash1(gi + ivec2(3, 9)), 0.2 + 0.6 * hash1(gi + ivec2(7, 5)));
      float size = pick > 0.95 ? 0.085 : 0.05;
      float star = smoothstep(size, size * 0.3, length(off)) * (0.7 + 0.3 * sin(uTime * (1.0 + 2.0 * pick) + pick * 90.0)) * uDay.x * (1.0 - h * 0.7);
      col = mix(col, vec3(0.93, 0.95, 1.0), star);
      gShine = max(gShine, star);
    }
    if (uDay.w > 0.0 && uDay.w < 1.0) {
      vec2 at0 = vec2(0.10 + 0.80 * uDay.w, 0.25 + 0.5 * pow(abs(uDay.w - 0.5), 2.2) * 2.0);
      vec2 md = (screen - at0) * vec2(aspect, 1.0);
      float disc = smoothstep(0.036, 0.033, length(md)) * uDay.x;
      float halo = pow(max(0.0, 1.0 - length(md) / 0.30), 3.0) * uDay.x;
      col = mix(col, vec3(0.80, 0.87, 1.0), halo * 0.55);
      col = mix(col, vec3(0.97, 0.96, 0.88) * (0.86 + 0.14 * vnoise(md * 95.0)), disc);
      gShine = max(gShine, max(disc, halo * 0.5));
    }
  }
  float sd = length((screen - sunScreen) * vec2(aspect, 1.0));
  // A warm disc in a wide glow. Mixed, not added: added to blue it goes green.
  vec3 sunCol = uClimate == 3 ? vec3(1.0, 0.72, 0.50) : vec3(1.0, 0.965, 0.84);
  float up = 1.0 - uDay.x;
  col = mix(col, sunCol, up * 0.34 * pow(max(0.0, 1.0 - sd / 0.62), 2.2) + up * 0.40 * pow(max(0.0, 1.0 - sd / 0.13), 2.0));
  col = mix(col, vec3(1.0, 0.985, 0.93), up * smoothstep(0.034, 0.027, sd));

  // Fair-weather cumulus in two rows, the far one smaller, paler and slower.
  vec2 sp = vec2(screen.x * aspect, screen.y);
  for (int row = 0; row < 2; row++) {
    float size = row == 0 ? 0.44 : 0.80;
    vec2 q = vec2(sp.x + uCam.x * (row == 0 ? 0.0004 : 0.0008) + uTime * (row == 0 ? 0.0016 : 0.0030), sp.y + uCam.y * 0.0003) / size;
    float cell = floor(q.x);
    ivec2 id = ivec2(int(cell), 300 + row * 17);
    float h0 = hash1(id);
    if (h0 < 0.10) continue;
    // Bigger and smaller ones, some of them turned round.
    float big = 0.72 + 0.28 * hash1(id + ivec2(0, 5));
    vec2 at0 = vec2((1.0 - big) * hash1(id + ivec2(0, 7)), (row == 0 ? 0.34 : 0.03) + (row == 0 ? 0.26 : 0.16) * hash1(id + ivec2(0, 9)));
    vec2 f = (vec2(fract(q.x), q.y) - at0) / big;
    if (f.x <= 0.004 || f.x >= 0.996 || f.y <= 0.045 || f.y >= 0.49) continue;
    float kind = floor(h0 * 3.999);
    vec4 c = back(vec2((kind + f.x) * 512.0, 768.0 + f.y * 512.0), 512.0 / (size * big * uView.y));
    vec3 cloud = mix(vec3(0.56, 0.65, 0.79), vec3(1.0, 0.99, 0.965), smoothstep(0.26, 0.86, c.r));
    cloud = mix(cloud, col, row == 0 ? 0.34 : 0.06);
    cloudTint = mix(cloudTint, vec3(1.0, 0.74, 0.62), uDay.y * 0.35);
    col = mix(col, cloud * cloudTint, c.a * (uClimate == 1 ? 0.55 : 1.0));
    gShine *= 1.0 - c.a;
  }

  // The range on the horizon and two lines of hills before it. Each slides
  // more slowly the further off it is and sinks into the haze.
  for (int L = 0; L < 3; L++) {
    float k = L == 0 ? 0.08 : L == 1 ? 0.17 : 0.30;
    vec2 lp = world - uCam * (1.0 - k);
    float per = L == 0 ? 3.6 : L == 1 ? 5.2 : 3.4;
    float top = L == 0 ? 34.0 : L == 1 ? 104.0 : 132.0;
    float rows = L == 0 ? 448.0 : 320.0;
    float v = (lp.y - top) * per;
    // Stay clear of the picture above on the sheet, the more the coarser it is read.
    float edge = 1.0 + 1.5 * max(1.0, per * uView.x / uPixels);
    if (v < edge) continue;
    vec4 b = back(vec2(lp.x * per + float(L) * 700.0, (L == 0 ? 0.0 : 448.0) + min(v, rows - 6.0)), per);
    float down = clamp(v / rows, 0.0, 1.0);
    vec3 c;
    float haze;
    // Past the foot of the picture the slope runs on as plain meadow in the haze.
    float foot = L == 0 ? 0.0 : smoothstep(rows - 120.0, rows - 24.0, v);
    if (L == 0) {
      vec3 stone = mix(vec3(0.20, 0.23, 0.33), vec3(0.62, 0.59, 0.58), b.r);
      vec3 snow = mix(vec3(0.45, 0.56, 0.76), vec3(1.0, 0.985, 0.95), smoothstep(0.08, 0.80, b.r));
      if (uClimate == 1) { stone = mix(vec3(0.45, 0.24, 0.17), vec3(0.96, 0.68, 0.44), b.r); snow = stone * 1.06; }
      else if (uClimate == 3) { stone = mix(vec3(0.13, 0.09, 0.13), vec3(0.48, 0.32, 0.30), b.r); snow = mix(stone, vec3(0.62, 0.44, 0.40), 0.35); }
      c = mix(stone, snow, b.g);
      haze = 0.40 + 0.46 * down * down;
    } else {
      vec3 wood = mix(vec3(0.055, 0.15, 0.115), vec3(0.37, 0.55, 0.27), smoothstep(0.02, 0.62, b.r));
      vec3 lea = mix(vec3(0.24, 0.36, 0.14), vec3(0.66, 0.74, 0.36), b.r);
      if (uClimate == 1) { lea = mix(vec3(0.62, 0.40, 0.22), vec3(0.98, 0.78, 0.48), b.r); wood = mix(lea * 0.62, vec3(0.42, 0.44, 0.20), 0.45); }
      else if (uClimate == 2) { lea = mix(vec3(0.62, 0.72, 0.86), vec3(0.98, 0.98, 0.98), b.r); wood = mix(wood, vec3(0.86, 0.91, 0.97), smoothstep(0.30, 0.6, b.r) * 0.75); }
      else if (uClimate == 3) { lea = mix(vec3(0.16, 0.10, 0.10), vec3(0.42, 0.28, 0.24), b.r); wood = lea * 0.45; }
      lea = mix(lea, mix(vec3(0.62, 0.72, 0.86), vec3(0.98), b.r), uCold * 0.92);
      wood = mix(wood, vec3(0.86, 0.91, 0.97), smoothstep(0.30, 0.6, b.r) * 0.75 * uCold);
      c = mix(wood, lea, b.g);
      if (foot > 0.0) c = mix(c, (mix(vec3(0.20, 0.34, 0.18), vec3(0.45, 0.55, 0.28), 0.35 + 0.4 * fbm(lp * vec2(0.022, 0.06) + float(L) * 9.0)) * (1.0 - uCold) + uCold * mix(wood, lea, 0.7)) * (uClimate == 0 ? 1.0 : 0.0) + (uClimate == 0 ? vec3(0.0) : mix(wood, lea, 0.7)), foot);
      haze = (L == 1 ? 0.46 : 0.24) + 0.26 * down + 0.16 * foot;
    }
    col = mix(col, mix(c, horizon, haze), b.a);
    gShine *= 1.0 - b.a;
  }
  // Night darkens the sky right here, all but the stars and the moon. It goes
  // out as shining by itself, or the lamps of a camp would light the mountains.
  col *= mix(mix(vec3(1.0), vec3(0.17, 0.23, 0.46), uDay.x * uDay.x), vec3(1.0), gShine);
  gShine = 1.0;
  return col;
}

// --- material textures -----------------------------------------------------

/**
 * Colour for a material at a point. The w coordinate is continuous, not a cell
 * index, so the grain is finer than the grid the material lives on.
 */
vec3 material(uint m, ivec2 c, vec2 w) {
  int layer = texLayer(m);
  if (layer >= 0) {
    // Loam and loose earth share earth's pattern and differ only in colour,
    // which is how Clonk distinguishes them too.
    return modulate(uPalette[m], texAt(w, float(layer)));
  }
  vec3 base = uPalette[m];
  vec2 p = w;
  ivec2 fine = ivec2(floor(w * 3.0));
  float grain = hash1(fine);
  float n = fbm(p * 0.09);

  if (m == 18u) {
    // Snow: soft drifts, blue where they turn from the sun, with a fine crust.
    float e = 0.7;
    float d0 = fbm(p * vec2(0.13, 0.26));
    float d1 = fbm((p + vec2(e, -e)) * vec2(0.13, 0.26));
    float lit = clamp(0.62 + (d0 - d1) * 5.0, 0.0, 1.0);
    vec3 col = mix(vec3(0.64, 0.75, 0.92), vec3(0.985, 0.99, 1.0), lit);
    return col * (0.965 + 0.05 * vnoise(p * 2.6));
  }
  if (m == 17u) {
    // Ice: clear blue with depth, long fracture lines and bright streaks where
    // the surface catches the sky.
    vec3 col = mix(base * 0.72, base * 1.05, n);
    float crack = abs(vnoise(p * vec2(0.08, 0.3)) - 0.5);
    col *= 1.0 - 0.28 * smoothstep(0.03, 0.0, crack);
    float streak = smoothstep(0.92, 1.0, sin((p.x + p.y * 0.6) * 0.35) * 0.5 + 0.5);
    col += vec3(0.18, 0.22, 0.26) * streak;
    return col;
  }
  if (m == 10u) {
    // Structure: riveted plate.
    vec3 col = base * (0.86 + 0.16 * grain);
    ivec2 r = c & ivec2(7, 7);
    if (r.x == 0 || r.y == 0) col *= 0.82;
    if (r.x == 4 && r.y == 4) col *= 1.22;
    return col * 0.80;
  }
  return base * (0.85 + 0.3 * n);
}

/**
 * How much daylight reaches open space underground. Bright near the surface,
 * fading over the first hundred cells or so and never to black: the style is
 * a bright, readable world, and the worker's lamp does the rest.
 */
float caveLight(ivec2 c, float surf) {
  return mix(1.0, 0.52, smoothstep(4.0, 150.0, float(c.y) - surf));
}

/** Soil that grows grass: earth, loose earth and loam, open to the sky. */
bool grassy(uint m) { return m == 1u || m == 9u || m == 13u; }

/**
 * Grass blades standing in the air above sunlit soil. Drawn at three
 * sub-pixels per cell so each blade is thinner than a cell, with heights and
 * lean from a hash of the blade's column, swaying a little in the wind.
 * Returns alpha in w.
 */
vec4 grassBlade(ivec2 c, float surf) {
  if (uClimate == 1 || uClimate == 2 || uCold > 0.62 || float(c.y) > surf + 3.0) return vec4(0.0);
  int g = -1;
  for (int k = 1; k <= 3; k++) {
    uint m = matAt(c + ivec2(0, k));
    if (!isVoid(m)) { if (grassy(m) && isVoid(matAt(c + ivec2(0, k - 1)))) g = k; break; }
  }
  if (g < 0) return vec4(0.0);
  float above = float(c.y + g) - vWorld.y;            // height above the ground, cells
  // Gusts run along the meadow.
  float sway = (sin(uTime * 1.3 + vWorld.x * 0.05) + 0.6 * sin(uTime * 2.9 + vWorld.x * 0.13)) * 0.17;
  // Longer in some places than in others.
  float lush = 0.45 + 0.9 * vnoise(vec2(vWorld.x * 0.11, 41.0));
  float a = 0.0;
  vec3 col = vec3(0.0);
  float gx = 0.0;
  float r = 0.0;
  float hgt = 1.0;
  float body = 1.0;
  for (int k = 0; k < 2; k++) {
    float lean = hash1(ivec2(int(floor(vWorld.x * (k == 0 ? 2.1 : 1.5))), 13 + k)) - 0.5;
    float x = (vWorld.x + (sway + lean * 0.55) * above * 0.5) * (k == 0 ? 2.1 : 1.5) + float(k) * 0.4;
    float r1 = hash1(ivec2(int(floor(x)), 77 + k));
    float h1 = (0.7 + r1 * (k == 0 ? 2.6 : 1.9)) * lush;
    if (above > h1) continue;
    float b1 = abs(fract(x) - 0.5) * 2.0;
    float a1 = smoothstep(0.0, 0.3, 1.0 - above / h1 - b1 * 0.85);
    vec3 c1 = mix(vec3(0.20, 0.37, 0.12), k == 0 ? vec3(0.52, 0.68, 0.27) : vec3(0.66, 0.77, 0.34), clamp(above / h1, 0.0, 1.0)) * (0.82 + 0.34 * r1);
    col = mix(col, c1, a1);
    a = max(a, a1);
    gx = x; r = r1; hgt = h1; body = b1;
  }
  if (a <= 0.0) return vec4(0.0);
  // Now and then a flower.
  if (r > 0.955 && above > hgt - 1.1) { col = hash1(ivec2(int(floor(gx)), 5)) > 0.5 ? vec3(1.0, 0.93, 0.55) : vec3(1.0, 0.72, 0.74); a = 1.0 - smoothstep(0.55, 0.75, body); }
  return vec4(col, a);
}

float wasSolid(ivec2 c) { return isVoid(texelFetch(uBg, clamp(c, ivec2(0), ivec2(uGrid) - 1), 0).r) ? 0.0 : 1.0; }

/** How far this point lies in ground that was there when the island was made, rounded like coverage(). */
float dugness(vec2 w) {
  ivec2 b = ivec2(floor(w));
  // Far from the old outline one look is enough.
  float corners = wasSolid(b + ivec2(-1, -1)) + wasSolid(b + ivec2(1, -1)) + wasSolid(b + ivec2(-1, 1)) + wasSolid(b + ivec2(1, 1));
  if (corners < 0.5) return 0.0;
  if (corners > 3.5) return 1.0;
  vec2 f = fract(w);
  vec2 g = 1.0 - f;
  vec3 wx = vec3(0.5 * g.x * g.x, 0.75 - (f.x - 0.5) * (f.x - 0.5), 0.5 * f.x * f.x);
  vec3 wy = vec3(0.5 * g.y * g.y, 0.75 - (f.y - 0.5) * (f.y - 0.5), 0.5 * f.y * f.y);
  float r = 0.0;
  for (int k = 0; k < 3; k++) {
    r += wy[k] * dot(wx, vec3(wasSolid(b + ivec2(-1, k - 1)), wasSolid(b + ivec2(0, k - 1)), wasSolid(b + ivec2(1, k - 1))));
  }
  return r;
}

/** Colour of the open air at a point: sky above the ground, tunnel below it. */
vec3 airColour(ivec2 c, float surf, float open) {
  // Anything that was solid when the island was made is a dug tunnel, and its
  // back wall ends in a rounded, slightly ragged line where the sky begins.
  float dug = dugness(vWorld + (vec2(vnoise(vWorld * 0.55), vnoise(vWorld * 0.55 + 19.0)) - 0.5) * 1.6);
  dug = smoothstep(0.42, 0.58, dug);
  vec3 back_ = vec3(0.0);
  if (dug > 0.0) back_ = tunnelColour(c) * caveLight(c, surf);
  if (dug >= 1.0) return back_;
  vec3 air;
  // The back wall of a cave starts somewhere behind its mouth, rough-edged,
  // and the day still falls on it for a way in.
  float wall = open >= 0.99 ? 0.0 : 1.0 - smoothstep(0.60, 0.68, open + (vnoise(vWorld * 0.35) - 0.5) * 0.34 + (vnoise(vWorld * 1.1) - 0.5) * 0.10);
  if (wall <= 0.0) air = sky(vWorld, vScreen);
  else {
    vec3 cave = tunnelColour(c) * max(caveLight(c, surf), 1.25 * open);
    // The rock at its rim is thin and catches the light.
    air = wall >= 1.0 ? cave : mix(sky(vWorld, vScreen), cave * 1.15, wall);
  }
  // The rim of the wall catches the light too.
  return mix(air, back_ * (1.0 + 0.45 * (1.0 - dug)), dug);
}


/**
 * Lava: a slow churn of bright molten veins under a darker skin that cracks
 * and re-forms. Brighter than white in places on purpose: the bloom pass
 * picks that up and the pool glows.
 */
vec3 lavaColour(float deep, bool top) {
  // Plates of dark crust adrift on the melt, bright where they part.
  float t = uTime;
  vec2 p = vWorld + vec2(vnoise(vWorld * 0.11 + t * 0.05), vnoise(vWorld * 0.11 + 7.0 - t * 0.04)) * 9.0;
  vec2 q = p * vec2(0.085, 0.115) + vec2(t * 0.045, 0.0);
  ivec2 cell = ivec2(floor(q));
  float d1 = 9.0;
  float d2 = 9.0;
  float who = 0.0;
  for (int k = 0; k < 9; k++) {
    ivec2 o = cell + ivec2(k % 3 - 1, k / 3 - 1);
    float h = hash1(o);
    vec2 at0 = vec2(o) + 0.5 + 0.38 * vec2(sin(t * 0.35 + h * 40.0), cos(t * 0.28 + h * 71.0));
    float d = length(q - at0);
    if (d < d1) { d2 = d1; d1 = d; who = h; } else if (d < d2) d2 = d;
  }
  float gap = d2 - d1;
  float heat = 0.5 + 0.5 * sin(t * (0.5 + who) + who * 30.0);
  vec3 crust = mix(vec3(0.16, 0.055, 0.035), vec3(0.48, 0.12, 0.035), heat * 0.6 + 0.4 * vnoise(vWorld * 0.9));
  vec3 melt = mix(vec3(1.0, 0.38, 0.05), vec3(1.35, 0.92, 0.34), smoothstep(0.10, 0.0, gap));
  // Some plates are still soft and glow through, most have gone dull.
  float soft = smoothstep(0.62, 0.95, who);
  vec3 col = mix(melt, mix(crust, melt * 0.72, soft), smoothstep(0.03, 0.13 + 0.10 * who, gap + (vnoise(vWorld * 0.8) - 0.5) * 0.07));
  col += vec3(0.40, 0.10, 0.01) * smoothstep(0.42, 0.05, gap) * 0.55;
  if (top) {
    float roll = vnoise(vec2(vWorld.x * 0.30 - t * 0.5, t * 0.4));
    col = mix(col, vec3(1.40, 1.00, 0.42), smoothstep(1.9, 0.4, deep + (roll - 0.5) * 1.2) * 0.85);
  }
  return col;
}

/** Acid: a sickly green that glows faintly, with bubbles rising through it. */
vec3 acidColour(ivec2 c, float deep, bool top) {
  vec2 p = vWorld;
  float t = uTime;
  float d = 1.0 - exp(-deep * 0.22);
  vec3 col = mix(vec3(0.50, 0.66, 0.10), vec3(0.13, 0.24, 0.05), d);
  // Murky swirls that turn over slowly.
  float swirl = fbm(p * 0.09 + vec2(t * 0.07, -t * 0.05));
  col *= 0.62 + 0.80 * swirl;
  float vein = 1.0 - abs(vnoise(p * vec2(0.16, 0.24) + vec2(t * 0.12, t * 0.2)) * 2.0 - 1.0);
  col += vec3(0.20, 0.26, 0.05) * pow(vein, 6.0) * (1.0 - 0.6 * d);
  // Round bubbles on their way up, each in a lane of its own.
  float lane = floor(p.x / 4.0);
  float h = hash1(ivec2(int(lane), 57));
  float rise = p.y / 9.0 + t * (0.35 + 0.4 * h) + h * 9.0;
  vec2 b = vec2(fract(p.x / 4.0) * 4.0 - 2.0 + sin(rise * 5.0 + h * 6.0) * 0.6, (fract(rise) - 0.5) * 9.0);
  float big = 0.5 + 0.7 * hash1(ivec2(int(lane), int(floor(rise))));
  float rim = smoothstep(big, big - 0.3, length(b)) * step(0.45, hash1(ivec2(int(lane) + 9, int(floor(rise)))));
  col = mix(col, vec3(0.80, 0.92, 0.42), rim * (0.35 + 0.65 * smoothstep(big - 0.55, big - 0.1, length(b))));
  if (top) {
    float froth = vnoise(vec2(p.x * 0.55 + t * 0.4, t * 0.7));
    col = mix(col, vec3(0.86, 0.95, 0.50), smoothstep(1.7, 0.3, deep + (froth - 0.5) * 1.3) * 0.85);
  }
  return col;
}

/** Oil: black and heavy, its skin throwing back what light there is. */
vec3 oilColour(ivec2 c, float deep, bool top) {
  vec2 p = vWorld;
  vec3 col = vec3(0.030, 0.024, 0.024) + vec3(0.060, 0.048, 0.044) * fbm(p * 0.08 + vec2(uTime * 0.04, 0.0));
  // Long slow folds with a dull shine on them, so a full pocket is no black hole.
  float fold = 1.0 - abs(vnoise(p * vec2(0.055, 0.20) + vec2(uTime * 0.06, fbm(p * 0.05) * 3.0)) * 2.0 - 1.0);
  col += vec3(0.105, 0.088, 0.100) * pow(fold, 5.0);
  float slow = vnoise(vec2(p.x * 0.10 + uTime * 0.16, p.y * 0.9));
  if (top) {
    float skin = smoothstep(1.6, 0.2, deep + (slow - 0.5) * 0.8);
    float h = p.x * 0.012 + slow * 0.5;
    vec3 sheen = vec3(0.34, 0.32, 0.36) + 0.16 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67)));
    col = mix(col, sheen, skin * 0.85);
    col += sheen * 0.30 * smoothstep(0.62, 0.85, slow) * smoothstep(5.0, 1.0, deep);
  }
  return col;
}

/**
 * A liquid as it stands before whatever lies behind it: the colour, and in w
 * how much of the back it hides. inside is how far in from the surface the
 * point lies, in cells and finer than a cell.
 */
vec4 liquid(uint lm, ivec2 c, float wet, float open) {
  float deep = 0.0;
  // Up to the surface. The banks count as water, but the roof of a full cave
  // is no surface: nothing glitters there.
  bool sky_ = false;
  for (int k = 1; k <= 14; k++) {
    uint u = matAt(c - ivec2(0, k));
    if (u != lm) { sky_ = isVoid(u); break; }
    deep = float(k);
  }
  deep = min(deep + fract(vWorld.y), 14.0);
  if (isVoid(matAt(c))) { deep = 0.0; sky_ = true; }
  // Daylight from the surface, gone by the depth the search above gives up at.
  float lid = sky_ ? 1.0 - smoothstep(3.0, 13.5, deep) : 0.0;
  if (lm == 14u) return vec4(lavaColour(deep, sky_), 1.0);
  if (lm == 16u) return vec4(oilColour(c, deep, sky_), 0.96);
  if (lm == 15u) return vec4(acidColour(c, deep, sky_), 0.90);

  vec2 p = vWorld;
  float t = uTime;
  float d = 1.0 - exp(-deep * 0.16);
  vec3 body = mix(vec3(0.16, 0.42, 0.50), vec3(0.035, 0.15, 0.27), d);
  if (uClimate == 2) body *= vec3(0.92, 1.05, 1.12);
  float hide = mix(0.50, 0.90, d);

  // Slow swells of lighter and darker water.
  float swell = vnoise(vec2(p.x * 0.045 + t * 0.10, p.y * 0.16 - t * 0.05));
  body *= 0.84 + 0.34 * swell;

  // Light through the ripples, a net that drifts and thins out with depth.
  vec2 q = p * vec2(0.20, 0.34) + vec2(t * 0.22, t * 0.10);
  float n1 = 1.0 - abs(vnoise(q) * 2.0 - 1.0);
  float n2 = 1.0 - abs(vnoise(q * 1.7 + vec2(-t * 0.5, 4.0)) * 2.0 - 1.0);
  float net = pow(n1 * n2, 5.0);
  body += vec3(0.30, 0.46, 0.44) * net * (1.0 - d * 0.75) * (0.35 + 0.65 * max(open, 0.4 * lid));

  if (sky_) {
    // The skin of the water: a bright line that breaks up as it moves, the sky
    // lying on it in long flat dashes just below.
    float along = vnoise(vec2(p.x * 0.33 - t * 1.1, t * 0.35));
    float line = smoothstep(1.25, 0.25, deep + (along - 0.5) * 0.5);
    float dash = smoothstep(0.60, 0.80, vnoise(vec2(p.x * 0.16 + t * 0.55, p.y * 1.25 - t * 0.3))) * smoothstep(5.0, 0.8, deep);
    vec3 glint = mix(vec3(0.40, 0.52, 0.56), vec3(0.86, 0.95, 0.98), max(open, 0.25));
    body = mix(body, glint, clamp(line * (0.45 + 0.55 * along) + dash * 0.34, 0.0, 1.0));
    hide = max(hide, line * 0.9);
  }

  // Falling or thrown about it turns white: air on a side or underneath.
  float loose = 0.0;
  for (int k = 1; k <= 3; k++) {
    if (isVoid(matAt(c + ivec2(k, 0)))) loose += 0.20;
    if (isVoid(matAt(c - ivec2(k, 0)))) loose += 0.20;
    if (isVoid(matAt(c + ivec2(0, k)))) loose += 0.30;
  }
  loose *= smoothstep(1.0, 4.0, deep) * 0.8 + (isVoid(matAt(c + ivec2(0, 1))) ? 0.5 : 0.0);
  if (loose > 0.01) {
    float run = vnoise(vec2(p.x * 1.5, p.y * 0.20 - t * 7.0)) * 0.65 + vnoise(vec2(p.x * 3.1, p.y * 0.42 - t * 11.0)) * 0.35;
    float foam = clamp(loose, 0.0, 1.0) * smoothstep(0.34, 0.66, run);
    body = mix(body, vec3(0.86, 0.94, 0.97), foam * 0.88);
    hide = mix(hide, 0.95, foam);
  }
  // Under the ground there is little for it to shine with.
  body *= mix(0.72, 1.0, max(open, 0.35 * lid));
  return vec4(body, hide);
}

/** Fully shaded material colour, including relief and edge lighting. */
vec3 solidColour(uint m, ivec2 c, float surf, float open_, float cov, vec2 grad) {
  float margin = 1.0;
  if (m != 10u) {
    // Seams wander a little off the grid, as the edge of a real vein does.
    vec2 off = (vec2(vnoise(vWorld * 0.7), vnoise(vWorld * 0.7 + 31.0)) - 0.5) * 1.5;
    ivec2 c2 = ivec2(floor(vWorld + off));
    uint m2 = matAt(c2);
    if (isAir(m2) || m2 == 10u) { off = vec2(0.0); c2 = c; m2 = m; }
    m = votedMaterial(m2, c2, vWorld + off, margin);
  }
  vec3 col = material(m, c, vWorld);
  // Plain stone keeps back so that ore can lead.
  if (m == 2u || m == 8u) col = mix(col, uPalette[m] * 0.86, 0.26);
  float below = float(c.y) - surf;

  // Soil profile: a dark humus band under the surface, then the subsoil
  // gradually greying and cooling with depth, as a real cut bank does.
  if (grassy(m)) {
    float humus = 1.0 - smoothstep(2.0, 9.0 + 3.0 * vnoise(vWorld * 0.08), below);
    col = mix(col, col * vec3(0.62, 0.55, 0.48), humus * 0.8);
    // A green cap where the soil meets daylight, or what grows there instead.
    vec3 cap = uClimate == 1 ? vec3(0.80, 0.66, 0.40) : uClimate == 3 ? vec3(0.42, 0.33, 0.24) : mix(vec3(0.17, 0.31, 0.10), vec3(0.31, 0.42, 0.15), vnoise(vec2(vWorld.x * 0.07, 1.0)));
    cap = mix(cap, vec3(0.86, 0.90, 0.97), uCold);
    if (open_ > 0.6 && (isVoid(matAt(c + ivec2(0, -1))) || isVoid(matAt(c + ivec2(0, -2))) || isVoid(matAt(c + ivec2(0, -3))))) {
      // Turf hangs over the edge in tufts of uneven length, following the
      // rounded outline and not the cells.
      float hang = 0.9 + 2.3 * vnoise(vec2(vWorld.x * 0.9, 3.0)) * vnoise(vec2(vWorld.x * 0.23, 8.0)) + 0.5 * vnoise(vec2(vWorld.x * 3.3, 5.0));
      float up = 1.0 - coverage(vWorld - vec2(0.0, hang)).x;
      float turf = smoothstep(0.42, 0.62, up);
      float blade = vnoise(vec2(vWorld.x * 3.6, vWorld.y * 0.6)) * 0.6 + vnoise(vec2(vWorld.x * 1.1, vWorld.y * 1.4)) * 0.4;
      vec3 green = cap * mix(0.40, 1.45, blade) * mix(0.72, 1.0, smoothstep(0.5, 0.95, up));
      col = mix(col, green, turf * 0.94);
    }
  }
  col = mix(col, col * vec3(0.86, 0.88, 0.94), smoothstep(10.0, 260.0, below));

  // Seams: a soft dark line where two solids meet, so veins sit in the rock.
  // Loose stuff lies against its neighbour without one.
  col *= mix(m == 1u || m == 6u || m == 9u || m == 13u ? 0.84 : 0.62, 1.0, smoothstep(0.0, 0.42, margin));

  // Relief from the coverage gradient, lit from the sun's side.
  float slope = length(grad);
  if (slope > 0.002) {
    vec3 nrm = normalize(vec3(-grad * 3.4, 1.0));
    vec3 L = normalize(vec3(0.44, -0.82, 0.48));
    float diff = clamp(dot(nrm, L), 0.0, 1.0);
    col *= mix(1.0, 0.78 + 0.38 * diff, clamp(slope * 2.2, 0.0, 1.0));
  }
  col *= 0.96 + 0.05 * cov;
  col *= 1.0 - 0.18 * sunShadow(c, surf);

  // Edges facing open space: lit from above, shadowed underneath.
  // Read off the smoothed outline, so the rim follows it and not the cells.
  if (isAir(matAt(c + ivec2(0, -1))) || isAir(matAt(c + ivec2(0, -2)))) col *= 1.0 + 0.18 * (1.0 - coverage(vWorld - vec2(0.0, 1.4)).x);
  if (isAir(matAt(c + ivec2(0, 1))) || isAir(matAt(c + ivec2(0, 2)))) col *= 1.0 - 0.24 * (1.0 - coverage(vWorld + vec2(0.0, 1.4)).x);

  // Daylight falls off with depth, gently: underground stays readable.
  col *= mix(1.0, 0.7, smoothstep(8.0, 200.0, below));
  return col;
}

void main() {
  ivec2 c = ivec2(floor(vWorld));
  uint m = matAt(c);
  float surf = float(texelFetch(uSurf, ivec2(clamp(c.x, 0, int(uGrid.x) - 1), 0), 0).r);
  // Shading that depends on depth uses a rounded surface line, or every cliff
  // casts a vertical edge straight down through the soil.
  float soft = float(texelFetch(uSurf, ivec2(clamp(c.x, 0, int(uGrid.x) - 1), 1), 0).r);
  float depth = clamp((float(c.y) - surf) / 260.0, 0.0, 1.0);

  // Antialiased silhouette. The smoothed coverage field decides how much of
  // this pixel is solid, so boundaries become smooth curves instead of the
  // stair-steps of the underlying cell grid - the difference between a tile map
  // and a landscape.
  vec3 edge = coverage(vWorld);
  float cov = edge.x;
  vec2 grad = edge.yz;
  float fill = smoothstep(0.44, 0.56, cov);

  vec3 col = vec3(0.0);
  bool lit = true;
  float open = texture(uOpen, vWorld / uGrid).r;
  bool wetCell = isLiquidM(m);
  if (wetCell) m = 0u;
  // Everything about the ground is shaded by a smoothed surface line, or each
  // step of it would throw a straight dark column down through the soil.
  if (fill < 0.999) {
    col = airColour(c, soft, open);
    gShine *= smoothstep(0.80, 0.99, open);
    if (open > 0.99) lit = false;
    // The surface rises and falls by a fraction of a cell.
    float wave = sin(vWorld.x * 0.21 + uTime * 1.7) * 0.22 + sin(vWorld.x * 0.47 - uTime * 2.6) * 0.13;
    vec3 wet = wetness(vWorld + vec2(0.0, wave));
    float fall = m == 0u ? texture(uFalls, vWorld / uGrid).r : 0.0;
    float body = smoothstep(0.04, 0.42, fall);
    if (wet.y > 0.5) {
      float in_ = smoothstep(0.42, 0.58, wet.x);
      if (wet.y == 7.0) in_ *= 1.0 - smoothstep(0.02, 0.12, fall);
      vec4 lq = liquid(uint(wet.y + 0.5), c, wet.x, open);
      if (in_ > 0.0) {
        col = mix(col, lq.rgb, in_ * lq.a);
        gShine = mix(gShine, wet.y > 13.5 && wet.y < 14.5 ? 0.92 : 0.0, in_);
        lit = wet.y < 13.5 || wet.y > 14.5;
      }
    }
    if (body > 0.0) {
      // Two sheets of streaks running down at different speeds, white where they
      // meet, frayed at the sides.
      float t = uTime;
      float s1 = vnoise(vec2(vWorld.x * 1.15, vWorld.y * 0.10 - t * 4.2));
      float s2 = vnoise(vec2(vWorld.x * 2.7 + 9.0, vWorld.y * 0.22 - t * 7.5));
      float streak = smoothstep(0.30, 0.78, s1 * 0.6 + s2 * 0.4 + body * 0.12);
      vec3 water = mix(vec3(0.34, 0.58, 0.68), vec3(0.93, 0.97, 0.99), streak) * mix(0.62, 1.0, open);
      // Frayed at the sides, where only the streaks hold together.
      col = mix(col, water, smoothstep(0.0, 0.55, body - (1.0 - streak) * 0.42) * (0.55 + 0.37 * streak));
    }
    if (wet.z > 0.0) {
      float puff = fbm(vWorld * 0.12 + vec2(uTime * 0.12, uTime * 0.2));
      col = mix(col, uPalette[22] * 0.9, (0.14 + 0.42 * puff) * smoothstep(0.15, 0.95, wet.z + (puff - 0.5) * 0.7));
    }
  }
  if (fill > 0.001) {
    // In the transition band: blend against the nearest material, which is
    // what antialiases the outline.
    uint sm = isVoid(m) ? nearestSolid(c) : m;
    if (sm != 0u) {
      col = mix(col, solidColour(sm, c, soft, open, cov, grad), fill);
      gShine *= 1.0 - fill;
      if (fill > 0.5) lit = true;
    }
  }

  if (isVoid(m) && !wetCell && fill < 0.5) {
    vec4 gb = grassBlade(c, surf);
    col = mix(col, gb.rgb * (1.0 - 0.18 * sunShadow(c, surf)), gb.w);
    gShine *= 1.0 - gb.w;
  }

  if (lit) col *= 1.0 + lightAt(vWorld);

  // Ladders: two rails and a rung every fourth cell, over whatever is behind.
  if (m == 20u || m == 24u || m == 23u) gShine = 0.0;
  if (m == 20u) {
    int lx = c.x & 7;
    bool rung = (c.y & 3) == 1 && fract(vWorld.y) < 0.75;
    if (lx != 4 || rung) {
      vec3 wood = uPalette[20] * (0.8 + 0.3 * hash1(ivec2(c.x, c.y >> 2)));
      col = wood * (lx == 5 ? 1.12 : 0.92) * (lit ? mix(1.0, 0.62, smoothstep(8.0, 200.0, float(c.y) - surf)) + 0.6 * lightAt(vWorld).r : 1.0);
    }
  }

  // Timber props, track and pit gas, each over whatever is behind it.
  if (m == 24u) {
    float across = matAt(c - ivec2(1, 0)) != 24u ? 0.7 : matAt(c + ivec2(1, 0)) != 24u ? 1.15 : 1.0;
    col = uPalette[24] * across * (0.8 + 0.3 * vnoise(vec2(vWorld.x * 2.0, vWorld.y * 0.3))) * mix(1.0, 0.7, smoothstep(8.0, 200.0, float(c.y) - surf));
  }
  if (m == 23u) {
    float f = fract(vWorld.y);
    if (f < 0.45) col = uPalette[23] * 1.1;
    else if ((c.x & 3) == 0) col = vec3(0.34, 0.24, 0.15);
  }
  // Fire stands over whatever is behind it: tongues that lick upward, white-hot
  // at the root, red where they tear off, bright enough to bloom.
  float heat = texture(uBlaze, vWorld / uGrid).r;
  if (heat > 0.01 && fill < 0.6) {
    vec2 p = vec2(vWorld.x + sin(vWorld.y * 0.35 + uTime * 5.0) * 0.9 * (1.0 - heat), vWorld.y);
    float lick = vnoise(vec2(p.x * 0.34, p.y * 0.15 + uTime * 3.1)) * 0.62 + vnoise(vec2(p.x * 0.85 + 7.0, p.y * 0.34 + uTime * 5.6)) * 0.38;
    float f = heat * 1.35 - lick * 0.95;
    vec3 flame = mix(vec3(0.85, 0.14, 0.02), vec3(1.35, 0.52, 0.08), smoothstep(0.02, 0.34, f));
    flame = mix(flame, vec3(1.65, 1.22, 0.55), smoothstep(0.36, 0.86, f));
    col += vec3(0.34, 0.13, 0.03) * heat * heat;
    col = mix(col, flame, smoothstep(-0.02, 0.16, f) * 0.94 * (1.0 - fill));
    gShine = max(gShine, smoothstep(-0.02, 0.2, f) * (1.0 - fill));
  }

  // Rain: the light goes grey, and streaks fall wherever there is open sky.
  if (uRain > 0.01 && (uClimate == 2 || uCold > 0.5)) {
    // Snow: flakes of two sizes drifting down, and a softer light.
    float open = 1.0 - smoothstep(0.0, 30.0, float(c.y) - surf);
    col = mix(col, vec3(0.84, 0.88, 0.94) * (1.0 - 0.7 * uDay.x * gShine), 0.16 * uRain * open);
    if (isVoid(m) && float(c.y) < surf + 2.0) {
      for (int k = 0; k < 2; k++) {
        float size = k == 0 ? 7.0 : 11.0;
        vec2 f = vec2(vWorld.x + sin(uTime * 0.7 + vWorld.y * 0.05) * 3.0, vWorld.y - uTime * (k == 0 ? 17.0 : 26.0)) / size;
        ivec2 id = ivec2(floor(f));
        vec2 at0 = vec2(0.2 + 0.6 * hash1(id), 0.2 + 0.6 * hash1(id + ivec2(31, 7)));
        float d = length((fract(f) - at0) * size);
        col = mix(col, vec3(1.0 - 0.5 * uDay.x * gShine), step(0.45, hash1(id + ivec2(5, 71))) * smoothstep(k == 0 ? 0.8 : 1.15, 0.2, d) * uRain);
      }
    }
  } else if (uRain > 0.01) {
    float open = 1.0 - smoothstep(0.0, 30.0, float(c.y) - surf);
    float grey = dot(col, vec3(0.3, 0.59, 0.11));
    col = mix(col, vec3(grey) * vec3(0.72, 0.78, 0.86), 0.5 * uRain * open);
    if (isVoid(m) && float(c.y) < surf + 2.0) {
      vec2 r = vec2(vWorld.x + vWorld.y * 0.16, vWorld.y);
      float lane = floor(r.x * 0.8);
      float h = hash1(ivec2(int(lane), 91));
      float drop = fract(r.y * 0.022 - uTime * (1.5 + h) + h * 7.0);
      float streak = step(0.72, h) * smoothstep(0.86, 0.98, drop) * step(abs(fract(r.x * 0.8) - 0.5), 0.22);
      col += vec3(0.30, 0.36, 0.42) * streak * uRain * (1.0 - 0.6 * uDay.x * gShine);
    }
  }

  oColor = vec4(col, 1.0 - gShine);
}
`;

const MAX_CHUNK_UPLOADS = 768;

/**
 * The material texture strip: eight square tiles stacked vertically, uploaded
 * as the layers of a 2D array texture.
 *
 * An array rather than an atlas because the materials tile, and tiling in an
 * atlas means bleeding between neighbours at every repeat. A layer wraps on
 * its own.
 */
const TEX_SIZE = 512;
const TEX_LAYERS = 8;
/** Size of the backdrop sheet. */
const BACK_W = 2048;
const BACK_H = 1024;
/**
 * World pixels one tile covers: the tile size, so one texel lands on one
 * landscape pixel. Clonk samples its patterns exactly like this, and any other
 * ratio either blurs the grain or makes it chunky.
 */
const TEX_REPEAT = 128;
const PALETTE_FLOATS = MAT_COUNT * 3;

/** The surface line with its steps and gaps smoothed out, for shading by depth. */
function rounded(surface: Int32Array): Uint16Array {
  let line = Float32Array.from(surface);
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(GRID_W);
    for (let x = 0; x < GRID_W; x++) {
      let sum = 0;
      let n = 0;
      for (let k = Math.max(0, x - 11); k <= Math.min(GRID_W - 1, x + 11); k++) {
        // A pit weighs little against the ground on either side of it.
        const wt = 1 / (1 + Math.max(0, line[k] - surface[x]) * 0.06);
        sum += line[k] * wt;
        n += wt;
      }
      next[x] = sum / n;
    }
    line = next;
  }
  return Uint16Array.from(line);
}

export interface Light {
  x: number;
  y: number;
  radius: number;
  intensity: number;
  r: number;
  g: number;
  b: number;
}

export class TerrainRenderer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null>;
  private vao: WebGLVertexArrayObject;
  private matTex: WebGLTexture;
  private bgTex: WebGLTexture;
  private surfTex: WebGLTexture;
  private texArr: WebGLTexture;
  private backTex: WebGLTexture;
  private openTex: WebGLTexture;
  private fallsTex: WebGLTexture;
  private falls = new Falls();
  private blazeTex: WebGLTexture;
  readonly blaze = new Blaze();
  private bgCaptured = false;
  private scratch = new Uint8Array(CHUNK * CHUNK);
  private stamp = new Int32Array(CHUNK_COUNT).fill(-2);
  readonly lightData = new Float32Array(MAX_LIGHTS * 4);
  readonly lightCols = new Float32Array(MAX_LIGHTS * 3);

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = program(gl, VS, FS);
    this.u = uniforms(gl, this.prog, [
      'uCam',
      'uView',
      'uMat',
      'uSurf',
      'uBack',
      'uOpen',
      'uFalls',
      'uBlaze',
      'uPixels',
      'uPalette',
      'uTime',
      'uRain',
      'uClimate',
      'uCold',
      'uGrid',
      'uSea',
      'uDay',
      'uLights',
      'uLightCol',
      'uLightCount',
      'uBg',
      'uTex',
      'uTexScale',
    ]);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.matTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.matTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, GRID_W, GRID_H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.bgTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8UI, GRID_W, GRID_H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.surfTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.surfTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16UI, GRID_W, 2);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    // The material patterns. Seeded flat mid-grey, which modulates every
    // material to exactly its own colour, so the first frames are right before
    // the image has decoded.
    this.texArr = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArr);
    // RGBA rather than RGB: the image arrives through a 2D canvas, which only
    // ever hands over RGBA, and WebGL refuses RGBA data for an RGB texture.
    // With RGB8 here every layer upload failed and the ground silently stayed
    // the flat mid-grey seed below - no texture at all.
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 6, gl.RGBA8, TEX_SIZE, TEX_SIZE, TEX_LAYERS);
    const flat = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
    flat.fill(128);
    for (let l = 0; l < TEX_LAYERS; l++) {
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY, 0, 0, 0, l, TEX_SIZE, TEX_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, flat,
      );
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    this.loadMaterials();

    this.backTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.backTex);
    gl.texStorage2D(gl.TEXTURE_2D, 5, gl.RGBA8, BACK_W, BACK_H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.loadBackdrop();

    this.openTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.openTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, GRID_W, GRID_H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.fallsTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.fallsTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, GRID_W, GRID_H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.blazeTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.blazeTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, GRID_W, GRID_H);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const pal = new Float32Array(PALETTE_FLOATS);
    for (let i = 0; i < MAT_COUNT; i++) {
      pal[i * 3] = PALETTE[i][0] / 255;
      pal[i * 3 + 1] = PALETTE[i][1] / 255;
      pal[i * 3 + 2] = PALETTE[i][2] / 255;
    }
    gl.useProgram(this.prog);
    gl.uniform3fv(this.u.uPalette, pal);
    gl.uniform1i(this.u.uMat, 0);
    gl.uniform1i(this.u.uSurf, 1);
    gl.uniform1i(this.u.uBg, 2);
    gl.uniform1i(this.u.uTex, 3);
    gl.uniform1i(this.u.uBack, 4);
    gl.uniform1i(this.u.uOpen, 5);
    gl.uniform1i(this.u.uFalls, 6);
    gl.uniform1i(this.u.uBlaze, 7);
    gl.uniform1f(this.u.uTexScale, 1 / TEX_REPEAT);
    gl.uniform2f(this.u.uGrid, GRID_W, GRID_H);
    gl.uniform1f(this.u.uSea, SEA_LEVEL);
  }

  /**
   * Pulls the material strip in and slices it into the array's layers.
   *
   * Asynchronous on purpose: the round starts on the mean colours and sharpens
   * a frame or two later, which is far better than holding the first frame
   * hostage to a texture decode on a phone.
   */
  private loadMaterials(): void {
    const gl = this.gl;
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = TEX_SIZE;
      cv.height = TEX_SIZE;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArr);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      for (let l = 0; l < TEX_LAYERS; l++) {
        ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
        ctx.drawImage(img, 0, l * TEX_SIZE, TEX_SIZE, TEX_SIZE, 0, 0, TEX_SIZE, TEX_SIZE);
        gl.texSubImage3D(
          gl.TEXTURE_2D_ARRAY, 0, 0, 0, l, TEX_SIZE, TEX_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, cv,
        );
      }
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    };
    img.src = `${import.meta.env.BASE_URL}ground.webp`;
  }

  /** The backdrop sheet: three grey pictures one under the other, put back together as channels. */
  private loadBackdrop(): void {
    const gl = this.gl;
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = BACK_W;
      cv.height = BACK_H * 3;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const from = ctx.getImageData(0, 0, BACK_W, BACK_H * 3).data;
      const n = BACK_W * BACK_H;
      const out = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        out[i * 4] = from[i * 4];
        out[i * 4 + 1] = from[(i + n) * 4];
        out[i * 4 + 3] = from[(i + n * 2) * 4];
      }
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.backTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BACK_W, BACK_H, gl.RGBA, gl.UNSIGNED_BYTE, out);
      gl.generateMipmap(gl.TEXTURE_2D);
    };
    img.src = `${import.meta.env.BASE_URL}backdrop.webp`;
  }

  /**
   * Works out how far each cell of natural air is from the open sky. A gap in
   * the ground narrower than a house counts as a hole, with a wall behind it.
   */
  private openness(land: Uint8Array, surface: Int32Array): Uint8Array {
    const reach = 26;
    const low = new Int32Array(GRID_W);
    const line = new Int32Array(GRID_W);
    for (let x = 0; x < GRID_W; x++) {
      let m = GRID_H;
      for (let k = Math.max(0, x - reach); k <= Math.min(GRID_W - 1, x + reach); k++) m = Math.min(m, surface[k]);
      low[x] = m;
    }
    for (let x = 0; x < GRID_W; x++) {
      let m = 0;
      for (let k = Math.max(0, x - reach); k <= Math.min(GRID_W - 1, x + reach); k++) m = Math.max(m, low[k]);
      line[x] = m;
    }
    const out = new Uint8Array(GRID_W * GRID_H);
    let ring: number[] = [];
    for (let x = 0; x < GRID_W; x++) {
      const end = Math.min(GRID_H, Math.max(line[x], 0) + 4);
      for (let y = 0; y < end; y++) out[y * GRID_W + x] = 255;
      for (let y = 0; y < end; y++) ring.push(y * GRID_W + x);
    }
    for (let v = 247; v > 0 && ring.length > 0; v -= 8) {
      const next: number[] = [];
      for (const i of ring) {
        const x = i % GRID_W;
        for (const j of [x > 0 ? i - 1 : -1, x < GRID_W - 1 ? i + 1 : -1, i - GRID_W, i + GRID_W]) {
          if (j < 0 || j >= out.length || out[j] > 0) continue;
          out[j] = v;
          // Rock takes a value too, for the blend at its edge, but passes none on.
          if (land[j] === MAT.SKY || land[j] === MAT.WATER) next.push(j);
        }
      }
      ring = next;
    }
    return out;
  }

  /**
   * Full re-upload. Used on round start and after a desync resync.
   *
   * The background layer is captured only the first time, because it has to be
   * the landscape as generated, before anyone dug. A resync arrives with the
   * dug state, and the background from round start is still the right one -
   * every client generated it from the same seed.
   */
  private climate = 0;
  /** Winter, 0 to 1. The renderer sets it every frame. */
  cold = 0;
  day: [number, number, number, number] = [0, 0, 0.72, 0];

  reset(w: World, surface: Int32Array): void {
    this.climate = climateOf(w);
    const gl = this.gl;
    if (!this.bgCaptured) {
      this.bgCaptured = true;
      // What stands on the ground leaves sky behind when it goes, not a tunnel
      // wall in the shape of a tree.
      const behind = w.mat.slice();
      for (let i = 0; i < behind.length; i++) {
        const m = behind[i];
        if (m === MAT.WOOD || m === MAT.LEAVES || m === MAT.LADDER || m === MAT.FIRE || m === MAT.PROP || m === MAT.RAIL || m === MAT.WATER) behind[i] = MAT.SKY;
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.bindTexture(gl.TEXTURE_2D, this.openTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RED, gl.UNSIGNED_BYTE, this.openness(behind, surface));
      gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        GRID_W,
        GRID_H,
        gl.RED_INTEGER,
        gl.UNSIGNED_BYTE,
        behind,
      );
    }
    gl.bindTexture(gl.TEXTURE_2D, this.matTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, GRID_H, gl.RED_INTEGER, gl.UNSIGNED_BYTE, w.mat);
    const surf = new Uint16Array(GRID_W);
    for (let x = 0; x < GRID_W; x++) surf[x] = surface[x];
    gl.bindTexture(gl.TEXTURE_2D, this.surfTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID_W, 1, gl.RED_INTEGER, gl.UNSIGNED_SHORT, surf);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 1, GRID_W, 1, gl.RED_INTEGER, gl.UNSIGNED_SHORT, rounded(surface));
    for (let i = 0; i < CHUNK_COUNT; i++) this.stamp[i] = w.chunkStamp[i];
  }

  /** Uploads only the chunks the simulation touched since the last frame. */
  sync(w: World): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.matTex);
    let uploads = 0;
    for (let ci = 0; ci < CHUNK_COUNT && uploads < MAX_CHUNK_UPLOADS; ci++) {
      if (w.chunkStamp[ci] <= this.stamp[ci]) continue;
      this.stamp[ci] = w.chunkStamp[ci];
      const cx = (ci % CHUNKS_X) * CHUNK;
      const cy = Math.floor(ci / CHUNKS_X) * CHUNK;
      const s = this.scratch;
      for (let y = 0; y < CHUNK; y++) {
        const row = (cy + y) * GRID_W + cx;
        s.set(w.mat.subarray(row, row + CHUNK), y * CHUNK);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, cx, cy, CHUNK, CHUNK, gl.RED_INTEGER, gl.UNSIGNED_BYTE, s);
      uploads++;
    }
  }

  /** Follows falling water and fire in the view. Once per frame. */
  flow(w: World, camX: number, camY: number, viewW: number, viewH: number): void {
    const view = [Math.floor(camX), Math.floor(camY), Math.ceil(camX + viewW), Math.ceil(camY + viewH)] as const;
    if (this.falls.step(w.mat, ...view)) this.patch(this.fallsTex, this.falls.out, this.falls.last);
    if (this.blaze.step(w.mat, ...view)) this.patch(this.blazeTex, this.blaze.out, this.blaze.box);
  }

  private patch(tex: WebGLTexture, from: Uint8Array, [l, t, r, b]: number[]): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, GRID_W);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, l, t, r - l, b - t, gl.RED, gl.UNSIGNED_BYTE, from, t * GRID_W + l);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  }

  draw(
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    time: number,
    lights: Light[],
    rain: number,
  ): void {
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.matTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.surfTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texArr);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.backTex);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.openTex);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.fallsTex);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.blazeTex);
    gl.uniform1f(this.u.uPixels, gl.drawingBufferWidth);
    gl.uniform2f(this.u.uCam, camX, camY);
    gl.uniform2f(this.u.uView, viewW, viewH);
    gl.uniform1f(this.u.uTime, time);
    gl.uniform1f(this.u.uRain, rain);
    gl.uniform1i(this.u.uClimate, this.climate);
    gl.uniform1f(this.u.uCold, this.cold);
    gl.uniform4f(this.u.uDay, ...this.day);

    const n = Math.min(lights.length, MAX_LIGHTS);
    for (let i = 0; i < n; i++) {
      const L = lights[i];
      this.lightData[i * 4] = L.x;
      this.lightData[i * 4 + 1] = L.y;
      this.lightData[i * 4 + 2] = L.radius;
      this.lightData[i * 4 + 3] = L.intensity;
      this.lightCols[i * 3] = L.r;
      this.lightCols[i * 3 + 1] = L.g;
      this.lightCols[i * 3 + 2] = L.b;
    }
    gl.uniform4fv(this.u.uLights, this.lightData);
    gl.uniform3fv(this.u.uLightCol, this.lightCols);
    gl.uniform1i(this.u.uLightCount, n);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }
}
