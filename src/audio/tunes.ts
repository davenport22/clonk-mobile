/**
 * The game's own tunes, as notes, and the small band that plays them.
 *
 * Everything here is original and written for this game. It is plain data and
 * plain functions, so a tune can be checked, or rendered to a file, without a
 * browser. music.ts turns the result into sound.
 *
 * A melody is written bar by bar: `G5/3` is a G held for three eighths, `-/2`
 * a rest of two. Each tune has two parts, a and b, played over the chords
 * written beside them; `a2` is how the first part ends the second time.
 */

export interface Tune {
  name: string;
  /** Eighths in a bar, and seconds to an eighth. */
  bar: number;
  eighth: number;
  /** How the band keeps time: a jig, a march, a waltz, or slowly. */
  feel: 'jig' | 'march' | 'waltz' | 'slow';
  a: Part;
  a2: Part;
  b: Part;
}

export interface Part {
  chords: string;
  melody: string;
}

export const TUNES: readonly Tune[] = [
  {
    name: 'First Shovel',
    bar: 6,
    eighth: 0.205,
    feel: 'jig',
    a: {
      chords: 'G G C G G Em C D',
      melody: 'D5/2 B4/1 G4/2 B4/1 | D5/3 G5/3 | E5/2 D5/1 C5/2 E5/1 | D5/4 -/2 | B4/2 C5/1 D5/2 B4/1 | E5/3 G5/2 E5/1 | C5/2 E5/1 D5/2 C5/1 | A4/4 -/2',
    },
    a2: {
      chords: 'G G C G Em C D G',
      melody: 'D5/2 B4/1 G4/2 B4/1 | D5/3 G5/3 | E5/2 D5/1 C5/2 E5/1 | D5/4 -/2 | E5/2 G5/1 B5/2 G5/1 | E5/2 D5/1 C5/2 A4/1 | A4/2 B4/1 C5/2 A4/1 | G4/4 -/2',
    },
    b: {
      chords: 'Em D C G Em D C D',
      melody: 'B4/2 E5/1 G5/3 | F#5/2 E5/1 D5/3 | E5/2 D5/1 C5/3 | D5/4 -/2 | B4/2 E5/1 G5/2 A5/1 | F#5/3 D5/3 | E5/2 C5/1 E5/2 G5/1 | F#5/2 E5/1 D5/3',
    },
  },
  {
    name: 'Long Way Home',
    bar: 8,
    eighth: 0.37,
    feel: 'slow',
    a: {
      chords: 'C G Am F C F G C',
      melody: 'G4/2 C5/2 E5/3 D5/1 | D5/4 B4/2 G4/2 | A4/2 C5/2 E5/3 G5/1 | F5/2 E5/1 D5/1 C5/4 | E5/3 D5/1 C5/2 G4/2 | A4/2 C5/2 F5/2 E5/2 | D5/3 E5/1 D5/2 B4/2 | C5/6 -/2',
    },
    a2: {
      chords: 'C G Am F C F G C',
      melody: 'G4/2 C5/2 E5/3 D5/1 | D5/4 G5/2 D5/2 | E5/2 A5/2 E5/3 G5/1 | F5/2 E5/1 D5/1 C5/4 | G5/3 E5/1 C5/2 E5/2 | F5/2 A5/2 F5/2 E5/2 | D5/3 E5/1 D5/2 B4/2 | C5/6 -/2',
    },
    b: {
      chords: 'Am F C G Am F G G',
      melody: 'E5/2 A5/3 G5/1 E5/2 | F5/2 A5/2 C6/2 A5/2 | G5/3 E5/1 C5/4 | D5/2 G5/2 F5/1 E5/1 D5/2 | C5/2 E5/2 A5/3 B5/1 | A5/2 F5/2 C5/4 | D5/2 E5/1 F5/1 G5/2 B5/2 | D6/2 B5/2 G5/4',
    },
  },
  {
    name: 'Lamp and Rope',
    bar: 8,
    eighth: 0.255,
    feel: 'march',
    a: {
      chords: 'Dm Dm C Dm F C Am Dm',
      melody: 'D5/1 -/1 D5/1 E5/1 F5/2 D5/2 | A4/2 D5/2 F5/1 E5/1 D5/2 | C5/1 -/1 C5/1 D5/1 E5/2 G5/2 | F5/1 E5/1 D5/4 -/2 | A5/2 G5/1 F5/1 C5/2 F5/2 | G5/2 E5/2 C5/2 E5/2 | E5/1 D5/1 C5/1 B4/1 A4/2 C5/2 | D5/6 -/2',
    },
    a2: {
      chords: 'Dm Dm C Dm F C Am Dm',
      melody: 'D5/1 -/1 D5/1 E5/1 F5/2 A5/2 | A5/2 F5/2 F5/1 E5/1 D5/2 | C5/1 -/1 C5/1 D5/1 E5/2 G5/2 | F5/1 E5/1 D5/4 -/2 | C6/2 A5/1 F5/1 C5/2 F5/2 | G5/2 E5/2 C5/2 E5/2 | E5/1 D5/1 C5/1 B4/1 A4/2 C5/2 | D5/6 -/2',
    },
    b: {
      chords: 'G Dm G Dm F G Am Am',
      melody: 'B4/2 D5/2 G5/3 F5/1 | A5/2 F5/2 D5/4 | B5/2 A5/1 G5/1 D5/2 G5/2 | F5/2 A5/2 D5/4 | C5/2 F5/2 A5/2 C6/2 | B5/2 G5/2 D5/2 G5/2 | E5/2 A5/2 C6/2 B5/2 | A5/6 -/2',
    },
  },
  {
    name: 'Sunday Above Ground',
    bar: 6,
    eighth: 0.225,
    feel: 'waltz',
    a: {
      chords: 'F F Bb F Dm Bb C C',
      melody: 'C5/2 F5/2 A5/2 | A5/1 G5/1 F5/4 | D5/2 F5/2 Bb5/2 | A5/4 F5/2 | F5/2 A5/2 D6/2 | D6/2 Bb5/2 F5/2 | E5/2 G5/2 Bb5/2 | G5/4 -/2',
    },
    a2: {
      chords: 'F F Bb F Bb Gm C F',
      melody: 'C5/2 F5/2 A5/2 | A5/1 G5/1 F5/4 | D5/2 F5/2 Bb5/2 | A5/4 F5/2 | F5/2 D5/2 Bb5/2 | G5/2 F5/2 D5/2 | E5/2 G5/2 E5/2 | F5/4 -/2',
    },
    b: {
      chords: 'Bb C Am Dm Gm C F C',
      melody: 'D5/3 F5/1 Bb5/2 | C6/2 Bb5/2 G5/2 | A5/3 C6/1 A5/2 | F5/2 A5/2 D5/2 | G5/2 Bb5/2 D6/2 | C6/2 Bb5/2 E5/2 | F5/2 A5/2 C6/2 | G5/4 -/2',
    },
  },
  {
    name: 'Embers',
    bar: 8,
    eighth: 0.41,
    feel: 'slow',
    a: {
      chords: 'Em C G D Em C Am B',
      melody: 'B4/4 E5/3 F#5/1 | G5/6 E5/2 | D5/4 B4/4 | A4/2 D5/2 F#5/4 | G5/3 F#5/1 E5/4 | C5/2 E5/2 G5/4 | A5/2 E5/2 C5/4 | B4/2 D#5/2 F#5/4',
    },
    a2: {
      chords: 'Em C G D Em C B Em',
      melody: 'B4/4 E5/3 F#5/1 | G5/6 E5/2 | D5/4 B4/4 | A4/2 D5/2 F#5/4 | G5/3 F#5/1 E5/4 | C5/2 E5/2 G5/4 | F#5/2 D#5/2 B4/4 | E5/6 -/2',
    },
    b: {
      chords: 'G D Em C G D C D',
      melody: 'D5/2 G5/2 B5/4 | A5/3 G5/1 F#5/4 | G5/2 E5/2 B4/4 | C5/2 E5/2 G5/4 | B5/4 D5/4 | F#5/2 A5/2 D5/4 | E5/2 G5/2 C6/4 | A5/4 F#5/4',
    },
  },
];

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function pitchClass(name: string): number {
  return STEP[name[0]] + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0);
}

