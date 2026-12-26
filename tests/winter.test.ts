import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { MAT } from '../src/data/materials';
import { at, setCell } from '../src/sim/grid';
import { BTN, makeInput, type InputFrame } from '../src/sim/input';
import { WINTER_FROM, WINTER_TO, YEAR, coldness } from '../src/sim/season';
import { startRound, tickWorld } from '../src/sim/sim';
import type { World } from '../src/sim/world';

const tick = (w: World, n: number, o: Partial<InputFrame> = {}): void => {
  for (let i = 0; i < n; i++) tickWorld(w, [{ ...makeInput(), ...o }]);
};
/** A lake 100 wide and 30 deep in rock, under the open sky. */
function lake(scenario = 0): { w: World; id: number } {
  const w = startRound({ seed: 5, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, scenario, hazards: false }).world;
  for (let y = 0; y < 340; y++) for (let x = 400; x < 620; x++) setCell(w, x, y, y >= 230 ? (x >= 460 && x < 560 && y < 260 ? MAT.WATER : MAT.GRANITE) : MAT.SKY);
  const id = w.playerEnt[0];
  w.ents.x[id] = Fx.of(430);
  w.ents.y[id] = Fx.of(224);
  return { w, id };
}
const ice = (w: World): number => {
  let n = 0;
  for (let y = 200; y < 262; y++) for (let x = 460; x < 560; x++) if (at(w, x, y) === MAT.ICE) n++;
  return n;
};

describe('winter', () => {
  it('comes once a year, in the valley only and never in a round for gold', () => {
    const { w } = lake();
    const cold = (t: number): number => {
      w.tick = t;
      return coldness(w);
    };
    expect([cold(0), cold(WINTER_FROM - 1), cold(WINTER_FROM + 700), cold(WINTER_TO), cold(YEAR - 1)]).toEqual([0, 0, 100, 100, 0]);
    expect(coldness(Object.assign(lake(4).w, { tick: WINTER_TO }))).toBe(0);
    w.mode = MODE.GOLD;
    expect(cold(WINTER_TO)).toBe(0);
  });

  it('freezes a lake thick enough to walk over, and thaws it again', () => {
    const { w, id } = lake();
    w.tick = WINTER_FROM + 400;
    tick(w, 2200);
    expect(ice(w)).toBeGreaterThan(250);
    tick(w, 130, { dx: 64 });
    expect(Fx.floor(w.ents.x[id])).toBeGreaterThan(540);
    w.ents.x[id] = Fx.of(430);
    w.ents.y[id] = Fx.of(220);
    w.tick = WINTER_TO + 300;
    tick(w, 2500);
    expect(ice(w)).toBe(0);
  });

  it('leaves water open round a swimmer, who can also break through from below', () => {
    const { w, id } = lake();
    for (let y = 230; y < 235; y++) for (let x = 460; x < 560; x++) setCell(w, x, y, MAT.ICE);
    w.ents.x[id] = Fx.of(510);
    w.ents.y[id] = Fx.of(241);
    tick(w, 60, { dy: -64, ay: -64, buttons: BTN.ACTION });
    expect(ice(w)).toBeLessThan(485);
  });
});
