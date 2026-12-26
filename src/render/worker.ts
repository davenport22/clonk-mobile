/**
 * The worker: a small miner drawn from a jointed rig.
 *
 * Every frame is posed by joint angles - hips, knees, shoulders, elbows, a
 * torso lean and a head tilt - and drawn as rounded, shaded limbs at WS atlas
 * pixels per world pixel, then filtered down smoothly by the GPU. That is what
 * lets a figure fourteen world pixels tall have believable proportions, a
 * helmet with a lamp, a jacket with a reflective band, gloves and boots, and
 * still read cleanly at the zoom the game plays at.
 *
 * All original work: a stout little miner of our own, about three heads tall,
 * with a lamp helmet, a ginger beard, a satchel and a jacket in the team's colour. The head is
 * large because at playing size the face is what carries the character.
 */
import type { Rect } from './atlas';

/** Atlas pixels per world pixel for the worker. */
export const WS = 6;
/** Atlas cell for one worker frame, square. */
export const WCELL = 128;

/** Worker animation: the first frame of each cycle, and how many it has. */
export const WF = { IDLE: 0, WALK: 8, JUMP: 18, FALL: 19, DIG: 20, CLIMB: 28, SWIM: 34, HANG: 40, LAND: 46, ROLL: 50, CHOP: 58, THROW: 66, PUSH: 71, FIGHT: 81, PULL: 87, DIVE: 92, SAW: 93 };
export const WN = { IDLE: 8, WALK: 10, DIG: 8, CLIMB: 6, SWIM: 6, HANG: 6, LAND: 4, ROLL: 8, CHOP: 8, THROW: 5, PUSH: 10, FIGHT: 6, PULL: 5, SAW: 6 };
export const WORKER_FRAMES = 99;

/** Half the collision box height, world px: the feet sit this far below centre. */
const HALF_H = 5.5;

// Body measurements, world px.
const THIGH = 2.3;
const SHIN = 2.2;
const FOOT_H = 0.55;
const TORSO = 3.7;
const NECK = 0.2;
const HEAD_R = 2.15;
const UPPER_ARM = 2.0;
const FOREARM = 1.9;

interface Pose {
  /** Hip height offset from standing, world px (negative is up). */
  bob: number;
  /** Torso lean, radians, positive leans forward. */
  lean: number;
  /** Thigh and shin angles from straight down, radians; positive swings forward. */
  hipF: number;
  kneeF: number;
  hipB: number;
  kneeB: number;
  /** Upper arm and forearm angles from straight down, positive swings forward. */
  shF: number;
  elF: number;
  shB: number;
  elB: number;
  /** Head tilt, radians. */
  head: number;
  tool?: 'shovel' | 'axe' | 'saw';
  /** Shovel angle below horizontal, radians, gripped at the front hand. */
  ta?: number;
  /** Body rotated towards horizontal for swimming, radians. */
  roll?: number;
  /** Height of the point the body turns about, world px above the feet. */
  pivot?: number;
  /** Arm length against the usual, for arms at full stretch. */
  reach?: number;
  /** Eyes shut. */
  blink?: boolean;
  /** How far the scarf's tail lifts, 0 hanging to 1 streaming. */
  wind?: number;
}

const D = Math.PI / 180;

const POSES: Pose[] = [];
const TAU = Math.PI * 2;

/** Blends two poses; angles are small enough that plain mixing is right. */
function mix(a: Pose, b: Pose, t: number): Pose {
  const m = (x = 0, y = 0): number => x + (y - x) * t;
  return {
    bob: m(a.bob, b.bob), lean: m(a.lean, b.lean), head: m(a.head, b.head),
    hipF: m(a.hipF, b.hipF), kneeF: m(a.kneeF, b.kneeF), hipB: m(a.hipB, b.hipB), kneeB: m(a.kneeB, b.kneeB),
    shF: m(a.shF, b.shF), elF: m(a.elF, b.elF), shB: m(a.shB, b.shB), elB: m(a.elB, b.elB),
    tool: a.tool, reach: a.reach, ta: m(a.ta, b.ta), roll: m(a.roll, b.roll), wind: m(a.wind, b.wind),
  };
}

/** Fills n frames that ease through the key poses and back to the first. */
function cycle(first: number, n: number, keys: Array<[number, Pose]>): void {
  for (let f = 0; f < n; f++) {
    const t = f / n;
    let k = 0;
    while (k + 1 < keys.length && keys[k + 1][0] <= t) k++;
    const [t0, a] = keys[k];
    const [t1, b] = k + 1 < keys.length ? keys[k + 1] : [1, keys[0][1]];
    const u = (t - t0) / (t1 - t0);
    POSES[first + f] = mix(a, b, u * u * (3 - 2 * u));
  }
}

