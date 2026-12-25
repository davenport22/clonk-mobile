import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MAT } from '../src/data/materials';
import { at, setCell } from '../src/sim/grid';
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

  it('digs past a tree on a plain hold, and fells it standing still on a double tap', () => {
    const grove = (): { w: World; id: number; tree: number } => {
      const { w, id } = buried();
      const tree = spawn(w, EK.TREE);
      w.ents.x[tree] = Fx.of(464);
      w.ents.y[tree] = Fx.of(311);
      w.ents.hp[tree] = 100;
      return { w, id, tree };
    };
    const a = grove();
    for (let x = 440; x < 520; x++) for (let y = 312; y < 330; y++) setCell(a.w, x, y, MAT.GRANITE);
    expect(hold(a.w, a.id, 64, 0, 30)[0]).toBeGreaterThan(10);
    expect(a.w.ents.hp[a.tree]).toBe(100);
    const b = grove();
    const x = Fx.floor(b.w.ents.x[b.id]);
    for (let t = 0; t < 30; t++) tickWorld(b.w, [{ ...makeInput(), dx: 64, ax: 64, buttons: BTN.ACTION | BTN.CHOP }]);
    expect(Math.abs(Fx.floor(b.w.ents.x[b.id]) - x)).toBeLessThanOrEqual(1);
    expect(b.w.ents.hp[b.tree]).toBeLessThan(100);
  });

  it('leaves a level floor and an even bore with the worker in the middle of it', () => {
    const { w, id } = buried();
    hold(w, id, 64, 0, 100);
    const y = Fx.floor(w.ents.y[id]);
    const mid = Fx.floor(w.ents.x[id]) - 30;
    for (let x = mid - 15; x <= mid + 15; x++) {
      let top = y;
      let low = y;
      while (at(w, x, top - 1) === MAT.SKY) top--;
      while (at(w, x, low + 1) === MAT.SKY) low++;
      expect([top - y, low - y]).toEqual([-8, 5]);
    }
  });

  it('climbs one for two on a slant, the same height all the way', () => {
    const { w, id } = buried();
    const [dx, dy] = hold(w, id, 64, -64, 140);
    expect(dx / -dy).toBeGreaterThan(1.8);
    expect(dx / -dy).toBeLessThan(2.2);
    const cx = Fx.floor(w.ents.x[id]) - 30;
    for (let x = cx - 20; x <= cx + 20; x++) {
      let n = 0;
      for (let y = 200; y < 320; y++) if (at(w, x, y) === MAT.SKY) n++;
      expect(n).toBeGreaterThanOrEqual(14);
      expect(n).toBeLessThanOrEqual(17);
    }
  });

  it('goes straight up out of a tunnel it dug itself, and out at the top', () => {
    const { w, id } = buried();
    hold(w, id, 64, 0, 60);
    expect(hold(w, id, 0, -64, 100)[1]).toBeLessThan(-45);
    const top = Fx.floor(w.ents.y[id]) - 30;
    for (let y = 150; y < top; y++) for (let x = 300; x < 620; x++) setCell(w, x, y, MAT.SKY);
    hold(w, id, 0, -64, 160);
    expect(Fx.floor(w.ents.y[id])).toBeLessThan(top + 6);
  });

  it('turns off sideways halfway up a shaft without dropping back down it', () => {
    const { w, id } = buried();
    hold(w, id, 0, -64, 80);
    const y = Fx.floor(w.ents.y[id]);
    expect(hold(w, id, 64, 0, 60)[0]).toBeGreaterThan(40);
    expect(Math.abs(Fx.floor(w.ents.y[id]) - y)).toBeLessThanOrEqual(1);
  });

  it('is slower in rock than in earth, and does not stop a fall', () => {
    const soft = buried();
    const hard = buried();
    for (let y = 280; y < 330; y++) for (let x = 467; x < 600; x++) setCell(hard.w, x, y, MAT.ROCK);
    const a = hold(soft.w, soft.id, 64, 0, 120)[0];
    const b = hold(hard.w, hard.id, 64, 0, 120)[0];
    expect(b).toBeGreaterThan(25);
    expect(b).toBeLessThan(a * 0.7);
    const { w, id } = buried();
    for (let y = 230; y < 312; y++) for (let x = 455; x < 466; x++) setCell(w, x, y, MAT.SKY);
    w.ents.y[id] = Fx.of(236);
    const hp = w.ents.hp[id];
    hold(w, id, 0, 64, 60);
    expect(w.ents.hp[id]).toBeLessThan(hp);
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
});
