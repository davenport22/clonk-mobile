import type { SpriteBatch } from './sprites';

const MAX = 1100;

/** What a particle looks like. */
export const BIT = { CRUMB: 0, PUFF: 1, SPARK: 2, DROP: 3, LEAF: 4, SPLINTER: 5 } as const;

/** Render-only effect particles. Never read by the simulation, so floats are fine. */
export class Particles {
  private x = new Float32Array(MAX);
  private y = new Float32Array(MAX);
  private vx = new Float32Array(MAX);
  private vy = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private full = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private col = new Uint8Array(MAX * 3);
  private grav = new Float32Array(MAX);
  private drag = new Float32Array(MAX);
  private turn = new Float32Array(MAX);
  private spin = new Float32Array(MAX);
  /** One of BIT. */
  private kind = new Uint8Array(MAX);
  private next = 0;

  spawn(
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    size: number,
    rgb: readonly number[],
    grav = 60,
    kind = 0,
    drag = 0,
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.life[i] = life;
    this.full[i] = life;
    this.size[i] = size;
    this.grav[i] = grav;
    this.kind[i] = kind;
    this.drag[i] = drag;
    this.turn[i] = Math.random() * 6.28;
    this.spin[i] = (Math.random() - 0.5) * (kind === BIT.LEAF ? 6 : 18);
    this.col[i * 3] = rgb[0];
    this.col[i * 3 + 1] = rgb[1];
    this.col[i * 3 + 2] = rgb[2];
  }

  burst(
    x: number,
    y: number,
    count: number,
    speed: number,
    life: number,
    size: number,
    rgb: readonly number[],
    grav = 60,
    kind = 0,
    drag = 0,
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.spawn(
        x,
        y,
        Math.cos(a) * s,
        Math.sin(a) * s,
        life * (0.6 + Math.random() * 0.6),
        size,
        rgb,
        grav,
        kind,
        drag,
      );
    }
  }

  /** `solid` says whether there is ground at a world point: bits bounce off it, drops end there. */
  update(dt: number, solid: (x: number, y: number) => boolean): void {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.vy[i] += this.grav[i] * dt;
      if (this.drag[i] > 0) {
        const k = 1 - this.drag[i] * dt;
        this.vx[i] *= k;
        this.vy[i] *= k;
      }
      const nx = this.x[i] + this.vx[i] * dt;
      const ny = this.y[i] + this.vy[i] * dt;
      const kind = this.kind[i];
      // What starts inside the ground, like the crumbs of a stroke, may leave it.
      if (kind !== BIT.PUFF && kind !== BIT.SPARK && solid(nx, ny) && !solid(this.x[i], this.y[i])) {
        if (kind === BIT.DROP) {
          this.life[i] = 0;
          continue;
        }
        const floor = solid(this.x[i], ny);
        this.vy[i] *= floor ? -0.3 : 1;
        this.vx[i] *= floor ? 0.55 : -0.35;
        this.spin[i] *= 0.3;
        continue;
      }
      this.x[i] = nx;
      this.y[i] = ny;
    }
  }

  draw(batch: SpriteBatch): void {
    const sp = batch.atlas.sprites;
    const crumbs = [sp.crumb0, sp.crumb1, sp.crumb2, sp.crumb3];
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      const t = this.life[i] / this.full[i];
      const kind = this.kind[i];
      const r = this.col[i * 3];
      const g = this.col[i * 3 + 1];
      const b = this.col[i * 3 + 2];
      const x = this.x[i];
      const y = this.y[i];
      if (kind === BIT.PUFF) {
        // Puffs spread as they fade, and turn a little.
        const s = this.size[i] * (1.5 - 0.7 * t);
        // Smoke gathers before it thins; a puff of fire is there at once.
        const come = this.full[i] > 1 ? Math.min(1, (1 - t) * 6) : 1;
        batch.turned(sp.puff, x, y, s, s, this.turn[i], r, g, b, Math.round(t * come * 0.8 * 255));
        continue;
      }
      if (kind === BIT.SPARK) {
        const s = this.size[i] * (0.7 + 0.9 * t);
        batch.turned(sp.spark, x, y, s, s, 0, r, g, b, Math.round(Math.min(1, t * 1.6) * 255));
        continue;
      }
      // Solid bits keep their size and colour until just before the end.
      const a = Math.round(Math.min(1, t * 4) * 255);
      if (kind === BIT.DROP) {
        const v = Math.hypot(this.vx[i], this.vy[i]);
        const s = this.size[i];
        batch.turned(sp.drop, x, y, s * (0.9 + v / 90), s * 0.8, Math.atan2(this.vy[i], this.vx[i]), r, g, b, a);
        continue;
      }
      const s = this.size[i] * (0.65 + 0.6 * ((i * 7) % 11) / 10);
      const rect = kind === BIT.LEAF ? sp.leaf : kind === BIT.SPLINTER ? sp.splinter : crumbs[i & 3];
      const ang = this.turn[i] + this.spin[i] * (this.full[i] - this.life[i]);
      // A leaf flutters: it shows its edge now and then.
      const thin = kind === BIT.LEAF ? 0.35 + 0.65 * Math.abs(Math.cos(ang * 2)) : 1;
      batch.turned(rect, x, y, s, s * thin, ang, r, g, b, a);
    }
  }
}