// Standing: a slow breath, weight settling, one blink.
for (let f = 0; f < WN.IDLE; f++) {
  const b = (1 - Math.cos((f / WN.IDLE) * TAU)) / 2;
  POSES[WF.IDLE + f] = {
    bob: b * 0.22, lean: (2 + b) * D, hipF: (7 + b * 3) * D, kneeF: b * -4 * D, hipB: (-7 + b * 2) * D, kneeB: (-7 - b * 4) * D,
    shF: (10 + b * 5) * D, elF: (24 + b * 6) * D, shB: (-8 + b * 3) * D, elB: (8 + b * 5) * D, head: b * 2 * D,
    blink: f === 5, wind: 0.12 + b * 0.12,
  };
}

// Walking: legs swing opposite, the trailing knee lifts, the body rises over
// the standing leg. The renderer picks the frame from distance covered.
for (let f = 0; f < WN.WALK; f++) {
  const t = f / WN.WALK;
  const a = Math.sin(t * TAU);
  const knee = (p: number): number => -Math.max(0, Math.cos(p * TAU)) * 62 * D;
  POSES[WF.WALK + f] = {
    bob: 0.28 - Math.abs(Math.cos(t * TAU)) * 0.5, lean: 8 * D,
    hipF: a * 36 * D + 4 * D, kneeF: a * 36 * D + knee(t), hipB: -a * 36 * D + 4 * D, kneeB: -a * 36 * D + knee(t + 0.5),
    shF: -a * 38 * D, elF: -a * 38 * D + 38 * D, shB: a * 38 * D, elB: a * 38 * D + 38 * D,
    head: Math.sin(t * TAU * 2) * 2 * D, wind: 0.6 + 0.25 * Math.sin(t * TAU * 2),
  };
}

POSES[WF.JUMP] = { bob: -0.3, lean: 8 * D, hipF: 48 * D, kneeF: -10 * D, hipB: -20 * D, kneeB: -70 * D, shF: 140 * D, elF: 160 * D, shB: -40 * D, elB: -10 * D, head: -8 * D, wind: -0.3 };
POSES[WF.FALL] = { bob: 0, lean: -4 * D, hipF: 26 * D, kneeF: 4 * D, hipB: -16 * D, kneeB: -34 * D, shF: 112 * D, elF: 134 * D, shB: -104 * D, elB: -128 * D, head: 6 * D, wind: 1.5 };

// Digging: wind up, drive the blade in, lever, throw the spoil back.
const raise: Pose = { bob: 0.1, lean: -4 * D, hipF: 20 * D, kneeF: 0, hipB: -20 * D, kneeB: -12 * D, shF: 78 * D, elF: 108 * D, shB: 40 * D, elB: 120 * D, head: -2 * D, tool: 'shovel', ta: 2 * D, wind: 0.3 };
const drive: Pose = { bob: 0.7, lean: 30 * D, hipF: 44 * D, kneeF: -14 * D, hipB: -14 * D, kneeB: -34 * D, shF: 36 * D, elF: 52 * D, shB: -6 * D, elB: 62 * D, head: 12 * D, tool: 'shovel', ta: 56 * D, wind: 0.8 };
const lever: Pose = { bob: 0.5, lean: 16 * D, hipF: 36 * D, kneeF: -4 * D, hipB: -16 * D, kneeB: -20 * D, shF: 58 * D, elF: 84 * D, shB: 12 * D, elB: 96 * D, head: 8 * D, tool: 'shovel', ta: 24 * D, wind: 0.5 };
cycle(WF.DIG, WN.DIG, [[0, raise], [0.38, drive], [0.62, lever]]);

// Climbing: hands reach up in turn, the opposite knee follows.
const reachF: Pose = { bob: 0, lean: 4 * D, hipF: 58 * D, kneeF: -24 * D, hipB: 8 * D, kneeB: -36 * D, shF: 166 * D, elF: 174 * D, shB: 96 * D, elB: 146 * D, head: -10 * D, wind: 0.05 };
const reachB: Pose = { ...reachF, hipF: 8 * D, kneeF: -36 * D, hipB: 58 * D, kneeB: -24 * D, shF: 96 * D, elF: 146 * D, shB: 166 * D, elB: 174 * D, head: -14 * D };
cycle(WF.CLIMB, WN.CLIMB, [[0, reachF], [0.5, reachB]]);

