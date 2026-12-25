/**
 * Plays the tunes in tunes.ts.
 *
 * The instruments are computed once into short recordings, so a note costs a
 * phone no more than playing a sample. The band has two halves that run in
 * step, one for the surface and one for below ground, and how deep the worker
 * stands decides how much of each is heard.
 */

import { TUNES, arrange, type Instrument, type Played } from './tunes';

/** Seconds written ahead: enough for a tab whose timers are held back. */
const AHEAD = 1.6;
/** Quiet between two tunes, at least and at most: the world gets a word in. */
const REST = [9, 20];
/** Overall loudness beside the sound effects. */
const LEVEL = 0.8;

/** A recording and the note it was made at. */
interface Sample {
  buf: AudioBuffer;
  note: number;
}

const hertz = (note: number): number => 440 * Math.pow(2, (note - 69) / 12);

export class Music {
  private readonly above: GainNode;
  private readonly below: GainNode;
  private readonly bus: GainNode;
  private readonly bank: Record<Instrument, Sample[]>;
  private queue: Played[] = [];
  private from = 0;
  private until = 0;
  private order: number[] = [];
  private timer = 0;
  private live = new Set<AudioBufferSourceNode>();
  /** What is being played, for whoever wants to know. */
  playing = '';

  constructor(private readonly ctx: BaseAudioContext, out: AudioNode, private on: boolean) {
    this.bus = ctx.createGain();
    this.bus.gain.value = on ? LEVEL : 0;
    this.bus.connect(out);
    this.above = ctx.createGain();
    this.below = ctx.createGain();
    this.below.gain.value = 0;
    this.above.connect(this.bus);
    this.below.connect(this.bus);
    // Below ground every note comes back off the rock, duller each time.
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.41;
    const back = ctx.createGain();
    back.gain.value = 0.42;
    const dull = ctx.createBiquadFilter();
    dull.type = 'lowpass';
    dull.frequency.value = 1500;
    this.below.connect(echo).connect(dull).connect(back).connect(echo);
    back.connect(this.bus);
    this.bank = instruments(ctx);
  }

  /** Begins, a moment after the round does. */
  start(): void {
    this.until = this.ctx.currentTime + 1.2;
    this.timer = window.setInterval(() => this.write(), 300);
  }

  stop(): void {
    window.clearInterval(this.timer);
    this.hush();
  }

  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.bus.gain.setTargetAtTime(on ? LEVEL : 0, this.ctx.currentTime, 0.15);
    if (!on) this.hush();
    else this.until = this.ctx.currentTime + 0.5;
  }

  /** 0 under the open sky to 1 deep down. */
  depth(d: number): void {
    const t = this.ctx.currentTime;
    // Equal power, so the change over does not dip.
    const s = Math.max(0, Math.min(1, (d - 0.25) / 0.6));
    this.above.gain.setTargetAtTime(Math.cos((s * Math.PI) / 2) * 0.94 + 0.06, t, 1.4);
    this.below.gain.setTargetAtTime(Math.sin((s * Math.PI) / 2), t, 1.4);
  }

  private hush(): void {
    this.queue = [];
    this.playing = '';
    for (const s of this.live) s.stop(this.ctx.currentTime + 0.4);
    this.live.clear();
  }

  private write(): void {
    if (!this.on) return;
    const now = this.ctx.currentTime;
    if (this.queue.length === 0) {
      if (now < this.until) return;
      if (this.order.length === 0) {
        this.order = TUNES.map((_, i) => i).sort(() => Math.random() - 0.5);
        // The first of all is the one that sets the tone.
        if (this.from === 0) this.order = [0, ...this.order.filter((i) => i !== 0)];
      }
      const tune = TUNES[this.order.shift()!];
      const { notes, length } = arrange(tune);
      this.queue = notes;
      this.from = now + 0.15;
      this.until = this.from + length + REST[0] + Math.random() * (REST[1] - REST[0]);
      this.playing = tune.name;
    }
    let n = 0;
    while (n < this.queue.length && this.from + this.queue[n].at < now + AHEAD) {
      const p = this.queue[n++];
      // Late, after a stall: leave it out rather than play a heap at once.
      if (this.from + p.at > now - 0.05) this.play(p, this.from + p.at);
    }
    this.queue.splice(0, n);
    if (this.queue.length === 0) this.playing = '';
  }

  /** One note. Public for rendering a tune to a file. */
  play(p: Played, at: number): void {
    const { ctx } = this;
    const t = Math.max(ctx.currentTime, at + (Math.random() - 0.5) * 0.012);
    let best = this.bank[p.by][0];
    for (const s of this.bank[p.by]) if (Math.abs(s.note - p.note) < Math.abs(best.note - p.note)) best = s;
    const src = ctx.createBufferSource();
    src.buffer = best.buf;
    src.playbackRate.value = hertz(p.note) / hertz(best.note);
    const g = ctx.createGain();
    const loud = p.loud * (0.94 + Math.random() * 0.12);
    const soft = p.by === 'pad' ? 0.5 : p.by === 'whistle' ? 0.035 : 0.002;
    const off = p.by === 'pad' ? 0.9 : p.by === 'whistle' ? 0.08 : 0.16;
    const end = t + Math.max(soft + 0.03, p.long);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(loud, t + soft);
    g.gain.setValueAtTime(loud, end);
    g.gain.linearRampToValueAtTime(0, end + off);
    src.connect(g);
    if (p.where !== 'below') g.connect(this.above);
    if (p.where !== 'above') g.connect(this.below);
    src.start(t);
    src.stop(end + off + 0.02);
    this.live.add(src);
    src.onended = () => {
      this.live.delete(src);
      g.disconnect();
    };
  }
}

