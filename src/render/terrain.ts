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
uniform vec2 uGrid;
uniform vec2 uCam;
uniform vec2 uView;
uniform float uSea;
/**
 * The landscape materials, one tiling bitmap per layer.
 *
 * Clonk draws its ground from tiled texture bitmaps, and no amount of noise
 * in a shader gets to the same place: the grain of real earth is not a
 * function anyone writes by hand. These are OpenClonk's own material
 * textures, CC-BY 3.0, listed with their authors in ASSETS.csv.
 */
uniform sampler2DArray uTex;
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
  return texelFetch(uMat, c, 0).r;
}

/** Passable to a clonk. Used by the shading that asks "is there open space". */
bool isAir(uint m) { return m == 0u || m == 7u || m == 12u || (m >= 14u && m <= 16u) || (m >= 19u && m != 21u); }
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
  return texture(uTex, vec3(w * uTexScale, layer)).rgb;
}

vec3 modulate(vec3 base, vec3 pattern) {
  // The bitmaps carry strong cracks and blotches that read as cartoon at
  // close zoom. Pulling the pattern towards mid-grey keeps the grain and drops
  // the doodles; a fine per-subpixel hash adds the grit real soil has.
  vec3 pat = mix(vec3(0.5), pattern, 0.62);
  float grit = hash1(ivec2(floor(vWorld * 3.0))) - 0.5;
  return clamp(base * pat * 2.0 * (1.0 + grit * 0.07), 0.0, 1.0);
}

/** Clonk's Tunnel material has no cell of its own here, so its colour lives in the shader. */
const vec3 TUNNEL_COL = vec3(0.30, 0.23, 0.17);

// --- surface shape ---------------------------------------------------------

float solidF(ivec2 c) { uint m = matAt(c); return isVoid(m) || m == 12u ? 0.0 : 1.0; }

/** How much foliage surrounds a point, blurred well past the cell grid. */
float leafCover(vec2 w) {
  vec2 p = w - 0.5;
  ivec2 b = ivec2(floor(p));
  float sum = 0.0;
  float tot = 0.0;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    vec2 d = vec2(float(x), float(y)) - fract(p);
    float k = max(0.0, 1.0 - dot(d, d) / 5.0);
    k *= k;
    tot += k;
    if (matAt(b + ivec2(x, y)) == 12u) sum += k;
  }
  return sum / tot;
}

/**
 * A crown as round puffs of leaves: the nearest of a jittered field of balls,
 * each lit from the upper right like the sun in the sky. rgb is the colour, w
 * the coverage, so crowns have scalloped outlines rather than cell edges.
 */
vec4 foliage(vec2 w) {
  vec2 sway = vec2(sin(uTime * 1.1 + w.x * 0.04) * 0.5, 0.0);
  vec2 q = (w + sway) / 4.6;
  vec2 g = floor(q);
  float best = 9.0;
  vec3 blend = vec3(0.0);
  float mass = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 id = ivec2(g) + ivec2(x, y);
    vec2 o = vec2(hash1(id), hash1(id + ivec2(57, 113)));
    vec2 d = g + vec2(float(x), float(y)) + 0.2 + 0.6 * o - q;
    float l = dot(d, d);
    best = min(best, l);
    // Neighbouring puffs melt into each other instead of meeting at a crease.
    float k = exp(-l * 9.0);
    blend += vec3(-d, o.x) * k;
    mass += k;
  }
  vec2 rel = blend.xy / mass;
  float tone = blend.z / mass;
  float r = sqrt(best);
  float cover = leafCover(w + sway) + (0.42 - r) * 0.34;
  float a = smoothstep(0.40, 0.48, cover);
  float light = clamp(0.5 + dot(rel, vec2(0.62, -0.9)), 0.0, 1.0);
  float high = 1.0 - leafCover(w + vec2(2.6, -4.2));
  float v = light * 0.62 + high * 0.42 - smoothstep(0.5, 0.85, r) * 0.3 + (vnoise(w * 1.7) - 0.5) * 0.16;
  vec3 col = mix(vec3(0.13, 0.30, 0.15), vec3(0.30, 0.52, 0.19), smoothstep(0.12, 0.5, v));
  col = mix(col, vec3(0.62, 0.77, 0.30), smoothstep(0.5, 0.95, v));
  col *= 0.92 + 0.16 * tone;
  // A soft dark rim holds the crown against the sky.
  col = mix(vec3(0.10, 0.21, 0.12), col, smoothstep(0.44, 0.60, cover));
  return vec4(col, a);
}

