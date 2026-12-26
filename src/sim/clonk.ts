import * as Fx from '../fx/fx';
import {
  CLONK_H,
  CLONK_W,
  CLONK_HP,
  HEAL_PER_COIN,
  SHOVEL_COOLDOWN,
  SHOVEL_DAMAGE,
  SHOVEL_REACH,
  THROWN_DAMAGE,
  ELEVATOR_LEN,
  ELEVATOR_SPEED,
  FALL_HURT_SPEED,
  FUSE_TICKS,
  GRID_W,
  MAX_BREATH,
} from '../data/config';
import {
  CELLS_PER_ITEM,
  CHUNK_KIND,
  CHUNK_KIND_COUNT,
  DIGGABLE,
  DIG_COST,
  LIQUID,
  MAT,
  SOLID,
  YIELD,
} from '../data/materials';
import { at, setCell } from './grid';
import { BTN, TOOL, type InputFrame } from './input';
import { boxSolid, columnSolid, grounded, inWater, moveX, moveY, rowSolid, setFlag, stepDown, stepLooseBody } from './physics';
import {
  elevatorAt,
  placeLorry,
} from './build';
import { pelt, strike } from './animal';
import { stepAlight } from './alight';
import { balloonUnder, fly } from './balloon';
import { noteGoods } from './plans';
import { beatFire } from './burn';
import { boatUnder, deckOf, sail } from './boat';
import { catapultAt, fling, wound } from './catapult';
import { clearBore, glide, planBore, type Bore } from './bore';
import { hurt } from './explode';
import { atMill, dragged, grab, layTrunk, letGo, millOf, sawTrunk, trunkAt } from './trunk';
import { aimsLoam, standing, stepLoam } from './loam';
import { homeward, lorryAt, push } from './lorry';
import { GEAR, PACK, equip, giveGear, hasGear, layRails, setCharge, setProp } from './gear';
import { loadOf, roomFor, shoulder, unload } from './load';
import { PRACTICE, SKILL, XP, dug, gain, eased, knows, newcomer, practise } from './skill';
import { powered, placeSite, supply, takeSupply } from './settle';
import { chopTree, treeInFront } from './tree';
import { homeAt, EF, EK, EV, addStock, atHome, bankGold, byHand, despawn, pushEvent, spawn, teamStock, type World } from './world';

export const HW = CLONK_W >> 1;
export const HH = CLONK_H >> 1;

const WALK = Fx.ratio(10, 10);
const AIR = Fx.ratio(95, 100);
/** What a steered worker gets up to after a second at a walk, which carries a jump further. */
const RUN = Fx.ratio(140, 100);
const RUN_GAIN = Fx.ratio(13, 1000);
/** What a runner gets up to. */
const SPRINT = Fx.ratio(180, 100);
const HANG = Fx.ratio(6, 10);
/** Air a body needs under its feet before it takes hold of a ceiling. */
const HANG_DROP = 6;
const SWIM_X = Fx.ratio(9, 10);
const GRAV = Fx.ratio(22, 100);
const MAX_FALL = Fx.of(6);
const JUMP = Fx.ratio(-38, 10);
const HOP = Fx.ratio(-28, 10);
const CLIMB = Fx.ratio(-8, 10);
/** Rows of wall anybody gets up; higher takes a climber. */
const SCRAMBLE = 22;
/** A lip this close overhead is in reach of anybody. */
const LIP = 14;
const SWIM_UP = Fx.ratio(-11, 10);
const WATER_GRAV = Fx.ratio(6, 100);
const MAX_SINK = Fx.of(1);

const DIG_RATE = 2;
const CHOP_RATE = 3;
/** Brush radius. Must exceed the clonk's half-extents or a dug shaft is too
 *  narrow to fall into and a dug tunnel is too low to walk through. */
const DIG_RADIUS = 6;
const DIG_RADIUS_SQ = DIG_RADIUS * DIG_RADIUS + 2;
const DIG_PROBE = 10;
/** Work units per unit of material hardness. Set so that digging through earth
 *  advances at roughly walking speed. */
const DIG_MULT = 8;

const STICK_DEAD = 20;
/** How far to either side a climbing worker reaches for a wall, in cells. */
const CLING_REACH = 6;
const LADDER_SPEED = Fx.ratio(8, 10);
/** Somebody steered by hand climbs rungs at half the pace of a rock wall, so a dug way out stays the better one. */
const RUNG_SPEED = Fx.ratio(4, 10);
/** Rows of ladder one wood makes, a power of two. */
export const LADDER_ROWS = 16;

/** Ticks an untouched chunk survives on the ground (90 s). */
const ITEM_LIFETIME = 2700;

function stickDir(v: number): number {
  return v > STICK_DEAD ? 1 : v < -STICK_DEAD ? -1 : 0;
}

function onLadder(w: World, px: number, py: number): boolean {
  for (let y = py - 2; y <= py + HH; y++) {
    for (let x = px - 3; x <= px + 3; x++) if (at(w, x, y) === MAT.LADDER) return true;
  }
  return false;
}

/**
 * Puts up ladder where the worker is, from its feet to just over its head.
 * Held down while climbing it grows with the climb, which is how a crew gets
 * out of a cavern too wide to have walls.
 *
 * For somebody steered by hand every sixteenth row costs a wood from the base,
 * and without one the ladder ends there. Workers on their own find their way
 * home with ladders and are not charged, or they would be stranded.
 */
function layLadder(w: World, id: number, pays: boolean, edge: boolean): void {
  const e = w.ents;
  // Columns eight apart, so ladders put up at different times line up and get
  // used again instead of standing side by side.
  const cx = (Fx.floor(e.x[id]) & ~7) + 4;
  const cy = Fx.floor(e.y[id]);
  for (let k = 0; k <= 2 * HH + 2; k++) {
    // Paid for from the feet up, so what the wood reaches for can be climbed.
    const y = pays ? cy + HH - k : cy - HH - 2 + k;
    if (pays && (y & (LADDER_ROWS - 1)) === 0 && at(w, cx, y) === MAT.SKY) {
      if (teamStock(w, e.team[id], CHUNK_KIND.WOOD) < 1) {
        if (edge || (w.tick & 63) === 0) pushEvent(w, EV.DENY, cx, cy, 8, e.player[id]);
        return;
      }
      addStock(w, e.team[id], CHUNK_KIND.WOOD, -1);
    }
    for (let x = cx - 1; x <= cx + 1; x++) if (at(w, x, y) === MAT.SKY) setCell(w, x, y, MAT.LADDER);
  }
}

/** Side of the nearest wall within arm's reach, the facing side winning a tie, or 0. */
function wallNear(w: World, px: number, py: number, facing: number): number {
  for (let r = 1; r <= CLING_REACH; r++) {
    if (columnSolid(w, px + facing * (HW + r), py - HH + 1, py + HH - 1)) return facing;
    if (columnSolid(w, px - facing * (HW + r), py - HH + 1, py + HH - 1)) return -facing;
  }
  return 0;
}

