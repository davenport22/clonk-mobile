import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { CHUNK_KIND, LIQUID, MAT, SOLID } from '../src/data/materials';
import { MEAL, SNACK, SPECIES } from '../src/sim/animal';
import { explode } from '../src/sim/explode';
import { at, setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { GEAR, giveGear, hasGear } from '../src/sim/gear';
import { BTN, TOOL, makeInput, type InputFrame } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EF, EK, spawn, type World } from '../src/sim/world';

const settle = (seed: number, hazards = false): World =>
  startRound({ seed, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, scenario: 0, hazards }).world;
const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
const of = (w: World, kind: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.ANIMAL && w.ents.aux[i] === kind) out.push(i);
  return out;
};
const px = (w: World, i: number): number => Fx.floor(w.ents.x[i]);
const py = (w: World, i: number): number => Fx.floor(w.ents.y[i]);

/** An empty hall, floor at y 300, nobody in it but the player and one animal. */
function hall(kind: number, x: number, hazards = false): { w: World; id: number; a: number } {
  const w = settle(5, hazards);
  for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.ANIMAL) w.ents.kind[i] = EK.NONE;
  for (let y = 200; y < 340; y++) for (let xx = 300; xx < 700; xx++) setCell(w, xx, y, y >= 300 ? MAT.GRANITE : MAT.SKY);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(500);
  w.ents.y[id] = Fx.of(294);
  w.ents.facing[id] = 1;
  const a = spawn(w, EK.ANIMAL);
  w.ents.aux[a] = kind;
  w.ents.x[a] = Fx.of(x);
  w.ents.y[a] = Fx.of(297);
  return { w, id, a };
}

describe('animals', () => {
  it('live where they belong, on every island, and only in a settlement', () => {
    let hares = 0;
    let fish = 0;
    let beetles = 0;
    for (const seed of [3, 19, 77]) {
      const w = settle(seed);
      for (const i of of(w, SPECIES.FISH)) expect(at(w, px(w, i), py(w, i))).toBe(MAT.WATER);
      hares += of(w, SPECIES.HARE).length;
      fish += of(w, SPECIES.FISH).length;
      beetles += of(w, SPECIES.BEETLE).length;
    }
    expect(Math.min(hares, fish, beetles)).toBeGreaterThanOrEqual(6);
    const rival = startRound({ seed: 3, playerCount: 2, teamCount: 2 }).world;
    for (let i = 0; i < rival.entCount; i++) expect(rival.ents.kind[i]).not.toBe(EK.ANIMAL);
  });

  it('are still well after some minutes: none in rock, none drowned, no more than there may be', () => {
    const w = settle(19);
    tick(w, 5400);
    for (const kind of [0, 1, 2]) {
      const all = of(w, kind);
      expect(all.length).toBeGreaterThan(0);
      expect(all.length).toBeLessThanOrEqual(8);
      for (const i of all) expect(SOLID[at(w, px(w, i), py(w, i))]).toBe(0);
    }
    for (const i of of(w, SPECIES.HARE)) expect(LIQUID[at(w, px(w, i), py(w, i))]).toBe(0);
  });

  it('hares bolt from people', () => {
    const { w, a } = hall(SPECIES.HARE, 520);
    tick(w, 60);
    expect(px(w, a)).toBeGreaterThan(540);
  });

  it('a fish is caught with the shovel and mends', () => {
    const { w, id, a } = hall(SPECIES.FISH, 507);
    w.ents.hp[id] = 40;
    tick(w, 3, { buttons: BTN.ACTION });
    // Its place in the list may already have gone to something else.
    expect(w.ents.kind[a] === EK.ANIMAL && w.ents.aux[a] === SPECIES.FISH && px(w, a) < 520).toBe(false);
    expect(w.ents.hp[id]).toBe(40 + MEAL);
  });

  it('a fish does not outlive its lake for long', () => {
    const { w, a } = hall(SPECIES.FISH, 420);
    tick(w, 200);
    expect(w.ents.kind[a]).toBe(EK.ANIMAL);
    tick(w, 200);
    expect(of(w, SPECIES.FISH).every((i) => at(w, px(w, i), py(w, i)) === MAT.WATER)).toBe(true);
  });

  it('beetles are peaceful in a quiet game, bite in a dangerous one, and leave brimstone', () => {
    const calm = hall(SPECIES.BEETLE, 505);
    const full = calm.w.ents.hp[calm.id];
    tick(calm.w, 200);
    expect(calm.w.ents.hp[calm.id]).toBe(full);
    const { w, id, a } = hall(SPECIES.BEETLE, 515, true);
    tick(w, 200);
    expect(w.ents.hp[id]).toBeLessThan(full);
    w.ents.facing[id] = px(w, a) < px(w, id) ? -1 : 1;
    tick(w, 3, { buttons: BTN.ACTION });
    expect(w.ents.kind[a] === EK.ANIMAL && w.ents.aux[a] === SPECIES.BEETLE).toBe(false);
    let brim = 0;
    for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.ITEM && w.ents.item[i] === CHUNK_KIND.BRIM) brim++;
    expect(brim + w.stock[CHUNK_KIND.BRIM]).toBeGreaterThan(0);
  });

  it('a blast is the end of them, and saving keeps them', () => {
    const { w, a } = hall(SPECIES.HARE, 420);
    const copy = deserialize(serialize(w));
    tick(w, 90);
    tick(copy, 90);
    expect(stateHash(copy)).toBe(stateHash(w));
    explode(w, px(w, a), py(w, a), 0);
    expect(w.ents.kind[a]).not.toBe(EK.ANIMAL);
  });

  it('a rest at the base mends', () => {
    const w = settle(5);
    const id = w.playerEnt[0];
    w.ents.hp[id] = 50;
    tick(w, 300);
    expect(w.ents.hp[id]).toBe(60);
  });
});