/** Whether any leaf is near enough for foliage() to matter here. */
bool leafNear(ivec2 c) {
  return matAt(c) == 12u || matAt(c + ivec2(2, 0)) == 12u || matAt(c - ivec2(2, 0)) == 12u
      || matAt(c + ivec2(0, 2)) == 12u || matAt(c - ivec2(0, 2)) == 12u;
}

/**
 * The material to draw at a point inside solid ground, with how clear-cut the
 * choice is. A weighted vote of the nine cells around it rounds the corners of
 * veins and boulders, which the raw grid draws as stairs.
 */
uint votedMaterial(uint m, ivec2 c, out float margin) {
  margin = 1.0;
  // Inside a vein, which is nearly everywhere, there is nothing to decide.
  if (matAt(c + ivec2(1, 0)) == m && matAt(c - ivec2(1, 0)) == m
      && matAt(c + ivec2(0, 1)) == m && matAt(c - ivec2(0, 1)) == m) return m;
  uint around[9];
  float wt[9];
  vec2 f = fract(vWorld) - 0.5;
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
    if (isVoid(n) || isLiquidM(n) || n == 11u || n == 12u || n == 10u) continue;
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
  col *= 1.0 - 0.45 * occ;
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
  uint m;
  m = matAt(c + ivec2(0, 1)); if (!isVoid(m) && m != 12u) return m;
  m = matAt(c + ivec2(0, -1)); if (!isVoid(m) && m != 12u) return m;
  m = matAt(c + ivec2(-1, 0)); if (!isVoid(m) && m != 12u) return m;
  m = matAt(c + ivec2(1, 0)); if (!isVoid(m) && m != 12u) return m;
  m = matAt(c + ivec2(-1, 1)); if (!isVoid(m) && m != 12u) return m;
  m = matAt(c + ivec2(1, 1)); if (!isVoid(m) && m != 12u) return m;
  m = matAt(c + ivec2(-1, -1)); if (!isVoid(m) && m != 12u) return m;
  m = matAt(c + ivec2(1, -1)); if (!isVoid(m) && m != 12u) return m;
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
  return sum;
}

// --- sky -------------------------------------------------------------------

/**
 * A ridge line for a distant mountain range, in layer pixels. Two octaves of
 * smooth noise plus a sharper third, so peaks are pointed and slopes are long.
 */
float ridge(float x, float seed) {
  float a = vnoise(vec2(x * 0.0045, seed)) * 0.62;
  float b = vnoise(vec2(x * 0.011, seed + 7.0)) * 0.26;
  float c = vnoise(vec2(x * 0.027, seed + 13.0)) * 0.12;
  return a + b + c;
}

