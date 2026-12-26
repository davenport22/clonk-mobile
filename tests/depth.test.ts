import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { LORRY_CAPACITY, MODE } from '../src/data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, MAT } from '../src/data/materials';
import { CMD } from '../src/sim/crew';
import { GEAR, GEAR_COUNT, PACK, equip, giveGear, hasGear, layRails, make, setCharge, setProp, stow } from '../src/sim/gear';
import { at, setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { weakRoof } from '../src/sim/hazard';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { SCENARIOS, goalsMet } from '../src/sim/scenario';
import { placeSite, powerOf, powered, stepPump, wind } from '../src/sim/settle';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EK, EV, addStock, spawn, type World } from '../src/sim/world';
import { moveToSite } from './helpers';

const solo = (seed = 3, over = {}): World => startRound({ seed, playerCount: 1, teamCount: 1, goldToWin: 99, ...over }).world;
function run(w: World, ticks: number, over: Partial<InputFrame> = {}): number[] {
  const seen: number[] = [];
  for (let i = 0; i < ticks; i++) {
    tickWorld(w, [{ ...makeInput(), ...over }]);
    for (let k = 0; k < w.events.length; k += 5) seen.push(w.events[k]);
  }
  return seen;
}
function box(w: World, x0: number, x1: number, y0: number, y1: number, m: number): void {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) setCell(w, x, y, m);
}
function stand(w: World, kind: number, x: number, y = 60): number {
  const id = spawn(w, kind);
  w.ents.x[id] = Fx.of(x);
  w.ents.y[id] = Fx.of(y);
  return id;
}
function strip(w: World, id: number): void {
  for (let k = 0; k < PACK; k++) w.pack[id * PACK + k] = GEAR.NONE;
}

describe('the pack', () => {
  it('has four places, filled and emptied at the base only', () => {
    const w = solo();
    const id = w.playerEnt[0];
    expect(hasGear(w, id, GEAR.AXE) && hasGear(w, id, GEAR.HAMMER)).toBe(true);
    expect(equip(w, id, GEAR.STICK)).toBe(true);
    expect(equip(w, id, GEAR.STICK)).toBe(true);
    expect(equip(w, id, GEAR.STICK)).toBe(false);
    expect(stow(w, id, 0)).toBe(true);
    expect(w.gear[GEAR.AXE]).toBe(1);
    moveToSite(w, id);
    expect(equip(w, id, GEAR.STICK)).toBe(false);
    expect(stow(w, id, 1)).toBe(false);
  });

  it('decides what a worker can do: no axe no tree, no hammer no building', () => {
    const w = solo();
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    strip(w, id);
    box(w, s.x + 7, s.x + 11, s.y - 20, s.y, MAT.WOOD);
    run(w, 90, { ax: 64, buttons: BTN.ACTION | BTN.CHOP });
    expect(at(w, s.x + 8, s.y - 3)).toBe(MAT.WOOD);
    expect(placeSite(w, id, EK.FOUNDRY)).toBe(false);
    giveGear(w, id, GEAR.HAMMER);
    expect(placeSite(w, id, EK.FOUNDRY)).toBe(true);
  });
});

