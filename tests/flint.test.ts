import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MAX_TEAMS } from '../src/data/config';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { GEAR, GEAR_COUNT, PACK, RECIPES, giveGear, hasGear, make } from '../src/sim/gear';
import { at, setCell } from '../src/sim/grid';
import { BTN, TOOL, makeInput, type InputFrame } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EK, addStock, type World } from '../src/sim/world';

/** A long room in the earth, floor at y 300, wall at x 500, the worker at x 430. */
function room(roof = 240): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let y = 200; y < 340; y++) for (let x = 300; x < 600; x++) setCell(w, x, y, y >= roof && y < 300 && x > 380 && x < 500 ? MAT.SKY : MAT.EARTH);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(430);
  w.ents.y[id] = Fx.of(294);
  w.ents.facing[id] = 1;
  return { w, id };
}
const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), sel: TOOL.FLINT, ...o }]);
};
const flying = (w: World): number => {
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.DYNAMITE && w.ents.item[i] === GEAR.FLINT) return i;
  return -1;
};
const holes = (w: World, x0: number, x1: number): number => {
  let n = 0;
  for (let y = 300; y < 320; y++) for (let x = x0; x < x1; x++) if (at(w, x, y) === MAT.SKY) n++;
  return n;
};

describe('flints', () => {
  it('go off where they strike, well away from whoever threw them', () => {
    const { w, id } = room();
    giveGear(w, id, GEAR.FLINT);
    const hp = w.ents.hp[id];
    tick(w, 1, { buttons: BTN.ACTION });
    expect(flying(w)).toBeGreaterThanOrEqual(0);
    expect(hasGear(w, id, GEAR.FLINT)).toBe(false);
    let n = 0;
    while (flying(w) >= 0 && n++ < 90) tick(w, 1);
    expect(n).toBeLessThan(60);
    expect(holes(w, 440, 500)).toBeGreaterThan(60);
    expect(w.ents.hp[id]).toBe(hp);
  });

  it('can be thrown in a tunnel no higher than the worker needs', () => {
    const { w, id } = room(286);
    giveGear(w, id, GEAR.FLINT);
    const hp = w.ents.hp[id];
    tick(w, 60, { buttons: BTN.ACTION });
    expect(flying(w)).toBe(-1);
    expect(w.ents.hp[id]).toBe(hp);
  });

  it('are made at the base without a powder house', () => {
    const { w } = room();
    for (const c of RECIPES[GEAR.FLINT].cost) addStock(w, 0, c.kind, c.n);
    expect(w.stock[CHUNK_KIND.BRIM]).toBeGreaterThan(0);
    const had = w.gear[GEAR.FLINT];
    expect(make(w, 0, GEAR.FLINT)).toBe(true);
    tick(w, 200);
    expect(w.gear[GEAR.FLINT]).toBe(had + 3);
  });

  it('turn up now and then for whoever digs', () => {
    const { w, id } = room();
    w.pack.fill(0, id * PACK, (id + 1) * PACK);
    let found = false;
    for (let i = 0; i < 1500 && !found; i++) {
      for (let y = 284; y < 300; y++) for (let x = 434; x < 460; x++) if (at(w, x, y) === MAT.SKY) setCell(w, x, y, MAT.EARTH);
      w.ents.x[id] = Fx.of(429);
      tick(w, 1, { sel: TOOL.SHOVEL, buttons: BTN.ACTION, ax: 127 });
      found = hasGear(w, id, GEAR.FLINT);
    }
    expect(found).toBe(true);
  });

  it('have their place in the store, and saves from before them still open', () => {
    const { w } = room();
    expect(w.gear.length).toBe(MAX_TEAMS * GEAR_COUNT);
    for (let g = 1; g < 7; g++) w.gear[g] = g * 3;
    w.gear[GEAR.FLINT] = 0;
    w.stock[CHUNK_KIND.COAL] = 77;
    const now = serialize(w);
    // The same round as it was written with eight kinds of gear, and with seven.
    const from = 80 + (w.gold.length + w.coins.length) * 4 + w.pack.length;
    for (const kinds of [8, 7]) {
      const old: number[] = [...now.subarray(0, from)];
      for (let i = 0; i < w.gear.length * 2; i++) if (i % 9 < kinds) old.push(...now.subarray(from + i * 4, from + i * 4 + 4));
      old.push(...now.subarray(from + w.gear.length * 8));
      old[3] = 0x2a + kinds;
      const back = deserialize(new Uint8Array(old));
      expect([...serialize(back)]).toEqual([...now]);
    }
  });
});