/** `F#5` to its number on the keyboard, middle C being 60. */
export function midi(name: string): number {
  return pitchClass(name) + 12 * (Number(name[name.length - 1]) + 1);
}

/** Root, third and fifth of `Am` or `Bb`, as steps above C. */
export function chord(name: string): [number, number, number] {
  const minor = name.endsWith('m');
  const root = (pitchClass(minor ? name.slice(0, -1) : name) + 12) % 12;
  return [root, (root + (minor ? 3 : 4)) % 12, (root + 7) % 12];
}

export interface Tone {
  /** Eighths from the start of the bar, and held for. */
  at: number;
  long: number;
  note: number;
}

/** A melody by bars, rests left out. */
export function bars(melody: string): Tone[][] {
  return melody.split('|').map((text) => {
    const out: Tone[] = [];
    let at = 0;
    for (const word of text.trim().split(/\s+/)) {
      const [name, n] = word.split('/');
      const long = Number(n);
      if (name !== '-') out.push({ at, long, note: midi(name) });
      at += long;
    }
    return out;
  });
}

export type Instrument = 'pluck' | 'whistle' | 'bass' | 'bell' | 'pad' | 'shaker' | 'tap' | 'drum';

export interface Played {
  /** Seconds from the start of the tune. */
  at: number;
  long: number;
  note: number;
  loud: number;
  by: Instrument;
  /** Heard under the open sky, underground, or in both. */
  where: 'above' | 'below' | 'both';
}