// Swimming: tipped forward, arms stroking, legs kicking.
const strokeF: Pose = { bob: 0, lean: 0, hipF: 22 * D, kneeF: 0, hipB: -22 * D, kneeB: -34 * D, shF: 160 * D, elF: 170 * D, shB: 20 * D, elB: 30 * D, head: -34 * D, roll: 55 * D, wind: 0.4 };
const strokeB: Pose = { ...strokeF, hipF: -22 * D, kneeF: -34 * D, hipB: 22 * D, kneeB: 0, shF: 40 * D, elF: 60 * D, shB: 140 * D, elB: 160 * D, wind: 0.7 };
cycle(WF.SWIM, WN.SWIM, [[0, strokeF], [0.5, strokeB]]);

// Hanging: one hand holds while the other reaches on, legs swinging behind.
const gripF: Pose = { bob: 3, reach: 1.5, lean: 5 * D, hipF: 24 * D, kneeF: -14 * D, hipB: -8 * D, kneeB: -40 * D, shF: 148 * D, elF: 172 * D, shB: 214 * D, elB: 190 * D, head: -16 * D, wind: 0.2 };
const gripB: Pose = { ...gripF, lean: -5 * D, hipF: -8 * D, kneeF: -40 * D, hipB: 24 * D, kneeB: -14 * D, shF: 206 * D, elF: 188 * D, shB: 150 * D, elB: 174 * D, wind: 0.45 };
cycle(WF.HANG, WN.HANG, [[0, gripF], [0.5, gripB]]);

// Landing: down into the knees, and up again.
const squat: Pose = { bob: 2.1, lean: 30 * D, hipF: 92 * D, kneeF: -38 * D, hipB: 56 * D, kneeB: -74 * D, shF: 40 * D, elF: 70 * D, shB: -46 * D, elB: -20 * D, head: 4 * D, wind: 1.2 };
for (let f = 0; f < WN.LAND; f++) POSES[WF.LAND + f] = mix(squat, POSES[WF.IDLE], (f * f) / (WN.LAND * WN.LAND));

// Rolling off a fall: tucked up, once head over heels.
const tuck: Pose = { bob: 1.7, lean: 46 * D, hipF: 118 * D, kneeF: -30 * D, hipB: 104 * D, kneeB: -44 * D, shF: 62 * D, elF: 104 * D, shB: 48 * D, elB: 96 * D, head: 26 * D, wind: 0.6 };
for (let f = 0; f < WN.ROLL; f++) POSES[WF.ROLL + f] = { ...tuck, pivot: 5.4, roll: ((f + 0.5) / WN.ROLL) * TAU };

/** Fills n frames that ease once from the first key pose to the last. */
function once(first: number, n: number, keys: Pose[]): void {
  for (let f = 0; f < n; f++) {
    const t = (f / (n - 1)) * (keys.length - 1);
    const k = Math.min(keys.length - 2, Math.floor(t));
    POSES[first + f] = mix(keys[k], keys[k + 1], t - k);
  }
}

// Felling: the axe back over the shoulder, round into the trunk, and a tug to free it.
const heave: Pose = { bob: -0.1, lean: -16 * D, hipF: 24 * D, kneeF: 4 * D, hipB: -22 * D, kneeB: -14 * D, shF: 168 * D, elF: 214 * D, shB: 150 * D, elB: 206 * D, head: 8 * D, tool: 'axe', ta: -128 * D, wind: 0.1 };
const bite: Pose = { bob: 0.7, lean: 24 * D, hipF: 42 * D, kneeF: -8 * D, hipB: -24 * D, kneeB: -34 * D, shF: 70 * D, elF: 84 * D, shB: 52 * D, elB: 82 * D, head: 2 * D, tool: 'axe', ta: 8 * D, wind: 1 };
const free: Pose = { ...bite, bob: 0.5, lean: 14 * D, shF: 62 * D, elF: 100 * D, shB: 44 * D, elB: 98 * D, ta: -6 * D, wind: 0.5 };
cycle(WF.CHOP, WN.CHOP, [[0, heave], [0.3, bite], [0.55, free]]);