describe('hunting', () => {
  const stone = (w: World, id: number): number => {
    const s = spawn(w, EK.ITEM);
    w.ents.item[s] = CHUNK_KIND.STONE;
    w.ents.carry[id] = s;
    w.ents.flags[s] |= EF.CARRIED;
    return s;
  };

  it('brings a hare down with a thrown stone, and the hare feeds whoever is hurt', () => {
    let hits = 0;
    for (let x = 524; x < 548; x += 2) {
      const { w, id, a } = hall(SPECIES.HARE, x);
      stone(w, id);
      tick(w, 2);
      tick(w, 1, { buttons: BTN.THROW });
      tick(w, 60);
      if (w.ents.kind[a] !== EK.ANIMAL || w.ents.aux2[a] !== 1) continue;
      hits++;
      // It lies still, and nobody who is well eats it.
      const at0 = px(w, a);
      tick(w, 60);
      expect(px(w, a)).toBe(at0);
      w.ents.x[id] = w.ents.x[a];
      tick(w, 5);
      expect(w.ents.kind[a]).toBe(EK.ANIMAL);
      w.ents.hp[id] = 40;
      tick(w, 2);
      expect(w.ents.hp[id]).toBe(40 + MEAL);
      expect(w.ents.kind[a]).toBe(EK.NONE);
    }
    expect(hits).toBeGreaterThanOrEqual(3);
  });

  it('leaves alone what a dropped or resting stone touches', () => {
    const { w, a } = hall(SPECIES.HARE, 600);
    const s = spawn(w, EK.ITEM);
    w.ents.item[s] = CHUNK_KIND.STONE;
    w.ents.x[s] = w.ents.x[a];
    w.ents.y[s] = w.ents.y[a] - Fx.of(20);
    tick(w, 60);
    expect(w.ents.aux2[a]).toBe(0);
  });

  it('throws a flint with the same key, once the flint is picked, but not at the base', () => {
    const { w, id } = hall(SPECIES.HARE, 650);
    const flying = (): number => Array.from(w.ents.kind).filter((k, i) => k === EK.DYNAMITE && w.ents.item[i] === GEAR.FLINT).length;
    giveGear(w, id, GEAR.FLINT);
    tick(w, 1, { buttons: BTN.THROW });
    expect(flying()).toBe(0);
    tick(w, 1);
    const flag = w.teamFlag[0];
    const [x, y] = [w.ents.x[id], w.ents.y[id]];
    w.ents.x[id] = w.ents.x[flag];
    w.ents.y[id] = w.ents.y[flag];
    tick(w, 1, { buttons: BTN.THROW, sel: TOOL.FLINT });
    expect(flying()).toBe(0);
    tick(w, 1);
    w.ents.x[id] = x;
    w.ents.y[id] = y;
    tick(w, 1, { buttons: BTN.THROW, sel: TOOL.FLINT });
    expect(flying()).toBe(1);
    expect(hasGear(w, id, GEAR.FLINT)).toBe(false);
  });

  it('mushrooms grow in caves and mend whoever is hurt, and only them', () => {
    let n = 0;
    for (const seed of [1, 5, 12, 31, 77]) {
      const w = settle(seed);
      n += of(w, SPECIES.SHROOM).length;
    }
    expect(n).toBeGreaterThan(9);
    const { w, id } = hall(SPECIES.SHROOM, 502);
    tick(w, 30);
    expect(of(w, SPECIES.SHROOM).length).toBe(1);
    w.ents.hp[id] = 40;
    tick(w, 2);
    expect(of(w, SPECIES.SHROOM).length).toBe(0);
    expect(w.ents.hp[id]).toBe(40 + SNACK);
  });
});
