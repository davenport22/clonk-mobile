import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { CHUNK_KIND, MAT } from '../src/data/materials';
import { spawnChunk } from '../src/sim/clonk';
import { CMD, addWorker } from '../src/sim/crew';
import { hurt } from '../src/sim/explode';
import { setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { loadOf } from '../src/sim/load';
import { startRound, tickWorld } from '../src/sim/sim';
import { NAMES, RANK_XP, SKILL, SKILL_RANK, PRACTICE, PRACTICE_AT, practise, practised, gain, knows, learn, nameOf, rankOf, toLearn, xpOf } from '../src/sim/skill';
import { deserialize, serialize } from '../src/sim/snapshot';
import { stateHash } from '../src/sim/hash';
import { EF, EK, EV, type World } from '../src/sim/world';

/** A granite block with a room in it: floor at y 400, the worker standing on it. */
function room(x0 = 440, x1 = 480, top = 200): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
  for (let y = 120; y < 440; y++) for (let x = 380; x < 560; x++) setCell(w, x, y, y >= top && y < 400 && x >= x0 && x <= x1 ? MAT.SKY : MAT.GRANITE);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(460);
  w.ents.y[id] = Fx.of(394);
  return { w, id };
}
const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
const teach = (w: World, id: number, skill: number): void => {
  gain(w, id, RANK_XP[Math.max(SKILL_RANK[skill], rankOf(w, id) + 1)] - xpOf(w, id));
  expect(learn(w, id, skill)).toBe(true);
};
const py = (w: World, id: number): number => Fx.floor(w.ents.y[id]);

describe('ranks', () => {
  it('come from work, every other one gives a skill, and the strong ones come late', () => {
    const { w, id } = room();
    expect([rankOf(w, id), toLearn(w, id), learn(w, id, SKILL.DIG)]).toEqual([0, 0, false]);
    expect(NAMES).toContain(nameOf(w, id));
    w.events.length = 0;
    gain(w, id, RANK_XP[1]);
    expect([rankOf(w, id), toLearn(w, id)]).toEqual([1, 1]);
    expect(w.events[0]).toBe(EV.RANK);
    tick(w, 1, { cmd: CMD.LEARN, seq: 9, cx: SKILL.RUN });
    expect([knows(w, id, SKILL.RUN), toLearn(w, id)]).toEqual([true, 0]);
    tick(w, 1, { cmd: CMD.LEARN, seq: 10, cx: SKILL.DIG });
    expect(knows(w, id, SKILL.DIG)).toBe(false);
    gain(w, id, RANK_XP[3] - xpOf(w, id));
    expect([toLearn(w, id), learn(w, id, SKILL.BACK), learn(w, id, SKILL.HANG)]).toEqual([1, false, true]);
    w.ents.hp[id] = 20;
    gain(w, id, 100000);
    expect(w.ents.hp[id]).toBe(100);
    expect(toLearn(w, id)).toBe(2);
    expect(learn(w, id, 7)).toBe(false);
  });

  it('digging teaches, a hire starts from nothing, and it all survives a save', () => {
    const { w, id } = room();
    for (let y = 360; y < 420; y++) for (let x = 464; x < 550; x++) setCell(w, x, y, MAT.EARTH);
    tick(w, 80, { dx: 64, ax: 64, buttons: BTN.ACTION });
    expect(xpOf(w, id)).toBeGreaterThan(3);
    teach(w, id, SKILL.BACK);
    const mate = addWorker(w, 0, 450, 394);
    expect([xpOf(w, mate), knows(w, mate, SKILL.BACK)]).toEqual([0, false]);
    const back = deserialize(serialize(w));
    expect(stateHash(back)).toBe(stateHash(w));
    expect([rankOf(back, id), knows(back, id, SKILL.BACK), nameOf(back, id)]).toEqual([5, true, nameOf(w, id)]);
  });
});

