import { MODE } from '../data/config';
import type { World } from '../sim/world';

/**
 * Day and night over a settlement. Only light: the rules know nothing of it.
 * Rounds against the clock stay in daylight, where nobody has to squint.
 */

/** Ticks from one morning to the next, and the parts of it at which dusk and dawn begin and end. */
export const DAY = 10800;
const DUSK = 0.62;
const DARK = 0.71;
const DAWN = 0.91;

export interface Daylight {
  /** 0 by day, 1 in the middle of the night. */
  night: number;
  /** How red the light is: 1 as the sun touches the horizon. */
  glow: number;
  /** The way of the sun across the sky, 0 to 1, and after it that of the moon. */
  sun: number;
  moon: number;
}

const ease = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function daylight(w: World): Daylight {
  if (w.mode !== MODE.SETTLE) return { night: 0, glow: 0, sun: 0.72, moon: 0 };
  // It begins in the forenoon.
  const t = ((w.tick + DAY * 0.12) % DAY) / DAY;
  const night = t < 0.5 ? 0 : ease(DUSK, DARK, t) * (1 - ease(DAWN, 1, t));
  const bell = (c: number, wide: number): number => Math.max(0, 1 - Math.abs(t - c) / wide);
  return { night, glow: Math.max(bell(0.655, 0.06), bell(0.965, 0.05)), sun: t / 0.69, moon: (t - 0.68) / 0.27 };
}
