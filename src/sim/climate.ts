import type { World } from './world';

/**
 * What kind of country an island is. It decides how the land is made, what
 * falls from the sky and how it looks. It follows from the scenario, so saved
 * games and the wire need nothing new.
 */
export const CLIMATE = { VALE: 0, DESERT: 1, FROST: 2, FIRE: 3 } as const;

/** By scenario index (scenario.ts). */
const OF_SCENARIO = [CLIMATE.VALE, CLIMATE.VALE, CLIMATE.VALE, CLIMATE.VALE, CLIMATE.DESERT, CLIMATE.FROST, CLIMATE.FIRE];

export function climateOf(w: World): number {
  return OF_SCENARIO[w.meta[1]] ?? CLIMATE.VALE;
}