/** Standing at a catapult with something for it: then up sets the arc instead of jumping. */
export function aimsShot(w: World, id: number, inp: InputFrame): boolean {
  if (inp.dx !== 0 && stickDir(inp.dx) !== 0) return false;
  if (w.ents.carry[id] < 0 && inp.sel !== TOOL.DYNAMITE && inp.sel !== TOOL.KEG && inp.sel !== TOOL.FLINT) return false;
  return catapultAt(w, id) >= 0;
}

/** Before the door of the own base, with nothing in tow. */
export function atDoor(w: World, id: number): boolean {
  const e = w.ents;
  const x = Fx.floor(e.x[id]);
  const home = dragged(w, id) >= 0 ? -1 : homeAt(w, e.team[id], x, Fx.floor(e.y[id]));
  return home >= 0 && Fx.abs(x - Fx.floor(e.x[home])) <= 7;
}

/** Afloat, or with the head under: both arms are busy then. Wading is not swimming. */
export function swims(w: World, id: number): boolean {
  if (!inWater(w, id)) return false;
  const x = Fx.floor(w.ents.x[id]);
  const y = Fx.floor(w.ents.y[id]);
  if (onLadder(w, x, y)) return false;
  // Under the ice one may break it, or a frozen lake would be a trap.
  for (let k = 0; k < 8; k++) if (at(w, x, y - HH - k) === MAT.ICE) return false;
  return !grounded(w, id, HW, HH) || LIQUID[at(w, x, y - HH + 1)] === 1;
}

/** Whether this player has told the worker to fell the tree it stands at. */
function fells(w: World, id: number, inp: InputFrame): boolean {
  if ((inp.buttons & BTN.CHOP) === 0 || inp.sel !== TOOL.SHOVEL || !byHand(w, id) || swims(w, id)) return false;
  const e = w.ents;
  return timberAt(w, id, e.facing[id]) >= 0 || treeInFront(w, Fx.floor(e.x[id]), Fx.floor(e.y[id]) + HH, e.facing[id], 0) >= 0;
}

/**
 * The cell of a trunk the axe would bite into on that side, or -1. It takes the
 * trunk as low as it can reach it, standing on the ground.
 */
export function timberAt(w: World, id: number, dx: number): number {
  const e = w.ents;
  if ((e.flags[id] & EF.GROUNDED) === 0 || !hasGear(w, id, GEAR.AXE)) return -1;
  const ox = Fx.floor(e.x[id]) + dx * HW;
  const cy = Fx.floor(e.y[id]);
  for (let y = cy + HH; y >= cy - HH - 6; y--) {
    for (let r = -2 * HW; r <= DIG_PROBE; r++) if (at(w, ox + dx * r, y) === MAT.WOOD) return y * GRID_W + ox + dx * r;
  }
  return -1;
}

/** The felled trunk a worker means to saw up where it stands, or -1. */
function sawing(w: World, id: number, inp: InputFrame): number {
  if ((inp.buttons & BTN.CHOP) === 0 || inp.sel !== TOOL.SHOVEL || (w.ents.flags[id] & EF.GROUNDED) === 0 || swims(w, id)) return -1;
  return trunkAt(w, id);
}

/** How a worker steered by hand digs this tick, or null. Aim first, stick second, facing last. */
function boring(w: World, id: number, inp: InputFrame): Bore | null {
  if (inp.sel !== TOOL.SHOVEL || (inp.buttons & BTN.ACTION) === 0 || !byHand(w, id) || swims(w, id) || fells(w, id, inp) || sawing(w, id, inp) >= 0) return null;
  const e = w.ents;
  let dx = stickDir(inp.ax);
  let dy = stickDir(inp.ay);
  if (dx === 0 && dy === 0) {
    dx = stickDir(inp.dx);
    dy = stickDir(inp.dy);
  }
  if (dx === 0 && dy === 0) dx = e.facing[id];
  const held = inWater(w, id) || elevatorAt(w, Fx.floor(e.x[id]), Fx.floor(e.y[id])) >= 0;
  return planBore(w, id, dx, dy, held, onLadder(w, Fx.floor(e.x[id]), Fx.floor(e.y[id])));
}

/**
 * Movement half of a clonk tick. Mutates only the clonk entity, never the
 * world, so the client-side predictor can replay it against the confirmed
 * world state without side effects (see game/predict.ts).
 */
/**
 * Pace of somebody steered by hand: quickly up to a walk, slowly on to a run,
 * and a run is kept through a jump. Workers on their own always walk, because
 * their paths are measured in steps.
 */
function pace(vx: number, sx: number, onGround: boolean, top: number): number {
  if (sx === 0) {
    const brake = Fx.idiv(WALK, 3);
    return Fx.abs(vx) <= brake ? 0 : vx - (vx < 0 ? -brake : brake);
  }
  const v = vx * sx;
  const base = onGround ? WALK : AIR;
  if (v < base) return sx * Math.min(base, v + (base >> 2));
  return sx * Math.min(top, onGround ? v + RUN_GAIN : v);
}

/**
 * How a wall takes somebody steered by hand who never learned to climb: up it
 * for about twice their own height, or over a lip in reach. 1 goes on up, 0
 * holds on, -1 finds no hold. Workers on their own climb as they always did.
 */
function scramble(w: World, px: number, py: number, side: number): number {
  let drop = 0;
  while (drop <= SCRAMBLE + 2 && !rowSolid(w, px - HW, px + HW, py + HH + 1 + drop)) drop++;
  if (drop <= SCRAMBLE) return 1;
  for (let k = 0; k <= LIP; k++) if (SOLID[at(w, px + side * (HW + 1), py - HH - k)] !== 1) return 1;
  return drop <= SCRAMBLE + 2 ? 0 : -1;
}

/** Something overhead that hands can hold on to. Ice is too slick. */
function ceiling(w: World, px: number, py: number): boolean {
  for (let x = px - HW; x <= px + HW; x++) {
    const m = at(w, x, py - HH - 1);
    if (SOLID[m] === 1 && m !== MAT.ICE) return true;
  }
  return false;
}

/** Whether a worker takes hold of, or keeps hold of, the ceiling this tick. Hands reach two cells. */
function hangs(w: World, id: number, px: number, py: number, sy: number, letGo: boolean): boolean {
  if (sy > 0 || letGo) return false;
  if ((w.ents.flags[id] & EF.HANGING) !== 0) return ceiling(w, px, py);
  if (sy === 0) return false;
  let up = 0;
  while (up < 2 && !rowSolid(w, px - HW, px + HW, py - up - HH - 1)) up++;
  if (!ceiling(w, px, py - up)) return false;
  // In a low tunnel a jump is a jump, not a grip.
  for (let y = py + HH + 1; y <= py + HH + HANG_DROP; y++) if (rowSolid(w, px - HW, px + HW, y)) return false;
  if (up > 0) w.ents.y[id] = Fx.of(py - up);
  return true;
}

