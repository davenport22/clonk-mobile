/** Material ids stored in the grid. Kept as plain consts so esbuild does not
 *  need enum support and the values are stable across the wire. */
export const MAT = {
  SKY: 0,
  EARTH: 1,
  ROCK: 2,
  COAL: 3,
  ORE: 4,
  GOLD: 5,
  SAND: 6,
  WATER: 7,
  GRANITE: 8,
  EARTH_LOOSE: 9,
  STRUCT: 10,
  WOOD: 11,
  LEAVES: 12,
  LOAM: 13,
  LAVA: 14,
  ACID: 15,
  OIL: 16,
  ICE: 17,
  SNOW: 18,
  FIRE: 19,
  /** Not solid: a body passes through it and can climb it. */
  LADDER: 20,
  /** The mineral charges are made of. */
  BRIM: 21,
  /** Pit gas: no air to breathe, rises, and goes up at a spark. */
  GAS: 22,
  RAIL: 23,
  PROP: 24,
} as const;

export const MAT_COUNT = 25;

/** Carryable chunk kinds. Index into team stock arrays. */
export const CHUNK_KIND = {
  COAL: 0,
  ORE: 1,
  GOLD: 2,
  METAL: 3,
  WOOD: 4,
  LOAM: 5,
  BRIM: 6,
  STONE: 7,
} as const;

export const CHUNK_KIND_COUNT = 8;

export const CHUNK_NAMES = ['Coal', 'Ore', 'Gold', 'Metal', 'Wood', 'Loam', 'Brimstone', 'Stone'];
export const CHUNK_SHORT = ['Co', 'Or', 'Au', 'Me', 'Wd', 'Lo', 'Br', 'St'];

/**
 * Valuable cells that must be removed before one carryable chunk drops, per
 * kind. Tuned against the dig brush area (about 113 cells) so that tunnelling
 * through a vein yields one or two chunks, not a stream of them. Rock gives a
 * stone now and then: there is a lot of rock. Metal is never dug, only smelted.
 */
export const CELLS_PER_ITEM = [60, 60, 45, 0, 45, 50, 50, 190];

function table(values: readonly number[]): Uint8Array {
  const a = new Uint8Array(MAT_COUNT);
  for (let i = 0; i < MAT_COUNT; i++) a[i] = values[i] | 0;
  return a;
}

//                         sky ea rk co or go sa wa gr el st wd lv lm la ac oi ic sn fi
/** Trunks are scenery one walks past, so wood is not solid. */
export const SOLID = table([0, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0]);
/** What a shovel moves. Gold sits too hard in the rock: it has to be blasted. */
export const DIGGABLE = table([0, 1, 1, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0]);
/** Snow is packed, not powder: it holds a slope and melts rather than sliding. */
export const FALLS = table([0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
export const LIQUID = table([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0]);
/**
 * Liquid density. A denser liquid sinks through a lighter one, so oil floats
 * on a lake and acid pools under it. Lava never meets water as a density
 * question: the two react first.
 */
export const DENSITY = table([0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 4, 3, 1, 0, 0, 0]);
/**
 * Liquid sluggishness: a liquid moves on one tick in this many. Water runs,
 * oil is slower, lava crawls.
 */
export const VISCOSITY = table([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 4, 1, 2, 0, 0, 0]);
/**
 * Flammability: the chance, out of 256 per tick, that fire next to the cell
 * catches it. Zero means it never burns. Oil has rules of its own in grid.ts:
 * the flames run over it quickly and eat their way down slowly.
 */
export const FLAMMABLE = table([0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 5, 5, 0, 0, 0, 24, 0, 0, 0, 20, 6, 255, 0, 10]);
/** Eaten by acid, as a chance out of 256 per tick of contact. */
export const DISSOLVES = table([0, 26, 4, 10, 6, 0, 40, 0, 0, 40, 8, 22, 60, 30, 0, 0, 0, 30, 60, 0]);
/** Melts to water next to lava or fire. */
export const MELTS = table([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0]);
/** Dig work units per cell. Higher is slower. */
export const DIG_COST = table([0, 2, 6, 3, 4, 4, 1, 0, 0, 1, 0, 3, 1, 2, 0, 0, 0, 4, 1, 0, 0, 4, 0, 0, 0]);
/** Survives an explosion. Bedrock only, so the world always has a floor. */
export const BLAST_PROOF = table([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
/** Glows on its own. The renderer skips the darkness and blooms it. */
export const EMISSIVE = table([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Chunk kind yielded when a cell is dug out, or 255 for nothing. */
//                         sky  ea   rk   co ore gld  sa   wa   gr   el   st  wd   lv  lm  la   ac   oi   ic   sn   fi
export const YIELD = table([255, 255, 7, 0, 1, 2, 255, 255, 255, 255, 255, 4, 255, 5, 255, 255, 255, 255, 255, 255, 255, 6, 255, 255, 255]);

/**
 * Material colours.
 *
 * For the bitmap materials this is the colour the shader modulates by the
 * texture pattern, exactly as Clonk's engine does, so it is the colour the
 * ground actually has on screen; the minimap and the dig particles read it
 * too. Tones are natural, desaturated earth colours. The earth/rock/coal
 * ladder separates by lightness, not only by hue, so it survives colourblind
 * vision (PRD 7).
 */
export const PALETTE: readonly number[][] = [
  [0x00, 0x00, 0x00], // sky is drawn by the sky branch, never sampled
  [0x72, 0x52, 0x3a], // earth: dark and heavy
  [0x8e, 0x8c, 0x88], // rock
  [0x32, 0x31, 0x32], // coal
  [0x8a, 0x62, 0x4e], // ore
  [0xe2, 0xb2, 0x44], // gold
  [0xdc, 0xcc, 0x9c], // sand
  [0x3a, 0x7e, 0xb6], // water
  [0x5e, 0x5c, 0x5c], // granite
  [0x7e, 0x5e, 0x44], // loose earth
  [0x96, 0x9a, 0xa4], // structure
  [0x6e, 0x4e, 0x2e], // wood
  [0x46, 0x78, 0x30], // leaves
  [0x9a, 0x74, 0x52], // loam
  [0xff, 0x6a, 0x10], // lava
  [0x8a, 0xb4, 0x34], // acid
  [0x1e, 0x18, 0x14], // oil
  [0xb8, 0xdc, 0xf0], // ice
  [0xf2, 0xf5, 0xfa], // snow
  [0xff, 0xa8, 0x30], // fire
  [0xa8, 0x7a, 0x46], // ladder
  [0x93, 0x94, 0x56], // brimstone: greener than gold, so nobody mixes them up
  [0x9a, 0xa8, 0x60], // gas
  [0x9a, 0xa0, 0xa8], // rail
  [0x8e, 0x64, 0x38], // prop
];