describe('climbing', () => {
  const up = { dx: 64, dy: -64 };
  it('a beginner gets up twice its own height and no further, and never falls to its death trying', () => {
    const { w, id } = room();
    tick(w, 200, up);
    expect(394 - py(w, id)).toBeGreaterThan(15);
    expect(394 - py(w, id)).toBeLessThan(28);
    const hp = w.ents.hp[id];
    tick(w, 200, up);
    expect(w.ents.hp[id]).toBe(hp);
    teach(w, id, SKILL.CLIMB);
    tick(w, 200, up);
    expect(394 - py(w, id)).toBeGreaterThan(120);
  });

  it('a lip in reach is for everybody, but nobody digs straight up through a hill', () => {
    const { w, id } = room();
    for (let y = 100; y < 400; y++) for (let x = 440; x < 520; x++) setCell(w, x, y, y > 330 && x > 470 ? MAT.EARTH : MAT.SKY);
    for (let y = 388; y < 400; y++) for (let x = 470; x < 498; x++) setCell(w, x, y, MAT.SKY);
    w.ents.x[id] = Fx.of(490);
    tick(w, 220, { ay: -64, buttons: BTN.ACTION });
    expect(py(w, id)).toBeGreaterThan(385);
  });
});

describe('skills', () => {
  it('a strong back takes three, throws one at a time, and drops all on death', () => {
    const { w, id } = room();
    const litter = (): void => {
      for (let k = 0; k < 4; k++) w.ents.y[spawnChunk(w, 460, 396, CHUNK_KIND.COAL)] = Fx.of(396);
    };
    litter();
    tick(w, 5);
    expect(loadOf(w, id)).toBe(1);
    teach(w, id, SKILL.BACK);
    tick(w, 5);
    expect(loadOf(w, id)).toBe(3);
    tick(w, 1, { buttons: BTN.THROW });
    expect(loadOf(w, id)).toBeGreaterThanOrEqual(2);
    let held = 0;
    for (let i = 0; i < w.entCount; i++) if ((w.ents.flags[i] & EF.CARRIED) !== 0) held++;
    expect(held).toBe(loadOf(w, id));
    hurt(w, id, 1000, 255);
    for (let i = 0; i < w.entCount; i++) expect(w.ents.flags[i] & EF.CARRIED).toBe(0);
  });

  it('banks a whole load', () => {
    const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, hazards: false }).world;
    const id = w.playerEnt[0];
    teach(w, id, SKILL.BACK);
    const coal = w.stock[CHUNK_KIND.COAL];
    // Crew on their own still bring things in by themselves: out of the way.
    for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.CLONK && i !== id) w.ents.x[i] = Fx.of(80);
    for (let k = 0; k < 3; k++) {
      const c = spawnChunk(w, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]), CHUNK_KIND.COAL);
      w.ents.x[c] = w.ents.x[id];
    }
    tick(w, 12);
    expect(w.stock[CHUNK_KIND.COAL]).toBe(coal);
    tick(w, 1, { buttons: BTN.THROW });
    expect(w.stock[CHUNK_KIND.COAL]).toBe(coal + 3);
    expect(loadOf(w, id)).toBe(0);
  });

  it('digs faster, runs faster and takes less harm', () => {
    const go = (skill: number | null, earth: boolean): number => {
      const { w, id } = room(390, 550);
      w.ents.x[id] = Fx.of(400);
      if (earth) for (let y = 360; y < 400; y++) for (let x = 406; x < 550; x++) setCell(w, x, y, MAT.EARTH);
      if (skill !== null) teach(w, id, skill);
      tick(w, 75, { dx: 64, ax: earth ? 64 : 0, buttons: earth ? BTN.ACTION : 0 });
      return Fx.floor(w.ents.x[id]) - 400;
    };
    expect(go(SKILL.DIG, true)).toBeGreaterThan(go(null, true) + 8);
    expect(go(SKILL.RUN, false)).toBeGreaterThan(go(null, false) + 8);
    const { w, id } = room();
    teach(w, id, SKILL.TOUGH);
    hurt(w, id, 40, 255);
    expect(w.ents.hp[id]).toBe(80);
  });
});

describe('practice', () => {
  it('comes by doing and makes one faster', () => {
    const { w, id } = room(390, 550);
    for (let y = 300; y < 400; y++) for (let x = 391; x < 549; x++) setCell(w, x, y, MAT.WATER);
    const swim = (): number => {
      w.ents.x[id] = Fx.of(400);
      w.ents.y[id] = Fx.of(320);
      w.ents.breath[id] = 1000;
      tick(w, 60, { dx: 64 });
      return Fx.floor(w.ents.x[id]) - 400;
    };
    const before = swim();
    expect(practised(w, id, PRACTICE.SWIM)).toBe(0);
    practise(w, id, PRACTICE.SWIM, PRACTICE_AT[PRACTICE.SWIM][2]);
    expect(practised(w, id, PRACTICE.SWIM)).toBe(3);
    expect(swim()).toBeGreaterThan(before + 10);
  });
});