// Sawing: bent over the trunk, one hand on it, the other drawing the saw through.
const pull: Pose = { bob: 2.1, lean: 38 * D, hipF: 74 * D, kneeF: -14 * D, hipB: -4 * D, kneeB: -76 * D, shF: 6 * D, elF: 62 * D, shB: 52 * D, elB: 40 * D, head: -8 * D, tool: 'saw', ta: 24 * D, wind: 0.2 };
const push: Pose = { ...pull, lean: 46 * D, shF: 48 * D, elF: 62 * D, ta: 24 * D, wind: 0.5 };
cycle(WF.SAW, WN.SAW, [[0, pull], [0.5, push]]);

// Throwing: arm cocked behind the head, over the top, and through.
const cock: Pose = { bob: 0.3, lean: -18 * D, hipF: 34 * D, kneeF: 6 * D, hipB: -16 * D, kneeB: -30 * D, shF: 222 * D, elF: 168 * D, shB: 60 * D, elB: 88 * D, head: 10 * D, wind: 0 };
const loose: Pose = { bob: 0.4, lean: 20 * D, hipF: 40 * D, kneeF: -10 * D, hipB: -30 * D, kneeB: -46 * D, shF: 112 * D, elF: 104 * D, shB: -50 * D, elB: -20 * D, head: -4 * D, wind: 1.2 };
const through: Pose = { ...loose, bob: 0.7, lean: 30 * D, shF: 34 * D, elF: 16 * D, wind: 0.8 };
once(WF.THROW, WN.THROW, [cock, loose, through]);

// Pushing: weight forward, both arms out against it, short driving steps.
for (let f = 0; f < WN.PUSH; f++) {
  const t = f / WN.PUSH;
  const a = Math.sin(t * TAU);
  const knee = (p: number): number => -Math.max(0, Math.cos(p * TAU)) * 54 * D;
  POSES[WF.PUSH + f] = {
    bob: 1 - Math.abs(Math.cos(t * TAU)) * 0.35, lean: 34 * D,
    hipF: a * 32 * D + 2 * D, kneeF: a * 32 * D - 12 * D + knee(t), hipB: -a * 32 * D + 2 * D, kneeB: -a * 32 * D - 12 * D + knee(t + 0.5),
    shF: 82 * D, elF: 92 * D, shB: 74 * D, elB: 90 * D, head: -20 * D, wind: 0.3,
  };
}

// Fighting: guard up, a jab from each side.
const guard: Pose = { bob: 0.5, lean: 10 * D, hipF: 30 * D, kneeF: -12 * D, hipB: -20 * D, kneeB: -34 * D, shF: 46 * D, elF: 138 * D, shB: 30 * D, elB: 128 * D, head: 2 * D, wind: 0.3 };
const jabF: Pose = { ...guard, lean: 24 * D, shF: 90 * D, elF: 92 * D, shB: 4 * D, elB: 118 * D, wind: 0.9 };
const jabB: Pose = { ...guard, lean: 26 * D, shF: 20 * D, elF: 130 * D, shB: 88 * D, elB: 92 * D, wind: 0.9 };
cycle(WF.FIGHT, WN.FIGHT, [[0, guard], [0.17, jabF], [0.5, guard], [0.67, jabB]]);

// Over a ledge: hands down on the edge, a knee up on it, then upright.
const ledge: Pose = { bob: 3.2, lean: 52 * D, hipF: 112 * D, kneeF: -10 * D, hipB: -6 * D, kneeB: -30 * D, shF: 16 * D, elF: 8 * D, shB: -4 * D, elB: 6 * D, head: -26 * D, wind: 0.2 };
const kneel: Pose = { bob: 2, lean: 28 * D, hipF: 92 * D, kneeF: 4 * D, hipB: 2 * D, kneeB: -80 * D, shF: 26 * D, elF: 60 * D, shB: -14 * D, elB: 10 * D, head: -10 * D, wind: 0.4 };
once(WF.PULL, WN.PULL, [ledge, kneel, POSES[WF.IDLE]]);

// Head first into the water, hands together ahead.
POSES[WF.DIVE] = { bob: 0, reach: 1.55, lean: 4 * D, hipF: -4 * D, kneeF: -8 * D, hipB: -12 * D, kneeB: -22 * D, shF: 146 * D, elF: 172 * D, shB: 138 * D, elB: 168 * D, head: -14 * D, roll: 128 * D, pivot: 5.4, wind: 1.4 };

// --- palette ----------------------------------------------------------------

