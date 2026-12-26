import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MAT, SOLID } from '../src/data/materials';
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

  it('straight up only takes the roof within reach: the feet stay where they are', () => {
    const { w, id } = buried();
    expect(hold(w, id, 0, -64, 200)).toEqual([0, 0]);
    const x = Fx.floor(w.ents.x[id]);
    const y = Fx.floor(w.ents.y[id]);
    let room = 0;
    while (at(w, x, y - room - 1) === MAT.SKY) room++;
    expect(room).toBeGreaterThan(10);
    expect(room).toBeLessThan(18);
    // Nor with the legs going along, and the walls of a shaft are no help.
    for (let t = 0; t < 200; t++) tickWorld(w, [{ ...makeInput(), dy: -64, ay: -64, buttons: BTN.ACTION }]);
    for (let t = 0; t < 40; t++) tickWorld(w, [makeInput()]);
    expect(y - Fx.floor(w.ents.y[id])).toBeLessThanOrEqual(30);
  });

  it('does not fly back over its own slant', () => {
    const { w, id } = buried();
    const both = (d: number, n: number): void => {
      for (let t = 0; t < n; t++) tickWorld(w, [{ ...makeInput(), dx: d, ax: d, ay: -64, buttons: BTN.ACTION }]);
    };
    both(-64, 140);
    const y = Fx.floor(w.ents.y[id]);
    expect(y).toBeLessThan(290);
    let air = 0;
    for (let t = 0; t < 120; t++) {
      both(64, 1);
      const [px, py] = [Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id])];
      let gap = 0;
      while (gap < 20 && ![-3, 0, 3].some((k) => SOLID[at(w, px + k, py + 6 + gap)] === 1)) gap++;
      air = Math.max(air, gap);
    }
    // Down the ramp it came up, feet on the ground all the way.
    expect(air).toBeLessThanOrEqual(3);
    expect(Fx.floor(w.ents.y[id])).toBeGreaterThan(y + 8);
  });

  it('goes up as it digs on a ladder', () => {
    const { w, id } = buried();
    const x = Fx.floor(w.ents.x[id]);
    for (let y = 250; y < 312; y++) for (let k = -1; k <= 1; k++) if (y >= 300) setCell(w, x + k, y, MAT.LADDER);
    expect(hold(w, id, 0, -64, 60)[1]).toBeLessThan(-6);
  });

  it('turns off sideways out of a shaft it is climbing without dropping back down it', () => {
    const { w, id } = buried();
    const x = Fx.floor(w.ents.x[id]);
    for (let y = 240; y < 312; y++) for (let k = -5; k <= 5; k++) setCell(w, x + k, y, Math.abs(k) <= 1 ? MAT.LADDER : MAT.SKY);
    for (let t = 0; t < 60; t++) tickWorld(w, [{ ...makeInput(), dy: -64 }]);
    const y = Fx.floor(w.ents.y[id]);
    expect(y).toBeLessThan(290);
    expect(hold(w, id, 64, 0, 60)[0]).toBeGreaterThan(25);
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

describe('water', () => {
  const pool = (depth: number): { w: World; id: number } => {
    const { w, id } = buried();
    for (let y = 280; y < 312; y++) for (let x = 440; x < 481; x++) setCell(w, x, y, y >= 312 - depth ? MAT.WATER : MAT.SKY);
    for (let i = 0; i < 30; i++) tickWorld(w, [makeInput()]);
    return { w, id };
  };
  const earth = (w: World): number => {
    let n = 0;
    for (let y = 270; y < 330; y++) for (let x = 420; x < 500; x++) if (at(w, x, y) === MAT.EARTH) n++;
    return n;
  };

  it.each([['sideways', 64, 0], ['down', 0, 64], ['up', 0, -64]])('nobody digs %s while swimming', (_name, ax, ay) => {
    const { w, id } = pool(26);
    const before = earth(w);
    for (let t = 0; t < 90; t++) tickWorld(w, [{ ...makeInput(), dx: ax, ax, ay, buttons: BTN.ACTION }]);
    expect(earth(w)).toBe(before);
    expect(w.ents.kind[id]).toBe(EK.CLONK);
  });

  it('wading does not keep anybody from it', () => {
    const { w } = pool(5);
    const before = earth(w);
    for (let t = 0; t < 90; t++) tickWorld(w, [{ ...makeInput(), dx: 64, ax: 64, buttons: BTN.ACTION }]);
    expect(earth(w)).toBeLessThan(before - 60);
  });
});