/** The nearest note of a pitch class at or above a floor. */
const above = (pc: number, floor: number): number => floor + ((((pc - floor) % 12) + 12) % 12);

/** Which part, and who has the melody. */
const PLAN: ReadonlyArray<{ part: 'a' | 'a2' | 'b'; lead: 'pluck' | 'whistle' | 'both'; full: boolean }> = [
  { part: 'a', lead: 'pluck', full: false },
  { part: 'a2', lead: 'whistle', full: true },
  { part: 'b', lead: 'whistle', full: true },
  { part: 'a2', lead: 'both', full: true },
  { part: 'b', lead: 'pluck', full: false },
  { part: 'a2', lead: 'both', full: true },
];

/** Writes out a tune for the whole band, and how long it lasts in seconds. */
export function arrange(tune: Tune): { notes: Played[]; length: number } {
  const notes: Played[] = [];
  const { bar, eighth } = tune;
  let start = 0;
  const add = (by: Instrument, where: Played['where'], at: number, long: number, note: number, loud: number): void => {
    notes.push({ at: (start + at) * eighth, long: long * eighth, note, loud, by, where });
  };

  const backing = (name: string, full: boolean, index: number): void => {
    const [root, third, fifth] = chord(name);
    const low = above(root, 38);
    const mid = [above(root, 55), above(third, 55), above(fifth, 55)].sort((p, q) => p - q);
    const strum = (at: number, long: number, loud: number): void => mid.forEach((n, k) => add('pluck', 'above', at + k * 0.07, long, n, loud));

    // Below ground: long held chords, whatever the dance above.
    mid.forEach((n) => add('pad', 'below', 0, bar + 0.5, n, 0.34));
    add('bass', 'below', 0, bar, low, 0.5);

    if (tune.feel === 'jig') {
      add('bass', 'above', 0, 2.5, low, 0.85);
      add('bass', 'above', 3, 2.5, above(fifth, 38), 0.65);
      strum(2, 1, 0.26);
      strum(5, 1, 0.26);
      if (full) {
        for (let k = 0; k < 6; k++) add('shaker', 'above', k, 1, 60, k % 3 === 0 ? 0.42 : 0.2);
        add('drum', 'above', 0, 1, 40, 0.5);
        add('tap', 'above', 3, 1, 60, 0.4);
      }
    } else if (tune.feel === 'waltz') {
      add('bass', 'above', 0, 2, index % 2 === 0 ? low : above(fifth, 38), 0.85);
      strum(2, 1.6, 0.3);
      strum(4, 1.6, 0.24);
      if (full) {
        add('tap', 'above', 2, 1, 60, 0.24);
        add('tap', 'above', 4, 1, 60, 0.2);
        add('shaker', 'above', 5, 1, 60, 0.16);
      }
    } else if (tune.feel === 'march') {
      add('bass', 'above', 0, 1.6, low, 0.85);
      add('bass', 'above', 3, 0.9, low, 0.5);
      add('bass', 'above', 4, 1.6, above(fifth, 38), 0.75);
      add('bass', 'above', 7, 0.9, above(fifth, 38) - (index % 2 === 0 ? 0 : 2), 0.45);
      strum(2, 1, 0.28);
      strum(6, 1, 0.28);
      if (full) {
        add('drum', 'above', 0, 1, 40, 0.6);
        add('drum', 'above', 4, 1, 40, 0.45);
        add('tap', 'above', 2, 1, 60, 0.45);
        add('tap', 'above', 6, 1, 60, 0.45);
        for (let k = 1; k < 8; k += 2) add('shaker', 'above', k, 1, 60, 0.2);
      }
    } else {
      add('bass', 'above', 0, 4, low, 0.75);
      add('bass', 'above', 4, 4, above(fifth, 38), 0.5);
      // Rolled, one string after the other.
      const up = [mid[0], mid[1], mid[2], mid[0] + 12, mid[2], mid[1], mid[2], mid[1]];
      up.forEach((n, k) => add('pluck', 'above', k, 2.2, n, k === 0 ? 0.32 : 0.22));
      if (full) add('shaker', 'above', 4, 1, 60, 0.12);
    }
  };

  // Two bars of the band alone, so a tune walks in instead of starting.
  const opening = tune.a.chords.split(' ');
  for (let k = 0; k < 2; k++) {
    backing(opening[k], false, k);
    start += bar;
  }
  for (const { part, lead, full } of PLAN) {
    const { chords, melody } = tune[part];
    const lines = bars(melody);
    chords.split(' ').forEach((name, i) => {
      backing(name, full, i);
      for (const t of lines[i]) {
        const accent = t.at === 0 ? 1 : 0.84;
        if (lead !== 'whistle') add('pluck', 'above', t.at, t.long + 1, t.note, 0.72 * accent);
        if (lead !== 'pluck') add('whistle', 'above', t.at, t.long * 0.94, t.note, (lead === 'both' ? 0.34 : 0.46) * accent);
        // Underground only the bones of the melody are left, on bells.
        if (t.at === 0 || t.long >= 3) add('bell', 'below', t.at, t.long + 4, t.note, 0.5 * accent);
      }
      start += bar;
    });
  }
  // A last chord to land on.
  const home = tune.a2.chords.split(' ').pop()!;
  const [root, third, fifth] = chord(home);
  [above(root, 38), above(root, 55), above(third, 55), above(fifth, 55), above(root, 67)].forEach((n, k) =>
    add(k === 0 ? 'bass' : 'pluck', 'both', k * 0.25, bar, n, k === 0 ? 0.8 : 0.4));
  start += bar * 2;
  notes.sort((p, q) => p.at - q.at);
  return { notes, length: start * eighth };
}