const SKIN = '#e6b994';
const SKIN_DARK = '#b98a68';
const TROUSER = '#6d7f96';
const TROUSER_DARK = '#435063';
const BOOT = '#4d4640';
const BOOT_DARK = '#2b2623';
const GLOVE = '#c89a52';
const GLOVE_DARK = '#8e6a36';
const OUTLINE = 'rgba(52,30,18,0.95)';
const STRAP = '#5d3d24';
const BEARD = '#c46a34';
const BEARD_DARK = '#8e4522';
const LAMP = '#fff4c8';

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * f)));
  const r = c((n >> 16) & 0xff);
  const g = c((n >> 8) & 0xff);
  const b = c(n & 0xff);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

type V = [number, number];

/** Point at distance len from p along an angle measured from straight down. */
function along(p: V, angle: number, len: number): V {
  return [p[0] + Math.sin(angle) * len, p[1] + Math.cos(angle) * len];
}

/**
 * A limb segment as a rounded capsule, shaded across its width: lit on the
 * side facing the light, darker on the far side.
 */
function capsule(g: CanvasRenderingContext2D, a: V, b: V, width: number, light: string, dark: string): void {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const gr = g.createLinearGradient(
    (a[0] + b[0]) / 2 - nx * width * 0.5,
    (a[1] + b[1]) / 2 - ny * width * 0.5,
    (a[0] + b[0]) / 2 + nx * width * 0.5,
    (a[1] + b[1]) / 2 + ny * width * 0.5,
  );
  gr.addColorStop(0, light);
  gr.addColorStop(1, dark);
  g.strokeStyle = gr;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.lineTo(b[0], b[1]);
  g.stroke();
}