vec3 sky(vec2 world, vec2 screen) {
  // A real daytime sky: deep blue overhead, pale and hazy at the horizon.
  float h = clamp(screen.y, 0.0, 1.0);
  vec3 zenith = vec3(0.30, 0.52, 0.84);
  vec3 horizon = vec3(0.76, 0.85, 0.93);
  vec3 near1 = vec3(0.33, 0.52, 0.47);
  vec3 near2 = vec3(0.27, 0.49, 0.30);
  vec3 cloudTint = vec3(1.0);
  if (uClimate == 1) {
    zenith = vec3(0.33, 0.58, 0.85); horizon = vec3(0.98, 0.88, 0.69);
    near1 = vec3(0.80, 0.60, 0.38); near2 = vec3(0.86, 0.65, 0.36);
  } else if (uClimate == 2) {
    zenith = vec3(0.44, 0.62, 0.84); horizon = vec3(0.90, 0.94, 0.98);
    near1 = vec3(0.60, 0.72, 0.82); near2 = vec3(0.72, 0.82, 0.90);
  } else if (uClimate == 3) {
    zenith = vec3(0.36, 0.27, 0.38); horizon = vec3(0.97, 0.62, 0.38);
    near1 = vec3(0.42, 0.27, 0.27); near2 = vec3(0.30, 0.20, 0.20);
    cloudTint = vec3(0.72, 0.52, 0.50);
  }
  vec3 col = mix(zenith, horizon, pow(h, 1.6));

  vec2 sunScreen = vec2(0.78, 0.12);
  float aspect = uView.x / max(uView.y, 1.0);
  float sd = length((screen - sunScreen) * vec2(aspect, 1.0));
  col += vec3(1.0, 0.93, 0.78) * (0.22 * smoothstep(0.55, 0.0, sd) + 0.5 * smoothstep(0.035, 0.0, sd));

  // Fair-weather cumulus: heaped puffs on a flat base, sunlit on top. Two
  // rows drift at different speeds.
  vec2 sp = vec2(screen.x * aspect, screen.y);
  for (int row = 0; row < 2 && h < 0.8; row++) {
    float size = row == 0 ? 0.62 : 0.9;
    vec2 q = vec2(sp.x + uCam.x * (row == 0 ? 0.0005 : 0.0009) + uTime * (row == 0 ? 0.002 : 0.0035), sp.y + uCam.y * 0.0003) / size;
    float cell = floor(q.x);
    float body = 0.0;
    float lightC = 0.0;
    float fray = -1.0;
    for (int n = -1; n <= 1; n++) {
      ivec2 id = ivec2(int(cell) + n, 300 + row * 17);
      float h0 = hash1(id);
      if (h0 < 0.3) continue;
      vec2 at0 = vec2(cell + float(n) + 0.3 + 0.4 * hash1(id + ivec2(0, 5)), (row == 0 ? 0.34 : 0.10) + 0.22 * hash1(id + ivec2(0, 9)));
      float wide = 0.20 + 0.14 * h0;
      // Most of the sky is nowhere near this cloud.
      vec2 off = q - at0;
      if (abs(off.x) > wide * 1.35 || off.y > 0.013 || off.y < -wide) continue;
      if (fray < 0.0) fray = (vnoise(q * 30.0) - 0.5) * 0.12;
      for (int k = 0; k < 6; k++) {
        float t = float(k) / 5.0 * 2.0 - 1.0;
        float rad = wide * (0.46 - 0.24 * t * t) * (0.8 + 0.4 * hash1(id + ivec2(k, 21)));
        vec2 ctr = at0 + vec2(t * wide, -rad * 0.75);
        vec2 d = q - ctr;
        float l = length(d) / rad;
        float a = smoothstep(1.0, 0.86, l + fray) * smoothstep(0.012, -0.012, q.y - at0.y);
        float lit = clamp(0.62 + dot(d / rad, vec2(0.35, -0.5)), 0.0, 1.0) * smoothstep(0.02, -0.16, q.y - at0.y - 0.0);
        lightC = mix(lightC, lit, a);
        body = max(body, a);
      }
    }
    vec3 cloud = mix(vec3(0.74, 0.82, 0.92), vec3(1.0, 0.995, 0.97), lightC);
    col = mix(col, cloud * cloudTint, (uClimate == 1 ? 0.45 : 1.0) * body * (row == 0 ? 0.8 : 0.96) * (1.0 - smoothstep(0.45, 0.8, h)));
  }

  // Distant ranges, two layers. Each is drawn in its own parallax space so it
  // slides behind the island more slowly the further away it is, and fades
  // towards the horizon colour with distance: aerial perspective.
  for (int L = 0; L < 3; L++) {
    float k = L == 0 ? 0.08 : L == 1 ? 0.18 : 0.32;
    vec2 lp = world - uCam * (1.0 - k);
    float base = uSea - (L == 0 ? 165.0 : L == 1 ? 118.0 : 78.0);
    float amp = L == 0 ? 120.0 : L == 1 ? 105.0 : 70.0;
    float seed = float(L) * 31.0;
    float r = ridge(lp.x, seed);
    // Crags on the far range, treetops on the hills.
    float crag = L == 0 ? abs(vnoise(vec2(lp.x * 0.05, 3.0)) - 0.5) * 22.0 + abs(vnoise(vec2(lp.x * 0.16, 9.0)) - 0.5) * 7.0 : 0.0;
    float fir = 0.0;
    if (L > 0 && uClimate != 1 && uClimate != 3) {
      float pitch = L == 1 ? 4.0 : 7.0;
      float u = lp.x / pitch;
      float hgt = hash1(ivec2(int(floor(u)), 40 + L));
      fir = (1.0 - abs(fract(u) * 2.0 - 1.0)) * pitch * (0.7 + 1.1 * hgt);
    }
    float top = base - r * amp - crag - fir;
    if (lp.y > top) {
      float under = lp.y - top;
      vec3 col0;
      if (L == 0) {
        // Faces turned to the sun or away from it, snow lying on the upper parts.
        float face = vnoise(vec2(lp.x * 0.05 + under * 0.03, 3.0)) - vnoise(vec2(lp.x * 0.05 + under * 0.03 + 0.35, 3.0));
        col0 = mix(vec3(0.42, 0.50, 0.66), vec3(0.62, 0.68, 0.78), smoothstep(-0.10, 0.12, face));
        float line = 14.0 + 60.0 * (r - 0.45) + 16.0 * vnoise(vec2(lp.x * 0.09, 17.0));
        float snow = smoothstep(line, line - 5.0, under);
        if (uClimate == 1) col0 = mix(vec3(0.70, 0.50, 0.40), vec3(0.88, 0.70, 0.52), smoothstep(-0.10, 0.12, face)) * (0.94 + 0.10 * step(0.5, fract(under * 0.07)));
        else if (uClimate == 3) {
          // Glowing runs down the flanks.
          float run = smoothstep(0.035, 0.0, abs(vnoise(vec2(lp.x * 0.06, under * 0.012)) - 0.5)) * smoothstep(120.0, 0.0, under);
          col0 = mix(mix(vec3(0.34, 0.24, 0.30), vec3(0.50, 0.34, 0.34), smoothstep(-0.10, 0.12, face)), vec3(1.5, 0.55, 0.16), run);
        } else col0 = mix(col0, mix(vec3(0.80, 0.87, 0.97), vec3(1.0, 0.99, 0.97), smoothstep(-0.08, 0.08, face)), snow);
      } else {
        vec3 far = L == 1 ? near1 : near2;
        col0 = far * (0.86 + 0.28 * vnoise(lp * vec2(0.10, 0.16)));
        col0 = mix(col0, far * 1.45, 0.4 * smoothstep(10.0, 60.0, under));
      }
      float haze = (L == 0 ? 0.46 : L == 1 ? 0.26 : 0.10) + 0.34 * smoothstep(0.0, 170.0, under);
      col = mix(col0, horizon, clamp(haze, 0.0, 0.85));
    }
  }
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

  if (m == 11u) {
    // Bark: a round trunk, lit from the sun's side, with vertical furrows and
    // the odd knot. The position across the trunk comes from how far the wood
    // runs to either side.
    int dl = 0;
    int dr = 0;
    for (int k = 1; k <= 4; k++) { if (matAt(c - ivec2(k, 0)) != 11u) break; dl = k; }
    for (int k = 1; k <= 4; k++) { if (matAt(c + ivec2(k, 0)) != 11u) break; dr = k; }
    float across = (float(dl) + fract(w.x) + 0.0) / float(dl + dr + 1);
    float round_ = sin(across * 3.14159);
    float furrow = vnoise(vec2(w.x * 2.2, w.y * 0.22));
    vec3 col = mix(vec3(0.24, 0.17, 0.11), vec3(0.50, 0.38, 0.26), furrow);
    col *= 0.55 + 0.45 * round_ + 0.25 * across;
    if (vnoise(p * 0.4) > 0.82) col *= 0.7;
    return col;
  }
  if (m == 18u) {
    // Snow: near-white, blue in its hollows, with the odd crystal catching the
    // light. Wind-packed layers show as faint horizontal bands.
    float drift = vnoise(vec2(p.x * 0.05, p.y * 0.22));
    vec3 col = mix(vec3(0.80, 0.86, 0.95), base, smoothstep(0.25, 0.75, n));
    col *= 0.94 + 0.08 * drift;
    if (hash1(fine) > 0.985) col += vec3(0.25);
    return col;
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
    return col;
  }
  return base * (0.85 + 0.3 * n);
}