/** Hand over hand along a ceiling, following it up and down. Where it ends, so does the way. */
function hangAlong(w: World, id: number, sx: number): void {
  const e = w.ents;
  e.vx[id] = 0;
  e.vy[id] = 0;
  if (sx === 0) return;
  const px = Fx.floor(e.x[id]);
  const py = Fx.floor(e.y[id]);
  const to = e.x[id] + sx * HANG;
  const nx = Fx.floor(to);
  if (nx === px) {
    e.x[id] = to;
    return;
  }
  for (let k = 0; k <= 6; k++) {
    const y = py + ((k & 1) === 0 ? -(k >> 1) : (k + 1) >> 1);
    if (boxSolid(w, nx, y, HW, HH) || !ceiling(w, nx, y)) continue;
    e.x[id] = to;
    if (y !== py) e.y[id] = Fx.of(y);
    return;
  }
}

export function moveClonk(w: World, id: number, inp: InputFrame): void {
  if (aimsLoam(inp)) inp = standing(inp);
  const e = w.ents;
  const p = e.player[id];
  // The steered worker keeps its edge state per player, so prediction can
  // replay it; every other worker keeps its own.
  const steered = p >= 0 && w.playerEnt[p] === id;
  const prevBtn = steered ? w.prevBtn[p] : e.pbtn[id];
  const prevDy = steered ? w.prevDy[p] : e.pdy[id];

  let sx = stickDir(inp.dx);
  let sy = stickDir(inp.dy);
  if ((e.flags[id] & EF.INSIDE) !== 0) {
    // Nobody stays in a building that is gone.
    const stays = homeAt(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id])) >= 0 && byHand(w, id) && sx === 0 && sy <= 0 && !(sy < 0 && prevDy > -STICK_DEAD) && (inp.buttons & (BTN.JUMP | BTN.ACTION) & ~prevBtn) === 0;
    e.vx[id] = 0;
    e.vy[id] = 0;
    e.breath[id] = MAX_BREATH;
    if (stays) return;
    setFlag(w, id, EF.INSIDE, false);
    pushEvent(w, EV.ENTER, Fx.floor(e.x[id]), Fx.floor(e.y[id]), 0, p);
    // The same press must not make it jump as well.
    if (sy < 0) return;
  }
  // A player who is aiming faces where they aim; otherwise they face the way
  // they walk. Digging reads the same rule, so the shovel lands where the
  // crosshair is rather than where the legs are going.
  const aimX = stickDir(inp.ax);
  if (aimX !== 0) e.facing[id] = aimX;
  else if (sx !== 0) e.facing[id] = sx;

  const px = Fx.floor(e.x[id]);
  const py = Fx.floor(e.y[id]);

  const human = byHand(w, id);
  const bore = human ? boring(w, id, inp) : null;
  if (human && fells(w, id, inp)) {
    sx = 0;
    sy = 0;
  }
  // On rungs with nothing left to dig: on up the ladder. Nowhere else does a
  // shovel lift anybody.
  const follows = human && bore === null && sx === 0 && sy === 0 && inp.sel === TOOL.SHOVEL && (inp.buttons & BTN.ACTION) !== 0 && aimX === 0 && stickDir(inp.ay) < 0 && onLadder(w, px, py);
  if (follows) sy = -1;

  const wet = inWater(w, id);
  const wasWet = (e.flags[id] & EF.IN_WATER) !== 0;
  if (wet !== wasWet) pushEvent(w, EV.SPLASH, px, py, wet ? 1 : 0, 0);
  setFlag(w, id, EF.IN_WATER, wet);

  // Breath. Submerged means the head is under, not the feet, so a clonk can
  // wade through a puddle without drowning.
  const nose = at(w, px, py - HH + 1);
  const headUnder = LIQUID[nose] === 1 || nose === MAT.GAS;
  if (headUnder) {
    if (e.breath[id] > 0) e.breath[id] -= knows(w, id, SKILL.LUNGS) ? w.tick & 1 : 1;
    else if ((w.tick & 7) === 0) hurt(w, id, 4, 255);
  } else if (e.breath[id] < MAX_BREATH) {
    e.breath[id] += 3;
    if (e.breath[id] > MAX_BREATH) e.breath[id] = MAX_BREATH;
  }
  hazards(w, id, px, py);
  if (e.kind[id] !== EK.CLONK) return;

  if (bore !== null) {
    glide(w, id, bore, bore.vy === 0 && !wet);
    setFlag(w, id, EF.IN_LIFT, false);
    setFlag(w, id, EF.CLIMBING, bore.vy < 0 && bore.vx === 0 && !wet);
    setFlag(w, id, EF.HANGING, false);
    setFlag(w, id, EF.GROUNDED, grounded(w, id, HW, HH));
    return;
  }

  const boat = boatUnder(w, id, sx, sy, wet, human);
  if (boat >= 0 && !boxSolid(w, px, Fx.floor(deckOf(w, boat)), HW, HH)) {
    e.vx[id] = sail(w, id, boat, sx, human, WALK);
    e.vy[id] = 0;
    e.y[id] = deckOf(w, boat);
    moveX(w, id, HW, HH, 3);
    const jumps = !wet && ((sy < 0 && prevDy > -STICK_DEAD) || ((inp.buttons & BTN.JUMP) !== 0 && (prevBtn & BTN.JUMP) === 0));
    if (jumps) e.vy[id] = JUMP;
    setFlag(w, id, EF.IN_WATER | EF.IN_LIFT | EF.CLIMBING | EF.HANGING, false);
    setFlag(w, id, EF.GROUNDED, !jumps);
    return;
  }

  const stands = grounded(w, id, HW, HH);
  const balloon = human && !wet ? balloonUnder(w, id, sx, sy, stands) : -1;
  if (balloon >= 0) {
    const jumps = (inp.buttons & BTN.JUMP) !== 0 && (prevBtn & BTN.JUMP) === 0;
    fly(w, id, sx, sy, stands);
    if (jumps) e.vy[id] = JUMP;
    moveX(w, id, HW, HH, 0);
    moveY(w, id, HW, HH);
    setFlag(w, id, EF.IN_LIFT | EF.CLIMBING | EF.HANGING, false);
    // On its feet in the basket, not falling.
    setFlag(w, id, EF.GROUNDED, !jumps);
    return;
  }

  const lift = elevatorAt(w, px, py);
  let onGround = grounded(w, id, HW, HH);
  let climbing = false;
  let walking = false;
  let hanging = false;

  if (lift >= 0 && !wet) {
    setFlag(w, id, EF.IN_LIFT, true);
    const top = Fx.floor(e.y[lift]);
    e.vx[id] = sx * (WALK >> 1);
    // Wound by hand it is no faster than a ladder; under power it flies.
    e.vy[id] = sy * ELEVATOR_SPEED * (powered(w, lift) ? 6 : 3);
    if (py <= top && e.vy[id] < 0) e.vy[id] = 0;
    if (py >= top + ELEVATOR_LEN && e.vy[id] > 0) e.vy[id] = 0;
  } else if (wet) {
    setFlag(w, id, EF.IN_LIFT, false);
    e.vx[id] = sx * (human ? eased(w, id, PRACTICE.SWIM, SWIM_X) : SWIM_X);
    e.vy[id] += WATER_GRAV;
    if (sy < 0) e.vy[id] = SWIM_UP;
    else if (sy > 0) e.vy[id] += WATER_GRAV * 2;
    if (e.vy[id] > MAX_SINK) e.vy[id] = MAX_SINK;
  } else if (onLadder(w, px, py) && (sy !== 0 || (e.flags[id] & EF.CLIMBING) !== 0) && !(sy > 0 && onGround)) {
    // On a ladder: up, down, or hang on. Letting go is stepping off sideways.
    setFlag(w, id, EF.IN_LIFT, false);
    climbing = true;
    onGround = false;
    e.vx[id] = sx * LADDER_SPEED;
    e.vy[id] = sy * (human ? eased(w, id, PRACTICE.CLIMB, RUNG_SPEED) : LADDER_SPEED);
  } else if (human && knows(w, id, SKILL.HANG) && !onGround && !follows && hangs(w, id, px, py, sy, (inp.buttons & BTN.JUMP) !== 0 && (prevBtn & BTN.JUMP) === 0)) {
    setFlag(w, id, EF.IN_LIFT, false);
    hanging = true;
    hangAlong(w, id, sx);
  } else {
    setFlag(w, id, EF.IN_LIFT, false);
    // Holding up is enough to climb: with no sideways push the worker reaches
    // for the nearest wall itself. In a shaft it just dug that is always one
    // of the two sides, and on a phone "up" is all a thumb should have to say.
    let cling = sx;
    if (sx === 0 && sy < 0) cling = wallNear(w, px, py, e.facing[id]);
    const wall = cling !== 0 && columnSolid(w, px + cling * (HW + 1), py - HH + 1, py + HH - 1);

    if (sx !== 0) e.vx[id] = human ? pace(e.vx[id], sx, onGround, dragged(w, id) >= 0 ? WALK : knows(w, id, SKILL.RUN) ? SPRINT : RUN) : sx * (onGround ? WALK : AIR);
    else if (cling !== 0) e.vx[id] = cling * AIR;
    else if (onGround) e.vx[id] = human ? pace(e.vx[id], 0, true, RUN) : 0;

    // Shoving a lorry: no button, you just lean on it.
    if (sx !== 0 && onGround) {
      let lorry = lorryAt(w, px, py, HW, HH);
      if (lorry < 0 && human) lorry = catapultAt(w, id);
      // Whoever only passes by does not shove it further from home.
      if (lorry >= 0 && !human && homeward(w, lorry) === -sx) lorry = -1;
      if (lorry >= 0 && (Fx.floor(e.x[lorry]) - px) * sx > 0) {
        push(w, lorry, sx);
        // By hand it is kept moving just ahead, or one would soon walk through it.
        const lead = Fx.mul(WALK, Fx.ratio(90, 100));
        if (human && Fx.abs(e.vx[lorry]) < lead) e.vx[lorry] = sx * lead;
        e.vx[id] = sx * Fx.mul(WALK, Fx.ratio(62, 100));
      }
    }

    const grip = !wall || sy >= 0 ? -1 : !human || knows(w, id, SKILL.CLIMB) ? 1 : scramble(w, px, py, cling);
    if (grip >= 0) {
      climbing = true;
      onGround = false;
      e.vy[id] = grip * (human ? eased(w, id, PRACTICE.CLIMB, CLIMB) : CLIMB);
      if (grip === 0 && (w.tick & 63) === 0) pushEvent(w, EV.DENY, px, py, 9, p);
    } else if (onGround && e.vy[id] >= 0) {
      // Standing is standing: pulling a body into the floor every tick only
      // makes it sink a fraction and snap back, which reads as trembling.
      e.vy[id] = 0;
      walking = true;
    } else {
      e.vy[id] += GRAV;
      if (e.vy[id] > MAX_FALL) e.vy[id] = MAX_FALL;
    }

    const jumpEdge =
      (sy < 0 && !follows && !(human && aimsShot(w, id, inp)) && prevDy > -STICK_DEAD) ||
      ((inp.buttons & BTN.JUMP) !== 0 && (prevBtn & BTN.JUMP) === 0);
    if (grounded(w, id, HW, HH) && jumpEdge) {
      // Up at the door of the base goes in, standing still. On the run it is a jump.
      if (human && sx === 0 && sy < 0 && (inp.buttons & BTN.JUMP) === 0 && atDoor(w, id)) {
        setFlag(w, id, EF.INSIDE, true);
        e.vx[id] = 0;
        e.vy[id] = 0;
        pushEvent(w, EV.ENTER, px, py, 1, p);
        return;
      }
      // No great leaps with a tree in tow.
      e.vy[id] = human && dragged(w, id) >= 0 ? HOP : JUMP;
      onGround = false;
      walking = false;
    }
  }
  setFlag(w, id, EF.CLIMBING, climbing);
  setFlag(w, id, EF.HANGING, hanging);

  moveX(w, id, HW, HH, onGround ? 2 : 0);
  if (walking) stepDown(w, id, HW, HH, 3);
  const impact = e.vy[id];
  const rolls = Fx.abs(e.vx[id]) * 2 >= WALK;
  const hitY = moveY(w, id, HW, HH);
  onGround = grounded(w, id, HW, HH);
  setFlag(w, id, EF.GROUNDED, onGround);

  // Landing hard hurts, which is what makes a deep shaft worth an elevator.
  if (hitY === 1 && impact > FALL_HURT_SPEED && !wet) {
    // Going sideways it is rolled off, which takes half the blow.
    hurt(w, id, Fx.idiv((impact - FALL_HURT_SPEED) * 5, rolls ? 131072 : 65536), 255);
  }
}

