import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODE } from '../src/data/config';
import { clearSave, listSaves, loadSave, writeSave } from '../src/game/save';
import { stateHash } from '../src/sim/hash';
import { makeInput } from '../src/sim/input';
import { startRound, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';

function store(limit = Infinity): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new Error('full');
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}
const info = { slot: 's0', name: 'Quiet valley', scenario: 0, mode: MODE.SETTLE, tick: 90, at: 5 };

describe('saved games', () => {
  beforeEach(() => vi.stubGlobal('localStorage', store()));

  it('a loaded game goes on exactly as the one that was kept', () => {
    const w = startRound({ seed: 9, playerCount: 1, teamCount: 1, mode: MODE.SETTLE }).world;
    for (let i = 0; i < 90; i++) tickWorld(w, [{ ...makeInput(), dx: 64, ay: 64, buttons: 1 }]);
    expect(writeSave(info, serialize(w))).toBe(true);
    const again = deserialize(loadSave('s0')!);
    for (let i = 0; i < 90; i++) {
      tickWorld(w, [{ ...makeInput(), dx: -64 }]);
      tickWorld(again, [{ ...makeInput(), dx: -64 }]);
    }
    expect(stateHash(again)).toBe(stateHash(w));
  });

  it('lists the newest first and forgets a finished round', () => {
    writeSave(info, new Uint8Array([1, 2, 255]));
    writeSave({ ...info, slot: 'rival', at: 9 }, new Uint8Array([3]));
    expect(listSaves().map((v) => v.slot)).toEqual(['rival', 's0']);
    expect([...loadSave('s0')!]).toEqual([1, 2, 255]);
    clearSave('rival');
    expect(listSaves().map((v) => v.slot)).toEqual(['s0']);
  });

  it('survives a full store and damaged records', () => {
    vi.stubGlobal('localStorage', store(10));
    expect(writeSave(info, new Uint8Array(100))).toBe(false);
    vi.stubGlobal('localStorage', store());
    localStorage.setItem('undermine.save.s1', '{oops');
    expect(listSaves()).toEqual([]);
    expect(loadSave('s1')).toBeNull();
  });
});