/**
 * How much daylight reaches open space underground. Bright near the surface,
 * fading over the first hundred cells or so and never to black: the style is
 * a bright, readable world, and the worker's lamp does the rest.
 */
float caveLight(ivec2 c, float surf) {
  return mix(1.0, 0.42, smoothstep(4.0, 130.0, float(c.y) - surf));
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
  if (uClimate == 1 || uClimate == 2 || float(c.y) > surf + 3.0) return vec4(0.0);
  int g = -1;
  for (int k = 1; k <= 3; k++) {
    uint m = matAt(c + ivec2(0, k));
    if (!isVoid(m)) { if (grassy(m) && isVoid(matAt(c + ivec2(0, k - 1)))) g = k; break; }
  }
  if (g < 0) return vec4(0.0);
  float sway = sin(uTime * 1.3 + vWorld.x * 0.05) * 0.25;
  float above = float(c.y + g) - vWorld.y;            // height above the ground, cells
  float gx = (vWorld.x + sway * above * 0.5) * 1.15;
  float r = hash1(ivec2(int(floor(gx)), 77));
  float hgt = 1.0 + r * 2.4;
  if (above > hgt) return vec4(0.0);
  float body = abs(fract(gx) - 0.5) * 2.0;
  float a = smoothstep(0.0, 0.25, 1.0 - above / hgt - body * 0.9);
  vec3 col = mix(vec3(0.27, 0.50, 0.17), vec3(0.66, 0.82, 0.32), clamp(above / hgt, 0.0, 1.0)) * (0.9 + 0.2 * r);
  if (uClimate == 3) return vec4(mix(vec3(0.34, 0.27, 0.20), vec3(0.66, 0.47, 0.28), clamp(above / hgt, 0.0, 1.0)) * (0.9 + 0.2 * r), a);
  // Now and then a flower.
  if (r > 0.955 && above > hgt - 1.1) { col = hash1(ivec2(int(floor(gx)), 5)) > 0.5 ? vec3(1.0, 0.93, 0.55) : vec3(1.0, 0.72, 0.74); a = 1.0 - smoothstep(0.55, 0.75, body); }
  return vec4(col, a);
}

