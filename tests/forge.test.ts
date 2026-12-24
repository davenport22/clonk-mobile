import { expect, it } from 'vitest';
import { CHUNK_KIND as K } from '../src/data/materials';
import { applyCommand, CMD } from '../src/sim/crew';
import { hurt } from '../src/sim/explode';
import { forge, GEAR, giveGear, hasGear, upgraded, UPGRADE } from '../src/sim/gear';
import { stateHash } from '../src/sim/hash';
import { BTN, makeInput, TOOL } from '../src/sim/input';
import { startRound, stepTower, tickWorld } from '../src/sim/sim';
import { deserialize, serialize } from '../src/sim/snapshot';
import { EK, spawn } from '../src/sim/world';
import { moveToSite } from './helpers';

function camp() {
  return startRound({ seed: 414, playerCount: 1, teamCount: 1, goldToWin: 99 }).world;
}

it('keeps upgrades in the existing save layout, charges once and requires a foundry', () => {
  const w = camp();
  w.stock[K.METAL] = 8;
  w.stock[K.GOLD] = 4;
  expect(forge(w, 0, UPGRADE.PICKS)).toBe(false);
  w.ents.team[spawn(w, EK.FOUNDRY)] = 0;
  const cmd = { ...makeInput(), cmd: CMD.FORGE, cx: UPGRADE.PICKS, seq: 1 };
  applyCommand(w, 0, cmd);
  applyCommand(w, 0, cmd);
  expect(forge(w, 0, UPGRADE.PICKS)).toBe(false);
  expect(w.stock[K.METAL]).toBe(6);
  expect(forge(w, 0, UPGRADE.AIR)).toBe(true);
  expect(forge(w, 0, UPGRADE.ARMOR)).toBe(true);
  const copy = deserialize(serialize(w));
  expect(stateHash(copy)).toBe(stateHash(w));
  for (const bit of Object.values(UPGRADE)) expect(upgraded(copy, 0, bit)).toBe(true);
  const id = copy.playerEnt[0];
  const hp = copy.ents.hp[id];
  hurt(copy, id, 40, 0);
  expect(copy.ents.hp[id]).toBe(hp - 30);
});

it('throws a packed charge once and leaves ordinary placement available', () => {
  const w = camp();
  const id = w.playerEnt[0];
  moveToSite(w, id);
  expect(giveGear(w, id, GEAR.STICK)).toBe(true);
  const f = { ...makeInput(), sel: TOOL.DYNAMITE, buttons: BTN.THROW };
  tickWorld(w, [f]);
  expect(hasGear(w, id, GEAR.STICK)).toBe(false);
  const d = w.ents.kind.indexOf(EK.DYNAMITE);
  expect(d).toBeGreaterThan(-1);
  expect(Math.abs(w.ents.vx[d])).toBeGreaterThan(65536);
  expect(giveGear(w, id, GEAR.STICK)).toBe(true);
  tickWorld(w, [f]);
  expect(hasGear(w, id, GEAR.STICK)).toBe(true);
  tickWorld(w, [{ ...f, buttons: BTN.ACTION }]);
  expect(hasGear(w, id, GEAR.STICK)).toBe(false);
});

it('accepts cargo away from home once a depot is built', () => {
  const w = camp();
  const id = w.playerEnt[0];
  const e = w.ents;
  moveToSite(w, id);
  const depot = spawn(w, EK.DEPOT);
  e.x[depot] = e.x[id];
  e.y[depot] = e.y[id];
  const ore = spawn(w, EK.ITEM);
  e.item[ore] = K.ORE;
  e.carry[id] = ore;
  const before = w.stock[K.ORE];
  tickWorld(w, [makeInput()]);
  expect(e.carry[id]).toBe(ore);
  expect(w.stock[K.ORE]).toBe(before);
  tickWorld(w, [{ ...makeInput(), buttons: BTN.STORE }]);
  expect(w.stock[K.ORE]).toBe(before + 1);
  expect(e.carry[id]).toBe(-1);
});

it('a tower cannot shoot through ground or hit its own crew', () => {
  const w = camp();
  const e = w.ents;
  const id = w.playerEnt[0];
  moveToSite(w, id);
  const tower = spawn(w, EK.TOWER);
  e.x[tower] = e.x[id];
  e.y[tower] = e.y[id];
  const rival = spawn(w, EK.CLONK);
  e.hp[rival] = 100;
  e.team[rival] = 1;
  e.x[rival] = e.x[id] + 16 * 65536;
  e.y[rival] = e.y[id] + 18 * 65536;
  const hp = e.hp[id];
  stepTower(w, tower);
  expect(e.hp[rival]).toBe(100);
  e.timer[tower] = 0;
  e.y[rival] = e.y[id];
  stepTower(w, tower);
  expect(e.hp[rival]).toBe(75);
  expect(e.hp[id]).toBe(hp);
});
