import { describe, expect, it } from 'vitest';
import { TUNES, arrange, bars, chord, midi } from '../src/audio/tunes';

describe('the tunes', () => {
  it('know their notes and chords', () => {
    expect(midi('C4')).toBe(60);
    expect(midi('A4')).toBe(69);
    expect(midi('Bb5')).toBe(82);
    expect(chord('Am')).toEqual([9, 0, 4]);
    expect(chord('D')).toEqual([2, 6, 9]);
  });

  for (const tune of TUNES) {
    it(`${tune.name}: full bars, and every bar starts on a note of its chord`, () => {
      for (const part of [tune.a, tune.a2, tune.b]) {
        const chords = part.chords.split(' ');
        const words = part.melody.split('|').map((t) => t.trim().split(/\s+/));
        expect(words.length).toBe(8);
        expect(chords.length).toBe(8);
        words.forEach((bar) => expect(bar.reduce((n, word) => n + Number(word.split('/')[1]), 0)).toBe(tune.bar));
        bars(part.melody).forEach((bar, i) => {
          expect(chord(chords[i]), `${tune.name} bar ${i + 1}`).toContain(bar[0].note % 12);
          for (const t of bar) {
            expect(t.note).toBeGreaterThanOrEqual(67);
            expect(t.note).toBeLessThanOrEqual(86);
          }
        });
      }
    });

    it(`${tune.name}: is there above and below ground, from start to end`, () => {
      const { notes, length } = arrange(tune);
      expect(length).toBeGreaterThan(50);
      expect(length).toBeLessThan(200);
      for (const side of ['above', 'below'] as const) {
        const at = notes.filter((n) => n.where !== (side === 'above' ? 'below' : 'above')).map((n) => n.at);
        // Never silent for longer than a bar and a bit.
        for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeLessThan(tune.bar * tune.eighth * 1.1);
      }
      for (const n of notes) {
        expect(Number.isFinite(n.note + n.at + n.long + n.loud)).toBe(true);
        expect(n.at + n.long).toBeLessThanOrEqual(length + 0.001);
      }
    });
  }
});
