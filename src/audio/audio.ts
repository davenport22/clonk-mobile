import { Music } from './music';

const SOUND_KEY = 'undermine.sound';
const MUSIC_KEY = 'undermine.music';
const LOUD = 0.35;

function stored(key: string): boolean {
  try {
    return localStorage.getItem(key) !== '0';
  } catch {
    return true;
  }
}

/**
 * Tiny synthesised sound bank. No audio files: nothing to license, nothing to
 * download, and the AudioContext is unlocked on the Join tap because iOS
 * refuses to start audio without a user gesture (PRD 6.7).
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastDig = 0;
  private lastStep = 0;
  enabled = stored(SOUND_KEY);
  /** Whether the tunes play. Sound off silences them too. */
  tunes = stored(MUSIC_KEY);
  private music: Music | null = null;
  /** Where the next sounds come from: loudness and side, from the camera. */
  private near = 1;
  private side = 0;
  private wind: GainNode | null = null;
  private cave: GainNode | null = null;
  private rainy: GainNode | null = null;
  private loops: AudioBufferSourceNode[] = [];
  private nextCall = 0;

  setEnabled(on: boolean): void {
    this.enabled = on;
    try {
      localStorage.setItem(SOUND_KEY, on ? '1' : '0');
    } catch {
      // The choice lasts for this round.
    }
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(on ? LOUD : 0, this.ctx.currentTime, 0.05);
  }

  setTunes(on: boolean): void {
    this.tunes = on;
    try {
      localStorage.setItem(MUSIC_KEY, on ? '1' : '0');
    } catch {
      // The choice lasts for this round.
    }
    this.music?.setOn(on);
  }

  /** The tune being played, or nothing. */
  get tune(): string {
    return this.music?.playing ?? '';
  }

  /** Sounds after this come from there: -1..1 across the view, distance in views. */
  from(side: number, distance: number): void {
    this.side = Math.max(-0.8, Math.min(0.8, side));
    this.near = distance <= 1 ? 1 : Math.max(0, 1 - (distance - 1) * 0.7);
  }

  /** Sounds after this are right here: the interface, or your own worker. */
  here(): void {
    this.side = 0;
    this.near = 1;
  }

  /** The way out: panned to its side, softer with distance. */
  private out(): AudioNode {
    const ctx = this.ctx!;
    if (this.side === 0 || !ctx.createStereoPanner) return this.master!;
    const pan = ctx.createStereoPanner();
    pan.pan.value = this.side;
    pan.connect(this.master!);
    return pan;
  }

  /** Air: wind and birds outside, a low hush and drips below ground. */
  private startAir(): void {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let v = 0;
    for (let i = 0; i < len; i++) {
      v = (v + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      // Fade the seam, so the loop has no click.
      d[i] = v * 3.5 * Math.min(1, i / 4000, (len - i) / 4000);
    }
    const layer = (type: BiquadFilterType, freq: number, rate: number): GainNode => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.value = rate;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master!);
      src.start();
      this.loops.push(src);
      return g;
    };
    this.wind = layer('bandpass', 420, 1);
    this.cave = layer('lowpass', 130, 0.6);
    this.rainy = layer('highpass', 1500, 2);
  }

  /** Called every so often with the surroundings: depth 0 outside to 1 deep down. */
  air(depth: number, wind: number, rain: boolean): void {
    if (!this.ctx || !this.wind || !this.cave || !this.rainy) return;
    const t = this.ctx.currentTime;
    this.music?.depth(depth);
    // The wind steps back while there is music, and has the pauses to itself.
    const room = this.tune === '' ? 1 : 0.4;
    this.wind.gain.setTargetAtTime((0.12 + wind * 0.3) * (1 - depth) * room, t, 0.8);
    this.cave.gain.setTargetAtTime(depth * 0.5 * room, t, 0.8);
    this.rainy.gain.setTargetAtTime(rain ? 1.6 * (1 - depth * 0.8) : 0, t, 0.8);
    if (!this.enabled || t < this.nextCall) return;
    const first = this.nextCall === 0;
    this.nextCall = t + 4 + Math.random() * 9;
    if (first) return;
    this.from(Math.random() * 1.6 - 0.8, 1);
    if (depth > 0.6) this.tone(1100 + Math.random() * 500, 0.09, 'sine', 0.07, 1.5);
    else if (depth < 0.2 && !rain) {
      const f = 2300 + Math.random() * 900;
      const n = 2 + Math.floor(Math.random() * 3);
      for (let k = 0; k < n; k++) this.tone(f * (1 + k * 0.06), 0.08, 'sine', 0.045, 1.25, k * 0.13);
    }
    this.here();
  }

  /** Stops everything for good; a new round makes its own. */
  close(): void {
    this.music?.stop();
    this.music = null;
    for (const l of this.loops) l.stop();
    this.loops = [];
    void this.ctx?.close();
    this.ctx = null;
  }

  /** Hushes the world while the game is paused. */
  suspend(on: boolean): void {
    if (on) void this.ctx?.suspend();
    else void this.ctx?.resume();
  }

  step(hard: boolean): void {
    const now = performance.now();
    if (now - this.lastStep < 120) return;
    this.lastStep = now;
    this.thud(0.05, hard ? 1500 : 620, hard ? 0.1 : 0.13);
  }

  /** A goal is met: three rising notes. */
  goal(): void {
    this.here();
    [523, 659, 880].forEach((f, i) => this.tone(f, 0.26, 'triangle', 0.22, 1, i * 0.1));
  }

  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = this.enabled ? LOUD : 0;
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.master = master;

    const len = Math.floor(ctx.sampleRate * 0.3);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
    this.startAir();
    this.music = new Music(ctx, master, this.tunes);
    this.music.start();
    void ctx.resume();
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, slide = 1, delay = 0): void {
    if (!this.enabled || !this.ctx || !this.master || this.near <= 0) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide !== 1) osc.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * this.near, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.out());
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private thud(dur: number, freq: number, gain: number): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noise || this.near <= 0) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain * this.near, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(this.out());
    src.start(t);
    src.stop(t + dur);
  }

  dig(material = 1): void {
    const now = performance.now();
    if (now - this.lastDig < 70) return;
    this.lastDig = now;
    if (material === 11) {
      // Wood: a woody knock rather than a gritty scrape.
      this.tone(180 + Math.random() * 60, 0.09, 'triangle', 0.22, 0.6);
      this.thud(0.06, 1600, 0.25);
    } else if (material === 2 || material === 8) {
      this.thud(0.09, 2600 + Math.random() * 800, 0.42);
    } else {
      this.thud(0.11, 900 + Math.random() * 500, 0.5);
    }
  }

  /** Explosion: a body of low noise with a falling tone under it. */
  explode(): void {
    this.thud(0.85, 420, 1.0);
    this.tone(90, 0.55, 'sawtooth', 0.3, 0.35);
    this.thud(0.5, 900, 0.35);
  }

  fuse(): void {
    this.tone(1400, 0.05, 'square', 0.05, 1.4);
  }

  hurt(): void {
    this.thud(0.09, 500, 0.4);
    this.tone(220, 0.1, 'square', 0.12, 0.7);
  }

  die(): void {
    [330, 262, 196, 147].forEach((f, i) =>
      this.tone(f, 0.22, 'triangle', 0.2, 1, i * 0.09),
    );
  }

  /** Shovel on bone. Short, dry, unmistakable. */
  /** The arm of a catapult hits its bar. */
  fling(): void {
    this.thud(0.16, 700, 0.7);
    this.tone(150, 0.2, 'triangle', 0.25, 0.5);
  }

  clang(): void {
    this.thud(0.07, 1800, 0.45);
    this.tone(320, 0.08, 'square', 0.16, 0.5);
  }

  load(): void {
    this.thud(0.07, 1200, 0.28);
  }

  place(): void {
    this.thud(0.14, 600, 0.35);
    this.tone(150, 0.12, 'triangle', 0.14, 1.3);
  }

  /** A tree hits the ground: a groan, then the thump. */
  timber(): void {
    this.thud(0.5, 320, 0.7);
    this.tone(70, 0.3, 'sine', 0.3, 0.6);
  }

  saw(): void {
    this.thud(0.2, 3400, 0.09);
    this.tone(410, 0.2, 'sawtooth', 0.02, 1.15);
  }

  wreck(): void {
    this.thud(0.6, 700, 0.6);
    this.tone(130, 0.4, 'square', 0.16, 0.5);
  }

  deposit(): void {
    this.tone(660, 0.1, 'triangle', 0.3);
    this.tone(990, 0.16, 'triangle', 0.26, 1, 0.07);
  }

  build(): void {
    this.tone(180, 0.22, 'square', 0.16, 1.6);
  }

  splash(): void {
    this.thud(0.24, 2400, 0.34);
  }

  deny(): void {
    this.tone(150, 0.12, 'sawtooth', 0.14, 0.6);
  }

  over(win: boolean): void {
    if (win) {
      [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.24, 'triangle', 0.24, 1, i * 0.11));
    } else {
      [440, 349, 262].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.2, 1, i * 0.14));
    }
  }
}
