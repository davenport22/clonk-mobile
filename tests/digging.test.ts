import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MAT } from '../src/data/materials';
import { setCell } from '../src/sim/grid';
import { BTN, makeInput } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { EK, spawn, type World } from '../src/sim/world';

/** A worker in a small chamber inside a big block of earth, arrows untouched. */
function buried(): { w: World; id: number } {
  const w = startRound({ seed: 3, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let y = 200; y < 420; y++) for (let x = 300; x < 620; x++) setCell(w, x, y, MAT.EARTH);
  for (let y = 300; y < 312; y++) for (let x = 455; x < 466; x++) setCell(w, x, y, MAT.SKY);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(460);
  w.ents.y[id] = Fx.of(306);
  for (let i = 0; i < 10; i++) tickWorld(w, [makeInput()]);
  return { w, id };
}

/** Holds the dig key that way and returns how far the worker got. */
function hold(w: World, id: number, ax: number, ay: number, ticks: number): [number, number] {
  const x = Fx.floor(w.ents.x[id]);
  const y = Fx.floor(w.ents.y[id]);
  for (let t = 0; t < ticks; t++) tickWorld(w, [{ ...makeInput(), ax, ay, buttons: BTN.ACTION }]);
  return [Fx.floor(w.ents.x[id]) - x, Fx.floor(w.ents.y[id]) - y];
}

describe('holding one dig key', () => {
  it.each([
    ['right', 64, 0],
    ['left', -64, 0],
    ['down', 0, 64],
    ['up', 0, -64],
    ['down a slant', 64, 64],
    ['up a slant', -64, -64],
  ])('drives a tunnel %s and walks along in it', (_name, ax, ay) => {
    const { w, id } = buried();
    const [dx, dy] = hold(w, id, ax, ay, 150);
    if (ax !== 0) expect(dx * Math.sign(ax)).toBeGreaterThan(50);
    if (ay !== 0) expect(dy * Math.sign(ay)).toBeGreaterThan(40);
    if (ay === 0) expect(Math.abs(dy)).toBeLessThanOrEqual(2);
  });

  it('stops at granite', () => {
    const { w, id } = buried();
    for (let y = 280; y < 330; y++) for (let x = 520; x < 530; x++) setCell(w, x, y, MAT.GRANITE);
    hold(w, id, 64, 0, 240);
    const x = Fx.floor(w.ents.x[id]);
    expect(x).toBeGreaterThan(500);
    expect(x).toBeLessThan(520);
    expect(hold(w, id, 64, 0, 60)[0]).toBe(0);
  });

  it('does not walk where there is nothing to dig', () => {
    const { w, id } = buried();
    for (let y = 300; y < 312; y++) for (let x = 455; x < 600; x++) setCell(w, x, y, MAT.SKY);
    expect(hold(w, id, 64, 0, 60)[0]).toBe(0);
  });

  it('fells a tree standing still', () => {
    const { w, id } = buried();
    const tree = spawn(w, EK.TREE);
    w.ents.x[tree] = Fx.of(464);
    w.ents.y[tree] = Fx.of(311);
    w.ents.hp[tree] = 100;
    expect(hold(w, id, 64, 0, 30)[0]).toBe(0);
    expect(w.ents.hp[tree]).toBeLessThan(100);
  });
});

describe('dig key and arrows together', () => {
  /** What the keyboard sends sideways: the legs go along with the shovel. */
  const both = (w: World, id: number, d: number, ticks: number): number => {
    const x = Fx.floor(w.ents.x[id]);
    for (let t = 0; t < ticks; t++) tickWorld(w, [{ ...makeInput(), dx: d, ax: d, buttons: BTN.ACTION }]);
    return Fx.floor(w.ents.x[id]) - x;
  };

  it('digs sideways, and walks on over open ground', () => {
    const { w, id } = buried();
    expect(both(w, id, 64, 150)).toBeGreaterThan(50);
    const open = buried();
    for (let y = 300; y < 312; y++) for (let x = 455; x < 600; x++) setCell(open.w, x, y, MAT.SKY);
    expect(both(open.w, open.id, 64, 60)).toBeGreaterThan(40);
  });

  it('fells a tree without walking past it', () => {
    const { w, id } = buried();
    const tree = spawn(w, EK.TREE);
    w.ents.x[tree] = Fx.of(464);
    w.ents.y[tree] = Fx.of(311);
    w.ents.hp[tree] = 100;
    expect(both(w, id, 64, 30)).toBeLessThanOrEqual(1);
    expect(w.ents.hp[tree]).toBeLessThan(100);
  });
});