/** Computes every instrument once. */
function instruments(ctx: BaseAudioContext): Record<Instrument, Sample[]> {
  const rate = ctx.sampleRate;
  const make = (note: number, secs: number, fill: (d: Float32Array, hz: number) => void, peak = 0.8): Sample => {
    const buf = ctx.createBuffer(1, Math.floor(rate * secs), rate);
    const d = buf.getChannelData(0);
    fill(d, hertz(note));
    let top = 0;
    for (const v of d) top = Math.max(top, Math.abs(v));
    const tail = Math.min(d.length, Math.floor(rate * 0.03));
    for (let i = 0; i < d.length; i++) d[i] *= (peak / (top || 1)) * Math.min(1, (d.length - i) / tail);
    return { buf, note };
  };

  // A plucked string: a burst of noise going round a loop that dulls it. The
  // loop's length is not a whole number, so it reads between two values, or
  // the high strings would be out of tune.
  const string = (keep: number, bright: number) => (d: Float32Array, hz: number): void => {
    const loop = rate / hz - 0.5;
    const whole = Math.floor(loop);
    const part = loop - whole;
    let last = 0;
    for (let i = 0; i <= whole; i++) {
      last += (Math.random() * 2 - 1 - last) * bright;
      // Plucked a fifth of the way along, which is what makes it sound like wood and gut.
      d[i] = last;
    }
    const at = Math.floor(whole / 5);
    for (let i = whole; i >= at; i--) d[i] -= d[i - at] * 0.7;
    let old = 0;
    for (let i = whole + 1; i < d.length; i++) {
      const v = d[i - whole] * (1 - part) + d[i - whole - 1] * part;
      d[i] = (v + old) * 0.5 * keep;
      old = v;
    }
  };

  // A wooden whistle: few overtones, a little breath, and a waver that comes in late.
  const whistle = (d: Float32Array, hz: number): void => {
    let ph = 0;
    let air = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / rate;
      const waver = Math.min(1, Math.max(0, (t - 0.25) / 0.4)) * Math.sin(t * 2 * Math.PI * 5.1);
      ph += (hz * (1 + waver * 0.0045 - 0.012 * Math.exp(-t * 40)) * 2 * Math.PI) / rate;
      air += (Math.random() * 2 - 1 - air) * 0.35;
      d[i] = (Math.sin(ph) + 0.22 * Math.sin(2 * ph) + 0.13 * Math.sin(3 * ph) + 0.03 * Math.sin(5 * ph)) * (1 + waver * 0.08) + air * (0.05 + 0.5 * Math.exp(-t * 35));
    }
  };

  const bell = (d: Float32Array, hz: number): void => {
    const over: Array<[number, number, number]> = [[1, 1, 1.5], [2.0, 0.35, 2.4], [2.76, 0.28, 4], [5.4, 0.12, 8]];
    for (let i = 0; i < d.length; i++) {
      const t = i / rate;
      for (const [k, a, fade] of over) d[i] += a * Math.sin(2 * Math.PI * hz * k * t) * Math.exp(-t * fade);
      d[i] *= Math.min(1, t / 0.004);
    }
  };

  const pad = (d: Float32Array, hz: number): void => {
    for (let i = 0; i < d.length; i++) {
      const t = i / rate;
      for (const off of [-0.0022, 0.0019]) {
        const p = 2 * Math.PI * hz * (1 + off) * t;
        d[i] += Math.sin(p) + 0.3 * Math.sin(2 * p) + 0.16 * Math.sin(3 * p) + 0.05 * Math.sin(4 * p);
      }
    }
  };

  const hiss = (fade: number) => (d: Float32Array): void => {
    let low = 0;
    for (let i = 0; i < d.length; i++) {
      const n = Math.random() * 2 - 1;
      low += (n - low) * 0.5;
      const t = i / rate;
      d[i] = (n - low) * Math.min(1, t / 0.012) * Math.exp(-t * fade);
    }
  };
  const knock = (hz: number, fade: number, slide: number) => (d: Float32Array): void => {
    let ph = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / rate;
      ph += (2 * Math.PI * hz * (1 + slide * Math.exp(-t * 45))) / rate;
      d[i] = Math.sin(ph) * Math.exp(-t * fade) + (Math.random() * 2 - 1) * 0.35 * Math.exp(-t * 220);
    }
  };

  return {
    pluck: [55, 62, 69, 76, 83].map((n) => make(n, 2, string(0.9965, 0.62), 0.7)),
    bass: [38, 45].map((n) => make(n, 2.2, string(0.997, 0.16), 0.9)),
    whistle: [67, 74, 81].map((n) => make(n, 3.2, whistle, 0.5)),
    bell: [64, 72, 80].map((n) => make(n, 2.6, bell, 0.6)),
    pad: [58, 66].map((n) => make(n, 5.5, pad, 0.4)),
    // Struck things sound at one pitch: their note is always the one asked for.
    shaker: [make(60, 0.12, hiss(38), 0.35)],
    tap: [make(60, 0.16, knock(780, 42, 0.25), 0.5)],
    drum: [make(40, 0.5, knock(74, 11, 0.9), 0.9)],
  };
}
