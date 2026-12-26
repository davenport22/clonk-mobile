import { openPlan } from './plans';
import * as Fx from '../fx/fx';
import { CREW_MAX, GRID_W } from '../data/config';
import { CHUNK_KIND, MAT, SOLID } from '../data/materials';
import { GEAR, GEAR_COUNT } from './gear';
import { uproot } from './gen';
import { at, setCell } from './grid';
import { countOf } from './settle';
import { EK, addStock, spawn, type World } from './world';

/**
 * Scenarios: a place, a twist and goals of its own. The place is a seed plus a
 * few changes to the island; the goals are checked by the simulation.
 */
export interface Goal {
  /** Said as the next thing to do. */
  say: string;
  met: (w: World, team: number) => boolean;
}

export interface Scenario {
  name: string;
  blurb: string;
  /** 0 for a fresh island each time. */
  seed: number;
  hazards: boolean;
  /** Buildings open from the start, because the place needs them. */
  plans?: number[];
  setup: (w: World) => void;
  goals: Goal[];
}

const has = (kind: number) => (w: World, t: number): boolean => countOf(w, t, kind) > 0;
const crew = (n: number) => (w: World, t: number): boolean => countOf(w, t, EK.CLONK) >= n;
const gold = (n: number) => (w: World, t: number): boolean => w.gold[t] >= n;

const FOUNDRY: Goal = { say: 'Build a foundry: mark it out, then bring it 4 wood', met: has(EK.FOUNDRY) };

function baseOf(w: World): [number, number] {
  const f = w.teamFlag[0];
  return [Fx.floor(w.ents.x[f]), Fx.floor(w.ents.y[f]) + 12];
}

function stockUp(w: World, list: Array<[number, number]>): void {
  for (const [k, n] of list) addStock(w, 0, k, n);
}

/** Up and down by a quarter of the period, about nought. */
function zigzag(v: number, period: number): number {
  const at0 = v % period;
  return (at0 < period - at0 ? at0 : period - at0) - (period >> 2);
}

/** A block of gold in rock, for scenarios that put it somewhere particular. */
function lode(w: World, cx: number, cy: number, rw: number, rh: number): void {
  for (let y = -rh - 5; y <= rh + 5; y++) {
    for (let x = -rw - 5; x <= rw + 5; x++) {
      if (at(w, cx + x, cy + y) === MAT.GRANITE || at(w, cx + x, cy + y) === MAT.STRUCT) continue;
      const d = Fx.idiv(x * x * 100, rw * rw) + Fx.idiv(y * y * 100, rh * rh);
      if (d < 100) setCell(w, cx + x, cy + y, MAT.GOLD);
      else if (d < 175) setCell(w, cx + x, cy + y, MAT.EARTH);
    }
  }
}

