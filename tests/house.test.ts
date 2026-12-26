import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CLONK_HP, HEAL_PER_COIN, MODE } from '../src/data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, MAT } from '../src/data/materials';
import { BURN_TICKS } from '../src/sim/burn';
import { explode, hurt, kindle } from '../src/sim/explode';
import { at, setCell } from '../src/sim/grid';
import { HAZARD } from '../src/sim/hazard';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { EF, EK, spawn, type World } from '../src/sim/world';

const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
const inside = (w: World, id: number): boolean => (w.ents.flags[id] & EF.INSIDE) !== 0;

function home(): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, hazards: false }).world;
  const id = w.playerEnt[0];
  w.ents.x[id] = w.ents.x[w.teamFlag[0]];
  tick(w, 20);
  return { w, id };
}

describe('the base', () => {
  it('is entered with up at the door, and left by stepping aside', () => {
    const { w, id } = home();
    tick(w, 4, { dy: -64 });
    expect(inside(w, id)).toBe(true);
    const x = w.ents.x[id];
    tick(w, 30);
    expect(w.ents.x[id]).toBe(x);
    expect(inside(w, id)).toBe(true);
    tick(w, 6, { dx: 64 });
    expect(inside(w, id)).toBe(false);
    expect(w.ents.x[id]).toBeGreaterThan(x);
  });

  it('does not stop anybody from jumping: with the jump button, on the run, or away from the door', () => {
    for (const o of [{ buttons: BTN.JUMP }, { dy: -64, dx: 64 }]) {
      const { w, id } = home();
      tick(w, 1, o);
      expect(inside(w, id)).toBe(false);
      expect(w.ents.vy[id]).toBeLessThan(0);
    }
  });

  it('heals for coins inside, keeps blows out, and takes in what is carried', () => {
    const { w, id } = home();
    const s = spawn(w, EK.ITEM);
    w.ents.item[s] = CHUNK_KIND.COAL;
    w.ents.carry[id] = s;
    w.ents.flags[s] |= EF.CARRIED;
    w.ents.hp[id] = 30;
    w.coins[0] = 2;
    const coal = w.stock[CHUNK_KIND.COAL];
    tick(w, 1, { dy: -64 });
    hurt(w, id, 25, 1);
    tick(w, 50);
    expect(w.coins[0]).toBe(0);
    expect(w.ents.hp[id]).toBeGreaterThanOrEqual(30 + 2 * HEAL_PER_COIN);
    expect(w.ents.hp[id]).toBeLessThan(30 + 2 * HEAL_PER_COIN + 4);
    expect(w.stock[CHUNK_KIND.COAL]).toBe(coal + 1);
    w.ents.hp[id] = CLONK_HP;
    w.coins[0] = 5;
    tick(w, 60);
    expect(w.coins[0]).toBe(5);
  });
});

/** A foundry in the open with the worker beside it. */
function works(kind: number = EK.FOUNDRY): { w: World; id: number; b: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, hazards: false }).world;
  for (let y = 200; y < 340; y++) for (let x = 300; x < 700; x++) setCell(w, x, y, y >= 300 ? MAT.GRANITE : MAT.SKY);
  const id = w.playerEnt[0];
  const b = spawn(w, kind);
  w.ents.x[b] = Fx.of(500);
  w.ents.y[b] = Fx.of(290);
  w.ents.x[id] = Fx.of(480);
  w.ents.y[id] = Fx.of(294);
  w.tick = 0;
  return { w, id, b };
}
const lying = (w: World, kind: number): number => Array.from(w.ents.kind).filter((k, i) => k === EK.ITEM && w.ents.item[i] === kind).length;

describe('a building on fire', () => {
  it('burns down when nobody minds it, and half its wood comes out', () => {
    const { w, id, b } = works();
    w.ents.x[id] = Fx.of(330);
    kindle(w, b);
    tick(w, BURN_TICKS - 60);
    expect(w.ents.kind[b]).toBe(EK.FOUNDRY);
    tick(w, 70);
    expect(w.ents.kind[b]).not.toBe(EK.FOUNDRY);
    expect(lying(w, CHUNK_KIND.WOOD)).toBe(2);
  });

  it('is saved by beating at the flames', () => {
    const { w, b } = works();
    kindle(w, b);
    tick(w, 200);
    expect(w.ents.breath[b]).toBeGreaterThan(150);
    tick(w, 40, { buttons: BTN.ACTION });
    expect(w.ents.breath[b]).toBe(0);
    tick(w, BURN_TICKS);
    expect(w.ents.kind[b]).toBe(EK.FOUNDRY);
  });

  it('catches from a blast near it, and from flames against its wall', () => {
    let caught = 0;
    for (let k = 0; k < 8; k++) {
      const { w, b } = works();
      w.tick = k * 13;
      explode(w, 525 + k, 285, 0);
      caught += w.ents.breath[b] > 0 ? 1 : 0;
    }
    expect(caught).toBeGreaterThan(1);
    const { w, b } = works();
    for (let t = 0; t < 300 && w.ents.breath[b] === 0; t++) {
      for (let y = 280; y < 298; y++) for (let x = 470; x < 530; x++) if (at(w, x, y) === MAT.SKY) setCell(w, x, y, MAT.FIRE);
      w.ents.hp[w.playerEnt[0]] = CLONK_HP;
      tick(w, 1);
    }
    expect(w.ents.breath[b]).toBeGreaterThan(0);
  });

  it('gives back no more than went in', () => {
    const { w, b } = works(EK.PUMP);
    for (let k = 0; k < CHUNK_KIND_COUNT; k++) expect(w.lorryStore[b * CHUNK_KIND_COUNT + k]).toBe(0);
    explode(w, 500, 290, 0);
    expect(lying(w, CHUNK_KIND.METAL)).toBe(1);
  });
});

describe('an earthquake', () => {
  const quake = (props: boolean): number => {
    const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, hazards: true }).world;
    for (let y = 380; y < 480; y++) for (let x = 300; x < 700; x++) setCell(w, x, y, y >= 420 && y < 440 ? MAT.SKY : y < 440 ? MAT.EARTH : MAT.GRANITE);
    if (props) for (let x = 310; x < 700; x += 20) for (let y = 420; y < 440; y++) setCell(w, x, y, MAT.PROP);
    const h = spawn(w, EK.HAZARD);
    w.ents.aux[h] = HAZARD.QUAKE;
    w.ents.timer[h] = 200;
    w.ents.x[h] = Fx.of(500);
    w.ents.y[h] = Fx.of(300);
    tick(w, 260);
    let down = 0;
    for (let y = 420; y < 440; y++) for (let x = 400; x < 600; x++) if (at(w, x, y) === MAT.EARTH || at(w, x, y) === MAT.EARTH_LOOSE) down++;
    return down;
  };
  it('brings earth down from bare roofs, and hardly any where props stand', () => {
    const bare = quake(false);
    expect(bare).toBeGreaterThan(60);
    expect(quake(true)).toBeLessThan(bare >> 3);
  });
});
