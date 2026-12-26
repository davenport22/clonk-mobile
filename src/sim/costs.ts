import { CHUNK_KIND } from '../data/materials';

export interface Cost {
  kind: number;
  n: number;
}

/**
 * What things take to build. The ramp: trees, sawn up by hand, for a foundry, mine ore and
 * coal to smelt metal, spend metal on wind power and on a lift to the deep.
 * Dynamite needs no building, so sabotage is there from the first minute.
 */
export const SAWMILL_COST: Cost[] = [{ kind: CHUNK_KIND.WOOD, n: 4 }, { kind: CHUNK_KIND.STONE, n: 2 }];
export const FOUNDRY_COST: Cost[] = [{ kind: CHUNK_KIND.WOOD, n: 4 }];
export const TURBINE_COST: Cost[] = [
  { kind: CHUNK_KIND.WOOD, n: 3 },
  { kind: CHUNK_KIND.METAL, n: 1 },
];
export const ELEVATOR_COST: Cost[] = [
  { kind: CHUNK_KIND.METAL, n: 2 },
  { kind: CHUNK_KIND.WOOD, n: 2 },
];
export const LAB_COST: Cost[] = [
  { kind: CHUNK_KIND.WOOD, n: 3 },
  { kind: CHUNK_KIND.LOAM, n: 1 },
];
export const PUMP_COST: Cost[] = [
  { kind: CHUNK_KIND.METAL, n: 2 },
  { kind: CHUNK_KIND.WOOD, n: 1 },
];
export const BATTERY_COST: Cost[] = [
  { kind: CHUNK_KIND.METAL, n: 1 },
  { kind: CHUNK_KIND.BRIM, n: 1 },
];
export const ENGINE_COST: Cost[] = [
  { kind: CHUNK_KIND.STONE, n: 3 },
  { kind: CHUNK_KIND.METAL, n: 2 },
];
export const MAST_COST: Cost[] = [{ kind: CHUNK_KIND.WOOD, n: 2 }];
export const DYNAMITE_COST: Cost[] = [
  { kind: CHUNK_KIND.COAL, n: 1 },
  { kind: CHUNK_KIND.WOOD, n: 1 },
];
export const LORRY_COST: Cost[] = [
  { kind: CHUNK_KIND.METAL, n: 1 },
  { kind: CHUNK_KIND.WOOD, n: 2 },
];