/** Colour of the open air at a point: sky above the ground, tunnel below it. */
vec3 airColour(ivec2 c, float surf, float depth) {
  // Anything that was solid when the island was made is a dug tunnel.
  if (!isVoid(texelFetch(uBg, c, 0).r)) return tunnelColour(c) * caveLight(c, surf);
  float t = clamp((float(c.y) - surf) / 3.5, 0.0, 1.0);
  if (t < 1.0) return mix(sky(vWorld, vScreen), tunnelColour(c) * caveLight(c, surf), t);
  return tunnelColour(c) * caveLight(c, surf);

}


/**
 * Lava: a slow churn of bright molten veins under a darker skin that cracks
 * and re-forms. Brighter than white in places on purpose: the bloom pass
 * picks that up and the pool glows.
 */
vec3 lavaColour(ivec2 c) {
  vec2 p = vWorld;
  float t = uTime;
  float flow = fbm(p * 0.07 + vec2(t * 0.05, -t * 0.03));
  float veins = fbm(p * 0.16 + vec2(-t * 0.09, t * 0.04) + flow * 2.0);
  float crust = smoothstep(0.42, 0.62, veins);
  vec3 hot = vec3(1.55, 0.95, 0.30);
  vec3 warm = vec3(1.15, 0.36, 0.06);
  vec3 skin = vec3(0.30, 0.07, 0.03);
  vec3 col = mix(hot, warm, smoothstep(0.30, 0.55, flow));
  col = mix(col, skin, crust * 0.85);
  // The surface boils: bright blisters that pop and fade.
  if (matAt(c + ivec2(0, -1)) != 14u) {
    col = mix(col, hot * 1.2, 0.35 + 0.25 * sin(p.x * 0.5 + t * 3.0));
  }
  return col;
}

