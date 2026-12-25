import * as Fx from '../fx/fx';
import { GRID_H, GRID_W, SAW_PRICE } from '../data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, MAT, SOLID } from '../data/materials';
import { GEAR, PACK, hasGear, inStore } from '../sim/gear';
import { looseTrunk } from '../sim/trunk';
import { EK, atHome, type World } from '../sim/world';

/**
 * First steps: a handful of tasks that end with the first gold at home.
 *
 * Looks at the world and never touches it, so the simulation knows nothing of
 * it. Each task is met by what is true in the world, not by which button was
 * pressed: whoever finds another way has learned it just as well.
 */
export type Hands = 'touch' | 'keys' | 'mouse';

/** A map with a tree beside the base and gold shallow in the earth behind it. */
export const FIRST_SEED = 31;

const KEY = 'undermine.first';

export function firstStepsDone(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function markFirstSteps(done: boolean): void {
  try {
    if (done) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is blocked: it is offered again next time, that is all.
  }
}

export interface Look {
  say: string;
  /** Which task this is, from 0, and how many there are. */
  step: number;
  of: number;
  /** World cell to point at, or null. */
  at: [number, number] | null;
}

export const STEPS = { BUY: 0, WALK: 1, CHOP: 2, SAW: 3, HOME: 4, PACK: 5, DIG: 6, BLAST: 7, GOLD: 8, DONE: 9 } as const;

const SAY: Array<Record<Hands, string>> = [
  {
    touch: 'You need wood, and a saw for it. In the base, open Base and buy one',
    keys: 'You need wood, and a saw for it. In the base, press E and buy one',
    mouse: 'You need wood, and a saw for it. In the base, press E and buy one',
  },
  {
    touch: 'Walk to the tree with your left thumb',
    keys: 'Walk to the tree with the arrow keys',
    mouse: 'Walk to the tree with A and D',
  },
  {
    touch: 'Fell it: face the trunk and double tap Dig',
    keys: 'Fell it: face the trunk and double tap D',
    mouse: 'Fell it: face the trunk and double click',
  },
  {
    touch: 'Saw it up: stand at the trunk, double tap Dig and hold',
    keys: 'Saw it up: stand at the trunk, double tap D and hold',
    mouse: 'Saw it up: stand at the trunk, double click and hold',
  },
  {
    touch: 'Walk over a log to pick it up. In the base, tap Dig to put it down',
    keys: 'Walk over a log to pick it up. In the base, press Q to put it down',
    mouse: 'Walk over a log to pick it up. In the base, press Q to put it down',
  },
  {
    touch: 'Gold needs a charge. At home, open Base and take one along',
    keys: 'Gold needs a charge. At home, press E and take one along',
    mouse: 'Gold needs a charge. At home, press E and take one along',
  },
  {
    touch: 'Dig down to the gold: hold Dig and lean down',
    keys: 'Dig down to the gold: hold D and the down arrow, or D and a side arrow',
    mouse: 'Dig down to the gold: hold the left button towards it',
  },
  {
    touch: 'Hold Tools, slide to Charge, press the big button',
    keys: 'Set the charge: 3, then Space',
    mouse: 'Set the charge: 3, then click',
  },
  {
    touch: 'Bring the gold home. Wall too high? Hold Dig and lean up to one side',
    keys: 'Bring the gold home. Wall too high? Dig a slant: D, up and a side arrow',
    mouse: 'Bring the gold home. Wall too high? Dig a slant up to one side',
  },
];

const FULL: Record<Hands, string> = {
  touch: 'Your hands are full. Tap Dig in the base to put it down',
  keys: 'Your hands are full. Q puts it down in the base, or throws it away',
  mouse: 'Your hands are full. Q puts it down in the base, or throws it away',
};

const LIT: Record<Hands, string> = {
  touch: 'The fuse burns four seconds. Get away! Push up at a wall to climb',
  keys: 'The fuse burns four seconds. Get away! Hold up at a wall to climb',
  mouse: 'The fuse burns four seconds. Get away! Hold W at a wall to climb',
};

const NEAR_TREE = 24;
const NEAR_GOLD = 20;
/** Once there, a step or two back does not count as leaving. */
const LEFT_GOLD = 45;

export class Guide {
  /** The task at hand. Goes back when the world does: a charge wasted, gold lost. */
  step: number = STEPS.BUY;

  /** `player` is the seat; called a few times a second. */
  look(w: World, player: number, hands: Hands): Look | null {
    const e = w.ents;
    const team = w.playerTeam[player];
    const id = w.playerEnt[player];
    const flag = w.teamFlag[team];
    if (this.step >= STEPS.DONE || flag < 0) return null;
    const hx = Fx.floor(e.x[flag]);
    const hy = Fx.floor(e.y[flag]);
    const stock = (kind: number): number => w.stock[team * CHUNK_KIND_COUNT + kind];
    if (w.gold[team] > 0) {
      this.step = STEPS.DONE;
      return null;
    }
    // Between two workers there is nobody to tell anything.
    if (id < 0) return null;
    const cx = Fx.floor(e.x[id]);
    const cy = Fx.floor(e.y[id]);
    const carry = e.carry[id] >= 0 ? e.item[e.carry[id]] : -1;
    const log = nearestItem(w, CHUNK_KIND.WOOD, cx, cy);
    const nugget = nearestItem(w, CHUNK_KIND.GOLD, cx, cy);
    const far = (x: number, y: number): number => Math.abs(x - cx) + Math.abs(y - cy);

    if (nugget || carry === CHUNK_KIND.GOLD) this.step = STEPS.GOLD;
    if (this.step === STEPS.GOLD) {
      if (carry === CHUNK_KIND.GOLD) return this.say(STEPS.GOLD, hands, [hx, hy - 14]);
      if (nugget && carry >= 0) return this.full(hands, [hx, hy - 14]);
      if (nugget) return this.say(STEPS.GOLD, hands, nugget);
      // Lost to the lava or a rival: there is more where it came from.
      this.step = STEPS.DIG;
    }
    // The base starts out without any, so this holds for a kept game as well.
    if (this.step < STEPS.PACK && stock(CHUNK_KIND.WOOD) > 0) this.step = STEPS.PACK;
    if (this.step < STEPS.HOME && (log || carry === CHUNK_KIND.WOOD)) this.step = STEPS.HOME;
    if (this.step === STEPS.HOME) {
      if (carry === CHUNK_KIND.WOOD) return this.say(STEPS.HOME, hands, [hx, hy - 14]);
      if (log && carry >= 0) return this.full(hands, [hx, hy - 14]);
      if (log) return this.say(STEPS.HOME, hands, log);
      this.step = STEPS.CHOP;
    }
    if (this.step < STEPS.HOME) {
      if (!hasGear(w, id, GEAR.SAW)) {
        // Neither saw nor the money for one: the gold does not need it.
        if (w.coins[team] < SAW_PRICE && inStore(w, team, GEAR.SAW) < 1) this.step = STEPS.PACK;
        else return this.say((this.step = STEPS.BUY), hands, atHome(w, team, cx, cy) ? null : [hx, hy - 14]);
      } else if (this.step === STEPS.BUY) this.step = STEPS.WALK;
    }
    if (this.step < STEPS.HOME) {
      const trunk = looseTrunk(w, cx, cy, 400, () => false);
      if (trunk >= 0) return this.say((this.step = STEPS.SAW), hands, [Fx.floor(e.x[trunk]), Fx.floor(e.y[trunk]) - 4]);
      for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.TRUNK) return this.say((this.step = STEPS.CHOP), hands, null);
      if (this.step === STEPS.SAW) this.step = STEPS.CHOP;
      const tree = easiestTree(w, hx, hy);
      if (!tree) this.step = STEPS.PACK;
      else {
        if (far(tree[0], tree[1]) < NEAR_TREE) this.step = STEPS.CHOP;
        return this.say(this.step, hands, tree);
      }
    }

    // From here on it takes a charge, in the pack or already burning.
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.DYNAMITE) continue;
      this.step = STEPS.BLAST;
      return { say: LIT[hands], step: this.step, of: STEPS.DONE, at: [hx, hy - 14] };
    }
    let armed = false;
    for (let k = 0; k < PACK; k++) if (w.pack[id * PACK + k] === GEAR.STICK) armed = true;
    if (!armed) return this.say(STEPS.PACK, hands, atHome(w, team, cx, cy) ? null : [hx, hy - 14]);
    const lode = nearestGold(w, hx, hy);
    if (!lode) {
      this.step = STEPS.DONE;
      return null;
    }
    this.step = far(lode[0], lode[1]) < (this.step === STEPS.BLAST ? LEFT_GOLD : NEAR_GOLD) ? STEPS.BLAST : STEPS.DIG;
    return this.say(this.step, hands, lode);
  }

  private full(hands: Hands, home: [number, number]): Look {
    return { say: FULL[hands], step: this.step, of: STEPS.DONE, at: hands === 'touch' ? home : null };
  }

  private say(step: number, hands: Hands, at: [number, number] | null): Look {
    return { say: SAY[step][hands], step, of: STEPS.DONE, at };
  }
}