/** Draws one posed worker into ctx, in world px, feet centred at the origin. */
function drawFigure(g: CanvasRenderingContext2D, team: string, pose: Pose): void {
  const jacket = team;
  const jacketDark = shade(team, 0.62);
  const jacketLight = shade(team, 1.22);
  const helmet = shade(team, 1.1);

  g.save();
  if (pose.roll) {
    // Swim: pivot about the hips and tip forward.
    const up = pose.pivot ?? (THIGH + SHIN) * 0.6;
    g.translate(0, -up);
    g.rotate(pose.roll);
    g.translate(0, up);
  }

  const hip: V = [0, -(THIGH + SHIN + FOOT_H) + pose.bob];
  const sh: V = [hip[0] + Math.sin(pose.lean) * TORSO, hip[1] - Math.cos(pose.lean) * TORSO];

  const leg = (hipA: number, kneeA: number, front: boolean): void => {
    const knee = along(hip, hipA, THIGH);
    const ankle = along(knee, kneeA, SHIN);
    const l = front ? TROUSER : TROUSER_DARK;
    const d = front ? TROUSER_DARK : shade(TROUSER_DARK, 0.8);
    capsule(g, hip, knee, 2.1, l, d);
    capsule(g, knee, ankle, 1.8, l, d);
    // Boot: a heel and a toe, pointing along the ground the way it faces.
    const toe: V = [ankle[0] + 1.25, ankle[1] + 0.25];
    const heel: V = [ankle[0] - 0.35, ankle[1] + 0.25];
    capsule(g, heel, toe, 1.45, front ? BOOT : BOOT_DARK, BOOT_DARK);
    capsule(g, [ankle[0], ankle[1] - 0.4], [ankle[0], ankle[1] + 0.2], 1.7, front ? BOOT : BOOT_DARK, BOOT_DARK);
  };

  const arm = (shA: number, elA: number, front: boolean): { hand: V; elbow: V } => {
    const s: V = [sh[0] + (front ? 0.25 : -0.25), sh[1] + 0.35];
    const elbow = along(s, shA, UPPER_ARM * (pose.reach ?? 1));
    const hand = along(elbow, elA, FOREARM * (pose.reach ?? 1));
    const l = front ? jacketLight : jacketDark;
    const d = front ? jacket : shade(jacketDark, 0.75);
    capsule(g, s, elbow, 1.6, l, d);
    capsule(g, elbow, hand, 1.4, l, d);
    // Glove.
    g.fillStyle = front ? GLOVE : GLOVE_DARK;
    g.beginPath();
    g.arc(hand[0], hand[1], 0.88, 0, Math.PI * 2);
    g.fill();
    return { hand, elbow };
  };

  // Back limbs first, darker, then torso, then front limbs.
  arm(pose.shB, pose.elB, false);
  leg(pose.hipB, pose.kneeB, false);

  // Torso: a round quilted jacket with a hem, and a satchel on a strap.
  g.save();
  g.translate(hip[0], hip[1]);
  g.rotate(pose.lean);
  const tw = 3.9;
  const body = (): void => {
    g.beginPath();
    g.moveTo(-tw * 0.5, 0.8);
    g.lineTo(tw * 0.5, 0.8);
    g.quadraticCurveTo(tw * 0.66, -TORSO * 0.45, tw * 0.4, -TORSO - 0.1);
    g.quadraticCurveTo(0, -TORSO - 0.5, -tw * 0.4, -TORSO - 0.1);
    g.quadraticCurveTo(-tw * 0.62, -TORSO * 0.45, -tw * 0.5, 0.8);
    g.closePath();
  };
  body();
  const gr = g.createLinearGradient(-tw / 2, 0, tw / 2, 0);
  gr.addColorStop(0, jacketDark);
  gr.addColorStop(0.6, jacket);
  gr.addColorStop(1, jacketLight);
  g.fillStyle = gr;
  g.fill();
  g.save();
  body();
  g.clip();
  g.fillStyle = '#efe2c8';
  g.fillRect(-tw, 0.2, tw * 2, 0.8);
  g.strokeStyle = STRAP;
  g.lineWidth = 0.62;
  g.beginPath();
  g.moveTo(1.5, -TORSO - 0.4);
  g.lineTo(-1.9, -0.2);
  g.stroke();
  g.restore();
  g.fillStyle = '#8a5c35';
  g.beginPath();
  g.ellipse(-1.75, 0, 1.05, 1.15, 0.1, 0, TAU);
  g.fill();
  g.fillStyle = STRAP;
  g.fillRect(-2.75, -0.55, 2.0, 0.5);
  g.restore();

  // Scarf tail, behind the head: hangs when still, streams when moving.
  const w = pose.wind ?? 0.1;
  const tail: V = [sh[0] - 1.5 - 1.7 * Math.min(1, Math.max(0, w)), sh[1] + 1.9 - 2.4 * w];
  g.strokeStyle = shade(team, 0.72);
  g.lineWidth = 0.95;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(sh[0] - 0.6, sh[1] - 0.1);
  g.quadraticCurveTo(sh[0] - 2.1, sh[1] - 0.3 - w * 0.6, tail[0], tail[1]);
  g.stroke();

  // Head: a round face, big eyes, a nose, a beard, and the lamp helmet.
  const neck = along(sh, Math.PI + pose.lean, NECK);
  const tilt = pose.lean * 0.5 + pose.head;
  const hc: V = [neck[0] + 0.25 + Math.sin(tilt) * HEAD_R * 0.9, neck[1] - Math.cos(tilt) * HEAD_R * 0.86];
  g.save();
  g.translate(hc[0], hc[1]);
  g.rotate(tilt);
  const face = g.createRadialGradient(0.7, -0.3, 0.2, 0, 0, HEAD_R * 1.15);
  face.addColorStop(0, '#ffdcb8');
  face.addColorStop(0.65, SKIN);
  face.addColorStop(1, SKIN_DARK);
  g.fillStyle = face;
  g.beginPath();
  g.ellipse(0, 0.05, HEAD_R, HEAD_R * 0.96, 0, 0, TAU);
  g.fill();
  // Ear, cheek.
  g.fillStyle = SKIN_DARK;
  g.beginPath();
  g.ellipse(-0.85, 0.35, 0.36, 0.48, 0, 0, TAU);
  g.fill();
  g.fillStyle = 'rgba(232,110,88,0.42)';
  g.beginPath();
  g.ellipse(0.35, 0.75, 0.5, 0.36, 0, 0, TAU);
  g.fill();
  // Eyes: whites with a dark pupil looking ahead, or two closed lids.
  if (pose.blink) {
    g.strokeStyle = '#6b4630';
    g.lineWidth = 0.24;
    for (const ex of [0.55, 1.5]) {
      g.beginPath();
      g.moveTo(ex - 0.34, 0.1);
      g.lineTo(ex + 0.3, 0.1);
      g.stroke();
    }
  } else {
    for (const [ex, er] of [[0.52, 0.5], [1.5, 0.4]]) {
      g.fillStyle = '#fffdf6';
      g.beginPath();
      g.ellipse(ex, 0.02, er, er * 1.2, 0, 0, TAU);
      g.fill();
      g.fillStyle = '#2a1c14';
      g.beginPath();
      g.ellipse(ex + er * 0.3, 0.1, er * 0.52, er * 0.72, 0, 0, TAU);
      g.fill();
    }
  }
  // A full ginger beard with a curled tip, a small smile in it, a round nose.
  const bd = g.createLinearGradient(1.6, 0.4, -1, 2.6);
  bd.addColorStop(0, BEARD);
  bd.addColorStop(1, BEARD_DARK);
  g.fillStyle = bd;
  g.beginPath();
  g.moveTo(-1.05, 0.35);
  g.quadraticCurveTo(-0.2, 1.0, 0.5, 0.92);
  g.quadraticCurveTo(1.3, 0.72, 2.1, 0.8);
  g.quadraticCurveTo(2.6, 1.9, 1.9, 2.75);
  g.quadraticCurveTo(0.9, 3.25, 0.05, 2.6);
  g.quadraticCurveTo(-1.0, 1.8, -1.05, 0.35);
  g.fill();
  g.strokeStyle = '#6a2f18';
  g.lineWidth = 0.22;
  g.beginPath();
  g.arc(1.35, 1.1, 0.42, 0.25, 2.4);
  g.stroke();
  g.fillStyle = '#eda27e';
  g.beginPath();
  g.ellipse(1.72, 0.6, 0.46, 0.4, 0, 0, TAU);
  g.fill();
  // Helmet: a dented steel dome with a team band, a brim and the lamp.
  const hg = g.createLinearGradient(1.2, -2.4, -1.4, -0.2);
  hg.addColorStop(0, '#f4f1ea');
  hg.addColorStop(0.5, '#c3bfb6');
  hg.addColorStop(1, '#77726a');
  g.fillStyle = hg;
  g.beginPath();
  g.ellipse(-0.05, -0.55, HEAD_R * 1.06, HEAD_R * 0.92, 0, Math.PI, TAU);
  g.fill();
  g.fillStyle = helmet;
  g.fillRect(-HEAD_R * 1.08, -1.1, HEAD_R * 2.08, 0.55);
  capsule(g, [-HEAD_R * 1.02, -0.5], [HEAD_R * 1.28, -0.5], 0.55, '#d8d4cb', '#6e6961');
  g.fillStyle = 'rgba(255,255,255,0.6)';
  g.beginPath();
  g.ellipse(-0.35, -1.75, 0.6, 0.22, -0.35, 0, TAU);
  g.fill();
  g.fillStyle = '#6d5636';
  g.beginPath();
  g.arc(1.75, -1.35, 0.72, 0, TAU);
  g.fill();
  g.fillStyle = LAMP;
  g.beginPath();
  g.arc(1.9, -1.35, 0.5, 0, TAU);
  g.fill();
  g.restore();
  // The scarf's wrap closes the gap between chin and shirt.
  capsule(g, [sh[0] - 0.95, sh[1] + 0.05], [sh[0] + 1.2, sh[1] + 0.1], 0.8, '#f2e7cf', '#cbbb98');

  // Front leg and arm, and the shovel held in both hands.
  leg(pose.hipF, pose.kneeF, true);
  if (pose.tool) {
    const fh = along(along([sh[0] + 0.25, sh[1] + 0.35], pose.shF, UPPER_ARM), pose.elF, FOREARM);
    const ux = Math.cos(pose.ta ?? 0.5);
    const uy = Math.sin(pose.ta ?? 0.5);
    if (pose.tool === 'saw') {
      g.save();
      g.translate(fh[0], fh[1]);
      g.rotate(Math.atan2(uy, ux));
      const sg = g.createLinearGradient(0, -1, 0, 1.4);
      sg.addColorStop(0, '#f1f4f7');
      sg.addColorStop(1, '#8b96a2');
      g.fillStyle = sg;
      g.beginPath();
      g.moveTo(0.6, -1);
      g.lineTo(7.4, -0.5);
      g.lineTo(7.4, 0.4);
      for (let x = 7; x > 0.8; x -= 0.8) {
        g.lineTo(x, 1.35);
        g.lineTo(x - 0.4, 0.75);
      }
      g.closePath();
      g.fill();
      capsule(g, [-0.3, -1], [0.3, 1], 0.75, '#c98a4b', '#7a4b22');
      g.restore();
      arm(pose.shF, pose.elF, true);
      g.restore();
      return;
    }
    // Shaft through both hands, blade beyond the front one.
    const tail: V = [fh[0] - ux * 3.6, fh[1] - uy * 3.6];
    const neckS: V = [fh[0] + ux * 2.9, fh[1] + uy * 2.9];
    capsule(g, tail, neckS, 0.55, '#a87a46', '#6a4626');
    g.save();
    g.translate(neckS[0], neckS[1]);
    g.rotate(Math.atan2(uy, ux));
    if (pose.tool === 'axe') {
      const ag = g.createLinearGradient(0, -0.6, 0, 2.4);
      ag.addColorStop(0, '#6f7885');
      ag.addColorStop(0.6, '#b9c1cb');
      ag.addColorStop(1, '#f2f5f8');
      g.fillStyle = ag;
      g.beginPath();
      g.moveTo(-0.6, -0.7);
      g.lineTo(0.75, -0.7);
      g.lineTo(0.8, 0.5);
      g.quadraticCurveTo(1.1, 1.6, 1.6, 2.1);
      g.quadraticCurveTo(0.1, 2.8, -1.4, 2.1);
      g.quadraticCurveTo(-0.7, 1.4, -0.65, 0.5);
      g.closePath();
      g.fill();
      g.restore();
      arm(pose.shF, pose.elF, true);
      g.restore();
      return;
    }
    const bg = g.createLinearGradient(0, -0.8, 0, 0.8);
    bg.addColorStop(0, '#dfe4ea');
    bg.addColorStop(1, '#7d8794');
    g.fillStyle = bg;
    g.beginPath();
    g.moveTo(0, -0.8);
    g.lineTo(1.9, -0.85);
    g.quadraticCurveTo(2.8, 0, 1.9, 0.85);
    g.lineTo(0, 0.8);
    g.closePath();
    g.fill();
    g.restore();
  }
  arm(pose.shF, pose.elF, true);
  g.restore();
}

