import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { CHUNK_KIND, MAT, SOLID } from '../src/data/materials';
import { mindRoof } from '../src/sim/bot';
import { CMD, hire } from '../src/sim/crew';
import { GEAR, PACK, giveGear, hasGear } from '../src/sim/gear';
import { setCell } from '../src/sim/grid';
import { HAZARD } from '../src/sim/hazard';
import { BTN, TOOL, makeInput } from '../src/sim/input';
import { roadbed, trackGap } from '../src/sim/lorry';
import { navigate } from '../src/sim/nav';
import { startRound, tickWorld } from '../src/sim/sim';
import { EK, EV, spawn, teamStock, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

function box(w: World, x0: number, x1: number, y0: number, y1: number, m: number): void {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setCell(w, x, y, m);
}

function find(w: World, kind: number): number {
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === kind) return i;
  return -1;
}

const LONG_HAUL = 2;
/** One where the lorry stands to the right of the base. */
const SEED = 3;

describe('a crew told to work', () => {
  it('lays the track home, loads the lorry and brings it in', () => {
    const w = startRound({ seed: SEED, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, scenario: LONG_HAUL }).world;
    const e = w.ents;
    w.coins[0] = 24;
    for (let i = 0; i < 3; i++) hire(w, 0);
    const lorry = find(w, EK.LORRY);
    const seen = new Set<number>();
    const run = (until: () => boolean, limit: number): void => {
      while (w.tick < limit && !until()) {
        tickWorld(w, [{ ...makeInput(), cmd: CMD.WORK, seq: 1 }]);
        for (let k = 0; k < w.events.length; k += 5) seen.add(w.events[k]);
      }
    };
    expect(trackGap(w, lorry)).toBeGreaterThanOrEqual(0);
    run(() => trackGap(w, lorry) === -2, 1500);
    expect(trackGap(w, lorry)).toBe(-2);
    // Gold blasted loose along the line.
    const line = Fx.floor(e.y[lorry]);
    for (let k = 0; k < 14; k++) {
      const c = spawn(w, EK.ITEM);
      e.item[c] = CHUNK_KIND.GOLD;
      e.x[c] = Fx.of(690 - k * 3);
      e.y[c] = Fx.of(line - 10);
    }
    run(() => seen.has(EV.UNLOAD) && teamStock(w, 0, CHUNK_KIND.GOLD) + w.gold[0] >= 12, 12000);
    expect(seen.has(EV.LOAD)).toBe(true);
    expect(seen.has(EV.UNLOAD)).toBe(true);
    // And nobody dug through the line on the way.
    expect(trackGap(w, lorry)).toBe(-2);
  }, 60000);

  it('comes home from beneath the line without breaking through it', () => {
    const w = startRound({ seed: SEED, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, scenario: LONG_HAUL }).world;
    const e = w.ents;
    w.gear[GEAR.RAIL] = 0;
    w.coins[0] = 8;
    hire(w, 0);
    for (let i = 0; i < 5; i++) tickWorld(w, [makeInput()]);
    let id = -1;
    for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.CLONK && i !== w.playerEnt[0]) id = i;
    expect(id).toBeGreaterThanOrEqual(0);
    const road = new Int16Array(1024);
    roadbed(w, 0, road);
    e.x[id] = Fx.of(690);
    e.y[id] = Fx.of(road[690] + 23);
    const whole = (): boolean => {
      for (let x = 545; x < 730; x++) if (SOLID[w.mat[road[x] * 1024 + x]] !== 1) return false;
      return true;
    };
    expect(whole()).toBe(true);
    let home = false;
    for (let t = 0; t < 4500 && !home; t++) {
      tickWorld(w, [{ ...makeInput(), cmd: CMD.FOLLOW, seq: 1 }]);
      home = Math.abs(Fx.floor(e.x[id] - e.x[w.playerEnt[0]])) < 40 && Math.abs(Fx.floor(e.y[id] - e.y[w.playerEnt[0]])) < 30;
    }
    expect(home).toBe(true);
    expect(whole()).toBe(true);
  }, 60000);
});

describe('a creaking roof', () => {
  const under = (): { w: World; id: number; x: number; y: number } => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1, hazards: true }).world;
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    for (let k = 0; k < PACK; k++) w.pack[id * PACK + k] = GEAR.NONE;
    // A wide chamber of earth, the worker on its floor.
    box(w, s.x - 24, s.x + 25, s.y - 40, s.y - 20, MAT.EARTH);
    for (let i = 0; i < 10; i++) tickWorld(w, [makeInput()]);
    const h = spawn(w, EK.HAZARD);
    w.ents.aux[h] = HAZARD.ROOF;
    w.ents.x[h] = Fx.of(s.x);
    w.ents.y[h] = Fx.of(s.y - 21);
    return { w, id, x: s.x, y: s.y };
  };

  it('is propped by whoever carries a prop', () => {
    const { w, id } = under();
    giveGear(w, id, GEAR.PROP);
    const inp = makeInput();
    expect(mindRoof(w, id, inp)).toBe(true);
    expect(inp.sel).toBe(TOOL.PROP);
    expect(inp.buttons & BTN.ACTION).not.toBe(0);
    tickWorld(w, [inp]);
    expect(hasGear(w, id, GEAR.PROP)).toBe(false);
    expect(mindRoof(w, id, makeInput())).toBe(false);
  });

  it('is left by whoever has none', () => {
    const { w, id } = under();
    const inp = makeInput();
    expect(mindRoof(w, id, inp)).toBe(true);
    expect(inp.dx).not.toBe(0);
    expect(inp.buttons).toBe(0);
  });
});

describe('finding the way', () => {
  it('walks over level ground without digging it or putting up ladders', () => {
    const w = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    for (let i = 0; i < 10; i++) tickWorld(w, [makeInput()]);
    const count = (m: number): number => {
      let n = 0;
      for (let y = s.y - 20; y < s.y + 20; y++) for (let x = s.x - 24; x <= s.x + 24; x++) if (w.mat[y * 1024 + x] === m) n++;
      return n;
    };
    const earth = count(MAT.EARTH);
    for (const to of [s.x + 18, s.x - 18]) {
      for (let i = 0; i < 90; i++) {
        const inp = makeInput();
        navigate(w, id, to, s.y - 6, false, inp);
        tickWorld(w, [inp]);
      }
      expect(Math.abs(Fx.floor(w.ents.x[id]) - to)).toBeLessThan(9);
    }
    expect(count(MAT.EARTH)).toBe(earth);
    expect(count(MAT.LADDER)).toBe(0);
  });

  it('knows the ground a lorry is to roll over', () => {
    const w = startRound({ seed: SEED, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, scenario: LONG_HAUL }).world;
    const road = new Int16Array(1024);
    expect(roadbed(w, 0, road)).toBe(true);
    for (let x = 560; x <= 730; x++) expect(road[x]).toBeGreaterThan(130);
    expect(road[400]).toBe(0);
    const bare = startRound({ seed: 3, playerCount: 1, teamCount: 1 }).world;
    expect(roadbed(bare, 0, road)).toBe(false);
  });
});