/** One full clonk tick: movement, then the contextual action. */
export function stepClonk(w: World, id: number, inp: InputFrame): void {
  const e = w.ents;
  const human = byHand(w, id);
  const chops = fells(w, id, inp);
  const log = chops ? -1 : sawing(w, id, inp);
  // Dig first, then move into what was dug.
  const bore = boring(w, id, inp);
  if (bore !== null) digBore(w, id, bore);
  moveClonk(w, id, inp);
  if (e.kind[id] === EK.CLONK) stepAlight(w, id);
  if (e.kind[id] !== EK.CLONK) return;
  if (e.vx[id] !== 0 || e.vy[id] !== 0) {
    if ((e.flags[id] & EF.CLIMBING) !== 0) practise(w, id, PRACTICE.CLIMB, 1);
    else if ((e.flags[id] & EF.IN_WATER) !== 0) practise(w, id, PRACTICE.SWIM, 1);
  }
  if ((e.flags[id] & EF.INSIDE) !== 0) {
    // Whatever is brought along is put down, and a coin buys a good rest.
    if (e.carry[id] >= 0) deposit(w, id);
    if (e.hp[id] < CLONK_HP && w.tick % 20 === 0) {
      if (w.coins[e.team[id]] > 0) {
        w.coins[e.team[id]]--;
        e.hp[id] = Math.min(CLONK_HP, e.hp[id] + HEAL_PER_COIN);
        pushEvent(w, EV.HEAL, Fx.floor(e.x[id]), Fx.floor(e.y[id]), HEAL_PER_COIN, e.player[id]);
      } else if (w.tick % 60 === 0) e.hp[id]++;
    }
    setFlag(w, id, EF.DIGGING, false);
    e.pbtn[id] = inp.buttons;
    e.pdy[id] = inp.dy;
    carryFollow(w, id);
    return;
  }

  const sx = stickDir(inp.dx);
  const sy = stickDir(inp.dy);
  const owner = e.player[id];
  const prevBtn = owner >= 0 && w.playerEnt[owner] === id ? w.prevBtn[owner] : e.pbtn[id];

  const actionHeld = (inp.buttons & BTN.ACTION) !== 0;
  const actionEdge = actionHeld && (prevBtn & BTN.ACTION) === 0;
  const throwEdge = (inp.buttons & BTN.THROW) !== 0 && (prevBtn & BTN.THROW) === 0;
  if (throwEdge) throwCarried(w, id, sx, sy, inp.sel);
  if ((inp.buttons & BTN.TAKE) !== 0 && !takeSupply(w, id) && !hasGear(w, id, GEAR.STICK)) equip(w, id, GEAR.STICK);
  if ((inp.buttons & BTN.LADDER) !== 0) {
    const edge = (prevBtn & BTN.LADDER) === 0;
    if ((human && edge) || (w.tick & 3) === 0) layLadder(w, id, human, edge);
  }

  if (e.timer[id] > 0) e.timer[id]--;

  // Another tool in hand calls a bridge off.
  if (inp.sel === TOOL.LOAM) stepLoam(w, id, inp);
  else if (e.aux[id] < 0) e.aux[id] = 0;

  if (inp.sel === TOOL.SHOVEL) {
    // In the base with a building waiting, the same button hands out what it needs.
    if (actionHeld && human && beatFire(w, id)) {
      e.aux[id] = 0;
      setFlag(w, id, EF.DIGGING, true);
    } else if (actionEdge && takeSupply(w, id)) {
      e.aux[id] = 0;
    } else if (chops) {
      setFlag(w, id, EF.DIGGING, true);
      if (!chopTree(w, id, Fx.floor(e.x[id]), Fx.floor(e.y[id]) + HH, e.facing[id], 0)) dig(w, id, e.facing[id], 0, standing(inp), true);
    } else if (log >= 0) {
      e.aux[id] = 0;
      const able = hasGear(w, id, GEAR.SAW);
      setFlag(w, id, EF.DIGGING, able);
      if (able) sawTrunk(w, id, log);
      else if (human && (prevBtn & BTN.CHOP) === 0) pushEvent(w, EV.DENY, Fx.floor(e.x[id]), Fx.floor(e.y[id]), 11, owner);
    } else if (bore !== null) {
      e.aux[id] = 0;
      setFlag(w, id, EF.DIGGING, true);
      swing(w, id, sx, sy, inp);
    } else if (actionHeld) {
      // Contextual, in order: hit whoever is in reach, chop the tree in
      // front, dig, and failing all three, throw what is being carried.
      const facing = sx !== 0 ? sx : e.facing[id];
      const feet = Fx.floor(e.y[id]) + HH;
      if (human && swims(w, id)) {
        // The shovel still catches fish, but nobody digs afloat.
        e.aux[id] = 0;
        setFlag(w, id, EF.DIGGING, false);
        if (!swing(w, id, sx, sy, inp) && actionEdge) pushEvent(w, EV.DENY, Fx.floor(e.x[id]), Fx.floor(e.y[id]), 14, owner);
      } else if (
        !swing(w, id, sx, sy, inp) &&
        // A tree takes a double tap from somebody steered by hand (BTN.CHOP):
        // to them, a plain stroke never touches it.
        (swims(w, id) || human || !chopTree(w, id, Fx.floor(e.x[id]), feet, facing, inp.ay)) &&
        // Nobody digs afloat, except a worker on its own that is about to drown.
        (human || (swims(w, id) && e.breath[id] * 2 > MAX_BREATH) || !dig(w, id, sx, sy, inp, false)) &&
        actionEdge &&
        // Only a person means it as a throw. A worker on its own that swings
        // at nothing must not fling away the gold it is bringing home.
        human &&
        // The first tap at a tree is not a throw either.
        timberAt(w, id, facing) < 0 &&
        // Whoever aims has a throw button; a stroke at thin air is only that.
        inp.ax === 0 && inp.ay === 0
      ) {
        throwCarried(w, id, sx, sy, inp.sel);
      }
    } else {
      e.aux[id] = 0;
      setFlag(w, id, EF.DIGGING, false);
    }
  } else {
    if (inp.sel !== TOOL.LOAM) e.aux[id] = 0;
    setFlag(w, id, EF.DIGGING, false);
    if (actionEdge) {
      if (inp.sel === TOOL.FOUNDRY) placeSite(w, id, EK.FOUNDRY);
      else if (inp.sel === TOOL.TURBINE) placeSite(w, id, EK.TURBINE);
      else if (inp.sel === TOOL.ELEVATOR) placeSite(w, id, EK.ELEVATOR);
      else if (inp.sel === TOOL.DYNAMITE) setCharge(w, id, GEAR.STICK, FUSE_TICKS, sx, sy);
      else if (inp.sel === TOOL.KEG) setCharge(w, id, GEAR.KEG, FUSE_TICKS, sx, sy);
      else if (inp.sel === TOOL.FLINT) setCharge(w, id, GEAR.FLINT, 0, sx, sy);
      else if (inp.sel === TOOL.PROP) setProp(w, id);
      else if (inp.sel === TOOL.RAIL) layRails(w, id);
      else if (inp.sel === TOOL.LORRY) placeLorry(w, id);
    }
  }

  // Rest at the base mends, slowly.
  if (e.hp[id] < CLONK_HP && w.tick % 30 === 0 && atHome(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id]))) e.hp[id]++;

  pickup(w, id);
  supply(w, id);
  // The crew brings things home by itself; whoever is steered puts them down.
  if (!human) {
    deposit(w, id);
    if (dragged(w, id) >= 0) {
      const mill = millOf(w, e.team[id], Fx.floor(e.x[id]));
      if (mill < 0 || atMill(w, mill, id)) letGo(w, id);
    }
  }
  carryFollow(w, id);
  if (e.kind[id] === EK.CLONK) {
    e.pbtn[id] = inp.buttons;
    e.pdy[id] = inp.dy;
  }
}