function nearestItem(w: World, kind: number, cx: number, cy: number): [number, number] | null {
  const e = w.ents;
  let best = 1 << 30;
  let out: [number, number] | null = null;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.ITEM || e.item[i] !== kind) continue;
    const x = Fx.floor(e.x[i]);
    const y = Fx.floor(e.y[i]);
    const d = Math.abs(x - cx) + Math.abs(y - cy);
    if (d < best) {
      best = d;
      out = [x, y];
    }
  }
  return out;
}

/** The tree a newcomer gets to without climbing: near the base, not above it. At chest height. */
function easiestTree(w: World, hx: number, hy: number): [number, number] | null {
  let best = 1 << 30;
  let out: [number, number] | null = null;
  for (let x = Math.max(8, hx - 260); x < Math.min(GRID_W - 8, hx + 260); x += 2) {
    for (let y = Math.min(GRID_H - 1, hy + 120); y > Math.max(0, hy - 60); y--) {
      if (w.mat[y * GRID_W + x] !== MAT.WOOD) continue;
      // Left hanging where the ground was levelled for the base.
      if (SOLID[w.mat[(y + 2) * GRID_W + x]] === 0) break;
      // Below that it is root, with ground on both sides.
      if (w.mat[y * GRID_W + x - 6] !== MAT.SKY && w.mat[y * GRID_W + x + 6] !== MAT.SKY) continue;
      const d = Math.abs(x - hx) + Math.max(0, hy + 6 - y) * 4;
      if (d < best) {
        best = d;
        out = [x, y - 5];
      }
      break;
    }
  }
  return out;
}

/** The gold nearest the base, but not under its foundation. The top of it. */
function nearestGold(w: World, hx: number, hy: number): [number, number] | null {
  let best = 1 << 30;
  let out: [number, number] | null = null;
  for (let x = Math.max(8, hx - 260); x < Math.min(GRID_W - 8, hx + 260); x++) {
    if (Math.abs(x - hx) < 40) continue;
    for (let y = Math.max(0, hy - 60); y < Math.min(GRID_H, hy + 160); y++) {
      if (w.mat[y * GRID_W + x] !== MAT.GOLD) continue;
      const d = Math.abs(x - hx) + Math.abs(y - hy);
      if (d < best) {
        best = d;
        out = [x, y];
      }
      break;
    }
  }
  return out;
}