describe('making charges', () => {
  it('takes a powder house, brimstone and coal, and time', () => {
    const w = solo();
    addStock(w, 0, CHUNK_KIND.BRIM, 1);
    addStock(w, 0, CHUNK_KIND.COAL, 1);
    const before = w.gear[GEAR.STICK];
    expect(make(w, 0, GEAR.STICK)).toBe(false);
    stand(w, EK.LAB, 100);
    expect(make(w, 0, GEAR.STICK)).toBe(true);
    expect(w.gear[GEAR.STICK]).toBe(before);
    run(w, 160);
    expect(w.gear[GEAR.STICK]).toBe(before + 2);
  });

  it('a keg opens a much bigger hole than a charge', () => {
    const hole = (g: number): number => {
      const w = solo();
      const id = w.playerEnt[0];
      const s = moveToSite(w, id);
      const solid = (): number => {
        let n = 0;
        for (let y = s.y; y < s.y + 50; y++) for (let x = s.x - 40; x < s.x + 40; x++) if (at(w, x, y) !== MAT.SKY) n++;
        return n;
      };
      box(w, s.x - 40, s.x + 40, s.y, s.y + 50, MAT.ROCK);
      const before = solid();
      strip(w, id);
      giveGear(w, id, g);
      expect(setCharge(w, id, g, 20)).toBe(true);
      expect(hasGear(w, id, g)).toBe(false);
      run(w, 120, { dx: -64 });
      return before - solid();
    };
    expect(hole(GEAR.KEG)).toBeGreaterThan(hole(GEAR.STICK) * 1.7);
  });

  it('ignores nonsense from the wire', () => {
    const w = solo();
    const h = w.playerEnt[0];
    for (const g of [-1, 0, 99]) {
      expect(make(w, 0, g)).toBe(false);
      expect(equip(w, h, g)).toBe(false);
    }
    expect(stow(w, h, 99)).toBe(false);
    run(w, 1, { cmd: CMD.MARK, seq: 1, cx: EK.CLONK });
    run(w, 1, { cmd: CMD.SWITCH, seq: 2, cx: 31 });
    expect(w.off[0]).toBe(0);
  });
});

describe('power', () => {
  it('fails in a lull, a battery bridges it, and a switch sheds load', () => {
    const w = solo();
    while (wind(w) >= 15) w.tick++;
    stand(w, EK.TURBINE, 200);
    const f = stand(w, EK.FOUNDRY, 300);
    expect(powerOf(w, 0)).toBe(0);
    expect(powered(w, f)).toBe(false);
    stand(w, EK.BATTERY, 400);
    w.charge[0] = 20;
    expect(powered(w, f)).toBe(true);
    run(w, 1, { cmd: CMD.SWITCH, seq: 1, cx: EK.FOUNDRY });
    expect(powered(w, f)).toBe(false);
  });

  it('runs a pump that drains a flooded pit', () => {
    const w = solo();
    while (wind(w) < 50) w.tick++;
    const s = moveToSite(w, w.playerEnt[0]);
    box(w, s.x - 20, s.x + 20, s.y + 10, s.y + 40, MAT.WATER);
    stand(w, EK.TURBINE, 200);
    const p = stand(w, EK.PUMP, s.x, s.y - 8);
    for (let i = 0; i < 1500; i++) {
      stepPump(w, p);
      w.tick++;
      while (wind(w) < 50) w.tick++;
    }
    let left = 0;
    for (let y = s.y + 10; y < s.y + 40; y++) for (let x = s.x - 20; x < s.x + 20; x++) if (at(w, x, y) === MAT.WATER) left++;
    expect(left).toBeLessThan(500);
  });
});

describe('track', () => {
  it('brings a loaded lorry home by itself', () => {
    const w = solo();
    const f = w.teamFlag[0];
    const bx = Fx.floor(w.ents.x[f]);
    const floor = Fx.floor(w.ents.y[f]) + 12;
    box(w, bx + 16, bx + 130, floor - 30, floor, MAT.SKY);
    box(w, bx + 16, bx + 130, floor, floor + 3, MAT.ROCK);
    const id = w.playerEnt[0];
    w.ents.x[id] = Fx.of(bx + 125);
    w.ents.y[id] = Fx.of(floor - 6);
    w.ents.facing[id] = -1;
    strip(w, id);
    for (let k = 0; k < 3; k++) {
      giveGear(w, id, GEAR.RAIL);
      expect(layRails(w, id)).toBe(true);
      w.ents.x[id] -= Fx.of(44);
    }
    const l = stand(w, EK.LORRY, bx + 110, floor - 8);
    w.lorryStore[l * CHUNK_KIND_COUNT + CHUNK_KIND.ORE] = LORRY_CAPACITY;
    run(w, 700);
    expect(w.stock[CHUNK_KIND.ORE]).toBe(LORRY_CAPACITY);
  });
});