/**
 * A diggable cell right against the body on the side of a stroke, or -1. The
 * shovel aims from the middle, and one crumb at knee height would otherwise
 * hold a worker fast with nothing it could do about it.
 */
export function crumb(w: World, cx: number, cy: number, dx: number, dy: number): number {
  for (let r = 1; r <= 2; r++) {
    if (dx !== 0) {
      for (let y = cy - HH; y <= cy + HH; y++) {
        const m = at(w, cx + dx * (HW + r), y);
        if (m !== MAT.WOOD && DIGGABLE[m] === 1) return y * GRID_W + cx + dx * (HW + r);
      }
    }
    if (dy !== 0) {
      for (let x = cx - HW; x <= cx + HW; x++) {
        const m = at(w, x, cy + dy * (HH + r));
        if (m !== MAT.WOOD && DIGGABLE[m] === 1) return (cy + dy * (HH + r)) * GRID_W + x;
      }
    }
  }
  return -1;
}

/**
 * One stroke of a worker on its own. Returns true when there was something to
 * dig. Somebody steered by hand digs with bore.ts and only fells timber here,
 * once told to.
 */
function dig(w: World, id: number, sx: number, sy: number, inp: InputFrame, timber: boolean): boolean {
  const e = w.ents;
  const ax = stickDir(inp.ax);
  const ay = stickDir(inp.ay);
  // Aim first, stick second, facing last.
  let dx = ax !== 0 || ay !== 0 ? ax : sx;
  let dy = ax !== 0 || ay !== 0 ? ay : sy;
  if (dx === 0 && dy === 0) {
    dx = e.facing[id];
    dy = 0;
  }

  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  const ox = cx + dx * HW;
  const oy = cy + dy * HH;

  let tx = -1;
  let ty = -1;
  let tm: number = MAT.SKY;
  // A tree is felled on purpose: facing it, standing on the ground, with a
  // level swing. It never gets in the way of digging anywhere else.
  const trunk = dy === 0 ? timberAt(w, id, dx) : -1;
  if (trunk >= 0) {
    tx = trunk % GRID_W;
    ty = Fx.idiv(trunk, GRID_W);
    tm = MAT.WOOD;
  }
  for (let r = 1; r <= DIG_PROBE && tx < 0 && !timber; r++) {
    const qx = ox + dx * r;
    const qy = oy + dy * r;
    const m = at(w, qx, qy);
    if (m !== MAT.WOOD && DIGGABLE[m] === 1) {
      tx = qx;
      ty = qy;
      tm = m;
      break;
    }
  }
  if (tx < 0 && !timber) {
    const c = crumb(w, cx, cy, dx, dy);
    if (c >= 0) {
      tx = c % GRID_W;
      ty = Fx.idiv(c, GRID_W);
      tm = w.mat[c];
    }
  }
  if (tx < 0) {
    e.aux[id] = 0;
    setFlag(w, id, EF.DIGGING, false);
    return false;
  }

  setFlag(w, id, EF.DIGGING, true);
  e.aux[id] += (tm === MAT.WOOD ? CHOP_RATE : DIG_RATE) + (knows(w, id, SKILL.DIG) ? 1 : 0);
  if (e.aux[id] < DIG_COST[tm] * DIG_MULT) return true;
  e.aux[id] = 0;
  carve(w, id, tx, ty, tm);
  return true;
}