/** Acid: a sickly green that glows faintly, with bubbles rising through it. */
vec3 acidColour(ivec2 c, float dnorm) {
  vec2 p = vWorld;
  vec3 col = mix(uPalette[15] * 1.1, uPalette[15] * 0.38, dnorm);
  // Murky swirls, so a pool has depth rather than being a flat green.
  float swirl = fbm(p * 0.06 + vec2(uTime * 0.04, -uTime * 0.02));
  col *= 0.75 + 0.5 * swirl;
  float bubble = hash1(ivec2(floor(p.x * 0.5), floor(p.y * 0.5 + uTime * 4.0)));
  if (bubble > 0.97) col += vec3(0.25, 0.35, 0.12);
  col *= 0.9 + 0.15 * fbm(p * 0.12 + vec2(0.0, uTime * 0.3));
  if (matAt(c + ivec2(0, -1)) != 15u) col += vec3(0.10, 0.14, 0.04);
  return col;
}

/** Oil: nearly black, with a rainbow sheen sliding across its surface. */
vec3 oilColour(ivec2 c) {
  vec2 p = vWorld;
  vec3 col = uPalette[16] * (0.85 + 0.3 * fbm(p * 0.1 + vec2(uTime * 0.05, 0.0)));
  if (matAt(c + ivec2(0, -1)) != 16u) {
    float h = fract(p.x * 0.02 + fbm(p * 0.05) * 1.5 + uTime * 0.04);
    vec3 sheen = 0.5 + 0.5 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67)));
    col += sheen * 0.22;
  }
  return col;
}

/** Water, shaded by how deep below its own surface the pixel sits, and
 *  translucent over whatever is behind it. */
vec3 waterColour(ivec2 c, float depth) {
  uint lm = matAt(c);
  if (lm == 14u) return lavaColour(c);
  if (lm == 16u) return oilColour(c);
  if (lm == 15u) {
    int ad = 1;
    for (int k = 1; k <= 8; k++) {
      if (matAt(c + ivec2(0, -k)) != 15u) break;
      ad = k + 1;
    }
    vec3 a = acidColour(c, clamp(float(ad) / 8.0, 0.0, 1.0));
    if (!isVoid(texelFetch(uBg, c, 0).r)) a = mix(tunnelColour(c) * 0.75, a, 0.7);
    return a;
  }
  int wd = 1;
  for (int k = 1; k <= 8; k++) {
    if (matAt(c + ivec2(0, -k)) != 7u) break;
    wd = k + 1;
  }
  float dnorm = clamp(float(wd) / 8.0, 0.0, 1.0);
  float wave = sin(vWorld.x * 0.14 + uTime * 1.6) * 0.5 + 0.5;
  float wave2 = sin(vWorld.x * 0.41 - uTime * 2.3) * 0.5 + 0.5;
  vec3 shallow = uPalette[7] * 1.18 + vec3(0.03, 0.06, 0.08);
  vec3 deepCol = uPalette[7] * 0.86;
  vec3 col = mix(shallow, deepCol, dnorm);
  col *= 0.90 + 0.12 * wave + 0.06 * wave2;
  float caustic = fbm(vec2(vWorld.x * 0.30 + uTime * 0.8, vWorld.y * 0.16));
  col += vec3(0.05, 0.09, 0.10) * smoothstep(0.55, 0.9, caustic) * (1.0 - dnorm);
  if (matAt(c + ivec2(0, -1)) != 7u) {
    col += vec3(0.22, 0.26, 0.28) * (0.6 + 0.4 * wave);
    if (hash1(ivec2(floor(vWorld * 3.0)) + ivec2(int(uTime * 6.0), 0)) > 0.82) {
      col += vec3(0.20, 0.24, 0.26);
    }
  }
  // See through it into a flooded tunnel. A cell can only hold one material,
  // so what is behind the water is whatever the background layer says was
  // there before it was dug.
  if (!isVoid(texelFetch(uBg, c, 0).r)) col = mix(tunnelColour(c) * 0.75, col, 0.62);
  return col;
}

