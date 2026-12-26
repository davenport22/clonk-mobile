import { MODE } from '../data/config';
import * as Fx from '../fx/fx';
import { EK, type World } from './world';

/**
 * Power lines.
 *
 * In a settlement power goes where a line goes. Lines hang themselves between
 * a team's machines that stand near enough, each to its nearest neighbour, and
 * a mast carries one further. Which machines hang together follows from where
 * they stand, so there is nothing to save, and a mast blown up cuts the line.
 *
 * Rounds against a rival are too short for this: there everything a team owns
 * hangs together, as it always did.
 */

/** How far a line spans between two machines, and with a mast at one end, in cells. */
export const SPAN = 140;
export const MAST_SPAN = 220;

const WIRED = new Uint8Array(32);
for (const k of [EK.FOUNDRY, EK.LAB, EK.ELEVATOR, EK.PUMP, EK.TURBINE, EK.ENGINE, EK.BATTERY, EK.MAST]) WIRED[k] = 1;

export function wired(kind: number): boolean {
  return WIRED[kind] === 1;
}

export interface Grid {
  /** Entity ids, oldest first. */
  nodes: number[];
  /** For each node, which net it belongs to. */
  net: number[];
  /** Pairs of entity ids with a line between them. */
  lines: number[];
}

/** Squared distance if a line spans it, else -1. */
export function spans(w: World, id: number, kind: number, x: number, y: number): number {
  const dx = Fx.floor(w.ents.x[id]) - x;
  const dy = Fx.floor(w.ents.y[id]) - y;
  const far = kind === EK.MAST || w.ents.kind[id] === EK.MAST ? MAST_SPAN : SPAN;
  const d = dx * dx + dy * dy;
  return d <= far * far ? d : -1;
}

/** The team's machines, which of them hang together, and the shortest lines that do it. */
export function gridOf(w: World, team: number): Grid {
  const e = w.ents;
  const nodes: number[] = [];
  for (let i = 0; i < w.entCount; i++) if (WIRED[e.kind[i]] === 1 && e.team[i] === team) nodes.push(i);
  const n = nodes.length;
  const lines: number[] = [];
  if (w.mode !== MODE.SETTLE) return { nodes, net: nodes.map(() => 0), lines };

  const net: number[] = nodes.map(() => -1);
  // For each machine still loose: how near the growing net has come, and by whom.
  const near: number[] = nodes.map(() => -1);
  const from: number[] = nodes.map(() => -1);
  let nets = 0;
  for (let s = 0; s < n; s++) {
    if (net[s] >= 0) continue;
    for (let k = 0; k < n; k++) near[k] = -1;
    let at = s;
    while (at >= 0) {
      net[at] = nets;
      if (at !== s) lines.push(nodes[from[at]], nodes[at]);
      const id = nodes[at];
      const x = Fx.floor(e.x[id]);
      const y = Fx.floor(e.y[id]);
      let next = -1;
      for (let k = 0; k < n; k++) {
        if (net[k] >= 0) continue;
        const d = spans(w, nodes[k], e.kind[id], x, y);
        if (d >= 0 && (near[k] < 0 || d < near[k])) {
          near[k] = d;
          from[k] = at;
        }
        if (near[k] >= 0 && (next < 0 || near[k] < near[next])) next = k;
      }
      at = next;
    }
    nets++;
  }
  return { nodes, net, lines };
}

/** Whether a machine hangs on a line with a turbine, an engine or a battery on it. */
export function onLine(w: World, g: Grid, id: number): boolean {
  const mine = g.net[g.nodes.indexOf(id)];
  return g.nodes.some((o, k) => g.net[k] === mine && (w.ents.kind[o] === EK.TURBINE || w.ents.kind[o] === EK.ENGINE || w.ents.kind[o] === EK.BATTERY));
}