/**
 * A shovel in the face.
 *
 * Melee needs no weapon of its own: every clonk is already holding a tool with
 * a steel blade, and swinging it at whoever is in front is the oldest move in
 * Clonk. It takes priority over digging, so a fight does not turn into both
 * players quietly excavating past each other.
 */
function swing(w: World, id: number, sx: number, sy: number, inp: InputFrame): boolean {
  const e = w.ents;
  if (e.timer[id] > 0) return false;
  const ax = stickDir(inp.ax);
  const ay = stickDir(inp.ay);
  let dx = ax !== 0 || ay !== 0 ? ax : sx;
  let dy = ax !== 0 || ay !== 0 ? ay : sy;
  if (dx === 0 && dy === 0) {
    dx = e.facing[id];
    dy = 0;
  }
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  const team = e.team[id];

  for (let i = 0; i < w.entCount; i++) {
    if (i === id || e.kind[i] !== EK.CLONK || e.team[i] === team) continue;
    const ox = Fx.floor(e.x[i]) - cx;
    const oy = Fx.floor(e.y[i]) - cy;
    if (Fx.ilen(ox, oy) > SHOVEL_REACH) continue;
    // Only what the swing is actually aimed at.
    if (dx !== 0 && ox * dx < -2) continue;
    if (dx === 0 && dy !== 0 && oy * dy < -2) continue;

    e.timer[id] = SHOVEL_COOLDOWN;
    setFlag(w, id, EF.DIGGING, true);
    e.vx[i] += dx * Fx.of(2);
    e.vy[i] -= Fx.of(1);
    pushEvent(w, EV.HIT, Fx.floor(e.x[i]), Fx.floor(e.y[i]), SHOVEL_DAMAGE, team);
    gain(w, id, XP.BLOW);
    hurt(w, i, SHOVEL_DAMAGE, team);
    return true;
  }
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.ANIMAL) continue;
    const ox = Fx.floor(e.x[i]) - cx;
    const oy = Fx.floor(e.y[i]) - cy;
    if (Fx.ilen(ox, oy) > SHOVEL_REACH || (dx !== 0 && ox * dx < -2) || (dx === 0 && dy !== 0 && oy * dy < -2)) continue;
    if (!strike(w, id, i)) continue;
    e.timer[id] = SHOVEL_COOLDOWN;
    setFlag(w, id, EF.DIGGING, true);
    return true;
  }
  return false;
}

function carve(w: World, id: number, tx: number, ty: number, material: number): void {
  let cells = 0;
  for (let dy = -DIG_RADIUS; dy <= DIG_RADIUS; dy++) {
    for (let dx = -DIG_RADIUS; dx <= DIG_RADIUS; dx++) {
      if (dx * dx + dy * dy > DIG_RADIUS_SQ) continue;
      const x = tx + dx;
      const y = ty + dy;
      const m = at(w, x, y);
      // The axe takes only wood, the shovel only ground.
      if (DIGGABLE[m] !== 1 || (m === MAT.WOOD) !== (material === MAT.WOOD)) continue;
      setCell(w, x, y, MAT.SKY);
      cells++;
      const yk = YIELD[m];
      if (yk !== 255) w.digRemainder[yk]++;
    }
  }
  dug(w, id, cells);
  // Only the axe brings a tree down. Dug under, it stands on its roots.
  if (material === MAT.WOOD) fellAround(w, tx, ty, w.ents.facing[id]);
  spoil(w, tx, ty);
  pushEvent(w, EV.DIG, tx, ty, material, w.ents.team[id]);
}

/** Turns what has been dug so far into chunks, as far as it goes. */
function spoil(w: World, x: number, y: number): void {
  for (let k = 0; k < CHUNK_KIND_COUNT; k++) {
    const per = CELLS_PER_ITEM[k];
    // Chips off a trunk are kept count of until it comes down (layTrunk).
    if (per <= 0 || k === CHUNK_KIND.WOOD) continue;
    while (w.digRemainder[k] >= per) {
      w.digRemainder[k] -= per;
      spawnChunk(w, x, y, k);
    }
  }
}

/** Clears the way for a worker digging by hand, with what comes of it. */
function digBore(w: World, id: number, b: Bore): void {
  const e = w.ents;
  let cells = 0;
  const m = clearBore(w, id, b, (took) => {
    cells++;
    const yk = YIELD[took];
    if (yk !== 255) w.digRemainder[yk]++;
  });
  if (m < 0) return;
  dug(w, id, cells);
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  spoil(w, cx, cy);
  // Dust and the scrape of the blade at its edge, a few times a second.
  if (w.tick % 7 !== 0) return;
  const lean = (v: number): number => (v > 0 ? 6 : v < 0 ? -6 : 0);
  pushEvent(w, EV.DIG, cx + lean(b.vx), cy + lean(b.vy), m, e.team[id]);
}

/** Up to this many cells left standing round a cut are splinters, not a tree. */
const SPLINTERS = 16;
const fellStack: number[] = [];
const fellSeen = new Set<number>();