export const SCENARIOS: Scenario[] = [
  {
    name: 'Quiet valley',
    blurb: 'Found a settlement in your own time.',
    seed: 0,
    hazards: false,
    setup: () => {},
    goals: [
      FOUNDRY,
      { say: 'Build a wind turbine. Metal is smelted from ore and coal', met: has(EK.TURBINE) },
      { say: 'Build a powder house, where charges are made', met: has(EK.LAB) },
      { say: `Hire a crew of ${CREW_MAX - 1}`, met: crew(CREW_MAX - 1) },
      { say: 'Blast out 5 gold', met: gold(5) },
      { say: 'Have 130 coins at the base. Gold and goods both pay', met: (w, t) => w.coins[t] >= 130 },
    ],
  },
  {
    name: 'The drowned seam',
    blurb: 'Rich gold, under water. Bring a pump.',
    plans: [EK.TURBINE, EK.PUMP],
    seed: 77,
    hazards: false,
    setup: (w) => {
      const [bx, by] = baseOf(w);
      const x0 = bx + (bx < GRID_W >> 1 ? 70 : -70);
      lode(w, x0, by + 74, 24, 9);
      for (let y = by + 34; y < by + 64; y++) {
        for (let x = x0 - 34; x <= x0 + 34; x++) {
          if (at(w, x, y) === MAT.STRUCT) continue;
          setCell(w, x, y, MAT.EARTH);
          // A hollow with bays and shoulders, flat only where the water stands.
          const dx = x - x0 + zigzag(y, 14) + zigzag(y + 2, 5);
          const dy = y - (by + 49) + zigzag(x, 23) + zigzag(x + 4, 9);
          const u = Fx.idiv(dx * dx * 100, 33 * 33);
          const v = Fx.idiv(dy * dy * 100, 15 * 15);
          if (u * u + v * v < 10000) setCell(w, x, y, MAT.WATER);
        }
      }
      // A clay seal keeps the lake where it is until someone opens it.
      for (let y = by + 30; y < by + 69; y++) {
        for (let x = x0 - 38; x <= x0 + 38; x++) {
          if (at(w, x, y) !== MAT.WATER && at(w, x, y) !== MAT.GOLD && at(w, x, y) !== MAT.STRUCT) setCell(w, x, y, MAT.EARTH);
        }
      }
      stockUp(w, [[CHUNK_KIND.WOOD, 6], [CHUNK_KIND.METAL, 3]]);
    },
    goals: [
      { say: 'Build a wind turbine for the pump to run on', met: has(EK.TURBINE) },
      { say: 'Build a pump above the lake', met: has(EK.PUMP) },
      { say: 'Blast 12 gold out of the lake bed', met: gold(12) },
    ],
  },
  {
    name: 'The long haul',
    blurb: 'The gold is far off. Lay track, fill the lorry.',
    plans: [EK.LORRY],
    seed: 42,
    hazards: false,
    setup: (w) => {
      const [bx, by] = baseOf(w);
      const dir = bx < GRID_W >> 1 ? 1 : -1;
      // A line at the level of the base's own floor: a cutting through the
      // hills and a causeway over the hollows, so what rolls home arrives.
      const y = by;
      const far = bx + dir * 250;
      for (let k = 16; k <= 250; k++) {
        const x = bx + dir * k;
        // No tree is left hanging over the cutting.
        for (let yy = y - 19; yy < y; yy++) if (at(w, x, yy) === MAT.WOOD) uproot(w, x, yy + 1);
        for (let yy = y - 18; yy < y; yy++) setCell(w, x, yy, MAT.SKY);
        for (let yy = y; yy < y + 4; yy++) if (SOLID[at(w, x, yy)] === 0) setCell(w, x, yy, MAT.ROCK);
        if (k % 26 === 0 && SOLID[at(w, x, y - 19)] === 1) for (let yy = y - 18; yy < y; yy++) setCell(w, x, yy, MAT.PROP);
      }
      lode(w, far + dir * 24, y - 8, 20, 12);
      const lorry = spawn(w, EK.LORRY);
      w.ents.x[lorry] = Fx.of(far - dir * 24);
      w.ents.y[lorry] = Fx.of(y - 6);
      w.gear[GEAR.RAIL] += 5;
      w.gear[GEAR.STICK] += 4;
    },
    goals: [
      { say: 'Lay rails along the line. Pack them at the base', met: (w) => {
        let n = 0;
        for (let i = 0; i < w.mat.length; i++) if (w.mat[i] === MAT.RAIL) n++;
        return n >= 120;
      } },
      { say: 'Bring home 15 gold', met: gold(15) },
    ],
  },
  {
    name: 'Storm ridge',
    blurb: 'Lightning, rotten roofs. Hold out ten minutes.',
    seed: 9,
    hazards: true,
    setup: (w) => stockUp(w, [[CHUNK_KIND.WOOD, 4]]),
    goals: [
      FOUNDRY,
      { say: 'Build a wind turbine', met: has(EK.TURBINE) },
      { say: 'Hire a crew of 4', met: crew(4) },
      { say: 'Hold out until the tenth minute', met: (w) => w.tick >= 18000 },
    ],
  },
  {
    name: 'The dry sea',
    blurb: 'Dunes that slide, no rain, and oil below.',
    seed: 0,
    hazards: false,
    setup: (w) => {
      stockUp(w, [[CHUNK_KIND.WOOD, 4], [CHUNK_KIND.LOAM, 4]]);
      w.gear[GEAR.PROP] += 3;
    },
    goals: [
      FOUNDRY,
      { say: 'Build a wind turbine', met: has(EK.TURBINE) },
      { say: 'Blast out 10 gold', met: gold(10) },
      { say: 'Have 130 coins at the base. Gold and goods both pay', met: (w, t) => w.coins[t] >= 130 },
    ],
  },
  {
    name: 'Under the ice',
    blurb: 'A frozen sea you can walk on, and dig through.',
    seed: 0,
    hazards: false,
    setup: (w) => stockUp(w, [[CHUNK_KIND.WOOD, 4], [CHUNK_KIND.COAL, 3]]),
    goals: [
      FOUNDRY,
      { say: 'Hire a crew of 3', met: crew(3) },
      { say: 'Blast out 10 gold', met: gold(10) },
      { say: 'Have 130 coins at the base. Gold and goods both pay', met: (w, t) => w.coins[t] >= 130 },
    ],
  },
  {
    name: 'Fire mountain',
    blurb: 'Lava close by, and more of it from above.',
    plans: [EK.LAB],
    seed: 0,
    hazards: true,
    setup: (w) => {
      stockUp(w, [[CHUNK_KIND.WOOD, 6], [CHUNK_KIND.LOAM, 3]]);
      w.gear[GEAR.STICK] += 2;
    },
    goals: [
      { say: 'Build a powder house. Brimstone lies about here', met: has(EK.LAB) },
      { say: 'Hire a crew of 3', met: crew(3) },
      { say: 'Blast out 20 gold', met: gold(20) },
    ],
  },
];

export function goalsMet(w: World, team: number): boolean[] {
  return (SCENARIOS[w.meta[1]] ?? SCENARIOS[0]).goals.map((g) => g.met(w, team));
}

export function setUp(w: World, scenario: number, hazards: boolean): void {
  w.meta[0] = hazards ? 1 : 0;
  w.meta[1] = scenario;
  for (let t = 0; t < w.teamCount; t++) {
    // Enough to get at the first gold before there is a powder house.
    w.gear[t * GEAR_COUNT + GEAR.STICK] = 3;
    w.gear[t * GEAR_COUNT + GEAR.PROP] = 2;
  }
  SCENARIOS[scenario]?.setup(w);
  for (const k of SCENARIOS[scenario]?.plans ?? []) openPlan(w, 0, k);
}