/** Half width and half height of each frame, the same for every team. */
const extents: Array<[number, number]> = [];

/** How far from the middle anything is drawn, plus a margin for the outline. */
function extentOf(g: CanvasRenderingContext2D, margin: number): [number, number] {
  const px = g.getImageData(0, 0, WCELL, WCELL).data;
  let hw = 0;
  let hh = 0;
  for (let y = 0; y < WCELL; y++) {
    for (let x = 0; x < WCELL; x++) {
      if (px[(y * WCELL + x) * 4 + 3] === 0) continue;
      hw = Math.max(hw, Math.abs(x + 0.5 - WCELL / 2) + 0.5);
      hh = Math.max(hh, Math.abs(y + 0.5 - WCELL / 2) + 0.5);
    }
  }
  return [Math.min(WCELL / 2, hw + margin), Math.min(WCELL / 2, hh + margin)];
}

/**
 * Renders one worker frame into the atlas, wherever place() finds room for it: the figure is drawn
 * once to a scratch canvas, then stamped onto the atlas over a dark, slightly
 * grown copy of its own silhouette, which is the outline.
 */
export function drawWorker(
  g: CanvasRenderingContext2D,
  team: string,
  frame: number,
  place: (w: number, h: number) => [number, number],
): Rect {
  const scratch = document.createElement('canvas');
  scratch.width = WCELL;
  scratch.height = WCELL;
  const s = scratch.getContext('2d')!;
  s.imageSmoothingEnabled = true;
  s.save();
  // Feet at HALF_H below the cell centre, so the rect's centre is the entity's.
  s.translate(WCELL / 2, WCELL / 2 + HALF_H * WS);
  s.scale(WS, WS);
  drawFigure(s, team, POSES[frame] ?? POSES[WF.IDLE]);
  s.restore();

  const sil = document.createElement('canvas');
  sil.width = WCELL;
  sil.height = WCELL;
  const t = sil.getContext('2d')!;
  t.drawImage(scratch, 0, 0);
  t.globalCompositeOperation = 'source-in';
  t.fillStyle = OUTLINE;
  t.fillRect(0, 0, WCELL, WCELL);

  const r = 2;
  // Only the drawn part goes into the atlas, cut evenly on both sides so the
  // middle of the rect stays the middle of the body.
  const [hw, hh] = (extents[frame] ??= extentOf(t, r + 1));
  const [ox, oy] = place(hw * 2, hh * 2);
  const sx = WCELL / 2 - hw;
  const sy = WCELL / 2 - hh;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    g.drawImage(sil, sx, sy, hw * 2, hh * 2, ox + Math.round(Math.cos(a) * r), oy + Math.round(Math.sin(a) * r), hw * 2, hh * 2);
  }
  g.drawImage(scratch, sx, sy, hw * 2, hh * 2, ox, oy, hw * 2, hh * 2);
  return { x: ox, y: oy, w: hw * 2, h: hh * 2, s: WS };
}