/**
 * A cut trunk comes down. Every piece of wood left round the cut is traced, and
 * a piece that no longer stands on anything topples away from the axe and stays
 * lying there as a trunk (trunk.ts). Its crown is gone with the fall.
 */
function fellAround(w: World, tx: number, ty: number, dir: number): void {
  const R = DIG_RADIUS + 2;
  fellSeen.clear();
  for (let y = ty - R; y <= ty + R; y++) {
    for (let x = tx - R; x <= tx + R; x++) {
      if (at(w, x, y) !== MAT.WOOD || fellSeen.has(y * GRID_W + x)) continue;
      const piece: number[] = [];
      let held = false;
      let topX = x;
      let topY = y;
      let footX = x;
      let footY = y;
      fellStack.length = 0;
      fellStack.push(y * GRID_W + x);
      fellSeen.add(y * GRID_W + x);
      while (fellStack.length > 0) {
        const c = fellStack.pop()!;
        piece.push(c);
        const cx = c % GRID_W;
        const cy = c >> 10;
        if (cy < topY) {
          topY = cy;
          topX = cx;
        }
        if (cy > footY) {
          footY = cy;
          footX = cx;
        }
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const m = at(w, cx + dx, cy + dy);
            if (m === MAT.WOOD) {
              const n = (cy + dy) * GRID_W + cx + dx;
              if (fellSeen.has(n)) continue;
              fellSeen.add(n);
              fellStack.push(n);
            } else if (dy === 1 && SOLID[m] === 1) held = true;
          }
        }
      }
      if (held) {
        // Splinters of the stump go with the cut, or the axe would find work in them for ever.
        if (piece.length > SPLINTERS) continue;
        for (const c of piece) setCell(w, c % GRID_W, c >> 10, MAT.SKY);
        w.digRemainder[CHUNK_KIND.WOOD] += piece.length;
        continue;
      }
      for (const c of piece) setCell(w, c % GRID_W, c >> 10, MAT.SKY);
      w.digRemainder[CHUNK_KIND.WOOD] += piece.length;
      for (let yy = topY - 14; yy <= topY + 14; yy++) {
        for (let xx = topX - 14; xx <= topX + 14; xx++) {
          if (at(w, xx, yy) === MAT.LEAVES) setCell(w, xx, yy, MAT.SKY);
        }
      }
      layTrunk(w, footX, footY, dir);
      pushEvent(w, EV.FELL, topX, topY, 0, 255);
    }
  }
}

export function spawnChunk(w: World, x: number, y: number, kind: number): number {
  const id = spawn(w, EK.ITEM);
  if (id < 0) return -1;
  const e = w.ents;
  e.item[id] = kind;
  e.x[id] = Fx.of(x);
  e.y[id] = Fx.of(y);
  e.vx[id] = (w.rng.int(2049) - 1024) * 2;
  e.vy[id] = -Fx.ratio(8, 10);
  return id;
}

function pickup(w: World, id: number, stone = false): void {
  const e = w.ents;
  if (dragged(w, id) >= 0 || loadOf(w, id) >= roomFor(w, id)) return;
  // Somebody sent for a trunk takes it when there. By hand it takes a key.
  const after = e.ordT[id];
  if (!byHand(w, id) && after >= 0 && e.kind[after] === EK.TRUNK && !hasGear(w, id, GEAR.SAW) && trunkAt(w, id) === after && grab(w, id, after)) return;
  const cx = Fx.floor(e.x[id]);
  const cy = Fx.floor(e.y[id]);
  let best = -1;
  let near = 99;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] !== EK.ITEM) continue;
    // Nor a chunk still in flight: the thrower would catch its own throw
    // before it left arm's reach, and the target would catch it instead of
    // being hit by it.
    if ((e.flags[i] & (EF.CARRIED | EF.THROWN)) !== 0) continue;
    // Stones and loam are everywhere. They are taken on purpose, or nobody
    // would ever have a hand free for gold.
    if ((e.item[i] === CHUNK_KIND.STONE || (e.item[i] === CHUNK_KIND.LOAM && byHand(w, id))) && !stone && (byHand(w, id) || after !== i)) continue;
    const dx = Fx.floor(e.x[i]) - cx;
    const dy = Fx.floor(e.y[i]) - cy;
    if (dx > 9 || dx < -9 || dy > 11 || dy < -11 || Fx.abs(dx) + Fx.abs(dy) >= near) continue;
    near = Fx.abs(dx) + Fx.abs(dy);
    best = i;
  }
  if (best < 0) return;
  shoulder(w, id, best);
  pushEvent(w, EV.PICKUP, cx, cy, e.item[best], e.team[id]);
}

function deposit(w: World, id: number): boolean {
  const e = w.ents;
  // Not what is on its way out to a building site.
  let item = e.carry[id];
  if (dragged(w, id) >= 0) return false;
  while (item >= 0 && e.aux[item] === 1) item = e.carry[item];
  if (item < 0) return false;
  const team = e.team[id];
  // Carried into the hut, as in Clonk: walking past it is not enough.
  const flag = homeAt(w, team, Fx.floor(e.x[id]), Fx.floor(e.y[id]));
  if (flag < 0) return false;

  const kind = e.item[item];
  if (kind === CHUNK_KIND.GOLD) bankGold(w, team);
  addStock(w, team, kind, 1);
  noteGoods(w, team, kind, 1);
  pushEvent(w, EV.DEPOSIT, Fx.floor(e.x[flag]), Fx.floor(e.y[flag]), kind, team);
  unload(w, id, item);
  despawn(w, item);
  gain(w, id, kind === CHUNK_KIND.GOLD ? XP.GOLD : XP.CHUNK);
  return true;
}

/** Lets go of the load: into the store at home, through the air anywhere else. */
function throwCarried(w: World, id: number, sx: number, sy: number, sel: number): void {
  const e = w.ents;
  const item = e.carry[id];
  if (item < 0) {
    if (!byHand(w, id) || grab(w, id, trunkAt(w, id))) return;
    pickup(w, id, true);
    // With the flint picked and nothing to take hold of, the throw key throws
    // one. Not at home, where the same key puts goods down.
    if (e.carry[id] < 0 && sel === TOOL.FLINT && hasGear(w, id, GEAR.FLINT) && !atHome(w, e.team[id], Fx.floor(e.x[id]), Fx.floor(e.y[id]))) setCharge(w, id, GEAR.FLINT, 0, sx, sy);
    return;
  }
  if (letGo(w, id)) return;
  if (byHand(w, id) && deposit(w, id)) {
    while (deposit(w, id));
    return;
  }
  const engine = byHand(w, id) ? catapultAt(w, id) : -1;
  if (engine >= 0 && !wound(w, engine)) return;
  unload(w, id, item);
  setFlag(w, item, EF.THROWN, true);
  e.aux2[item] = id + 1;
  const dir = sx !== 0 ? sx : e.facing[id];
  e.vx[item] = dir * Fx.of(3);
  e.vy[item] = sy > 0 ? Fx.of(1) : -Fx.of(2);
  if (engine >= 0) fling(w, engine, item, dir, sy);
  pushEvent(w, EV.DROP, Fx.floor(e.x[item]), Fx.floor(e.y[item]), e.item[item], e.team[id]);
}