describe('dangers', () => {
  const cavern = (hazards: boolean): { w: World; x: number; y: number } => {
    const w = solo(3, { hazards });
    const id = w.playerEnt[0];
    const s = moveToSite(w, id);
    box(w, s.x - 45, s.x + 45, s.y - 50, s.y - 20, MAT.EARTH);
    box(w, s.x - 45, s.x + 45, s.y - 20, s.y, MAT.SKY);
    box(w, s.x - 45, s.x + 45, s.y, s.y + 6, MAT.ROCK);
    return { w, x: s.x, y: s.y };
  };

  it('a wide roof gives warning, then comes down', () => {
    const { w } = cavern(true);
    const seen = run(w, 900);
    expect(seen.indexOf(EV.WARN)).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf(EV.CAVE)).toBeGreaterThan(seen.indexOf(EV.WARN));
  });

  it('a prop holds it, and a quiet game has none of this', () => {
    const { w, x, y } = cavern(true);
    expect(weakRoof(w, x, y - 21)).toBe(true);
    const id = w.playerEnt[0];
    giveGear(w, id, GEAR.PROP);
    expect(setProp(w, id)).toBe(true);
    expect(weakRoof(w, x + 5, y - 21)).toBe(false);
    expect(run(cavern(false).w, 900)).not.toContain(EV.WARN);
  });

  it('pit gas rises and goes up at a spark', () => {
    const w = solo();
    const s = moveToSite(w, w.playerEnt[0]);
    box(w, s.x - 12, s.x + 12, s.y + 4, s.y + 24, MAT.SKY);
    box(w, s.x - 8, s.x + 8, s.y + 16, s.y + 24, MAT.GAS);
    const gas = (): number => w.mat.reduce((n, m) => n + (m === MAT.GAS ? 1 : 0), 0);
    const all = gas();
    run(w, 200);
    let high = 0;
    for (let x = s.x - 12; x < s.x + 12; x++) if (at(w, x, s.y + 4) === MAT.GAS) high++;
    expect(high).toBeGreaterThan(4);
    setCell(w, s.x, s.y + 6, MAT.FIRE);
    run(w, 200);
    expect(gas()).toBeLessThan(all - 80);
  });
});

describe('scenarios', () => {
  it('all start sound, with none of their goals already met', () => {
    SCENARIOS.forEach((c, i) => {
      const w = solo(c.seed || 5, { mode: MODE.SETTLE, scenario: i, hazards: c.hazards });
      expect(goalsMet(w, 0).some(Boolean), c.name).toBe(false);
      run(w, 300);
      expect(w.phase, c.name).toBe(0);
      expect(w.playerEnt[0], c.name).toBeGreaterThanOrEqual(0);
      const copy = deserialize(serialize(w));
      run(w, 60);
      run(copy, 60);
      expect(stateHash(copy), c.name).toBe(stateHash(w));
    });
  });

  it('the long haul can be hauled: a full lorry gets home over the laid line', () => {
    const w = solo(42, { mode: MODE.SETTLE, scenario: 2, hazards: false });
    const f = w.teamFlag[0];
    const bx = Fx.floor(w.ents.x[f]);
    const dir = bx < 512 ? 1 : -1;
    const id = w.playerEnt[0];
    for (let k = 236; k > 10; k -= 44) {
      strip(w, id);
      giveGear(w, id, GEAR.RAIL);
      w.ents.x[id] = Fx.of(bx + dir * k);
      w.ents.y[id] = w.ents.y[f] + Fx.of(6);
      w.ents.facing[id] = -dir;
      expect(layRails(w, id), `at ${k}`).toBe(true);
    }
    expect(goalsMet(w, 0)[0]).toBe(true);
    let l = -1;
    for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.LORRY) l = i;
    w.lorryStore[l * CHUNK_KIND_COUNT + CHUNK_KIND.GOLD] = LORRY_CAPACITY;
    run(w, 900);
    expect(w.gold[0]).toBe(LORRY_CAPACITY);
  });

  it('the island always holds brimstone within reach of the base', () => {
    for (const seed of [1, 2, 3, 77]) {
      const w = solo(seed);
      let n = 0;
      for (const m of w.mat) if (m === MAT.BRIM) n++;
      expect(n, `seed ${seed}`).toBeGreaterThan(100);
      expect(w.gear[GEAR_COUNT - 1]).toBe(0);
    }
  });
});
