import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { predictLocal } from '../src/game/predict';
import { spawnChunk } from '../src/sim/clonk';
import { CMD, crewOf } from '../src/sim/crew';
import { explode } from '../src/sim/explode';
import { GEAR, PACK } from '../src/sim/gear';
import { setCell } from '../src/sim/grid';
import { stateHash } from '../src/sim/hash';
import { BTN, TOOL, makeInput, type InputFrame } from '../src/sim/input';
import { shoulder } from '../src/sim/load';
import { RANK_XP, SKILL, gain, knows } from '../src/sim/skill';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EK, type World } from '../src/sim/world';

/** Open sky over a level granite floor at y 300, the worker facing right at x 400. */
function field(kind: number = EK.CATAPULT): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let y = 60; y < 330; y++) for (let x = 300; x < 720; x++) setCell(w, x, y, y < 300 ? MAT.SKY : MAT.GRANITE);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(400);
  w.ents.y[id] = Fx.of(294);
  w.ents.facing[id] = 1;
  w.stock[CHUNK_KIND.WOOD] = 3;
  w.stock[CHUNK_KIND.METAL] = 1;
  tick(w, 30, { cmd: CMD.MARK, seq: 7, cx: kind });
  return { w, id };
}
const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
const find = (w: World, kind: number): number => w.ents.kind.indexOf(kind);
const px = (w: World, id: number): number => Fx.floor(w.ents.x[id]);

function shoot(dy: number): { w: World; id: number; far: number; high: number } {
  const { w, id } = field();
  const rock = spawnChunk(w, 400, 290, CHUNK_KIND.ORE);
  shoulder(w, id, rock);
  tick(w, 1, { dy });
  tick(w, 1, { dy, buttons: BTN.THROW });
  let high = 0;
  for (let i = 0; i < 120; i++) {
    tick(w, 1);
    high = Math.max(high, 300 - Fx.floor(w.ents.y[rock]));
  }
  return { w, id, far: px(w, rock) - 400, high };
}

describe('the catapult', () => {
  it('costs wood and metal, and is shoved along by leaning on it', () => {
    const { w } = field();
    const c = find(w, EK.CATAPULT);
    expect(c).toBeGreaterThan(0);
    expect([w.stock[CHUNK_KIND.WOOD], w.stock[CHUNK_KIND.METAL]]).toEqual([0, 0]);
    expect(c).toBeLessThan(w.entCount);
    for (const kind of [EK.LORRY, EK.CATAPULT]) {
      const f = field(kind);
      const it = find(f.w, kind);
      const x = px(f.w, it);
      tick(f.w, 120, { dx: 64 });
      expect(px(f.w, it)).toBeGreaterThan(x + 60);
      expect(px(f.w, f.id)).toBeLessThan(px(f.w, it));
    }
  });

  it('flings a chunk far, higher with up and flatter with down, and nobody jumps for it', () => {
    const flat = shoot(64);
    const mid = shoot(0);
    const steep = shoot(-64);
    expect(mid.far).toBeGreaterThan(90);
    expect(steep.high).toBeGreaterThan(mid.high + 30);
    expect(mid.high).toBeGreaterThan(flat.high + 30);
    expect(Fx.floor(steep.w.ents.y[steep.id])).toBeGreaterThan(290);
  });

  it('flings a lit charge, and none while it is being wound', () => {
    const { w, id } = field();
    w.pack[id * PACK] = GEAR.STICK;
    w.pack[id * PACK + 1] = GEAR.STICK;
    const fire = { sel: TOOL.DYNAMITE, buttons: BTN.ACTION };
    tick(w, 1, fire);
    const d = find(w, EK.DYNAMITE);
    tick(w, 4, { sel: TOOL.DYNAMITE });
    tick(w, 1, fire);
    expect([...w.ents.kind].filter((k) => k === EK.DYNAMITE).length).toBe(1);
    tick(w, 70);
    expect(px(w, d)).toBeGreaterThan(490);
  });

  it('survives a save and not a blast', () => {
    const { w } = field();
    expect(stateHash(deserialize(serialize(w)))).toBe(stateHash(w));
    const c = find(w, EK.CATAPULT);
    explode(w, px(w, c), Fx.floor(w.ents.y[c]), 0, 12);
    expect(find(w, EK.CATAPULT)).toBe(-1);
  });
});

describe('looking ahead', () => {
  it('leaves the world as it is, also when leaning on something with wheels', () => {
    for (const kind of [EK.LORRY, EK.CATAPULT]) {
      const { w, id } = field(kind);
      w.ents.x[id] = w.ents.x[find(w, kind)] - Fx.of(9);
      const before = stateHash(w);
      predictLocal(w, id, { ...makeInput(), dx: 64 }, 6, { x: 0, y: 0, valid: false });
      expect(stateHash(w)).toBe(before);
    }
  });
});

describe('teaching the crew', () => {
  it('reaches the worker it names, and only one of your own', () => {
    const w = startRound({ seed: 9, playerCount: 2, teamCount: 2, goldToWin: 99 }).world;
    const mine: number[] = [];
    const theirs: number[] = [];
    crewOf(w, 0, mine);
    crewOf(w, 1, theirs);
    const other = mine.find((c) => c !== w.playerEnt[0])!;
    gain(w, other, RANK_XP[1]);
    gain(w, theirs[0], RANK_XP[1]);
    const say = (seq: number, id: number): void => tickWorld(w, [{ ...makeInput(), cmd: CMD.LEARN, seq, cx: SKILL.RUN, cy: id + 1 }, makeInput()]);
    say(1, other);
    say(2, theirs[0]);
    expect(knows(w, other, SKILL.RUN)).toBe(true);
    expect(knows(w, theirs[0], SKILL.RUN)).toBe(false);
  });
});