/** Full health and lungs. Used at round start and on respawn. */
export function resetClonk(w: World, id: number): void {
  w.ents.hp[id] = CLONK_HP;
  w.ents.breath[id] = MAX_BREATH;
  newcomer(w, id);
  for (let k = 0; k < PACK; k++) w.pack[id * PACK + k] = GEAR.NONE;
  giveGear(w, id, GEAR.AXE);
  giveGear(w, id, GEAR.HAMMER);
}

function carryFollow(w: World, id: number): void {
  const e = w.ents;
  for (let item = e.carry[id]; item >= 0; item = e.carry[item]) {
    e.x[item] = e.x[id] + e.facing[id] * Fx.of(2);
    e.y[item] = e.y[id] - Fx.of(HH + 3);
    e.vx[item] = 0;
    e.vy[item] = 0;
  }
}

/**
 * A chunk moving fast enough hurts whoever it lands on.
 *
 * Throwing a rock at someone is not a designed weapon so much as a consequence
 * of having rocks and arms, which is exactly why it belongs: half of Clonk's
 * fights are improvised out of whatever was being carried at the time.
 */
function thrownImpact(w: World, id: number): void {
  const e = w.ents;
  // Only a throw makes a projectile. Any chunk moving fast used to count, and
  // the fastest chunks in the game are the ones a clonk has just dug, falling
  // straight back down its own shaft - so digging through a seam killed the
  // digger with its own spoil.
  if ((e.flags[id] & EF.THROWN) === 0) return;
  const speed = Fx.abs(e.vx[id]) + Fx.abs(e.vy[id]);
  // Slow is not enough: at the top of its arc everything is slow for a moment.
  if (speed < Fx.of(2) && (speed < Fx.ratio(1, 4) || grounded(w, id, 2, 2) || LIQUID[at(w, Fx.floor(e.x[id]), Fx.floor(e.y[id]))] === 1)) {
    setFlag(w, id, EF.THROWN, false);
    return;
  }
  const thrower = e.aux2[id] - 1;
  const x = Fx.floor(e.x[id]);
  const y = Fx.floor(e.y[id]);
  // A throw passes through the thrower's own crew: with several workers
  // standing together at the base, anything else makes every throw hit a
  // teammate first.
  const throwerTeam = thrower >= 0 && e.kind[thrower] === EK.CLONK ? e.team[thrower] : -1;
  // The thrower itself gets no such grace once it comes back down.
  if (throwerTeam >= 0 && comesBack(w, id, thrower, speed)) return;
  for (let i = 0; i < w.entCount; i++) {
    if (e.kind[i] === EK.ANIMAL && Fx.ilen(Fx.floor(e.x[i]) - x, Fx.floor(e.y[i]) - y) <= 8 && pelt(w, id, throwerTeam >= 0 ? thrower : -1, i)) {
      e.vx[id] = Fx.mul(e.vx[id], -Fx.ratio(30, 100));
      e.vy[id] = -Fx.of(1);
      setFlag(w, id, EF.THROWN, false);
      return;
    }
    if (e.kind[i] !== EK.CLONK || i === thrower || e.team[i] === throwerTeam) continue;
    const dx = Fx.floor(e.x[i]) - x;
    const dy = Fx.floor(e.y[i]) - y;
    if (Fx.ilen(dx, dy) > 6) continue;
    let dmg = Fx.idiv(THROWN_DAMAGE * speed, Fx.of(5));
    if (dmg > THROWN_DAMAGE) dmg = THROWN_DAMAGE;
    e.vx[id] = Fx.mul(e.vx[id], -Fx.ratio(30, 100));
    e.vy[id] = -Fx.of(1);
    pushEvent(w, EV.HIT, Fx.floor(e.x[i]), Fx.floor(e.y[i]), dmg, 255);
    hurt(w, i, dmg, 255);
    setFlag(w, id, EF.THROWN, false);
    return;
  }
}

/** Ticks a throw needs to be well out of the hand. */
const OUT_OF_HAND = 12;

/**
 * What goes up comes down: whoever stands under their own throw catches it with
 * a free hand, and gets it on the head with none. Returns whether it did either.
 */
function comesBack(w: World, id: number, thrower: number, speed: number): boolean {
  const e = w.ents;
  if (e.timer[id] < OUT_OF_HAND || e.vy[id] <= 0 || speed < Fx.of(2) || (e.flags[thrower] & EF.INSIDE) !== 0) return false;
  const x = Fx.floor(e.x[thrower]);
  const y = Fx.floor(e.y[thrower]);
  if (Fx.ilen(x - Fx.floor(e.x[id]), y - Fx.floor(e.y[id])) > 7) return false;
  setFlag(w, id, EF.THROWN, false);
  if (dragged(w, thrower) < 0 && loadOf(w, thrower) < roomFor(w, thrower)) {
    shoulder(w, thrower, id);
    pushEvent(w, EV.PICKUP, x, y, e.item[id], e.team[thrower]);
    return true;
  }
  const dmg = Math.min(THROWN_DAMAGE, Fx.idiv(THROWN_DAMAGE * speed, Fx.of(5)));
  e.vx[id] = -e.facing[thrower] * Fx.ratio(6, 10);
  e.vy[id] = -Fx.of(1);
  pushEvent(w, EV.HIT, x, y, dmg, 255);
  hurt(w, thrower, dmg, 255);
  return true;
}

/** Loose chunk items lying in the world. */
export function stepItem(w: World, id: number): void {
  const e = w.ents;
  if ((e.flags[id] & EF.CARRIED) !== 0) {
    e.timer[id] = 0;
    return;
  }
  thrownImpact(w, id);
  if ((e.flags[id] & EF.CARRIED) !== 0) return;
  // Abandoned chunks rot away, otherwise a long dig-heavy round exhausts the
  // entity pool and digging silently stops yielding.
  e.timer[id]++;
  if (e.timer[id] > ITEM_LIFETIME) {
    despawn(w, id);
    return;
  }
  stepLooseBody(w, id, 2, 2);
}

/**
 * What the ground does to a body standing in it. Lava kills in a couple of
 * seconds, fire scorches, acid eats. Sampled at the feet, the middle and the
 * head, worst first, so wading into a pool hurts before diving into it does.
 */
function hazards(w: World, id: number, px: number, py: number): void {
  let worst = 0;
  for (let k = 0; k < 3; k++) {
    const m = at(w, px, py + (k === 0 ? HH - 1 : k === 1 ? 0 : 1 - HH));
    if (m === MAT.LAVA) worst = 3;
    else if (m === MAT.FIRE && worst < 2) worst = 2;
    else if (m === MAT.ACID && worst < 1) worst = 1;
  }
  if (worst === 3) {
    if ((w.tick & 3) === 0) hurt(w, id, 14, 255);
  } else if (worst === 2) {
    if ((w.tick & 7) === 0) hurt(w, id, 6, 255);
  } else if (worst === 1) {
    if ((w.tick & 7) === 0) hurt(w, id, 4, 255);
  }
}
