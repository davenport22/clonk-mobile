import { describe, expect, it } from 'vitest';
import * as Fx from '../src/fx/fx';
import { MODE } from '../src/data/config';
import { CHUNK_KIND } from '../src/data/materials';
import { addStock } from '../src/sim/world';
import { FIRST_SEED, Guide, STEPS } from '../src/game/guide';
import { blastAt } from '../src/sim/bot';
import { CMD } from '../src/sim/crew';
import { GEAR } from '../src/sim/gear';
import { BTN, makeInput } from '../src/sim/input';
import { navigate } from '../src/sim/nav';
import { atHome } from '../src/sim/world';
import { startRound, tickWorld } from '../src/sim/sim';
import { stateHash } from '../src/sim/hash';

const first = () => startRound({ seed: FIRST_SEED, playerCount: 1, teamCount: 1, mode: MODE.SETTLE, scenario: 0, hazards: false }).world;

describe('first steps', () => {
  it('lead whoever follows them to the first gold, in order', () => {
    const w = first();
    const guide = new Guide();
    const seen: number[] = [];
    let seq = 0;
    let look = guide.look(w, 0, 'keys');
    while (look && w.tick < 9000) {
      if (seen[seen.length - 1] !== look.step) seen.push(look.step);
      const inp = makeInput();
      const id = w.playerEnt[0];
      if (id >= 0) {
        const dx = look.at ? look.at[0] - Fx.floor(w.ents.x[id]) : 0;
        // Plain walking, as a person would: the way finder clears trees as it goes.
        if ((look.step === STEPS.HOME || look.step === STEPS.GOLD) && w.ents.carry[id] >= 0 && atHome(w, 0, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]))) inp.buttons = w.tick % 10 < 5 ? BTN.THROW : 0;
        else if (look.step === STEPS.WALK) inp.dx = dx > 0 ? 64 : -64;
        else if (look.step === STEPS.CHOP && look.at && Math.abs(dx) < 14) Object.assign(inp, { ax: dx > 0 ? 64 : -64, buttons: BTN.ACTION | BTN.CHOP });
        else if (look.at === null && look.step === STEPS.GOLD) inp.buttons = w.tick % 10 < 5 ? BTN.THROW : 0;
        else if (look.step === STEPS.BLAST && look.at && !look.say.includes('fuse')) blastAt(w, id, look.at[0], look.at[1], inp);
        // The arrow hangs over the roof; the way in is the door.
        else if (look.at && w.ents.carry[id] >= 0 && Math.abs(look.at[0] - Fx.floor(w.ents.x[w.teamFlag[0]])) < 8) navigate(w, id, look.at[0], Fx.floor(w.ents.y[w.teamFlag[0]]) + 6, false, inp);
        else if (look.at) navigate(w, id, look.at[0], look.at[1], look.step === STEPS.CHOP || look.step === STEPS.DIG, inp);
        else if (look.step === STEPS.PACK && w.tick % 15 === 0) seq++;
        if (seq > 0) Object.assign(inp, { cmd: CMD.EQUIP, seq, cx: GEAR.STICK });
      }
      tickWorld(w, [inp]);
      look = guide.look(w, 0, 'keys');
    }
    expect(w.gold[0]).toBeGreaterThan(0);
    expect(guide.step).toBe(STEPS.DONE);
    for (const s of [STEPS.WALK, STEPS.CHOP, STEPS.HOME, STEPS.PACK, STEPS.DIG, STEPS.BLAST, STEPS.GOLD]) expect(seen).toContain(s);
  }, 30000);

  it('go on where they were when a kept game is opened again', () => {
    const w = first();
    expect(w.stock[CHUNK_KIND.WOOD]).toBe(0);
    addStock(w, 0, CHUNK_KIND.WOOD, 1);
    expect(new Guide().look(w, 0, 'keys')?.step).toBe(STEPS.PACK);
  });

  it('only watch: the world stays bit for bit the same', () => {
    const w = first();
    const before = stateHash(w);
    const look = new Guide().look(w, 0, 'touch');
    expect(look?.step).toBe(STEPS.WALK);
    expect(look?.at).not.toBeNull();
    expect(stateHash(w)).toBe(before);
  });
});