/** Fully shaded material colour, including relief and edge lighting. */
vec3 solidColour(uint m, ivec2 c, float surf, float depth, float cov, vec2 grad) {
  if (isLiquidM(m)) return waterColour(c, depth);
  float margin = 1.0;
  if (m != 10u && m != 11u) m = votedMaterial(m, c, margin);
  vec3 col = material(m, c, vWorld);
  float below = float(c.y) - surf;

  // Soil profile: a dark humus band under the surface, then the subsoil
  // gradually greying and cooling with depth, as a real cut bank does.
  if (grassy(m)) {
    float humus = 1.0 - smoothstep(2.0, 9.0 + 3.0 * vnoise(vWorld * 0.08), below);
    col = mix(col, col * vec3(0.62, 0.55, 0.48), humus * 0.8);
    // A green cap where the soil meets daylight, or what grows there instead.
    vec3 cap = uClimate == 1 ? vec3(0.80, 0.66, 0.40) : uClimate == 3 ? vec3(0.42, 0.33, 0.24) : vec3(0.30, 0.50, 0.17);
    if (isVoid(matAt(c + ivec2(0, -1))) && below < 3.0) col = mix(col, cap, 0.85);
    else if (isVoid(matAt(c + ivec2(0, -2))) && below < 4.0) col = mix(col, cap * 0.78, 0.45);
  }
  col = mix(col, col * vec3(0.86, 0.88, 0.94), smoothstep(10.0, 260.0, below));

  // Seams: a soft dark line where two solids meet, so veins sit in the rock.
  col *= mix(0.62, 1.0, smoothstep(0.0, 0.42, margin));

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
  float soft = surf;
  if (!isVoid(m) && float(c.y) < surf + 60.0) {
    for (int k = -2; k <= 2; k++) if (k != 0) soft += float(texelFetch(uSurf, ivec2(clamp(c.x + k * 9, 0, int(uGrid.x) - 1), 0), 0).r);
    soft = max(surf, soft / 5.0);
  }
  float depth = clamp((float(c.y) - surf) / 260.0, 0.0, 1.0);

  // Antialiased silhouette. The smoothed coverage field decides how much of
  // this pixel is solid, so boundaries become smooth curves instead of the
  // stair-steps of the underlying cell grid - the difference between a tile map
  // and a landscape.
  vec3 edge = coverage(vWorld);
  float cov = edge.x;
  vec2 grad = edge.yz;
  float fill = smoothstep(0.44, 0.56, cov);

  vec3 col;
  bool lit = true;

  // Behind foliage is whatever the air there would show.
  if (m == 12u) m = 0u;
  if (!isVoid(m) && fill >= 0.999) {
    col = solidColour(m, c, soft, depth, cov, grad);
  } else if (isVoid(m) && fill <= 0.001) {
    col = airColour(c, surf, depth);
    if (float(c.y) <= surf) lit = false;
  } else {
    // In the transition band: blend sky against the nearest material, which is
    // what antialiases the outline.
    uint sm = isVoid(m) ? nearestSolid(c) : m;
    vec3 air = airColour(c, surf, depth);
    vec3 solid = sm == 0u ? air : solidColour(sm, c, soft, depth, cov, grad);
    col = mix(air, solid, fill);
  }

  if (isVoid(m) && fill < 0.5) {
    vec4 gb = grassBlade(c, surf);
    col = mix(col, gb.rgb * (1.0 - 0.18 * sunShadow(c, surf)), gb.w);
  }

  // Crowns stand in front of trunks and sky alike.
  if (float(c.y) < surf + 40.0 && leafNear(c)) {
    vec4 lf = foliage(vWorld);
    col = mix(col, lf.rgb, lf.w);
    if (lf.w > 0.5) lit = true;
  }

  // Lava glows by itself: no shading pass dims it.
  if (m == 14u) lit = false;
  if (lit) col *= 1.0 + lightAt(vWorld);

  // Ladders: two rails and a rung every fourth cell, over whatever is behind.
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
  if (m == 22u) {
    float puff = fbm(vWorld * 0.12 + vec2(uTime * 0.12, uTime * 0.2));
    col = mix(col, uPalette[22] * 0.9, 0.22 + 0.4 * puff);
  }

  // Fire is drawn over whatever is behind it: a flickering tongue, white-hot
  // at its root and red at its tips, bright enough to bloom.
  if (m == 19u) {
    float rootness = matAt(c + ivec2(0, 1)) == 19u ? 0.55 : 1.0;
    float flick = vnoise(vec2(vWorld.x * 0.6, vWorld.y * 0.35 + uTime * 9.0));
    vec3 flame = mix(vec3(1.4, 0.32, 0.06), vec3(1.7, 1.15, 0.45), flick * rootness);
    col = mix(col, flame, 0.55 + 0.45 * flick);
  }

  // Rain: the light goes grey, and streaks fall wherever there is open sky.
  if (uRain > 0.01 && uClimate == 2) {
    // Snow: flakes of two sizes drifting down, and a softer light.
    float open = 1.0 - smoothstep(0.0, 30.0, float(c.y) - surf);
    col = mix(col, vec3(0.84, 0.88, 0.94), 0.16 * uRain * open);
    if (isVoid(m) && float(c.y) < surf + 2.0) {
      for (int k = 0; k < 2; k++) {
        float size = k == 0 ? 7.0 : 11.0;
        vec2 f = vec2(vWorld.x + sin(uTime * 0.7 + vWorld.y * 0.05) * 3.0, vWorld.y - uTime * (k == 0 ? 17.0 : 26.0)) / size;
        ivec2 id = ivec2(floor(f));
        vec2 at0 = vec2(0.2 + 0.6 * hash1(id), 0.2 + 0.6 * hash1(id + ivec2(31, 7)));
        float d = length((fract(f) - at0) * size);
        col = mix(col, vec3(1.0), step(0.45, hash1(id + ivec2(5, 71))) * smoothstep(k == 0 ? 0.8 : 1.15, 0.2, d) * uRain);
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
      col += vec3(0.30, 0.36, 0.42) * streak * uRain;
    }
  }

  oColor = vec4(col, 1.0);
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
const TEX_SIZE = 192;
const TEX_LAYERS = 8;
/**
 * World pixels one tile covers: the tile size, so one texel lands on one
 * landscape pixel. Clonk samples its patterns exactly like this, and any other
 * ratio either blurs the grain or makes it chunky.
 */
const TEX_REPEAT = TEX_SIZE;
const PALETTE_FLOATS = MAT_COUNT * 3;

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
  private bgCaptured = false;
  private scratch = new Uint8Array(CHUNK * CHUNK);
  private stamp = new Int32Array(CHUNK_COUNT).fill(-2);
  private lightData = new Float32Array(MAX_LIGHTS * 4);
  private lightCols = new Float32Array(MAX_LIGHTS * 3);

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.prog = program(gl, VS, FS);
    this.u = uniforms(gl, this.prog, [
      'uCam',
      'uView',
      'uMat',
      'uSurf',
      'uPalette',
      'uTime',
      'uRain',
      'uClimate',
      'uGrid',
      'uSea',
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
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16UI, GRID_W, 1);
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
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, TEX_SIZE, TEX_SIZE, TEX_LAYERS);
    const flat = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
    flat.fill(128);
    for (let l = 0; l < TEX_LAYERS; l++) {
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY, 0, 0, 0, l, TEX_SIZE, TEX_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, flat,
      );
    }
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    this.loadMaterials();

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
    };
    img.src = `${import.meta.env.BASE_URL}materials.jpg`;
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
        if (m === MAT.WOOD || m === MAT.LEAVES || m === MAT.LADDER || m === MAT.FIRE || m === MAT.PROP || m === MAT.RAIL) behind[i] = MAT.SKY;
      }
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
    gl.uniform2f(this.u.uCam, camX, camY);
    gl.uniform2f(this.u.uView, viewW, viewH);
    gl.uniform1f(this.u.uTime, time);
    gl.uniform1f(this.u.uRain, rain);
    gl.uniform1i(this.u.uClimate, this.climate);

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
