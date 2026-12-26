/**
 * Buildings and objects, in the same style as the workers: vector shapes with
 * gradients and a soft outline, drawn at OS atlas pixels per world pixel and
 * filtered down smoothly.
 *
 * Each object keeps the world-space size and anchor the earlier pixel sprites
 * had, so the renderer places them exactly as before; only the drawing
 * changed. Coordinates inside every draw function are world pixels relative
 * to the sprite's top-left corner.
 */
import type { Rect } from './atlas';

/** Atlas pixels per world pixel for objects. */
export const OS = 6;

/** Frames of rotor turn before the picture repeats. */
export const ROTOR_FRAMES = 8;

const OUTLINE = 'rgba(20,16,13,0.9)';

export function shadeHex(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * f)));
  return `#${((c((n >> 16) & 0xff) << 16) | (c((n >> 8) & 0xff) << 8) | c(n & 0xff)).toString(16).padStart(6, '0')}`;
}

function lin(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, stops: Array<[number, string]>): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  for (const [t, c] of stops) gr.addColorStop(t, c);
  return gr;
}

function rrect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

/** Deterministic pseudo-random for drawing detail (stone sizes, grain). */
function hrand(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// --- the objects ------------------------------------------------------------

/**
 * The base: a winding house. A barrel roof of corrugated steel over an open
 * front, so whoever is inside stays visible, with a cable drum under the
 * ridge, a lamp, and the team's pennant and door frame.
 */
function base(g: CanvasRenderingContext2D, team: string, wave: number): void {
  const L = 4;
  const R = 34;
  const F = 34;
  // Back wall, dim, planked.
  g.fillStyle = lin(g, 0, 16, 0, F, [[0, '#3b2f27'], [1, '#594636']]);
  g.fillRect(L, 15, R - L, F - 15);
  // The gable, up to the curve of the roof: no daylight comes in over the wall.
  g.fillStyle = '#3b2f27';
  g.beginPath();
  g.moveTo(L, 16);
  g.quadraticCurveTo(8, 11.4, 19, 11.2);
  g.quadraticCurveTo(30, 11.4, R, 16);
  g.closePath();
  g.fill();
  g.fillStyle = '#6b4d30';
  g.fillRect(L, 15.4, R - L, 0.9);
  for (let i = 1; i < 10; i++) {
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(L + i * 3, 15, 0.25, F - 15);
  }
  const glow = g.createRadialGradient(19, 19.5, 0.4, 19, 21, 13);
  glow.addColorStop(0, 'rgba(255,214,130,0.75)');
  glow.addColorStop(1, 'rgba(255,190,90,0)');
  g.fillStyle = glow;
  g.fillRect(L, 15, R - L, F - 15);
  // Shelf with crates.
  g.fillStyle = '#8a6740';
  g.fillRect(6.5, 25, 7, 0.7);
  for (const [x, w, c] of [[7, 2.6, '#a57b48'], [10, 3, '#7e8894']] as Array<[number, number, string]>) {
    g.fillStyle = c;
    g.fillRect(x, 22.8, w, 2.2);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(x, 23.8, w, 0.3);
  }
  // Cable drum.
  g.fillStyle = '#4d545e';
  g.beginPath();
  g.arc(27, 21, 3.2, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#b9a27a';
  g.lineWidth = 0.4;
  for (const r of [1.2, 1.9, 2.6]) {
    g.beginPath();
    g.arc(27, 21, r, 0, Math.PI * 2);
    g.stroke();
  }
  // Posts and threshold in the team's colour.
  for (const x of [L, R - 1.8]) {
    g.fillStyle = lin(g, x, 0, x + 1.8, 0, [[0, shadeHex(team, 0.65)], [0.6, team], [1, shadeHex(team, 1.2)]]);
    g.fillRect(x, 14, 1.8, F - 14);
  }
  g.fillStyle = '#6f6d69';
  g.fillRect(L - 1, F - 1, R - L + 2, 1);
  // Barrel roof, ribbed.
  g.beginPath();
  g.moveTo(1.4, 16);
  g.quadraticCurveTo(3, 6.2, 19, 6);
  g.quadraticCurveTo(35, 6.2, 36.6, 16);
  g.lineTo(33.5, 16);
  g.quadraticCurveTo(30, 12.6, 19, 12.5);
  g.quadraticCurveTo(8, 12.6, 4.5, 16);
  g.closePath();
  g.fillStyle = lin(g, 0, 6, 0, 16, [[0, '#c3cbd2'], [0.5, '#87919b'], [1, '#4f5862']]);
  g.fill();
  g.save();
  g.clip();
  for (let i = 0; i < 18; i++) {
    g.fillStyle = i & 1 ? 'rgba(20,26,34,0.18)' : 'rgba(255,255,255,0.12)';
    g.fillRect(1 + i * 2, 5, 1, 12);
  }
  g.restore();
  // Lamp.
  g.fillStyle = '#ffe9ac';
  g.beginPath();
  g.arc(19, 16.2, 1.1, 0, Math.PI * 2);
  g.fill();
  // Pennant.
  g.fillStyle = '#d9d3c6';
  g.fillRect(18.7, 0.6, 0.6, 6);
  g.fillStyle = team;
  g.beginPath();
  g.moveTo(19.3, 0.8);
  g.quadraticCurveTo(23, 0.8 + (wave ? 1.2 : -0.2), 27, 2.6);
  g.quadraticCurveTo(23, 3.4 + (wave ? 0.8 : 0), 19.3, 4.4);
  g.closePath();
  g.fill();
}

/**
 * Wind power: a lattice mast on a concrete foot with a nacelle on top. The
 * rotor is its own sprite, so it can turn with the wind.
 */
function turbine(g: CanvasRenderingContext2D): void {
  g.fillStyle = lin(g, 0, 32, 0, 36, [[0, '#a7a5a0'], [1, '#64625f']]);
  rrect(g, 3, 32.4, 10, 3.6, 0.8);
  g.fill();
  g.strokeStyle = '#6f7b87';
  g.lineWidth = 0.9;
  g.beginPath();
  g.moveTo(4.6, 32.6);
  g.lineTo(7.1, 6);
  g.moveTo(11.4, 32.6);
  g.lineTo(8.9, 6);
  g.stroke();
  g.lineWidth = 0.45;
  g.strokeStyle = '#94a0ab';
  for (let i = 0; i < 6; i++) {
    const y0 = 31 - i * 4.2;
    const y1 = y0 - 4.2;
    const h0 = 3.3 * ((y0 - 6) / 26.6) + 0.9;
    const h1 = 3.3 * ((y1 - 6) / 26.6) + 0.9;
    g.beginPath();
    g.moveTo(8 - h0, y0);
    g.lineTo(8 + h1, y1);
    g.moveTo(8 + h0, y0);
    g.lineTo(8 - h1, y1);
    g.stroke();
  }
  g.fillStyle = lin(g, 0, 3, 0, 7, [[0, '#f2efe6'], [1, '#aaa79d']]);
  rrect(g, 5, 3.4, 7.4, 3.2, 1.3);
  g.fill();
}

function rotor(g: CanvasRenderingContext2D, turn: number): void {
  g.translate(12, 12);
  g.rotate(turn);
  for (let k = 0; k < 3; k++) {
    g.save();
    g.rotate((k / 3) * Math.PI * 2);
    g.fillStyle = lin(g, -1, 0, 1, 0, [[0, '#ffffff'], [1, '#b9bfc4']]);
    g.beginPath();
    g.moveTo(-0.5, 0);
    g.quadraticCurveTo(-1.5, -4, -0.3, -11);
    g.lineTo(0.3, -11);
    g.quadraticCurveTo(0.9, -4, 0.5, 0);
    g.closePath();
    g.fill();
    g.fillStyle = '#e2603a';
    g.fillRect(-0.55, -9.6, 1.1, 1.3);
    g.restore();
  }
  g.fillStyle = '#59636d';
  g.beginPath();
  g.arc(0, 0, 1.2, 0, Math.PI * 2);
  g.fill();
}

/** Scaffolding round a building going up, drawn over its ghost. */
function scaffold(g: CanvasRenderingContext2D, w: number, h: number): void {
  g.fillStyle = '#b98a50';
  for (const x of [0.4, w - 1.2]) g.fillRect(x, 0.4, 0.8, h - 0.4);
  for (let y = h - 6; y > 0; y -= 7) g.fillRect(0, y, w, 0.7);
  g.strokeStyle = '#8f6838';
  g.lineWidth = 0.5;
  g.beginPath();
  g.moveTo(0.8, h - 0.5);
  g.lineTo(w - 0.8, h - 6);
  g.stroke();
}

/** The powder house: thick rendered walls, a light roof made to fly off, a copper still. */
function lab(g: CanvasRenderingContext2D): void {
  g.fillStyle = lin(g, 0, 6, 0, 20, [[0, '#dfd3bd'], [1, '#a5967c']]);
  rrect(g, 1, 6.5, 24, 13, 0.8);
  g.fill();
  g.fillStyle = lin(g, 0, 1, 0, 7, [[0, '#7fae9c'], [1, '#41695c']]);
  g.beginPath();
  g.moveTo(-0.2, 7.2);
  g.lineTo(3.6, 2);
  g.lineTo(22.4, 2);
  g.lineTo(26.2, 7.2);
  g.closePath();
  g.fill();
  g.fillStyle = '#5b4a38';
  rrect(g, 3, 10.4, 5.2, 9.2, 0.6);
  g.fill();
  g.fillStyle = '#e2603a';
  g.beginPath();
  g.moveTo(5.6, 11.8);
  g.lineTo(7.2, 14.6);
  g.lineTo(4, 14.6);
  g.closePath();
  g.fill();
  const still = g.createRadialGradient(15, 13, 0.4, 16, 14.5, 4.4);
  still.addColorStop(0, '#ffd3a0');
  still.addColorStop(0.5, '#cd7f45');
  still.addColorStop(1, '#6e3a1c');
  g.fillStyle = still;
  g.beginPath();
  g.arc(16, 15, 3.6, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#b06a36';
  g.lineWidth = 0.9;
  g.beginPath();
  g.moveTo(16, 11.4);
  g.quadraticCurveTo(16.5, 8.4, 20, 9);
  g.quadraticCurveTo(22.6, 9.6, 22.2, 15);
  g.stroke();
  g.fillStyle = '#8f8a7e';
  g.fillRect(20.6, 15, 3.2, 4.4);
}

/** The steam engine: a boiler house of brick with a tall chimney, and a bay for the flywheel. */
function engine(g: CanvasRenderingContext2D): void {
  // Chimney, banded with iron.
  g.fillStyle = lin(g, 3, 0, 8, 0, [[0, '#c77a56'], [0.45, '#a4573a'], [1, '#6d3526']]);
  g.fillRect(3.2, 1.6, 4.6, 14);
  g.fillStyle = '#4a4e57';
  g.fillRect(2.6, 0.6, 5.8, 1.6);
  g.fillRect(2.9, 6.4, 5.2, 0.8);
  // Walls, course on course.
  g.fillStyle = lin(g, 0, 11, 0, 29, [[0, '#b96b4a'], [1, '#7c4030']]);
  g.fillRect(1, 12.6, 28, 16.2);
  g.fillStyle = 'rgba(40,16,10,0.28)';
  for (let r = 0; r < 8; r++) {
    g.fillRect(1, 14.4 + r * 1.9, 28, 0.25);
    for (let k = 0; k < 9; k++) g.fillRect(1.6 + k * 3.3 + (r % 2) * 1.6, 12.6 + r * 1.9, 0.25, 1.9);
  }
  // Roof of sheet iron.
  g.fillStyle = lin(g, 0, 9, 0, 13.4, [[0, '#8b98a6'], [1, '#525d6a']]);
  g.beginPath();
  g.moveTo(9.4, 9.2);
  g.lineTo(27.4, 9.2);
  g.lineTo(30, 13.4);
  g.lineTo(0, 13.4);
  g.lineTo(3, 11);
  g.lineTo(9, 11);
  g.closePath();
  g.fill();
  // The fire door.
  g.fillStyle = '#2b2527';
  rrect(g, 3.4, 20.8, 8.2, 6.2, 1.6);
  g.fill();
  g.fillStyle = '#5a2a18';
  rrect(g, 4.4, 21.8, 6.2, 4.4, 1);
  g.fill();
  // Boiler and its gauge behind an arch, dark enough for the wheel to stand out.
  g.fillStyle = '#33272a';
  rrect(g, 15.8, 15.4, 12, 13.4, 3);
  g.fill();
  g.fillStyle = lin(g, 0, 15, 0, 20, [[0, '#e4b456'], [1, '#8f6424']]);
  rrect(g, 12.2, 16.2, 6.4, 3, 1.4);
  g.fill();
  g.fillStyle = '#f6efdc';
  g.beginPath();
  g.arc(13.6, 22.8, 1.5, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#a02c22';
  g.lineWidth = 0.4;
  g.beginPath();
  g.moveTo(13.6, 22.8);
  g.lineTo(14.5, 22);
  g.stroke();
}

function flywheel(g: CanvasRenderingContext2D): void {
  g.translate(5, 5);
  g.strokeStyle = '#c3cad2';
  g.lineWidth = 0.8;
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(Math.cos((k * Math.PI) / 3) * 3.8, Math.sin((k * Math.PI) / 3) * 3.8);
    g.stroke();
  }
  g.strokeStyle = '#8f99a5';
  g.lineWidth = 1.4;
  g.beginPath();
  g.arc(0, 0, 3.9, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#d9a43c';
  g.beginPath();
  g.arc(0, 0, 1.2, 0, Math.PI * 2);
  g.fill();
}

/** Cave mushrooms, one big and one small, blue as nothing above ground is. */
function shroom(g: CanvasRenderingContext2D): void {
  const cap = (x: number, y: number, r: number): void => {
    g.fillStyle = lin(g, x - r * 0.3, 0, x + r * 0.4, 0, [[0, '#f3ead2'], [1, '#b7a58a']]);
    rrect(g, x - r * 0.26, y, r * 0.52, 7.4 - y, 0.3);
    g.fill();
    g.fillStyle = lin(g, 0, y - r, 0, y + 0.6, [[0, '#a9f3ff'], [0.5, '#46b4e0'], [1, '#2a62a8']]);
    g.beginPath();
    g.moveTo(x - r, y + 0.5);
    g.quadraticCurveTo(x - r * 0.9, y - r, x, y - r);
    g.quadraticCurveTo(x + r * 0.9, y - r, x + r, y + 0.5);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(240,255,255,0.9)';
    for (const [dx, dy, s] of [[-0.35, -0.4, 0.17], [0.25, -0.55, 0.13], [0.5, -0.12, 0.12]]) {
      g.beginPath();
      g.arc(x + dx * r, y + dy * r, s * r, 0, Math.PI * 2);
      g.fill();
    }
  };
  cap(6.2, 5.2, 1.6);
  cap(3.2, 3.6, 2.7);
}

/** The sawmill: an open shed on posts, a bench with a slot for the blade, planks at the back. */
function sawmill(g: CanvasRenderingContext2D): void {
  // Back wall, in the shade.
  g.fillStyle = lin(g, 0, 6, 0, 19, [[0, '#4d3722'], [1, '#6e5031']]);
  g.fillRect(3, 6, 24, 13);
  g.strokeStyle = 'rgba(20,12,6,0.4)';
  g.lineWidth = 0.2;
  for (let y = 7.8; y < 18.5; y += 1.9) {
    g.beginPath();
    g.moveTo(3, y);
    g.lineTo(27, y);
    g.stroke();
  }
  // Sawn boards, stacked.
  for (let r = 0; r < 4; r++) {
    g.fillStyle = r % 2 === 0 ? '#e0b678' : '#cf9f5f';
    rrect(g, 18.6 + hrand(r) * 0.8, 17.4 - r * 1.35, 7.2, 1.15, 0.2);
    g.fill();
  }
  // Bench.
  g.fillStyle = lin(g, 0, 14.2, 0, 16, [[0, '#b98a52'], [1, '#7c5530']]);
  rrect(g, 1.2, 14.4, 16.4, 1.7, 0.3);
  g.fill();
  g.fillStyle = '#5f4126';
  g.fillRect(2.6, 16, 1.2, 3.2);
  g.fillRect(14.8, 16, 1.2, 3.2);
  // Posts.
  g.fillStyle = lin(g, 0, 5, 0, 19, [[0, '#9a6d3e'], [1, '#64431f']]);
  for (const x of [2, 26.4]) g.fillRect(x, 5.4, 1.6, 13.8);
  // Shingle roof with a lit ridge.
  g.beginPath();
  g.moveTo(-0.2, 7.4);
  g.lineTo(4.6, 1.2);
  g.lineTo(25.4, 1.2);
  g.lineTo(30.2, 7.4);
  g.closePath();
  g.fillStyle = lin(g, 0, 1, 0, 7.4, [[0, '#c9743f'], [1, '#84401f']]);
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = 'rgba(60,24,10,0.5)';
  g.lineWidth = 0.22;
  for (let r = 0; r < 4; r++) {
    const y = 2.6 + r * 1.45;
    g.beginPath();
    g.moveTo(-1, y);
    g.lineTo(31, y);
    g.stroke();
    for (let x = (r % 2) * 1.1; x < 30; x += 2.2) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y + 1.45);
      g.stroke();
    }
  }
  g.restore();
  g.fillStyle = '#e39a63';
  g.fillRect(4.6, 1.1, 20.8, 0.5);
}

/** The blade, toothed all round. The renderer turns it. */
function saw(g: CanvasRenderingContext2D): void {
  g.beginPath();
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2;
    g.lineTo(4 + Math.cos(a) * 3.7, 4 + Math.sin(a) * 3.7);
    g.lineTo(4 + Math.cos(a + 0.12) * 2.9, 4 + Math.sin(a + 0.12) * 2.9);
  }
  g.closePath();
  g.fillStyle = lin(g, 1, 1, 7, 7, [[0, '#f2f5f7'], [0.5, '#aeb8c0'], [1, '#727d87']]);
  g.fill();
  g.fillStyle = '#4c555d';
  g.beginPath();
  g.arc(4, 4, 0.9, 0, Math.PI * 2);
  g.fill();
  g.fillRect(1.6, 3.8, 1.2, 0.4);
}

/** A felled trunk, butt end to the left: bark, the pale cut, stubs of branches. */
function trunk(g: CanvasRenderingContext2D, len: number): void {
  const y = 3.6;
  g.fillStyle = '#6a4a2c';
  for (let k = 0; k < Math.floor(len / 6); k++) {
    const x = 6 + k * 5.4 + hrand(k + len) * 2;
    const up = k % 2 === 0 ? -1 : 1;
    g.save();
    g.translate(x, y);
    g.rotate(0.5 * up);
    g.fillRect(0, up < 0 ? -3.4 : 0, 1, 3.4);
    g.restore();
  }
  const half = (x: number): number => 1.9 - (x / len) * 0.9;
  g.beginPath();
  g.moveTo(1.3, y - half(0));
  for (let x = 3; x <= len - 0.6; x += 2) g.lineTo(x, y - half(x) + (hrand(x * 7) - 0.5) * 0.3);
  g.lineTo(len - 0.5, y);
  for (let x = len - 0.6; x >= 3; x -= 2) g.lineTo(x, y + half(x) + (hrand(x * 3) - 0.5) * 0.3);
  g.lineTo(1.3, y + half(0));
  g.closePath();
  g.fillStyle = lin(g, 0, y - 2, 0, y + 2, [[0, '#a87b4c'], [0.45, '#7d5634'], [1, '#48301b']]);
  g.fill();
  g.strokeStyle = 'rgba(40,24,12,0.55)';
  g.lineWidth = 0.22;
  for (let k = 0; k < len / 2.2; k++) {
    const x = 2.6 + hrand(k + 20) * (len - 6);
    const o = (hrand(k + 60) - 0.5) * 1.8;
    g.beginPath();
    g.moveTo(x, y + o);
    g.lineTo(x + 1.6 + hrand(k) * 1.4, y + o * 0.9);
    g.stroke();
  }
  g.fillStyle = '#ecc88d';
  g.beginPath();
  g.ellipse(1.5, y, 0.95, 1.9, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#b98a50';
  g.lineWidth = 0.25;
  g.beginPath();
  g.ellipse(1.5, y, 0.5, 1.05, 0, 0, Math.PI * 2);
  g.stroke();
}

/** The pump: a beam over a cylinder, with an outlet to the side. */
function pump(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#6a6762';
  g.fillRect(0.5, 15.4, 15, 2);
  g.fillStyle = lin(g, 5, 0, 11, 0, [[0, '#3f7f94'], [0.4, '#7cc0d2'], [1, '#2c5a6b']]);
  rrect(g, 5, 7, 6, 8.6, 1);
  g.fill();
  g.fillStyle = '#c9d2d6';
  g.fillRect(7.6, 2.4, 0.9, 5);
  g.strokeStyle = '#7a4a2a';
  g.lineWidth = 1.3;
  g.beginPath();
  g.moveTo(1.4, 4.2);
  g.lineTo(14.4, 1.8);
  g.stroke();
  g.fillStyle = '#7a4a2a';
  g.fillRect(12.4, 2.4, 1.2, 13);
  g.fillStyle = '#4d8ea2';
  g.fillRect(0.6, 9.6, 5, 1.8);
}

/** The battery: a row of glass cells in a tarred crate. */
function battery(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#4a3a2b';
  rrect(g, 0.6, 3.4, 12.8, 9.8, 0.8);
  g.fill();
  for (let i = 0; i < 4; i++) {
    g.fillStyle = lin(g, 0, 4.4, 0, 12, [[0, '#d6f2c2'], [1, '#6fa65a']]);
    g.fillRect(1.8 + i * 2.8, 5, 2, 7);
    g.fillStyle = '#c98a3c';
    g.fillRect(2.4 + i * 2.8, 2.4, 0.8, 2.2);
  }
  g.strokeStyle = '#c98a3c';
  g.lineWidth = 0.5;
  g.beginPath();
  g.moveTo(2.8, 2.6);
  g.lineTo(11.2, 2.6);
  g.stroke();
}

/** A power mast: a tarred pole, a cross-arm and two glass bells for the line. */
function mast(g: CanvasRenderingContext2D): void {
  g.fillStyle = lin(g, 4, 0, 6.4, 0, [[0, '#4b3423'], [0.45, '#a3774b'], [1, '#3f2b1c']]);
  g.fillRect(4.1, 1.4, 1.9, 29.4);
  g.fillStyle = '#7a5636';
  rrect(g, 0.6, 4.6, 8.9, 1.5, 0.5);
  g.fill();
  g.strokeStyle = '#5b3f28';
  g.lineWidth = 0.7;
  g.beginPath();
  g.moveTo(1.8, 6);
  g.lineTo(5, 10);
  g.lineTo(8.3, 6);
  g.stroke();
  for (const x of [1.7, 8.4]) {
    g.fillStyle = '#d9efe9';
    g.beginPath();
    g.arc(x, 3.7, 1.05, 0, Math.PI * 2);
    g.fill();
  }
}

/** Shown over a machine no line reaches: a bolt, struck through. */
function noline(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#ffd24d';
  g.beginPath();
  g.moveTo(5.2, 0.8);
  g.lineTo(1.6, 5);
  g.lineTo(3.8, 5);
  g.lineTo(2.8, 8.2);
  g.lineTo(6.4, 3.8);
  g.lineTo(4.2, 3.8);
  g.closePath();
  g.fill();
  g.strokeStyle = '#e2452f';
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(0.9, 1.2);
  g.lineTo(7.1, 7.8);
  g.stroke();
}

/** An old chest, iron bound, that somebody buried once. */
function chest(g: CanvasRenderingContext2D): void {
  g.fillStyle = lin(g, 0, 3, 0, 8, [[0, '#a8683a'], [1, '#633719']]);
  rrect(g, 0.6, 3.4, 9.8, 4.6, 0.5);
  g.fill();
  g.beginPath();
  g.moveTo(0.4, 3.8);
  g.quadraticCurveTo(0.6, 0.6, 3, 0.6);
  g.lineTo(8, 0.6);
  g.quadraticCurveTo(10.4, 0.6, 10.6, 3.8);
  g.closePath();
  g.fillStyle = lin(g, 0, 0.6, 0, 3.8, [[0, '#c98a4e'], [1, '#85491f']]);
  g.fill();
  g.fillStyle = '#4a4f57';
  g.fillRect(0.4, 3.5, 10.2, 0.7);
  for (const x of [1.7, 8.3]) g.fillRect(x, 0.8, 1, 7.2);
  g.fillStyle = '#ffd25a';
  rrect(g, 4.6, 3, 1.8, 2.2, 0.4);
  g.fill();
  g.fillStyle = '#5a3a10';
  g.fillRect(5.25, 3.8, 0.5, 0.9);
}

/** A flint: a knapped, angular lump that has a spark in it. */
function flint(g: CanvasRenderingContext2D): void {
  const face = (pts: number[], c: string): void => {
    g.fillStyle = c;
    g.beginPath();
    for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
    g.fill();
  };
  face([1, 3.4, 3, 0.9, 5.8, 0.6, 7.6, 3, 6.9, 6, 4, 7.4, 1.4, 6], '#241d1c');
  face([1.6, 3.6, 3.3, 1.5, 4.4, 3.5, 3.2, 5.4, 1.9, 5.6], '#8b4a3a');
  face([3.3, 1.5, 5.6, 1.2, 6.9, 3.1, 4.4, 3.5], '#e39a5a');
  face([4.4, 3.5, 6.9, 3.1, 6.3, 5.6, 4.9, 6.2], '#b0553a');
  face([3.2, 5.4, 4.4, 3.5, 4.9, 6.2, 3.9, 6.8, 2, 5.7], '#5c2f29');
  face([3.7, 1.8, 5.3, 1.6, 5.9, 2.4, 4.5, 2.7], '#ffd9a0');
}

/** The big charge: a squat hooped barrel with a long fuse. */
function keg(g: CanvasRenderingContext2D, lit: number): void {
  g.fillStyle = lin(g, 0.6, 0, 8.4, 0, [[0, '#5a3c22'], [0.4, '#a9763f'], [1, '#442c18']]);
  g.beginPath();
  g.moveTo(1.4, 4.4);
  g.quadraticCurveTo(-0.4, 8.6, 1.4, 12.8);
  g.lineTo(7.6, 12.8);
  g.quadraticCurveTo(9.4, 8.6, 7.6, 4.4);
  g.closePath();
  g.fill();
  g.fillStyle = '#596069';
  g.fillRect(0.7, 5.8, 7.6, 0.9);
  g.fillRect(0.7, 10.6, 7.6, 0.9);
  g.strokeStyle = '#d8c79a';
  g.lineWidth = 0.5;
  g.beginPath();
  g.moveTo(4.5, 4.4);
  g.quadraticCurveTo(5, 2, 6.6, 1.6);
  g.stroke();
  if (lit === 1) {
    g.fillStyle = '#ffd35a';
    g.beginPath();
    g.arc(6.8, 1.5, 1.1, 0, Math.PI * 2);
    g.fill();
  }
}

/** A hare, sitting up or stretched out in a leap. Faces right. */
function hare(g: CanvasRenderingContext2D, leap: number): void {
  const fur = lin(g, 0, 1, 0, 8, [[0, '#c9a071'], [0.7, '#a87b4d'], [1, '#e9d9c0']]);
  const ear = (x: number, y: number, a: number): void => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = '#a87b4d';
    g.beginPath();
    g.ellipse(0, -1.7, 0.62, 1.9, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#eab7a0';
    g.beginPath();
    g.ellipse(0.1, -1.6, 0.26, 1.3, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  const oval = (x: number, y: number, rx: number, ry: number, a: number, c: string | CanvasGradient): void => {
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(x, y, rx, ry, a, 0, Math.PI * 2);
    g.fill();
  };
  if (leap === 1) {
    oval(1.5, 5.6, 1.6, 0.6, -0.5, '#8d6338');
    oval(8, 6.2, 1.5, 0.5, 0.5, '#8d6338');
    oval(4.6, 4.8, 3.2, 1.7, -0.12, fur);
    oval(1.4, 4.2, 0.85, 0.85, 0, '#fff8ec');
    ear(7.4, 3.2, -1.15);
    ear(7.9, 3.1, -0.85);
    oval(8.3, 4, 1.55, 1.3, 0.1, fur);
    oval(8.8, 3.7, 0.32, 0.36, 0, '#2a1a12');
  } else {
    oval(3.6, 7.3, 1.9, 0.6, 0, '#8d6338');
    oval(4, 5.7, 2.4, 2.1, -0.3, fur);
    oval(1.7, 6.2, 0.9, 0.9, 0, '#fff8ec');
    ear(6, 2.7, -0.2);
    ear(6.8, 2.7, 0.14);
    oval(6.5, 3.8, 1.55, 1.35, 0.1, fur);
    oval(7, 3.5, 0.32, 0.38, 0, '#2a1a12');
    oval(6, 7.2, 0.5, 0.8, 0, '#a87b4d');
  }
}

/** A plump lake fish, its tail to one side or the other. Faces right. */
function fish(g: CanvasRenderingContext2D, beat: number): void {
  g.fillStyle = '#d9682c';
  g.beginPath();
  g.moveTo(2.8, 3);
  g.lineTo(0.5, beat === 1 ? 0.8 : 1.6);
  g.lineTo(1.1, 3);
  g.lineTo(0.5, beat === 1 ? 4.4 : 5.2);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(3.8, 1.6);
  g.lineTo(5.2, 0.4);
  g.lineTo(6.2, 1.6);
  g.fill();
  g.fillStyle = lin(g, 0, 1, 0, 5, [[0, '#ffb14a'], [0.55, '#f58a34'], [1, '#ffe6bd']]);
  g.beginPath();
  g.ellipse(5.2, 3, 3, 1.8, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(7, 2.6, 0.6, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1e1a18';
  g.beginPath();
  g.arc(7.15, 2.6, 0.32, 0, Math.PI * 2);
  g.fill();
}

/** A cave beetle with a lamp of its own. Faces right. */
function beetle(g: CanvasRenderingContext2D, step: number): void {
  g.strokeStyle = '#2c2430';
  g.lineWidth = 0.5;
  for (let k = 0; k < 3; k++) {
    const x = 2.4 + k * 1.5;
    const d = ((k + step) & 1) === 0 ? 0.6 : -0.4;
    g.beginPath();
    g.moveTo(x, 3.8);
    g.lineTo(x + d, 5.4);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(6.3, 2.8);
  g.lineTo(7.6, 1.4);
  g.stroke();
  g.fillStyle = '#4b3b58';
  g.beginPath();
  g.arc(6, 3.4, 1.05, 0, Math.PI * 2);
  g.fill();
  const shell = g.createRadialGradient(2.6, 2.7, 0.2, 3.2, 3, 2.8);
  shell.addColorStop(0, '#f4ffc4');
  shell.addColorStop(0.4, '#9be36a');
  shell.addColorStop(1, '#2f7d5a');
  g.fillStyle = shell;
  g.beginPath();
  g.ellipse(3.3, 3.2, 2.6, 1.9, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(24,70,50,0.8)';
  g.lineWidth = 0.3;
  g.beginPath();
  g.moveTo(1, 2.7);
  g.quadraticCurveTo(3.4, 1.9, 5.6, 2.9);
  g.stroke();
}

/** The gnawer: blind, thickset, all claws and teeth. 16 by 11, faces right. */
function gnawer(g: CanvasRenderingContext2D, step: number): void {
  const d = step === 1 ? 0.9 : -0.5;
  // Far claw, tail, hind foot.
  g.strokeStyle = '#a8776a';
  g.lineCap = 'round';
  g.lineWidth = 0.9;
  g.beginPath();
  g.moveTo(1.8, 6.8);
  g.quadraticCurveTo(0.6, 6.2, 0.7, 4.6);
  g.moveTo(4.2, 9);
  g.lineTo(3.4 + d * 0.4, 10.4);
  g.stroke();
  const hide = lin(g, 0, 1, 0, 10, [[0, '#7c6a78'], [0.45, '#4f4150'], [1, '#2a212c']]);
  g.fillStyle = hide;
  g.beginPath();
  g.moveTo(1.2, 7);
  g.bezierCurveTo(1.2, 2.4, 5.4, 0.8, 9, 1.6);
  g.bezierCurveTo(12, 2.2, 13.6, 3.6, 14.6, 5.2);
  g.bezierCurveTo(13.8, 7.6, 11.4, 9.6, 7, 9.7);
  g.bezierCurveTo(3.6, 9.7, 1.2, 9, 1.2, 7);
  g.fill();
  // Bristles along the back.
  g.strokeStyle = 'rgba(206,186,204,0.5)';
  g.lineWidth = 0.35;
  g.beginPath();
  for (let x = 3; x < 11; x += 1.1) {
    const y = 1.5 + Math.abs(x - 7.4) * 0.22;
    g.moveTo(x, y + 0.9);
    g.lineTo(x - 0.9, y - 0.2);
  }
  g.stroke();
  // Snout, and a mouth that opens as it goes.
  const open = step === 1 ? 1.5 : 0.7;
  g.fillStyle = '#571d22';
  g.beginPath();
  g.moveTo(11, 6.6);
  g.lineTo(15, 6 - open * 0.3);
  g.lineTo(14.2, 6.6 + open);
  g.closePath();
  g.fill();
  g.fillStyle = '#fbf1d8';
  for (const x of [12.2, 13.2, 14.1]) {
    g.beginPath();
    g.moveTo(x, 5.9);
    g.lineTo(x + 0.9, 5.8);
    g.lineTo(x + 0.45, 7.2);
    g.closePath();
    g.fill();
  }
  g.fillStyle = '#e39a90';
  g.beginPath();
  g.ellipse(14.6, 4.9, 1.15, 0.95, 0.3, 0, Math.PI * 2);
  g.fill();
  // The near forepaw, a shovel with claws.
  g.fillStyle = '#d99a8a';
  g.beginPath();
  g.ellipse(9.6 + d * 0.7, 8.6, 1.9, 1.35, 0.35, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#fbf1d8';
  g.lineWidth = 0.55;
  g.beginPath();
  for (let k = 0; k < 4; k++) {
    g.moveTo(10.2 + d * 0.7 + k * 0.35, 8 + k * 0.5);
    g.lineTo(11.9 + d * 0.7 + k * 0.1, 8.4 + k * 0.62);
  }
  g.stroke();
}

/** A far-off bird, wings up or down. */
function bird(g: CanvasRenderingContext2D, up: number): void {
  g.strokeStyle = '#4c5563';
  g.lineWidth = 0.75;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(0.8, up === 1 ? 0.8 : 3.2);
  g.quadraticCurveTo(2.6, up === 1 ? 1 : 1.9, 3.6, 2.4);
  g.quadraticCurveTo(4.6, up === 1 ? 1 : 1.9, 6.4, up === 1 ? 0.8 : 3.2);
  g.stroke();
}

function foundry(g: CanvasRenderingContext2D): void {
  const X = 1;
  const W = 26;
  // Brick chimney with a soot-stained top.
  g.fillStyle = lin(g, 19.5, 0, 24.5, 0, [[0, '#9a4a36'], [0.5, '#b65c44'], [1, '#6c3426']]);
  g.fillRect(19.6, 0.8, 4.8, 9);
  g.strokeStyle = 'rgba(60,28,20,0.6)';
  g.lineWidth = 0.15;
  for (let r = 0; r < 9; r++) {
    g.beginPath();
    g.moveTo(19.6, 1.6 + r);
    g.lineTo(24.4, 1.6 + r);
    g.stroke();
    for (let c = 0; c < 3; c++) {
      const bx = 19.6 + c * 1.6 + (r % 2) * 0.8;
      g.beginPath();
      g.moveTo(bx, 0.6 + r);
      g.lineTo(bx, 1.6 + r);
      g.stroke();
    }
  }
  g.fillStyle = '#2b2522';
  g.fillRect(19.3, 0.5, 5.4, 0.9);
  // Walls: vertical planks over a timber frame.
  g.fillStyle = lin(g, 0, 8.6, 0, 18, [[0, '#b0844e'], [1, '#6f4b2a']]);
  g.fillRect(X, 8.6, W, 9.6);
  for (let i = 0; i < 18; i++) {
    const x = X + i * (W / 18);
    g.fillStyle = `rgba(0,0,0,${0.06 + hrand(i) * 0.1})`;
    g.fillRect(x, 8.6, 0.12, 9.6);
    g.fillStyle = `rgba(255,230,190,${hrand(i + 50) * 0.08})`;
    g.fillRect(x + 0.3, 8.6, 0.7, 9.6);
  }
  g.fillStyle = '#4e3520';
  for (const x of [X, X + 8.5, X + 17, X + W - 0.9]) g.fillRect(x, 8.6, 0.9, 9.6);
  g.fillRect(X, 13.0, W, 0.7);
  // Roof: slate, overhanging, darker at the eaves.
  g.beginPath();
  g.moveTo(X - 1.6, 9.2);
  g.lineTo(X + 4.5, 4.6);
  g.lineTo(X + W - 4.5, 4.6);
  g.lineTo(X + W + 1.6, 9.2);
  g.closePath();
  g.fillStyle = lin(g, 0, 4.6, 0, 9.2, [[0, '#6b7280'], [1, '#3a3f48']]);
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = 'rgba(20,24,30,0.45)';
  g.lineWidth = 0.14;
  for (let r = 0; r < 4; r++) {
    const y = 5.6 + r * 1.0;
    g.beginPath();
    g.moveTo(X - 1.0, y);
    g.lineTo(X + W + 1.0, y);
    g.stroke();
  }
  g.restore();
  g.fillStyle = 'rgba(255,255,255,0.18)';
  g.fillRect(X + 4.5, 4.6, W - 9, 0.4);
  // Window with warm light behind it.
  g.fillStyle = '#3d2a18';
  g.fillRect(X + 18.8, 10.0, 5.2, 4.2);
  g.fillStyle = lin(g, 0, 10.4, 0, 13.8, [[0, '#ffd890'], [1, '#e08a3a']]);
  g.fillRect(X + 19.3, 10.5, 4.2, 3.2);
  g.fillStyle = '#3d2a18';
  g.fillRect(X + 21.25, 10.5, 0.3, 3.2);
  g.fillRect(X + 19.3, 11.95, 4.2, 0.3);
  // Furnace: a stone arch with a fire inside.
  g.fillStyle = lin(g, 0, 11, 0, 18, [[0, '#8f8c86'], [1, '#55534f']]);
  g.beginPath();
  g.moveTo(X + 5.3, 18.2);
  g.lineTo(X + 5.3, 13.6);
  g.arc(X + 9.9, 13.6, 4.6, Math.PI, 0);
  g.lineTo(X + 14.5, 18.2);
  g.closePath();
  g.fill();
  const fire = g.createRadialGradient(X + 9.9, 17.4, 0.3, X + 9.9, 16, 4.2);
  fire.addColorStop(0, '#fff6c8');
  fire.addColorStop(0.35, '#ffb43a');
  fire.addColorStop(0.75, '#c2410c');
  fire.addColorStop(1, '#2a140a');
  g.fillStyle = fire;
  g.beginPath();
  g.moveTo(X + 6.6, 18.2);
  g.lineTo(X + 6.6, 14.0);
  g.arc(X + 9.9, 14.0, 3.3, Math.PI, 0);
  g.lineTo(X + 13.2, 18.2);
  g.closePath();
  g.fill();
  // Stone footing.
  for (let i = 0; i < 9; i++) {
    const w = 2.6 + hrand(i + 9) * 0.9;
    const x = X - 0.8 + i * 3.1;
    g.fillStyle = lin(g, 0, 18, 0, 21, [[0, shadeHex('#9c9a94', 0.9 + hrand(i) * 0.25)], [1, '#55534f']]);
    rrect(g, x, 18.1, Math.min(w, X + W + 0.8 - x), 2.8, 0.5);
    g.fill();
  }
}

function lift(g: CanvasRenderingContext2D): void {
  // Steel hangers up to the cable.
  g.fillStyle = lin(g, 0, 0, 1, 0, [[0, '#c3c9d1'], [1, '#6e7682']]);
  g.fillRect(1.3, 0.6, 0.7, 4.4);
  g.fillRect(13.3, 0.6, 0.7, 4.4);
  g.strokeStyle = '#59606b';
  g.lineWidth = 0.35;
  g.beginPath();
  g.moveTo(1.6, 0.8);
  g.lineTo(7.65, 0.1);
  g.lineTo(13.6, 0.8);
  g.stroke();
  // Platform: planks on a steel frame.
  g.fillStyle = lin(g, 0, 4.6, 0, 7.4, [[0, '#c29462'], [1, '#6c4a2a']]);
  g.fillRect(0.6, 4.7, 14.1, 2.0);
  for (let i = 1; i < 6; i++) {
    g.fillStyle = 'rgba(40,24,12,0.45)';
    g.fillRect(0.6 + i * 2.35, 4.7, 0.12, 2.0);
  }
  g.fillStyle = lin(g, 0, 6.6, 0, 7.6, [[0, '#8d949e'], [1, '#4a5059']]);
  g.fillRect(0.4, 6.6, 14.5, 0.9);
}

function catapult(g: CanvasRenderingContext2D, loose: number): void {
  const wood: Array<[number, string]> = [[0, '#c9935a'], [1, '#7c4f2a']];
  const beam = (x0: number, y0: number, x1: number, y1: number, w: number): void => {
    g.lineCap = 'round';
    g.strokeStyle = '#3a2415';
    g.lineWidth = w + 0.7;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    g.strokeStyle = lin(g, 0, Math.min(y0, y1) - 1, 0, Math.max(y0, y1) + 1, wood);
    g.lineWidth = w;
    g.stroke();
  };
  // The arm: down at the back while wound, up against the bar once loose.
  const [tx, ty] = loose ? [12.4, 2.4] : [2.6, 8.6];
  beam(11.5, 13.2, tx, ty, 1.5);
  g.fillStyle = lin(g, 0, ty - 2, 0, ty + 2, [[0, '#8d949e'], [1, '#454a53']]);
  g.beginPath();
  g.ellipse(tx, ty, 2.5, 1.7, loose ? 1.3 : -0.5, 0, Math.PI * 2);
  g.fill();
  // Uprights with the bar that stops the arm.
  beam(8.6, 14, 13.6, 5.2, 1.3);
  beam(17.6, 14, 13.6, 5.2, 1.3);
  g.fillStyle = '#d9c08a';
  g.fillRect(12.3, 5.2, 2.6, 1.5);
  // Bed and wheels.
  beam(2.4, 14.4, 20.4, 14.4, 2.2);
  for (const wx of [5.2, 17.4]) {
    g.fillStyle = lin(g, 0, 13, 0, 19, [[0, '#a8743f'], [1, '#5b371b']]);
    g.beginPath();
    g.arc(wx, 16.2, 2.7, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#3a2415';
    g.lineWidth = 0.7;
    g.stroke();
    g.fillStyle = '#c3c9d1';
    g.beginPath();
    g.arc(wx, 16.2, 0.8, 0, Math.PI * 2);
    g.fill();
  }
}

/** Envelope, net and the far side of the basket. 26 by 48, the basket's floor at 46. */
function balloon(g: CanvasRenderingContext2D): void {
  const bag = (): void => {
    g.beginPath();
    g.moveTo(9.4, 27.6);
    g.bezierCurveTo(5.5, 22.5, 1, 18.5, 1, 12.6);
    g.bezierCurveTo(1, 5.6, 6.4, 0.8, 13, 0.8);
    g.bezierCurveTo(19.6, 0.8, 25, 5.6, 25, 12.6);
    g.bezierCurveTo(25, 18.5, 20.5, 22.5, 16.6, 27.6);
    g.closePath();
  };
  g.strokeStyle = '#5a4126';
  g.lineWidth = 0.45;
  g.beginPath();
  for (const [a, b] of [[9.6, 8.6], [16.4, 17.4], [11.8, 11.4], [14.2, 14.6]]) {
    g.moveTo(a, 27.4);
    g.lineTo(b, 40);
  }
  g.stroke();
  g.save();
  bag();
  g.clip();
  g.fillStyle = '#efe2c0';
  g.fillRect(0, 0, 26, 28);
  // Gores in red, narrowing towards the mouth.
  g.fillStyle = '#c4472e';
  for (const [a, b] of [[-0.2, 0.34], [0.66, 0.9]]) {
    for (const s of [1, -1]) {
      g.beginPath();
      g.moveTo(13, 0);
      g.bezierCurveTo(13 + s * a * 13, 4, 13 + s * a * 14, 18, 13 + s * a * 3.6, 28);
      g.lineTo(13 + s * b * 3.6, 28);
      g.bezierCurveTo(13 + s * b * 14, 18, 13 + s * b * 13, 4, 13, 0);
      g.fill();
    }
  }
  const lit = g.createRadialGradient(8.6, 7.4, 1, 13, 13, 16);
  lit.addColorStop(0, 'rgba(255,250,228,0.55)');
  lit.addColorStop(0.4, 'rgba(255,240,210,0.06)');
  lit.addColorStop(0.72, 'rgba(70,24,16,0.18)');
  lit.addColorStop(1, 'rgba(46,16,14,0.6)');
  g.fillStyle = lit;
  g.fillRect(0, 0, 26, 28);
  g.restore();
  bag();
  g.strokeStyle = 'rgba(60,24,16,0.8)';
  g.lineWidth = 0.5;
  g.stroke();
  g.fillStyle = '#6c4a2a';
  g.fillRect(9.2, 27, 7.6, 1.1);
  g.fillStyle = '#4a3420';
  g.fillRect(8.6, 39.6, 8.8, 6);
}

/** The near side of the basket. */
function basket(g: CanvasRenderingContext2D): void {
  g.beginPath();
  g.moveTo(0.6, 0.8);
  g.lineTo(11.4, 0.8);
  g.lineTo(10.4, 6.8);
  g.lineTo(1.6, 6.8);
  g.closePath();
  g.fillStyle = lin(g, 0.6, 0, 11.4, 0, [[0, '#c99a5c'], [0.45, '#a87840'], [1, '#6a4623']]);
  g.fill();
  g.strokeStyle = 'rgba(66,40,16,0.6)';
  g.lineWidth = 0.35;
  g.beginPath();
  for (let y = 2.4; y < 6.8; y += 1.3) {
    g.moveTo(1, y);
    g.lineTo(11, y);
  }
  for (let x = 2.4; x < 11; x += 1.5) {
    g.moveTo(x, 1);
    g.lineTo(x, 6.6);
  }
  g.stroke();
  g.fillStyle = '#dcb478';
  g.fillRect(0.2, 0.2, 11.6, 1.1);
}

function boat(g: CanvasRenderingContext2D): void {
  // Mast and a patched sail, filled from behind.
  g.fillStyle = lin(g, 9.4, 0, 10.6, 0, [[0, '#b98a55'], [1, '#6c4a2a']]);
  g.fillRect(9.5, 0.6, 1, 14);
  g.beginPath();
  g.moveTo(10.7, 1.2);
  g.quadraticCurveTo(18.6, 5.2, 19.2, 11.6);
  g.quadraticCurveTo(15, 10.6, 10.7, 11.4);
  g.closePath();
  g.fillStyle = lin(g, 11, 1, 19, 11, [[0, '#fbf3dd'], [0.6, '#ead9b0'], [1, '#c9ad79']]);
  g.fill();
  g.strokeStyle = '#6c4a2a';
  g.lineWidth = 0.4;
  g.stroke();
  g.strokeStyle = 'rgba(110,80,40,0.45)';
  g.lineWidth = 0.25;
  g.beginPath();
  g.moveTo(10.9, 5);
  g.quadraticCurveTo(14, 4.700, 16.600, 5.200);
  g.moveTo(10.9, 8.400);
  g.quadraticCurveTo(15, 7.800, 18.500, 8.500);
  g.stroke();
  g.fillStyle = '#c9502f';
  g.fillRect(12.4, 6, 1.700, 1.500);
  // Hull: three strakes, a bright gunwale and a dark keel.
  g.beginPath();
  g.moveTo(0.6, 13.200);
  g.lineTo(23.400, 12.600);
  g.quadraticCurveTo(21.600, 17.800, 18, 18.600);
  g.lineTo(5.200, 18.600);
  g.quadraticCurveTo(2, 17.600, 0.6, 13.200);
  g.closePath();
  g.fillStyle = lin(g, 0, 13, 0, 18.600, [[0, '#b67a42'], [0.5, '#8d5a2e'], [1, '#4a2c16']]);
  g.fill();
  g.strokeStyle = '#3a2415';
  g.lineWidth = 0.45;
  g.stroke();
  g.strokeStyle = 'rgba(45,26,12,0.55)';
  g.lineWidth = 0.3;
  g.beginPath();
  g.moveTo(1.700, 15.100);
  g.lineTo(22.500, 14.700);
  g.moveTo(3.200, 16.900);
  g.lineTo(21, 16.700);
  g.stroke();
  g.fillStyle = lin(g, 0, 12.400, 0, 13.800, [[0, '#e0ab6c'], [1, '#a26d3a']]);
  rrect(g, 0.3, 12.600, 23.400, 1.200, 0.5);
  g.fill();
}

function lorry(g: CanvasRenderingContext2D, load: number): void {
  // Load first, so the rim overlaps it.
  if (load === 1) {
    const lumps: Array<[number, number, number, string]> = [
      [4.2, 2.6, 1.6, '#2c2a28'], [7.0, 2.1, 1.8, '#8a624e'], [10.0, 2.5, 1.6, '#d8a83c'],
      [12.8, 2.3, 1.5, '#2c2a28'], [5.8, 1.6, 1.2, '#7a5634'], [11.3, 1.5, 1.1, '#9a9690'],
    ];
    for (const [x, y, r, c] of lumps) {
      const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.4, 0.1, x, y, r);
      gr.addColorStop(0, shadeHex(c, 1.5));
      gr.addColorStop(1, shadeHex(c, 0.75));
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x, y + 0.6, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  // Tub: a tapered steel box with ribs and rivets.
  g.beginPath();
  g.moveTo(1.2, 2.9);
  g.lineTo(16.8, 2.9);
  g.lineTo(15.6, 9.4);
  g.lineTo(2.4, 9.4);
  g.closePath();
  g.fillStyle = lin(g, 0, 2.9, 0, 9.4, [[0, '#9aa1aa'], [0.5, '#6f7680'], [1, '#41464e']]);
  g.fill();
  g.fillStyle = lin(g, 0, 2.4, 0, 3.6, [[0, '#d2d7dd'], [1, '#7b828c']]);
  g.fillRect(0.8, 2.4, 16.4, 1.1);
  for (let i = 0; i < 4; i++) {
    const x = 3.6 + i * 3.6;
    g.fillStyle = 'rgba(30,32,36,0.35)';
    g.fillRect(x, 3.5, 0.5, 5.9);
    g.fillStyle = '#c9ced5';
    g.beginPath();
    g.arc(x + 0.25, 4.3, 0.22, 0, Math.PI * 2);
    g.arc(x + 0.25, 8.4, 0.22, 0, Math.PI * 2);
    g.fill();
  }
  // Rust streaks.
  g.fillStyle = 'rgba(140,70,30,0.25)';
  g.fillRect(5.2, 5.0, 0.5, 3.8);
  g.fillRect(12.4, 6.2, 0.4, 2.8);
  // Wheels: spoked iron.
  for (const wx of [4.8, 13.2]) {
    const gr = g.createRadialGradient(wx - 0.6, 10.6, 0.2, wx, 11.3, 2.1);
    gr.addColorStop(0, '#80858d');
    gr.addColorStop(1, '#2c2f34');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(wx, 11.3, 2.0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#a6abb2';
    g.lineWidth = 0.22;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI;
      g.beginPath();
      g.moveTo(wx - Math.cos(a) * 1.5, 11.3 - Math.sin(a) * 1.5);
      g.lineTo(wx + Math.cos(a) * 1.5, 11.3 + Math.sin(a) * 1.5);
      g.stroke();
    }
    g.fillStyle = '#c9ced5';
    g.beginPath();
    g.arc(wx, 11.3, 0.45, 0, Math.PI * 2);
    g.fill();
  }
}

function rail(g: CanvasRenderingContext2D, len: number): void {
  // Two steel cables.
  g.fillStyle = 'rgba(150,156,166,0.85)';
  g.fillRect(0.0, 0, 0.3, len);
  g.fillStyle = 'rgba(70,74,82,0.85)';
  g.fillRect(0.38, 0, 0.3, len);
}

function dynamite(g: CanvasRenderingContext2D, lit: number): void {
  // Stick: a waxed red paper tube with a printed band.
  g.fillStyle = lin(g, 1.3, 0, 5.7, 0, [[0, '#7a1712'], [0.35, '#e0473a'], [0.6, '#c83226'], [1, '#5c100c']]);
  rrect(g, 1.3, 5.4, 4.4, 7.6, 1.2);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.28)';
  g.fillRect(2.5, 5.9, 0.5, 6.6);
  g.fillStyle = '#eadfc8';
  g.fillRect(1.3, 7.8, 4.4, 1.6);
  g.fillStyle = '#7a1712';
  g.fillRect(2.0, 8.4, 3.0, 0.35);
  // Fuse: a twisted cord.
  g.strokeStyle = '#6b5233';
  g.lineWidth = 0.45;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(3.5, 5.4);
  g.quadraticCurveTo(3.8, 3.4, 4.9, 2.6);
  g.stroke();
  if (lit === 1) {
    const sp = g.createRadialGradient(5.1, 2.3, 0.05, 5.1, 2.3, 1.6);
    sp.addColorStop(0, 'rgba(255,255,235,1)');
    sp.addColorStop(0.3, 'rgba(255,210,90,0.95)');
    sp.addColorStop(1, 'rgba(255,120,30,0)');
    g.fillStyle = sp;
    g.beginPath();
    g.arc(5.1, 2.3, 1.6, 0, Math.PI * 2);
    g.fill();
  }
}

/** Carryable chunks: faceted nuggets per material, and a log for wood. */
function chunk(g: CanvasRenderingContext2D, kind: number): void {
  if (kind === 4) {
    // A log: bark along it, end grain rings on its face.
    g.fillStyle = lin(g, 0, 0.8, 0, 5.2, [[0, '#9b6b3e'], [0.5, '#7a5230'], [1, '#4d321c']]);
    rrect(g, 0.6, 0.8, 7.0, 4.4, 1.6);
    g.fill();
    g.strokeStyle = 'rgba(40,24,12,0.45)';
    g.lineWidth = 0.15;
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      g.moveTo(1.2, 1.6 + i);
      g.lineTo(6.6, 1.5 + i + hrand(i) * 0.3);
      g.stroke();
    }
    g.fillStyle = '#d9b27a';
    g.beginPath();
    g.ellipse(7.3, 3.0, 1.1, 2.15, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(120,80,40,0.7)';
    for (const r of [0.4, 0.8, 1.2]) {
      g.beginPath();
      g.ellipse(7.3, 3.0, r * 0.5, r, 0, 0, Math.PI * 2);
      g.stroke();
    }
    return;
  }
  const base = ['#2c2a28', '#8a624e', '#d8a83c', '#b8c0cb', '', '#9a7452', '#c4b43a', '#98958f'][kind];
  // An irregular polygon, facets lit from the upper left.
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const r = 2.3 + hrand(kind * 13 + i) * 0.9;
    pts.push([3.6 + Math.cos(a) * r * 1.15, 3.2 + Math.sin(a) * r * 0.9]);
  }
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    const nx = (ay + by) / 2 - 3.2;
    const lightness = 0.7 + 0.5 * Math.max(0, -((ax + bx) / 2 - 3.6) * 0.25 - nx * 0.3);
    g.fillStyle = shadeHex(base, Math.min(1.45, lightness));
    g.beginPath();
    g.moveTo(3.4, 2.9);
    g.lineTo(ax, ay);
    g.lineTo(bx, by);
    g.closePath();
    g.fill();
  }
  if (kind === 2 || kind === 3) {
    g.fillStyle = 'rgba(255,255,240,0.85)';
    g.beginPath();
    g.arc(2.4, 2.0, 0.45, 0, Math.PI * 2);
    g.fill();
  }
  if (kind === 1) {
    // Ore: specks of metal in the rock.
    g.fillStyle = '#d6c7a8';
    for (let i = 0; i < 4; i++) g.fillRect(1.8 + hrand(i) * 3.4, 1.8 + hrand(i + 9) * 2.6, 0.4, 0.4);
  }
}

/** Marker over the worker being steered: a small downward chevron, tinted at draw time. */
function chevron(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(0.4, 0.4);
  g.lineTo(3.6, 0.4);
  g.lineTo(2.0, 2.6);
  g.closePath();
  g.fill();
}

/** The flag on a second base: a pole to stand on the ridge, and the team's cloth. 13 by 17. */
function banner(g: CanvasRenderingContext2D, team: string, wave: number): void {
  g.fillStyle = lin(g, 1.4, 0, 2.6, 0, [[0, '#d8b07a'], [1, '#7a5230']]);
  g.fillRect(1.5, 1.4, 1.1, 15.2);
  g.fillStyle = '#ffd35c';
  g.beginPath();
  g.arc(2.05, 1.3, 0.95, 0, Math.PI * 2);
  g.fill();
  const k = wave ? 1 : -1;
  g.fillStyle = team;
  g.beginPath();
  g.moveTo(2.6, 2.4);
  g.quadraticCurveTo(6, 2.4 - k, 9, 3);
  g.quadraticCurveTo(10.6, 3.4 + k * 0.5, 12, 2.9);
  g.lineTo(10.4, 5.9);
  g.lineTo(12, 8.8);
  g.quadraticCurveTo(9, 9.4 + k * 0.6, 6.5, 8.6);
  g.quadraticCurveTo(4.4, 8 - k * 0.5, 2.6, 8.7);
  g.closePath();
  g.fill();
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(5.8, 2.6, 1.3, 5.9);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.fillRect(3.2, 2.8, 1.4, 5.3);
}

/** Marker for a crew order's target: a small stake with a pennant, tinted at draw time. */
function pin(g: CanvasRenderingContext2D): void {
  g.fillStyle = '#e8e2d6';
  g.fillRect(1.0, 0.6, 0.45, 7.0);
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(1.45, 0.6);
  g.lineTo(4.6, 1.7);
  g.lineTo(1.45, 2.9);
  g.closePath();
  g.fill();
}

// --- packing into the atlas -------------------------------------------------

export interface ObjectSpec {
  name: string;
  /** World size of the sprite, matching the old pixel sprite's rect. */
  w: number;
  h: number;
  draw: (g: CanvasRenderingContext2D) => void;
  outline?: boolean;
}

export function objectSpecs(teamColors: readonly string[]): ObjectSpec[] {
  const specs: ObjectSpec[] = [];
  for (let t = 0; t < teamColors.length; t++) {
    for (let k = 0; k < 2; k++) specs.push({ name: `banner${t}_${k}`, w: 13, h: 17, draw: (g) => banner(g, teamColors[t], k) });
    for (let wv = 0; wv < 2; wv++) {
      specs.push({ name: `base${t}_${wv}`, w: 38, h: 34, draw: (g) => base(g, teamColors[t], wv) });
    }
  }
  specs.push({ name: 'foundry', w: 28, h: 21.33, draw: foundry });
  specs.push({ name: 'turbine', w: 16, h: 36, draw: turbine });
  specs.push({ name: 'lab', w: 26, h: 20, draw: lab });
  specs.push({ name: 'sawmill', w: 30, h: 20, draw: sawmill });
  specs.push({ name: 'saw', w: 8, h: 8, draw: saw });
  specs.push({ name: 'engine', w: 30, h: 30, draw: engine });
  specs.push({ name: 'flywheel', w: 10, h: 10, draw: flywheel });
  specs.push({ name: 'shroom', w: 9, h: 8, draw: shroom });
  for (const len of [16, 23, 30]) specs.push({ name: `trunk${len}`, w: len, h: 7.2, draw: (g) => trunk(g, len) });
  // In the hands, for the slot that shows what is carried.
  specs.push({ name: 'item8', w: 11, h: 5, draw: (g) => { g.scale(0.69, 0.69); trunk(g, 16); } });
  specs.push({ name: 'pump', w: 16, h: 18, draw: pump });
  specs.push({ name: 'battery', w: 14, h: 14, draw: battery });
  specs.push({ name: 'mast', w: 10, h: 31, draw: mast });
  specs.push({ name: 'noline', w: 13, h: 14, draw: (g) => { g.scale(1.55, 1.55); noline(g); } });
  specs.push({ name: 'chest', w: 11, h: 8.4, draw: chest });
  specs.push({ name: 'flint', w: 8.2, h: 8, draw: flint });
  for (let l = 0; l < 2; l++) specs.push({ name: `keg${l}`, w: 9, h: 13.4, draw: (g) => keg(g, l) });
  for (let f = 0; f < ROTOR_FRAMES; f++) {
    specs.push({ name: `rotor${f}`, w: 24, h: 24, draw: (g) => rotor(g, (f / ROTOR_FRAMES) * ((Math.PI * 2) / 3)) });
  }
  specs.push({ name: 'scaffold4', w: 30, h: 20, draw: (g) => scaffold(g, 30, 20) });
  specs.push({ name: 'scaffold10', w: 16, h: 34, draw: (g) => scaffold(g, 16, 34) });
  specs.push({ name: 'scaffold5', w: 14, h: 20, draw: (g) => scaffold(g, 14, 20) });
  specs.push({ name: 'lift', w: 15.33, h: 8.67, draw: lift });
  for (let l = 0; l < 2; l++) specs.push({ name: `catapult${l}`, w: 23, h: 19.2, draw: (g) => catapult(g, l) });
  specs.push({ name: 'balloon', w: 26, h: 48, draw: (g) => balloon(g) });
  specs.push({ name: 'basket', w: 12, h: 7, draw: (g) => basket(g) });
  specs.push({ name: 'boat', w: 24, h: 19, draw: (g) => boat(g) });
  for (let l = 0; l < 2; l++) specs.push({ name: `lorry${l}`, w: 18, h: 14.67, draw: (g) => lorry(g, l) });
  specs.push({ name: 'rail', w: 1.33, h: 32, draw: (g) => rail(g, 32), outline: false });
  for (let l = 0; l < 2; l++) specs.push({ name: `dyn${l}`, w: 7.33, h: 14, draw: (g) => dynamite(g, l) });
  for (let k = 0; k < 2; k++) {
    specs.push({ name: `hare${k}`, w: 10.5, h: 8.3, draw: (g) => hare(g, k) });
    specs.push({ name: `fish${k}`, w: 8.6, h: 6, draw: (g) => fish(g, k) });
    specs.push({ name: `gnawer${k}`, w: 16, h: 11, draw: (g) => gnawer(g, k) });
    specs.push({ name: `beetle${k}`, w: 8.2, h: 5.8, draw: (g) => beetle(g, k) });
    specs.push({ name: `bird${k}`, w: 7.2, h: 4, draw: (g) => bird(g, k), outline: false });
  }
  specs.push({ name: 'chevron', w: 4, h: 3, draw: chevron });
  specs.push({ name: 'pin', w: 5, h: 8, draw: pin });
  for (let k = 0; k < 8; k++) {
    const wood = k === 4;
    specs.push({ name: `item${k}`, w: wood ? 8.67 : 7.33, h: wood ? 5.67 : 6, draw: (g) => chunk(g, k) });
  }
  return specs;
}

/**
 * Draws every object into the atlas band starting at y0, packed into shelves,
 * and returns their rects. Each is drawn to a scratch canvas first and
 * stamped over a darkened, slightly grown copy of its silhouette.
 */
export function packObjects(g: CanvasRenderingContext2D, atlasSize: number, y0: number, specs: ObjectSpec[]): Record<string, Rect> {
  const out: Record<string, Rect> = {};
  const pad = 4;
  let x = 0;
  let y = y0;
  let shelf = 0;
  for (const sp of specs) {
    const w = Math.ceil(sp.w * OS);
    const h = Math.ceil(sp.h * OS);
    if (x + w + pad * 2 > atlasSize) {
      x = 0;
      y += shelf + pad * 2;
      shelf = 0;
    }
    const scratch = document.createElement('canvas');
    scratch.width = w;
    scratch.height = h;
    const s = scratch.getContext('2d')!;
    s.scale(OS, OS);
    sp.draw(s);
    const ox = x + pad;
    const oy = y + pad;
    if (sp.outline !== false) {
      const sil = document.createElement('canvas');
      sil.width = w;
      sil.height = h;
      const t = sil.getContext('2d')!;
      t.drawImage(scratch, 0, 0);
      t.globalCompositeOperation = 'source-in';
      t.fillStyle = OUTLINE;
      t.fillRect(0, 0, w, h);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        g.drawImage(sil, ox + Math.round(Math.cos(a) * 2), oy + Math.round(Math.sin(a) * 2));
      }
    }
    g.drawImage(scratch, ox, oy);
    out[sp.name] = { x: ox, y: oy, w, h, s: OS };
    x += w + pad * 2;
    if (h > shelf) shelf = h;
  }
  return out;
}
