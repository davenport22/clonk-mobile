import * as Fx from '../fx/fx';
import { FLAG_COINS, FLAG_NEAR } from '../data/config';
import { EF, EK, EV, FLAG_ON, nearestHome, pushEvent, within, type World } from './world';

/**
 * A second base.
 *
 * For some coins a flag goes up on a building of one's own, and from then on it
 * takes goods and gold like the hut does, hands out gear and heals. All bases
 * share one store. The flag goes when the building does.
 */

/** Why no flag can go up where a worker stands: 17 no building, 18 too near another base, 12 no coins. 0 when one can. */
export function flagBar(w: World, id: number): number {
  const b = under(w, id);
  if (b < 0) return 17;
  const e = w.ents;
  const x = Fx.floor(e.x[b]);
  const home = nearestHome(w, e.team[id], x, Fx.floor(e.y[b]));
  if (home < 0 || Fx.abs(Fx.floor(e.x[home]) - x) + Fx.abs(Fx.floor(e.y[home]) - Fx.floor(e.y[b])) < FLAG_NEAR) return 18;
  return w.coins[e.team[id]] < FLAG_COINS ? 12 : 0;
}

function under(w: World, id: number): number {
  const e = w.ents;
  for (let i = 0; i < w.entCount; i++) {
    if (FLAG_ON[e.kind[i]] !== undefined && e.team[i] === e.team[id] && within(w, i, Fx.floor(e.x[id]), Fx.floor(e.y[id]))) return i;
  }
  return -1;
}

export function raiseFlag(w: World, id: number): boolean {
  if (id < 0 || w.ents.kind[id] !== EK.CLONK) return false;
  const e = w.ents;
  const bar = flagBar(w, id);
  if (bar !== 0) {
    pushEvent(w, EV.DENY, Fx.floor(e.x[id]), Fx.floor(e.y[id]), bar, 0);
    return false;
  }
  const b = under(w, id);
  w.coins[e.team[id]] -= FLAG_COINS;
  e.flags[b] |= EF.FLAGGED;
  pushEvent(w, EV.RAISE, Fx.floor(e.x[b]), Fx.floor(e.y[b]), e.kind[b], e.team[id]);
  return true;
}
