import { daylight, type Daylight } from './daytime';
import { BTN } from "../sim/input";
import { coldness } from '../sim/season';
import { burnOf } from '../sim/skill';
import { SIZE } from '../sim/settle';
import { BURNS } from '../sim/explode';
import { FIND, LOOSE } from '../sim/finds';
import { dragged, onSaw, trunkAt, trunkLength } from '../sim/trunk';
import * as Fx from "../fx/fx";
import {
  CLONK_HP,
  ELEVATOR_LEN,
  FUSE_TICKS,
  GRID_H,
  GRID_W,
  MAX_ENTITIES,
  MODE,
  TREE_FALL_TICKS,
} from "../data/config";
import { LIQUID, SOLID, MAT, PALETTE } from "../data/materials";
import { lorryAt } from "../sim/lorry";
import { catapultAt, shotOf, wound } from "../sim/catapult";
import { boatUnder } from "../sim/boat";
import { byHand, EF, EK, EV, FLAG_ON, lorryLoad, type World } from "../sim/world";
import { Forest, treeAtlas } from "./trees";
import { TEAM_COLORS_RGB, buildAtlas } from "./atlas";
import { WF, WN } from "./worker";
import { ROTOR_FRAMES } from "./objects";
import { GEAR, hasGear } from "../sim/gear";
import { hasLoam, loamCells } from "../sim/loam";
import { SPECIES } from "../sim/animal";
import { gridOf, onLine, spans, wired } from "../sim/wires";
import { HOSE, hoseEnd, hoseHeldEnd, hoseHolder } from "../sim/hose";
import { BOMB_WARN, HAZARD } from "../sim/hazard";
import { CONSUMERS, costOf, lacks, openSite, powered, raining, wind } from "../sim/settle";

/** Shovel stroke: drive in, lever, pull back, lever. */
import { Camera } from "./camera";
import { createContext, holding, release } from "./gl";
import { BIT, Particles } from "./particles";
import { SpriteBatch } from "./sprites";
import { PostFx } from "./post";
import { MAX_LIGHTS, TerrainRenderer, type Light } from "./terrain";

export interface FrameView {
  /** Whether the local player has loam in hand. */
  loam: boolean;
  /** Where the local player leans with something a catapult could fling, or null. */
  arc: [number, number] | null;
  /** Entity id of the clonk the camera follows, or -1. */
  localEnt: number;
  /** The local player's slot, for drawing their crew's orders. */
  localPlayer: number;
  /** Client-side predicted position of the local clonk, in world pixels. */
  predictX: number;
  predictY: number;
  usePredicted: boolean;
  /** Interpolation weight between the previous and the current tick. */
  alpha: number;
  /** Desktop aim point in world pixels, and whether to draw a reticle for it. */
  aimX: number;
  aimY: number;
  showAim: boolean;
}

const GOLD_RGB = [0xf2, 0xc1, 0x4e];
const WHITE = [0xf4, 0xf0, 0xe8];
const SMOKE = [0x9a, 0x92, 0x88];
const FOAM = [0xd2, 0xe6, 0xf0];
const SOOT = [0x3c, 0x34, 0x30];
const FIRE = [0xff, 0xa8, 0x3c];
const LOAM_GHOST = [255, 226, 150];
const LOAM_NONE = [255, 110, 90];
const ghost = new Set<number>();
const HOSE_IN = [0x4f, 0x8f, 0xd0];
const HOSE_OUT = [0xe0, 0x7a, 0x3a];
const EMBER = [0xff, 0xe4, 0x8a];
const BOLT_RGB = [0xe6, 0xf0, 0xff];
/** Buildings that are one sprite standing on its floor. */
const PLAIN: Record<number, string> = { [EK.SAWMILL]: "sawmill", [EK.LAB]: "lab", [EK.PUMP]: "pump", [EK.BATTERY]: "battery", [EK.ENGINE]: "engine", [EK.MAST]: "mast" };
/** Where a line is fixed to a machine, up from its middle. */
/** How far below where it left the ground a worker rolls off a landing: three times its height. */
const ROLL_DROP = 34;
const HOOK: Record<number, number> = { [EK.FOUNDRY]: 14, [EK.SAWMILL]: 9, [EK.LAB]: 9, [EK.ELEVATOR]: 1, [EK.PUMP]: 8, [EK.BATTERY]: 6, [EK.ENGINE]: 9, [EK.TURBINE]: 12, [EK.MAST]: 12 };
const STEAM = [0xe8, 0xec, 0xf0];
const ACID_FUME = [0xb6, 0xe8, 0x6a];
const BLOOD = [0xc8, 0x3c, 0x34];

/** Walk cycle order, so the legs come back to neutral between strides. */

export class Renderer {
  readonly camera = new Camera();
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private terrain: TerrainRenderer;
  private batch: SpriteBatch;
  private post: PostFx;
  private particles = new Particles();
  private prevX = new Float32Array(MAX_ENTITIES);
  private shownY = new Float32Array(MAX_ENTITIES);
  private stepOff = new Float32Array(MAX_ENTITIES);
  private prevY = new Float32Array(MAX_ENTITIES);
  /** Fastest fall since a worker left the ground, when it landed, and whether it rolls. */
  private fallV = new Float32Array(MAX_ENTITIES);
  private landT = new Float32Array(MAX_ENTITIES).fill(-1);
  /** Where a hand saw last bit, and when. */
  private sawAt: [number, number, number] = [0, 0, -9];
  private towTurn = new Float32Array(MAX_ENTITIES);
  private landRoll = new Uint8Array(MAX_ENTITIES);
  /** How high a worker last stood or held on, to tell a jump from a drop. */
  private stoodY = new Float32Array(MAX_ENTITIES);
  private woods: SpriteBatch;
  private forest = new Forest();
  private woodAt = [0, 0, -9];
  private hadLoad = new Int32Array(MAX_ENTITIES).fill(-1);
  private throwT = new Float32Array(MAX_ENTITIES).fill(-9);
  private climbT = new Float32Array(MAX_ENTITIES).fill(-9);
  /** Which way each worker is shown facing, on its way from -1 to 1. */
  private turned = new Float32Array(MAX_ENTITIES);
  private hasPrev = new Uint8Array(MAX_ENTITIES);
  private surface = new Int32Array(GRID_W);
  private lights: Light[] = [];
  /** Fades out after a blast, so the flash lingers for a moment. */
  private flash = 0;
  private flashX = 0;
  private flashY = 0;
  private time = 0;
  private shake = 0;
  /** Frame time in ms, averaged, for the debug overlay. */
  frameMs = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.gl = createContext(canvas);
    this.terrain = new TerrainRenderer(this.gl);
    this.batch = new SpriteBatch(this.gl, buildAtlas());
    this.woods = new SpriteBatch(this.gl, treeAtlas());
    this.post = new PostFx(this.gl);
  }

  /** Whether the browser has taken the picture away, as phones do when memory is short. */
  get lost(): boolean {
    return this.gl.isContextLost();
  }

  get holds(): number {
    return holding(this.gl);
  }

  dispose(): void {
    release(this.gl);
  }

  /** Share of the full resolution being drawn; the picture is scaled up to fit. */
  detail = 1;
  private paceMs = 0;
  private paceTime = 0;
  private paceFrames = 0;
  private paceDone = false;

  /**
   * Trades sharpness for smoothness on a device that cannot keep up. If a step
   * down does not help, the frame rate is capped by something else (a phone in
   * low power mode runs at 30 whatever we draw), so the step is taken back.
   */
  private pace(dt: number): void {
    if (this.paceDone || dt <= 0 || dt >= 0.25) return;
    this.paceTime += dt;
    this.paceFrames++;
    if (this.paceTime < 2.5) return;
    const ms = (this.paceTime * 1000) / this.paceFrames;
    this.paceTime = 0;
    this.paceFrames = 0;
    if (this.paceMs > 0 && ms > this.paceMs * 0.92) {
      this.detail = Math.min(1, this.detail / 0.8);
      this.paceDone = true;
    } else if (ms > 21 && this.detail > 0.65) {
      this.paceMs = ms;
      this.detail *= 0.8;
    } else {
      this.paceMs = 0;
    }
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.detail;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  reset(w: World, surface: Int32Array, focusX: number, focusY: number): void {
    this.terrain.reset(w, surface);
    this.surface.set(surface);
    this.hasPrev.fill(0);
    this.shake = 0;
    this.camera.snapTo(focusX, focusY);
  }

  /** Called immediately before each simulation tick, for interpolation. */
  capturePrev(w: World): void {
    const e = w.ents;
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] === EK.NONE) {
        this.hasPrev[i] = 0;
        continue;
      }
      this.prevX[i] = Fx.floor(e.x[i]) + Fx.frac(e.x[i]) / Fx.ONE;
      this.prevY[i] = Fx.floor(e.y[i]) + Fx.frac(e.y[i]) / Fx.ONE;
      this.hasPrev[i] = 1;
    }
  }

  consumeEvents(w: World): void {
    const ev = w.events;
    for (let i = 0; i < ev.length; i += 5) {
      const type = ev[i];
      const x = ev[i + 1];
      const y = ev[i + 2];
      const a = ev[i + 3];

      if (type === EV.DIG) {
        // Dust takes the colour of whatever was dug, so chopping a tree throws
        // splinters and mining coal throws black grit.
        const rgb = PALETTE[a] ?? PALETTE[MAT.EARTH];
        if (a === MAT.WOOD) {
          this.woodAt = [x, y, this.time];
          this.particles.burst(x, y, 7, 42, 0.6, 2.3, [214, 170, 112], 130, BIT.SPLINTER);
          this.particles.burst(x, y - 16, 4, 16, 1.4, 2.2, [96, 140, 58], 26, BIT.LEAF, 1.5);
        } else {
          this.particles.burst(x, y, 9, 40, 0.7, 1.9, rgb, 170);
          this.particles.burst(x, y, 3, 12, 0.8, 7, rgb.map((v) => v * 0.7 + 60), -3, BIT.PUFF, 2);
        }
      } else if (type === EV.DEPOSIT) {
        this.particles.burst(x, y - 12, 16, 48, 1.0, 2.5, GOLD_RGB, -22, BIT.SPARK);
      } else if (type === EV.RANK || type === EV.LEARN) {
        this.particles.burst(x, y - 6, 22, 46, 1.0, 2.4, GOLD_RGB, -14, BIT.SPARK);
      } else if (type === EV.HUNT) {
        this.particles.burst(x, y - 1, 12, 34, 0.7, 2.2, [196, 164, 120], 60);
      } else if (type === EV.MEAL) {
        this.particles.burst(x, y, 10, 34, 0.7, 2.4, ev[i + 3] === SPECIES.FISH ? PALETTE[MAT.WATER] : WHITE, 80, ev[i + 3] === SPECIES.FISH ? BIT.DROP : BIT.SPARK);
      } else if (type === EV.BUILD) {
        this.particles.burst(x, y, 14, 42, 0.7, 3, WHITE, 40, BIT.SPARK);
      } else if (type === EV.SPLASH) {
        this.particles.burst(x, y, 14, 54, 0.6, 2.5, PALETTE[MAT.WATER], 160, BIT.DROP);
      } else if (type === EV.PICKUP || type === EV.DROP) {
        if (type === EV.DROP) {
          for (let id = 0; id < w.entCount; id++) {
            if (w.ents.kind[id] === EK.CLONK && Math.abs(Fx.floor(w.ents.x[id]) - x) < 8 && Math.abs(Fx.floor(w.ents.y[id]) - y) < 12) this.throwT[id] = this.time;
          }
        }
        else this.particles.burst(x, y - 3, 4, 26, 0.3, 1.1, WHITE, 60, BIT.SPARK);
      } else if (type === EV.DENY) {
        this.particles.burst(x, y, 10, 30, 0.5, 3, BLOOD, 0, BIT.DROP);
      } else if (type === EV.EXPLODE) {
        this.explosion(x, y, a);
      } else if (type === EV.HURT) {
        this.particles.burst(
          x,
          y,
          Math.min(10, 2 + (a >> 3)),
          30,
          0.4,
          2,
          BLOOD,
          90,
          BIT.DROP,
        );
      } else if (type === EV.DIE) {
        this.particles.burst(x, y, 22, 60, 0.9, 3, BLOOD, 120, BIT.DROP);
        this.particles.burst(x, y, 8, 30, 1.2, 7, SMOKE, -8, 1, 1.4);
      } else if (type === EV.SPAWN) {
        this.particles.burst(x, y, 16, 40, 0.7, 3, WHITE, -30, BIT.SPARK);
      } else if (type === EV.FUSE) {
        this.particles.burst(x, y, 4, 18, 0.3, 2, EMBER, 30, BIT.SPARK);
      } else if (type === EV.LOAD) {
        this.particles.burst(x, y - 6, 5, 20, 0.35, 2, WHITE, 70, BIT.SPARK);
      } else if (type === EV.UNLOAD) {
        this.particles.burst(x, y - 10, 8, 34, 0.6, 2.5, GOLD_RGB, -14, BIT.SPARK);
      } else if (type === EV.SAW) {
        // The mill throws its own dust.
        if (a === 1) {
          this.sawAt = [x, y, this.time];
          this.particles.burst(x, y, 6, 20, 0.7, 1.6, [232, 198, 140], 120, BIT.SPLINTER);
        }
      } else if (type === EV.FIND) {
        this.particles.burst(x, y, 16, 38, 0.8, 2.4, GOLD_RGB, 30, BIT.SPARK);
      } else if (type === EV.THUD) {
        this.shake = Math.min(9, this.shake + 1.5);
        this.particles.burst(x, y, 12, 40, 0.8, 2.4, PALETTE[MAT.EARTH], 120);
        this.particles.burst(x, y - 3, 10, 34, 1.3, 2.2, [96, 140, 58], 30, BIT.LEAF, 1.5);
      } else if (type === EV.HIT) {
        this.particles.burst(x, y, 10, 44, 0.4, 2.5, BLOOD, 70, BIT.DROP);
        this.particles.burst(x, y, 4, 20, 0.25, 4, WHITE, 0, BIT.SPARK);
      } else if (type === EV.PLACE) {
        this.particles.burst(x, y, 12, 30, 0.6, 3, PALETTE[MAT.LOAM], 90);
      } else if (type === EV.ORDER) {
        const tc = TEAM_COLORS_RGB[a] ?? WHITE;
        for (let k = 0; k < 14; k++) {
          const ang = (k / 14) * Math.PI * 2;
          this.particles.spawn(x, y, Math.cos(ang) * 26, Math.sin(ang) * 26, 0.45, 2.2, tc, 0, BIT.SPARK);
        }
      } else if (type === EV.WARN) {
        if (a === HAZARD.QUAKE) this.shake = Math.max(this.shake, 1.2);
        else if (a === HAZARD.ROOF) this.particles.burst(x + (Math.random() - 0.5) * 16, y + 1, 5, 12, 1.1, 2, PALETTE[MAT.EARTH], 130);
        else this.particles.burst(x, y - 4, 6, 30, 0.35, 1.8, BOLT_RGB, -60, BIT.SPARK);
      } else if (type === EV.GNAW) {
        if (a === 0) this.particles.burst(x, y, 5, 26, 0.7, 2.2, PALETTE[MAT.EARTH], 120);
        else if (a >= 2) this.particles.burst(x, y, a === 3 ? 26 : 8, 36, 0.6, 2.6, [214, 150, 132], 90);
      } else if (type === EV.QUAKE) {
        const far = Math.abs(x - this.camera.x - this.camera.viewW / 2);
        if (far < a + 120) this.shake = Math.max(this.shake, far < a ? 5 : 2.5);
        for (let k = 0; k < 5; k++) this.particles.burst(x + (Math.random() - 0.5) * 2 * a, this.camera.y + Math.random() * this.camera.viewH, 2, 8, 1.1, 2, PALETTE[MAT.EARTH], 120);
      } else if (type === EV.HEAL) {
        this.particles.burst(x, y - 8, 9, 18, 0.9, 2.2, [130, 214, 96], -26, BIT.SPARK);
      } else if (type === EV.QUENCH) {
        this.particles.burst(x, y - 6, 26, 26, 1.7, 6, [226, 226, 226], -20, BIT.PUFF);
      } else if (type === EV.CAVE) {
        this.shake = Math.min(9, this.shake + 5);
        this.particles.burst(x, y, 34, 60, 1.2, 4, PALETTE[MAT.EARTH], 160);
        this.particles.burst(x, y + 6, 14, 26, 2.2, 10, SMOKE, 4, 1, 1);
      } else if (type === EV.BOLT) {
        this.shake = Math.min(9, this.shake + 6);
        this.flash = 1;
        this.flashX = x;
        this.flashY = y;
        let bx = x;
        for (let by = y; by > y - 220; by -= 3) {
          bx += (Math.random() - 0.5) * 7;
          this.particles.spawn(bx, by, 0, 0, 0.35, 3.4, BOLT_RGB, 0, BIT.SPARK);
        }
      } else if (type === EV.FLINT) {
        this.particles.burst(x, y, 12, 34, 0.7, 2.6, EMBER, 20, BIT.SPARK);
      } else if (type === EV.TRADE) {
        this.particles.burst(x, y - 8, 10, 34, 0.8, 2.4, GOLD_RGB, 40, BIT.SPARK);
      } else if (type === EV.TAKE) {
        this.particles.burst(x, y - 8, 8, 24, 0.5, 2.2, WHITE, -20, BIT.SPARK);
      } else if (type === EV.STEAM) {
        this.particles.burst(x, y, 6, 24, 1.3, 8, STEAM, -20, 1, 1.4);
      } else if (type === EV.FIZZ) {
        this.particles.burst(x + (Math.random() - 0.5) * 6, y, 2, 26, 0.45, 3, ACID_FUME, -4, 1, 1.3);
      } else if (type === EV.WRECK) {
        this.particles.burst(x, y, 26, 70, 1.0, 3.5, [0x8a, 0x5f, 0x33], 150);
        this.particles.burst(x, y, 10, 26, 1.4, 9, SMOKE, -12, 1, 1.2);
      }
    }
  }

  private explosion(x: number, y: number, radius: number): void {
    this.shake = Math.min(9, this.shake + 7);
    this.flash = 1;
    this.flashX = x;
    this.flashY = y;
    // Smoke at the back, gathering slowly; then the ball of fire, white at its
    // heart; then crumbs and sparks flying out of it.
    const k = radius / 18;
    const n = (v: number): number => Math.round(v * (0.4 + 0.6 * k));
    this.particles.burst(x, y, n(16), 34 * k, 1.9, 17 * k, SOOT, -14, BIT.PUFF, 1.2);
    this.particles.burst(x, y, n(12), 52 * k, 2.3, 15 * k, SMOKE, -20, BIT.PUFF, 1.0);
    this.particles.burst(x, y, n(22), 105 * k, 0.5, 15 * k, [0xe8, 0x5a, 0x1c], -10, BIT.PUFF, 2.6);
    this.particles.burst(x, y, n(22), 80 * k, 0.4, 14 * k, FIRE, -10, BIT.PUFF, 2.6);
    this.particles.burst(x, y, n(10), 34 * k, 0.26, 18 * k, [0xff, 0xf4, 0xd0], -6, BIT.PUFF, 2.6);
    this.particles.spawn(x, y, 0, 0, 0.16, 62 * k, [0xff, 0xf0, 0xc0], 0, BIT.SPARK);
    this.particles.burst(x, y, n(40), 150, 1.1, 2.6, PALETTE[MAT.EARTH], 210);
    this.particles.burst(x, y, n(26), 200, 0.55, 2.8, EMBER, 90, BIT.SPARK, 1);
  }

  /**
   * Gathers the point lights for this frame, nearest first.
   *
   * The clonk's own lamp always makes the list; furnaces, burning fuses and the
   * afterglow of a blast fill the rest. A cave lit only by what you brought
   * into it is most of what makes being underground feel like Clonk.
   */
  private collectLights(w: World, focusX: number, focusY: number): void {
    const e = w.ents;
    const out = this.lights;
    out.length = 0;
    out.push({ x: focusX, y: focusY, radius: 165, intensity: 0.85, r: 1.0, g: 0.94, b: 0.78 });

    if (this.flash > 0) {
      out.push({
        x: this.flashX,
        y: this.flashY,
        radius: 150,
        intensity: 2.1 * this.flash * this.flash,
        r: 1.0,
        g: 0.72,
        b: 0.34,
      });
    }

    const fire = this.terrain.blaze;
    if (fire.size > 2) {
      const flicker = 0.88 + 0.08 * Math.sin(this.time * 11) + 0.04 * Math.sin(this.time * 23.7);
      out.push({ x: fire.x, y: fire.y - 6, radius: Math.min(170, 50 + 7 * Math.sqrt(fire.size)), intensity: Math.min(1.3, 0.35 + 0.06 * Math.sqrt(fire.size)) * flicker, r: 1.0, g: 0.5, b: 0.16 });
    }

    const cx = this.camera.x + this.camera.viewW / 2;
    const cy = this.camera.y + this.camera.viewH / 2;
    const reach = this.camera.viewW * 0.8;
    this.emissiveLights(w, out);
    this.lamps(w, out, cx, cy, reach);
    for (let i = 0; i < w.entCount && out.length < MAX_LIGHTS; i++) {
      const kind = e.kind[i];
      const shroom = kind === EK.ANIMAL && e.aux[i] === SPECIES.SHROOM;
      const glows = shroom || (kind === EK.ANIMAL && e.aux[i] === SPECIES.BEETLE);
      if (kind !== EK.FOUNDRY && kind !== EK.ENGINE && kind !== EK.DYNAMITE && !glows) continue;
      const x = Fx.floor(e.x[i]);
      const y = Fx.floor(e.y[i]);
      if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach) continue;
      if (shroom) out.push({ x, y: y - 2, radius: 34, intensity: 0.55 + 0.08 * Math.sin(this.time * 0.9 + i), r: 0.36, g: 0.86, b: 1.0 });
      else if (glows) {
        const pulse = 0.75 + 0.25 * Math.sin(this.time * 1.7 + i);
        out.push({ x, y: y - 1, radius: 46, intensity: 0.8 * pulse, r: 0.62, g: 1.0, b: 0.5 });
      } else if (kind === EK.ENGINE) {
        if (e.timer[i] > 0) out.push({ x: x - 7, y: y + 4, radius: 60, intensity: 0.8 + 0.12 * Math.sin(this.time * 9 + i), r: 1.0, g: 0.6, b: 0.24 });
      } else if (kind === EK.FOUNDRY) {
        const flicker = 0.82 + 0.18 * Math.sin(this.time * 6 + i);
        out.push({ x, y: y + 2, radius: 84, intensity: 0.95 * flicker, r: 1.0, g: 0.62, b: 0.24 });
      } else {
        const flicker = 0.7 + 0.3 * Math.sin(this.time * 22 + i);
        out.push({ x, y: y - 5, radius: 40, intensity: 0.8 * flicker, r: 1.0, g: 0.82, b: 0.4 });
      }
    }
  }

  /**
   * Light from glowing ground: lava pools and fires.
   *
   * The view is cut into tiles and each tile sampled sparsely for lava and
   * fire. The brightest tiles become point lights, so a lava lake lights the
   * cave around it and a burning forest throws orange onto the hillside. Fire
   * tiles also send up smoke, which is cheaper here than as a simulation
   * event per burning cell.
   */
  private emissiveLights(w: World, out: Light[]): void {
    const T = 24;
    const x0 = Math.max(0, Math.floor(this.camera.x / T) - 1);
    const y0 = Math.max(0, Math.floor(this.camera.y / T) - 1);
    const x1 = Math.min(Math.ceil(GRID_W / T), Math.ceil((this.camera.x + this.camera.viewW) / T) + 1);
    const y1 = Math.min(Math.ceil(GRID_H / T), Math.ceil((this.camera.y + this.camera.viewH) / T) + 1);
    const tiles = this.glowTiles;
    tiles.length = 0;
    for (let ty = y0; ty < y1; ty++) {
      for (let tx = x0; tx < x1; tx++) {
        let lava = 0;
        let fire = 0;
        for (let sy = 2; sy < T; sy += 4) {
          const row = (ty * T + sy) * GRID_W;
          for (let sx = 2; sx < T; sx += 4) {
            const m = w.mat[row + tx * T + sx];
            if (m === MAT.LAVA) lava++;
            else if (m === MAT.FIRE) fire++;
          }
        }
        if (lava + fire === 0) continue;
        tiles.push({ x: tx * T + T / 2, y: ty * T + T / 2, lava, fire });
        if (fire > 0 && Math.random() < 0.08 * fire) {
          this.particles.spawn(
            tx * T + Math.random() * T,
            ty * T + Math.random() * T,
            (Math.random() - 0.5) * 8,
            -16 - Math.random() * 10,
            2.2,
            8,
            SMOKE,
            -5,
            1,
            1.1,
          );
        }
      }
    }
    tiles.sort((a, b) => b.lava + b.fire * 2 - (a.lava + a.fire * 2));
    // A handful of glows, not one per tile: summed, a dozen of them wash the
    // whole underground orange.
    const room = Math.min(MAX_LIGHTS - 4, out.length + 6);
    for (let i = 0; i < tiles.length && out.length < room; i++) {
      const t = tiles[i];
      const strength = Math.min(1, (t.lava + t.fire * 2) / 12);
      if (t.fire > t.lava) {
        const flicker = 0.75 + 0.25 * Math.sin(this.time * 17 + t.x * 0.1);
        out.push({ x: t.x, y: t.y, radius: 50 + 30 * strength, intensity: 0.7 * strength * flicker, r: 1.0, g: 0.62, b: 0.25 });
      } else {
        const pulse = 0.88 + 0.12 * Math.sin(this.time * 1.7 + t.x * 0.05);
        out.push({ x: t.x, y: t.y, radius: 46 + 30 * strength, intensity: 0.45 * strength * pulse, r: 1.0, g: 0.45, b: 0.15 });
      }
    }
  }

  private day: Daylight = { night: 0, glow: 0, sun: 0.72, moon: 0 };

  /** By night lamps burn in every house, and on the helmets of the whole crew. */
  private lamps(w: World, out: Light[], cx: number, cy: number, reach: number): void {
    const on = Math.min(1, this.day.night * 1.6);
    if (on <= 0.02) return;
    const e = w.ents;
    // Room is left for furnaces and fuses.
    for (let i = 0; i < w.entCount && out.length < MAX_LIGHTS - 4; i++) {
      const kind = e.kind[i];
      const house = kind === EK.FLAG || kind === EK.SAWMILL || kind === EK.LAB || kind === EK.ENGINE;
      if (!house && kind !== EK.CLONK) continue;
      const x = Fx.floor(e.x[i]);
      const y = Fx.floor(e.y[i]);
      if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach) continue;
      if (house) out.push({ x, y: y + 1, radius: kind === EK.FLAG ? 78 : 56, intensity: 0.9 * on, r: 1.0, g: 0.78, b: 0.42 });
      else out.push({ x: x + e.facing[i] * 7, y: y - 4, radius: 44, intensity: 0.75 * on, r: 1.0, g: 0.93, b: 0.74 });
    }
  }

  /** Rain, 0 to 1, easing in and out behind the simulation's on and off. */
  private rain = 0;
  private glowTiles: { x: number; y: number; lava: number; fire: number }[] = [];

  /** At the hand saw: a trunk within reach that moved on just now. */
  private sawsTrunk(w: World, id: number): boolean {
    const [sx, sy, st] = this.sawAt;
    const e = w.ents;
    return hasGear(w, id, GEAR.SAW) && this.time - st < 0.7 && Math.abs(sx - Fx.floor(e.x[id])) < 40 && Math.abs(sy - Fx.floor(e.y[id])) < 16 && trunkAt(w, id) >= 0;
  }

  /** The ground under a point, looking a little way up and down from a height. */
  private floorAt(w: World, x: number, y: number): number {
    const gx = Math.max(0, Math.min(GRID_W - 1, Math.round(x)));
    let gy = Math.max(1, Math.min(GRID_H - 2, Math.round(y)));
    for (let k = 0; k < 14 && SOLID[w.mat[gy * GRID_W + gx]] === 1; k++) gy--;
    for (let k = 0; k < 14 && SOLID[w.mat[(gy + 1) * GRID_W + gx]] === 0; k++) gy++;
    return gy + 1;
  }

  /** A felled tree, lying as the ground does. While it topples, trees.ts draws all of it. */
  private drawTrunk(w: World, i: number, x: number, y: number): void {
    const e = w.ents;
    if (e.timer[i] < TREE_FALL_TICKS) return;
    const len = trunkLength(e.hp[i]);
    const side = e.facing[i] < 0 ? -1 : 1;
    const half = len * 0.4;
    const a = this.floorAt(w, x - half, y);
    const b = this.floorAt(w, x + half, y);
    const lie = Math.max(-0.7, Math.min(0.7, Math.atan2(b - a, half * 2)));
    const rect = this.batch.atlas.sprites[`trunk${len}`];
    if (!rect) return;
    const mid = Math.min((a + b) / 2, y + 3) - 1.6;
    this.batch.turned(rect, x, mid, len, 7.2, side > 0 ? lie : lie + Math.PI);
  }

  /** A trunk in tow: one end at the worker's hip, the other trailing on the ground. */
  private drawTow(w: World, i: number, x: number, y: number, flip: number): void {
    const e = w.ents;
    const len = trunkLength(e.hp[dragged(w, i)]);
    const rect = this.batch.atlas.sprites[`trunk${len}`];
    if (!rect) return;
    const hx = x - flip * 1.5;
    const hy = y + 1;
    // Off the ground it hangs.
    const aloft = (e.flags[i] & (EF.GROUNDED | EF.DIGGING)) === 0;
    const side = flip < 0 ? 1 : -1;
    let turn = side > 0 ? 1.2 : Math.PI - 1.2;
    if (!aloft) {
      const drop = Math.max(-len * 0.6, Math.min(len * 0.7, this.floorAt(w, hx + side * len * 0.85, y + 4) - 1.6 - hy));
      turn = Math.atan2(drop, side * len * 0.9);
    }
    const was = this.towTurn[i];
    let by = turn - was;
    while (by > Math.PI) by -= Math.PI * 2;
    while (by < -Math.PI) by += Math.PI * 2;
    this.towTurn[i] = Math.abs(by) > 1.6 ? turn : was + by * 0.3;
    const t = this.towTurn[i];
    this.batch.turned(rect, hx + Math.cos(t) * (len / 2), hy + Math.sin(t) * (len / 2), len, 7.2, t);
  }

  /** Blade, the log on the bench, and the dust of it. */
  private drawSaw(w: World, i: number, x: number, y: number): void {
    const wood = onSaw(w, i);
    const sp = this.batch.atlas.sprites;
    const run = wood > 0 ? this.time * (powered(w, i) ? 22 : 9) : 0;
    this.batch.turned(sp.saw, x - 2.6, y + 3.2, 8, 8, run);
    if (wood === 0) return;
    this.batch.turned(sp.trunk16, x - 6 + Math.sin(this.time * 2) * 0.8, y + 2.6, 16, 7.2, 0);
    if (Math.random() < 0.35) this.particles.burst(x - 2, y + 4, 1, 26, 0.6, 1.6, [226, 188, 128], 120, BIT.SPLINTER);
  }

  /** A building going up: its ghost, scaffolding, and what is still missing over it. */
  private drawSite(w: World, i: number, x: number, y: number): void {
    const kind = w.ents.aux2[i];
    let need = 0;
    let total = 0;
    const missing: number[] = [];
    for (const c of costOf(kind)) {
      const left = lacks(w, i, c.kind);
      need += left;
      total += c.n;
      for (let k = 0; k < left; k++) missing.push(c.kind);
    }
    const a = 70 + Math.round((150 * (total - need)) / Math.max(1, total));
    const plain = PLAIN[kind];
    if (kind === EK.FOUNDRY) this.batch.named("foundry", x, y - 4, 1, 255, 255, 255, a);
    else if (plain) this.batch.named(plain, x, y - 1, 1, 255, 255, 255, a);
    else if (kind === EK.TURBINE) this.batch.named("turbine", x, y - 1, 1, 255, 255, 255, a);
    else this.batch.named("lift", x, y + 10, 1, 255, 255, 255, a);
    const tall = kind === EK.TURBINE || kind === EK.MAST ? 17 : kind === EK.ELEVATOR ? 0 : 10;
    this.batch.named(kind === EK.LAB || kind === EK.SAWMILL ? "scaffold4" : kind === EK.MAST ? "scaffold10" : plain ? "scaffold5" : `scaffold${kind}`, x, y + (kind === EK.ELEVATOR ? 2 : 0), 1);
    missing.forEach((k, n) => {
      this.batch.named(`item${k}`, x + (n - (missing.length - 1) / 2) * 8, y - tall - 9 + Math.sin(this.time * 3 + n) * 0.7, 1);
    });
  }

  /**
   * Soft contact shadows on the ground under every entity.
   *
   * Cheap and disproportionately effective: without them, sprites look pasted
   * onto the terrain; with them they stand on it.
   */
  private drawShadows(w: World, view: FrameView): void {
    const e = w.ents;
    const rect = this.batch.atlas.sprites.puff;
    if (!rect) return;
    for (let i = 0; i < w.entCount; i++) {
      const kind = e.kind[i];
      if (kind === EK.NONE || kind === EK.ELEVATOR || kind >= EK.SITE) continue;
      const isLocal = i === view.localEnt && view.usePredicted;
      const x = isLocal ? view.predictX : Fx.floor(e.x[i]);
      const y = isLocal ? view.predictY : Fx.floor(e.y[i]);
      const gx = Math.round(x);
      // Find the ground within a short drop; beyond that the shadow would be
      // detached from anything and is better left out.
      let gy = -1;
      const startY = Math.round(y);
      for (let d = 0; d < 26; d++) {
        const yy = startY + d;
        if (yy < 0 || yy >= GRID_H) break;
        const mm = w.mat[yy * GRID_W + gx];
        if (mm !== MAT.SKY && LIQUID[mm] === 0 && mm !== MAT.LEAVES && mm !== MAT.FIRE && mm !== MAT.LADDER && mm !== MAT.PROP && mm !== MAT.RAIL && mm !== MAT.GAS) {
          gy = yy;
          break;
        }
      }
      if (gy < 0) continue;
      const drop = gy - startY;
      const fade = Math.max(0, 1 - drop / 26);
      const size = kind === EK.FOUNDRY ? 30 : kind === EK.FLAG ? 16 : kind === EK.LORRY ? 18 : 10;
      this.batch.pushWorld(
        rect,
        x,
        gy - 0.5,
        size * (0.7 + 0.3 * fade),
        4 * (0.6 + 0.4 * fade),
        0,
        0,
        0,
        Math.round(120 * fade),
      );
    }
  }

  /**
   * Which drawing of a worker to show. Walking and climbing are read off the
   * distance covered, so feet stay where they were put; the rest runs on time,
   * offset per worker so a crew does not move in step.
   */
  private sails(w: World, id: number): boolean {
    const boat = boatUnder(w, id, 0, 0, false, true);
    return boat >= 0 && w.ents.vx[boat] !== 0;
  }

  private clonkFrame(w: World, id: number, x: number, y: number): number {
    const e = w.ents;
    const flags = e.flags[id];
    const pick = (first: number, n: number, turn: number): number => first + Math.floor((turn - Math.floor(turn)) * n);
    const t = this.time + id * 0.37;
    if ((flags & EF.IN_WATER) !== 0) return pick(WF.SWIM, WN.SWIM, t * 1.3);
    const face = e.facing[id] < 0 ? -1 : 1;
    // A load that has just been thrown: the arm follows it through.
    const load = e.carry[id];
    const had = this.hadLoad[id];
    this.hadLoad[id] = load;
    if (had >= 0 && load !== had && e.kind[had] === EK.ITEM && (e.flags[had] & EF.THROWN) !== 0) this.throwT[id] = this.time;
    if (e.flags[id] & EF.CLIMBING) this.climbT[id] = this.time;
    if ((flags & (EF.CLIMBING | EF.HANGING | EF.IN_LIFT)) !== 0) this.stoodY[id] = y;
    if ((flags & EF.DIGGING) !== 0) {
      this.throwT[id] = -9;
      if (this.sawsTrunk(w, id)) return pick(WF.SAW, WN.SAW, t * 1.6);
      const [wx, wy, wt] = this.woodAt;
      if ((this.time - wt < 0.45 && Math.abs(wx - x) < 16 && Math.abs(wy - y) < 14) || ((!byHand(w, id) || (w.prevBtn[w.ents.player[id]] & BTN.CHOP) !== 0) && this.atTrunk(w, x, y, face))) return pick(WF.CHOP, WN.CHOP, t * 1.9);
      if (this.foeAhead(w, id, face)) return pick(WF.FIGHT, WN.FIGHT, t * 2.4);
      return pick(WF.DIG, WN.DIG, t * 2.1);
    }
    const thrown = this.time - this.throwT[id];
    if (thrown < 0.3 && (flags & (EF.CLIMBING | EF.HANGING)) === 0) return WF.THROW + Math.floor((thrown / 0.3) * WN.THROW);
    if ((flags & EF.CLIMBING) !== 0) return pick(WF.CLIMB, WN.CLIMB, y / 9);
    if ((flags & EF.HANGING) !== 0) return pick(WF.HANG, WN.HANG, (x * (e.facing[id] < 0 ? -1 : 1)) / 11);
    if ((flags & EF.IN_LIFT) !== 0) return pick(WF.IDLE, WN.IDLE, t * 0.4);
    if ((flags & EF.GROUNDED) === 0) {
      this.fallV[id] = Math.max(this.fallV[id], e.vy[id] / Fx.ONE);
      this.landT[id] = -1;
      if (e.vy[id] > Fx.ONE / 3 && this.waterBelow(w, x + (e.vx[id] / Fx.ONE) * 6, y)) return WF.DIVE;
      return e.vy[id] < 0 ? WF.JUMP : WF.FALL;
    }
    const over = this.time - this.climbT[id];
    if (over < 0.28 && (flags & EF.GROUNDED) !== 0) {
      this.fallV[id] = 0;
      return WF.PULL + Math.floor((over / 0.28) * WN.PULL);
    }
    if (this.fallV[id] > 0) {
      // Just touched down. A jump on the level needs nothing; coming down from
      // somewhere bends the knees, and only a real drop is rolled off.
      const drop = y - this.stoodY[id];
      if (this.fallV[id] > 2.3 && drop > 8) {
        this.landT[id] = this.time;
        this.landRoll[id] = drop > ROLL_DROP && Fx.abs(e.vx[id]) > Fx.ONE / 2 ? 1 : 0;
        this.particles.burst(x, y + 6, this.landRoll[id] ? 9 : 5, 26, 0.45, 2.2, PALETTE[MAT.EARTH], 60);
      }
      this.fallV[id] = 0;
    }
    this.stoodY[id] = y;
    if (this.landT[id] >= 0) {
      const since = this.time - this.landT[id];
      if (this.landRoll[id] === 1 && since < 0.4) return WF.ROLL + Math.floor((since / 0.4) * WN.ROLL);
      // A walk cuts the squat short: legs must not slide along in a crouch.
      if (this.landRoll[id] === 0 && since < 0.24 && Fx.abs(e.vx[id]) < Fx.ONE / 2) return WF.LAND + Math.floor((since / 0.24) * WN.LAND);
      this.landT[id] = -1;
    }
    // Aboard it is the boat that moves, not the legs.
    if (Fx.abs(e.vx[id]) > 8192 && !this.sails(w, id)) {
      if (this.pushes(w, id, face)) return pick(WF.PUSH, WN.PUSH, (x * face) / 9);
      return pick(WF.WALK, WN.WALK, (x * face) / 11.5);
    }
    return pick(WF.IDLE, WN.IDLE, t * 0.4);
  }

  /** A trunk right in front with nothing solid before it: the axe is out from the first stroke. */
  private atTrunk(w: World, x: number, y: number, face: number): boolean {
    for (let r = 0; r < 11; r++) {
      const m = w.mat[(Math.floor(y) + 3) * GRID_W + Math.floor(x) + face * r];
      if (m === MAT.WOOD) return true;
      if (SOLID[m] === 1) return false;
    }
    return false;
  }

  private splashRow = 0;
  /** Drops and mist where falling water comes down. A quarter of the view is looked through each frame. */
  private splashes(w: World): void {
    const x0 = Math.max(4, Math.floor(this.camera.x));
    const x1 = Math.min(GRID_W - 4, Math.ceil(this.camera.x + this.camera.viewW));
    const y0 = Math.max(6, Math.floor(this.camera.y));
    const y1 = Math.min(GRID_H - 3, Math.ceil(this.camera.y + this.camera.viewH));
    this.splashRow = (this.splashRow + 1) & 3;
    const open = (m: number): boolean => m === MAT.SKY;
    let n = 0;
    for (let y = y0 + this.splashRow; y < y1 && n < 12; y += 4) {
      const row = y * GRID_W;
      for (let x = x0; x < x1; x++) {
        const i = row + x;
        // A thread of water with air beside it, and an end to it right below.
        if (w.mat[i] !== MAT.WATER || w.mat[i - 3 * GRID_W] !== MAT.WATER || w.mat[i - 5 * GRID_W] !== MAT.WATER) continue;
        if (!open(w.mat[i - 3 * GRID_W - 2]) && !open(w.mat[i - 3 * GRID_W + 2])) continue;
        // Only a thread of it: at the edge of a pool nothing splashes.
        let wide = 1;
        for (let q = 1; q < 6 && w.mat[i - 3 * GRID_W + q] === MAT.WATER; q++) wide++;
        for (let q = 1; q < 6 && w.mat[i - 3 * GRID_W - q] === MAT.WATER; q++) wide++;
        if (wide > 4) continue;
        let k = 1;
        while (k < 5 && w.mat[i + k * GRID_W] === MAT.WATER && (open(w.mat[i + k * GRID_W - 2]) || open(w.mat[i + k * GRID_W + 2]))) k++;
        const under = w.mat[i + k * GRID_W];
        if (k >= 5 || open(under) || Math.random() < 0.45) continue;
        n++;
        this.particles.spawn(x + 0.5, y + k - 1, (Math.random() - 0.5) * 46, -18 - Math.random() * 30, 0.5, 1.7, FOAM, 150, BIT.DROP);
        if (Math.random() < 0.4) this.particles.spawn(x + (Math.random() - 0.5) * 6, y + k - 2, (Math.random() - 0.5) * 12, -5, 1.1, 7, FOAM, -2, BIT.PUFF, 1.5);
      }
    }
  }

  /** Somebody of another team within reach, in front. */
  private foeAhead(w: World, id: number, face: number): boolean {
    const e = w.ents;
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.CLONK || e.team[i] === e.team[id]) continue;
      const dx = Fx.floor(e.x[i] - e.x[id]) * face;
      if (dx > -4 && dx < 13 && Math.abs(Fx.floor(e.y[i] - e.y[id])) < 9) return true;
    }
    return false;
  }

  /** Leaning on something with wheels that is right ahead. */
  private pushes(w: World, id: number, face: number): boolean {
    const px = Fx.floor(w.ents.x[id]);
    const py = Fx.floor(w.ents.y[id]);
    let it = lorryAt(w, px, py, 3, 5);
    if (it < 0) it = catapultAt(w, id);
    return it >= 0 && (Fx.floor(w.ents.x[it]) - px) * face > 0;
  }

  private waterBelow(w: World, x: number, y: number): boolean {
    const cx = Math.floor(x);
    if (cx < 0 || cx >= GRID_W) return false;
    for (let k = 5; k < 30; k++) {
      const yy = Math.floor(y) + k;
      if (yy < 0 || yy >= GRID_H - 5) return false;
      const m = w.mat[yy * GRID_W + cx];
      // Deep enough to go in head first.
      if (LIQUID[m] === 1) return LIQUID[w.mat[(yy + 5) * GRID_W + cx]] === 1;
      if (SOLID[m] === 1) return false;
    }
    return false;
  }

  /** Eases a walker over one-cell steps in the ground instead of popping up them. */
  /** Somebody or a trunk on fire: tongues over the whole length of it. */
  private blazeAt(x: number, y: number, hw: number, hh: number, n: number): void {
    for (let k = 0; k < n * 2; k++) {
      const at = Math.floor(this.time * 5 + k * 0.29);
      const u = (k * 0.618 + at * 0.383) % 1;
      const cy = Math.floor(y + hh * 0.6 - ((k * 0.37 + at * 0.21) % 1) * hh * 1.6);
      if (cy > 12 && cy < GRID_H - 2) this.forest.flames.push(cy * GRID_W + Math.floor(x + (u - 0.5) * 2 * hw));
    }
    for (let k = 0; k < n; k++) {
      const hot = Math.random();
      this.particles.burst(x + (Math.random() - 0.5) * 2 * hw, y + (Math.random() - 0.35) * 2 * hh, 1, 4, 0.4, 5 + hot * 2.4, hot < 0.3 ? [255, 226, 130] : hot < 0.7 ? [255, 160, 48] : [240, 84, 24], -48, BIT.PUFF);
    }
    if (Math.random() < 0.16) this.particles.burst(x, y - hh - 3, 1, 5, 1.2, 4.5, SMOKE, -30, BIT.PUFF);
  }

  /** Flames and smoke about the roofs of burning buildings. */
  private flamesOn(w: World): void {
    const e = w.ents;
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] === EK.CLONK && burnOf(w, i) > 0) this.blazeAt(e.x[i] / 65536, e.y[i] / 65536, 2.8, 4.5, 3);
      if (e.kind[i] === EK.TRUNK && e.breath[i] > 0) this.blazeAt(e.x[i] / 65536, e.y[i] / 65536 - 1.5, trunkLength(e.hp[i]) / 2, 1.6, 5);
      if (!BURNS[e.kind[i]] || e.breath[i] <= 0) continue;
      const [bw, bh] = SIZE[e.kind[i]];
      const x = e.x[i] / 65536;
      const y = e.y[i] / 65536;
      const heat = Math.min(1, 0.3 + e.breath[i] / 300);
      for (let k = 0; k < 10 * heat; k++) {
        const at = Math.floor(this.time * 4 + k * 0.31);
        const u = (k * 0.618 + at * 0.383) % 1;
        const cy = Math.floor(y - bh / 2 + ((k * 0.37 + at * 0.21) % 1) * bh * 0.7);
        if (cy > 12 && cy < GRID_H - 2) this.forest.flames.push(cy * GRID_W + Math.floor(x + (u - 0.5) * bw));
      }
      if (Math.random() < 0.3) this.particles.burst(x + (Math.random() - 0.5) * bw * 0.6, y - bh / 2 - 3, 1, 6, 2, 8, SMOKE, -26, BIT.PUFF);
      // Tongues of fire in front of the walls.
      for (let k = 0; k < 3; k++) {
        if (Math.random() > heat) continue;
        const u = Math.random() - 0.5;
        const low = Math.random() * 0.9 * heat;
        this.particles.burst(x + u * bw * 0.95, y - bh / 2 + low * bh, 1, 5, 0.5, 5.5, Math.random() < 0.5 ? [255, 196, 70] : [255, 118, 34], -52, BIT.PUFF);
      }
    }
  }

  /** Whether a worker is up in a balloon. */
  private flies(w: World, id: number): boolean {
    for (let i = 0; i < w.entCount; i++) if (w.ents.kind[i] === EK.BALLOON && w.ents.aux[i] === id + 1) return true;
    return false;
  }

  private easeStep(id: number, y: number, grounded: boolean, dt: number): number {
    let off = this.stepOff[id];
    if (grounded) {
      const jump = this.shownY[id] - y;
      off = Math.abs(jump) <= 3.5 ? jump : 0;
    }
    off *= Math.exp(-dt * 16);
    this.stepOff[id] = off;
    this.shownY[id] = y + off;
    return y + off;
  }

  /** Where the loam in hand would go: faint while it is only in hand, clear while aiming. */
  private drawLoam(w: World, view: FrameView): void {
    const id = view.localEnt;
    if (!view.loam || id < 0 || w.ents.kind[id] !== EK.CLONK) return;
    // Only the middle of the dot: its rim is blended and would leave a mesh.
    const p = this.batch.atlas.sprites.particle;
    const dot = { x: p.x + 2, y: p.y + 2, w: 2, h: 2 };
    const aiming = w.ents.aux[id] < 0;
    const ok = hasLoam(w, w.ents.team[id]);
    const [r, g, b] = ok ? LOAM_GHOST : LOAM_NONE;
    const list = loamCells(w, id);
    ghost.clear();
    for (const c of list) ghost.add(c);
    for (const c of list) {
      const rim = !ghost.has(c - 1) || !ghost.has(c + 1) || !ghost.has(c - GRID_W) || !ghost.has(c + GRID_W);
      const a = (rim ? 255 : 130) * (aiming ? 1 : 0.5);
      this.batch.pushWorld(dot, (c % GRID_W) + 0.5, (c >> 10) + 0.5, 1, 1, r, g, b, a);
    }
  }

  /** The way a shot would take, for whoever stands at a wound catapult. */
  private drawArc(w: World, view: FrameView): void {
    const id = view.localEnt;
    if (!view.arc || id < 0 || w.ents.kind[id] !== EK.CLONK) return;
    const engine = catapultAt(w, id);
    if (engine < 0 || !wound(w, engine)) return;
    const [dx, dy] = view.arc.map((d) => (Math.abs(d) < 24 ? 0 : Math.sign(d)));
    const p = this.batch.atlas.sprites.particle;
    let [x, y, vx, vy] = shotOf(w, engine, dx || w.ents.facing[id], dy).map((v) => v / 65536);
    for (let t = 1; t < 150; t++) {
      vy = Math.min(vy + 0.22, 6);
      vx *= 0.94;
      x += vx;
      y += vy;
      if (x < 0 || x >= GRID_W || y >= GRID_H) return;
      const hit = y > 0 && SOLID[w.mat[Math.floor(y) * GRID_W + Math.floor(x)]] === 1;
      if (hit || t % 3 === 0) this.batch.pushWorld(p, x, y, hit ? 7 : 3, hit ? 7 : 3, 255, 236, 170, hit ? 255 : 210);
      if (hit) return;
    }
  }

  /** Lava on its way down from the fire mountain, trailing sparks. */
  private drawBombs(w: World): void {
    const e = w.ents;
    for (let i = 0; i < w.entCount; i++) {
      if (e.kind[i] !== EK.HAZARD || e.aux[i] !== HAZARD.BOMB) continue;
      const t = e.timer[i];
      if (t > BOMB_WARN * 0.6) continue;
      const lean = Fx.floor(e.x[i]) < GRID_W / 2 ? 1 : -1;
      const x = Fx.floor(e.x[i]) + lean * t * 1.6;
      const y = Fx.floor(e.y[i]) - t * 5;
      const dot = this.batch.atlas.sprites.particle;
      this.batch.pushWorld(dot, x, y, 9, 9, 150, 40, 14);
      this.batch.pushWorld(dot, x, y, 6.5, 6.5, 255, 120, 30);
      this.batch.pushWorld(dot, x, y, 3.5, 3.5, 255, 232, 150);
      this.particles.burst(x, y, 2, 14, 0.6, 3, EMBER, 20, BIT.SPARK);
    }
  }

  /** A few birds going over in fair weather. Only to look at: the simulation knows nothing of them. */
  private drawBirds(w: World): void {
    if (this.rain > 0.3) return;
    for (let k = 0; k < 4; k++) {
      const t = this.time * (11 + k * 2) + k * 311;
      const x = (t % (GRID_W + 160)) - 80;
      const y = 62 + k * 13 + Math.sin(this.time * 0.5 + k * 2) * 7;
      const cell = Math.floor(y) * GRID_W + Math.floor(x);
      if (x >= 0 && x < GRID_W && w.mat[cell] !== MAT.SKY) continue;
      // Some beats, then a glide.
      const beat = Math.sin(this.time * 0.9 + k) > -0.2 ? Math.floor(this.time * 7 + k) & 1 : 0;
      this.batch.named(`bird${beat}`, x, y, 1);
    }
  }

  /** The flywheel turns, the fire glows and the chimney smokes while there is coal under it. */
  private drawEngine(w: World, i: number, x: number, y: number): void {
    const runs = w.ents.timer[i] > 0;
    const turn = runs ? this.time * 5 : 0.6;
    this.batch.turned(this.batch.atlas.sprites.flywheel, x + 7.6, y + 2.4, 10, 10, turn);
    if (!runs) return;
    const dot = this.batch.atlas.sprites.particle;
    const f = 0.85 + 0.15 * Math.sin(this.time * 13 + i);
    this.batch.pushWorld(dot, x - 7.6, y + 4.6, 5.5 * f, 3.6 * f, 255, 150, 40);
    this.batch.pushWorld(dot, x - 7.6, y + 5, 3 * f, 2 * f, 255, 236, 160);
    if ((w.tick & 3) === 0) this.particles.spawn(x - 9.5, y - 17, (Math.random() - 0.5) * 5, -16 - Math.random() * 8, 2, 7, SMOKE, -6, 1, 0.9);
  }

  /** A pump's two hoses, hanging slack from it, with a pulse running along while something flows. */
  /** The power lines, sagging from hook to hook, and a sign over whatever hangs on none. */
  private drawLines(w: World): void {
    if (w.mode !== MODE.SETTLE) return;
    const e = w.ents;
    const dot = this.batch.atlas.sprites.particle;
    const line = (a: number, ka: number, b: number, kb: number, alpha: number): void => {
      const ax = Fx.floor(e.x[a]) + 0.5;
      const ay = Fx.floor(e.y[a]) - (HOOK[ka] ?? 8);
      const bx = Fx.floor(e.x[b]) + 0.5;
      const by = Fx.floor(e.y[b]) - (HOOK[kb] ?? 8);
      const len = Math.hypot(bx - ax, by - ay);
      const sag = 2 + len * 0.07 + Math.sin(this.time * 1.1 + ax) * 0.5;
      const n = Math.max(2, Math.ceil(len / 0.8));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        this.batch.pushWorld(dot, ax + (bx - ax) * t, ay + (by - ay) * t + sag * 4 * t * (1 - t), 1.5, 1.5, 38, 30, 34, alpha);
      }
    };
    for (let team = 0; team < w.teamCount; team++) {
      const g = gridOf(w, team);
      for (let k = 0; k < g.lines.length; k += 2) line(g.lines[k], e.kind[g.lines[k]], g.lines[k + 1], e.kind[g.lines[k + 1]], 255);
      const source = g.nodes.some((i) => e.kind[i] === EK.TURBINE || e.kind[i] === EK.ENGINE || e.kind[i] === EK.BATTERY);
      if (source) {
        for (const i of g.nodes) {
          if (!CONSUMERS.includes(e.kind[i]) || onLine(w, g, i)) continue;
          this.batch.named("noline", Fx.floor(e.x[i]), Fx.floor(e.y[i]) - (HOOK[e.kind[i]] ?? 8) - 11 + Math.sin(this.time * 3) * 0.7, 1);
        }
      }
      // A building going up shows the line it will get.
      const site = openSite(w, team);
      if (site < 0 || !wired(e.aux2[site])) continue;
      let best = -1;
      let near = 0;
      for (const i of g.nodes) {
        const d = spans(w, i, e.aux2[site], Fx.floor(e.x[site]), Fx.floor(e.y[site]));
        if (d >= 0 && (best < 0 || d < near)) {
          best = i;
          near = d;
        }
      }
      if (best >= 0) line(best, e.kind[best], site, e.aux2[site], 90);
    }
  }

  private drawHoses(w: World, pump: number, where: (id: number) => [number, number], view: FrameView): void {
    const [px, py] = where(pump);
    const dot = this.batch.atlas.sprites.particle;
    const by = hoseHolder(w, pump);
    for (let end = 0; end < 2; end++) {
      const cell = hoseEnd(w, pump, end);
      if (cell < 0) continue;
      let ex = (cell % GRID_W) + 0.5;
      let ey = (cell >> 10) - 0.5;
      if (by >= 0 && hoseHeldEnd(w, pump) === end) {
        const [hx, hy] = by === view.localEnt && view.usePredicted ? [view.predictX, view.predictY] : where(by);
        ex = hx + w.ents.facing[by] * 4;
        ey = hy;
      }
      const sx = px + (end === HOSE.IN ? -6 : 6);
      const sy = py + 2;
      const len = Math.hypot(ex - sx, ey - sy);
      const sag = Math.min(16, 3 + len * 0.12);
      const n = Math.max(2, Math.ceil((len + sag) / 1.1));
      const rgb = end === HOSE.IN ? HOSE_IN : HOSE_OUT;
      for (let layer = 0; layer < 2; layer++) {
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          const x = sx + (ex - sx) * t;
          const y = sy + (ey - sy) * t + sag * 4 * t * (1 - t);
          if (layer === 0) {
            this.batch.pushWorld(dot, x, y, 4.6, 4.6, 44, 28, 20);
            continue;
          }
          const run = (end === HOSE.IN ? t : -t) * len * 0.07 + this.time * 3;
          const lit = w.ents.timer[pump] > 0 && run - Math.floor(run) < 0.3 ? 70 : 0;
          this.batch.pushWorld(dot, x, y, 2.8, 2.8, Math.min(255, rgb[0] + lit), Math.min(255, rgb[1] + lit), Math.min(255, rgb[2] + lit));
        }
      }
      this.batch.pushWorld(dot, ex, ey, 7, 7, 44, 28, 20);
      this.batch.pushWorld(dot, ex, ey, 5, 5, 255, 201, 77);
    }
  }

  frame(w: World, view: FrameView, dt: number): void {
    const t0 = performance.now();
    this.time += dt;
    this.pace(dt);
    this.resize();
    this.splashes(w);
    this.particles.update(dt, (x, y) => x >= 0 && x < GRID_W && y >= 0 && y < GRID_H && SOLID[w.mat[(y | 0) * GRID_W + (x | 0)]] === 1);
    this.terrain.cold = coldness(w) / 100;
    this.day = daylight(w);
    this.terrain.day = [this.day.night, this.day.glow, this.day.sun, this.day.moon];
    this.rain += ((raining(w) ? 1 : this.terrain.cold > 0.5 ? 0.45 : 0) - this.rain) * Math.min(1, dt * 0.8);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 22);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 4);

    const e = w.ents;
    const lerpPos = (id: number): [number, number] => {
      const cx = Fx.floor(e.x[id]) + Fx.frac(e.x[id]) / Fx.ONE;
      const cy = Fx.floor(e.y[id]) + Fx.frac(e.y[id]) / Fx.ONE;
      if (this.hasPrev[id] === 0) return [cx, cy];
      const a = view.alpha;
      return [
        this.prevX[id] + (cx - this.prevX[id]) * a,
        this.prevY[id] + (cy - this.prevY[id]) * a,
      ];
    };

    let focusX = this.camera.x + this.camera.viewW / 2;
    let focusY = this.camera.y + this.camera.viewH / 2;
    if (view.localEnt >= 0 && e.kind[view.localEnt] === EK.CLONK) {
      if (view.usePredicted) {
        focusX = view.predictX;
        focusY = view.predictY;
      } else {
        const [lx, ly] = lerpPos(view.localEnt);
        focusX = lx;
        focusY = ly;
      }
    }
    this.camera.update(
      dt,
      focusX,
      focusY,
      this.canvas.width / this.detail,
      this.canvas.height / this.detail,
    );

    // Explosions kick the camera. Deterministic-irrelevant: render only.
    let sx = 0;
    let sy = 0;
    if (this.shake > 0.05) {
      sx = (Math.random() * 2 - 1) * this.shake;
      sy = (Math.random() * 2 - 1) * this.shake;
    }
    const camX = this.camera.x + sx;
    const camY = this.camera.y + sy;

    this.terrain.sync(w);
    this.terrain.flow(w, camX, camY, this.camera.viewW, this.camera.viewH);
    this.collectLights(w, focusX, focusY);
    this.post.begin(this.canvas.width, this.canvas.height);
    this.terrain.draw(camX, camY, this.camera.viewW, this.camera.viewH, this.time, this.lights, this.rain);

    this.woods.begin();
    this.terrain.blaze.trees = this.forest.flames;
    this.forest.draw(w, this.woods, this.particles, this.time, dt, Math.min(1.5, wind(w) / 60), this.rain);
    this.flamesOn(w);
    this.woods.flush(camX, camY, this.camera.viewW, this.camera.viewH);

    this.batch.begin();

    const wave = ((this.time * 4) | 0) & 1;

    this.drawBirds(w);
    this.drawBombs(w);
    this.drawShadows(w, view);

    // A balloon hangs over whoever flies it, also where that is a prediction.
    const balloonPos = (id: number): [number, number] => {
      const p = lerpPos(id);
      const who = e.aux[id] - 1;
      if (who < 0 || who !== view.localEnt || !view.usePredicted) return p;
      return [view.predictX + (e.x[id] - e.x[who]) / 65536, view.predictY + (e.y[id] - e.y[who]) / 65536];
    };

    // Two passes: scenery first, then clonks and live charges on top. A player
    // must never lose their own figure behind a building they just put up.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < w.entCount; i++) {
        const kind = e.kind[i];
        if (kind === EK.NONE) continue;
        const front = kind === EK.CLONK || kind === EK.DYNAMITE;
        if ((pass === 1) !== front) continue;
        const isLocal = i === view.localEnt && view.usePredicted;
        let x: number;
        let y: number;
        if (isLocal) {
          x = view.predictX;
          y = view.predictY;
        } else {
          const p = kind === EK.BALLOON ? balloonPos(i) : lerpPos(i);
          x = p[0];
          y = p[1];
        }

        // On the ridge, behind the building.
        if (FLAG_ON[kind] !== undefined && (e.flags[i] & EF.FLAGGED) !== 0) this.batch.named(`banner${e.team[i]}_${wave}`, x + 4 - (kind === EK.TURBINE ? 0 : FLAG_ON[kind][0] / 4), y - (kind === EK.TURBINE ? 12 : FLAG_ON[kind][1] / 2 + 9), 1);
        if (kind === EK.FLAG) {
          this.batch.named(`base${e.team[i]}_${wave}`, x, y - 5, 1);
        } else if (kind === EK.SITE) {
          this.drawSite(w, i, x, y);
        } else if (kind === EK.ANIMAL) {
          const flip = e.facing[i] < 0 ? -1 : 1;
          const f = Math.floor(this.time * (e.aux[i] === SPECIES.FISH && e.aux2[i] === 1 ? 12 : 5) + i) & 1;
          if (e.aux[i] === SPECIES.HARE && e.aux2[i] === 1) this.batch.planted('hare1', x, y - 1.5, 1, flip, Math.PI, 0, 2, 1, 235, 225, 215, 255);
          else if (e.aux[i] === SPECIES.HARE) this.batch.named(`hare${(e.flags[i] & EF.GROUNDED) === 0 && e.vy[i] !== 0 ? 1 : 0}`, x + 0.5, y - 1.2, flip);
          else if (e.aux[i] === SPECIES.FISH) this.batch.named(`fish${f}`, x + 0.5, y + 0.3, flip);
          else if (e.aux[i] === SPECIES.GNAWER) {
            const busy = e.vx[i] !== 0 || e.timer[i] > 34;
            this.batch.named(`gnawer${busy ? Math.floor(this.time * 9) & 1 : 0}`, x, y - 0.6, flip);
          } else if (e.aux[i] === SPECIES.SHROOM) this.batch.named('shroom', x + 0.5, y - 2.4, i & 1 ? 1 : -1);
          else this.batch.named(`beetle${e.vx[i] !== 0 ? f : 0}`, x + 0.5, y - 0.6, flip);
        } else if (PLAIN[kind]) {
          // A pump nods while it runs.
          const nod = kind === EK.PUMP && powered(w, i) ? Math.sin(this.time * 7) * 0.5 : 0;
          this.batch.named(PLAIN[kind], x, y - (kind === EK.ENGINE ? 5.5 : 1) + nod, 1);
          if (kind === EK.SAWMILL) this.drawSaw(w, i, x, y);
          if (kind === EK.ENGINE) this.drawEngine(w, i, x, y);
        } else if (kind === EK.TURBINE) {
          this.batch.named("turbine", x, y - 1, 1);
          const f = Math.floor(this.time * (2 + wind(w) * 0.16) + i) % ROTOR_FRAMES;
          this.batch.named(`rotor${f}`, x, y - 14, 1);
        } else if (kind === EK.SAPLING) {
          if (e.aux[i] < 2) this.batch.named("tuft0", x, y - 2, 1);
        } else if (kind === EK.FOUNDRY) {
          this.batch.named("foundry", x, y - 4, 1);
          // Chimney smoke while it has something to smelt.
          if ((w.tick & 7) === 0) {
            this.particles.spawn(
              x + 9,
              y - 18,
              (Math.random() - 0.5) * 6,
              -14 - Math.random() * 8,
              1.6,
              7,
              SMOKE,
              -6,
              1,
              0.8,
            );
          }
        } else if (kind === EK.ELEVATOR) {
          const top = Fx.floor(e.y[i]);
          for (let s = 0; s < ELEVATOR_LEN; s += 32) {
            this.batch.named("rail", x, top + s + 16, 1);
          }
          let platY = top + 6;
          for (let c = 0; c < w.entCount; c++) {
            if (e.kind[c] !== EK.CLONK || (e.flags[c] & EF.IN_LIFT) === 0)
              continue;
            if (Math.abs(Fx.floor(e.x[c]) - Fx.floor(e.x[i])) > 12) continue;
            platY = Fx.floor(e.y[c]) + 8;
          }
          this.batch.named("lift", x, platY, 1);
        } else if (kind === EK.LORRY) {
          const loaded = lorryLoad(w, i) > 0 ? 1 : 0;
          this.batch.named(`lorry${loaded}`, x, y - 1, e.facing[i] < 0 ? -1 : 1);
        } else if (kind === EK.CATAPULT) {
          this.batch.named(`catapult${e.timer[i] > 24 ? 1 : 0}`, x, y - 3.5, e.facing[i] < 0 ? -1 : 1);
        } else if (kind === EK.BALLOON) {
          this.batch.named('balloon', x, y - 22, 1);
          if (e.aux[i] > 0 && w.frames[e.player[e.aux[i] - 1]]?.dy < 0) {
            this.particles.burst(x, y - 17, 1, 3, 0.2, 4.5, Math.random() < 0.5 ? [255, 214, 110] : [255, 140, 40], -60, BIT.PUFF);
          }
        } else if (kind === EK.BOAT) {
          this.batch.named('boat', x, y - 7.2 + Math.sin(this.time * 1.7 + i) * 0.25, e.facing[i] < 0 ? -1 : 1);
        } else if (kind === EK.TRUNK) {
          if ((e.flags[i] & EF.CARRIED) === 0) this.drawTrunk(w, i, x, y);
        } else if (kind === EK.FIND) {
          const what = e.item[i];
          const lit = what === FIND.FLINT && e.timer[i] > 0;
          if (lit) {
            // It has struck the ground and is about to go off.
            const shake = Math.sin(this.time * 70) * 0.5;
            const g = (w.tick >> 1) & 1 ? 255 : 150;
            this.batch.turned(this.batch.atlas.sprites.flint, x + shake, y, 5.6, 5.4, shake * 0.3, 255, g, g);
            this.particles.spawn(x, y - 2, (Math.random() - 0.5) * 40, -24 - Math.random() * 24, 0.45, 2.2, EMBER, 60, BIT.SPARK);
            continue;
          }
          const loose = LOOSE[what];
          if (loose !== undefined) {
            // Every one lies its own way in the ground, and a little in its shade.
            const s = this.batch.atlas.sprites[`item${loose}`];
            const big = 0.86 + ((i * 7) % 5) * 0.07;
            this.batch.turned(s, x, y, 7.33 * big, 6 * big, (i * 2.4) % 6.283, 232, 224, 216);
          } else this.batch.named(what === FIND.FLINT ? "flint" : "chest", x, y, 1);
          // A glint now and then, or it is lost among the pebbles.
          if (what <= FIND.CHEST && Math.random() < 0.006) this.particles.spawn(x + (Math.random() - 0.5) * 4, y - 1, 0, -3, 0.5, 2.2, what === FIND.FLINT ? EMBER : GOLD_RGB, 0, BIT.SPARK);
        } else if (kind === EK.ITEM) {
          // What somebody carries is drawn with them.
          if ((e.flags[i] & EF.CARRIED) !== 0) continue;
          this.batch.named(`item${e.item[i]}`, x, y, 1);
        } else if (kind === EK.DYNAMITE) {
          if (e.item[i] === GEAR.FLINT) {
            const f = this.batch.atlas.sprites.flint;
            this.batch.turned(f, x, y, 5, 4.9, this.time * 13 * (e.vx[i] < 0 ? -1 : 1));
            if (Math.random() < 0.5) this.particles.spawn(x, y, 0, 0, 0.3, 1.8, EMBER, 10, BIT.SPARK);
            continue;
          }
          // The fuse blinks faster the closer it is to going off.
          const fuse = e.aux[i];
          const rate = fuse > FUSE_TICKS / 2 ? 6 : fuse > 20 ? 3 : 1;
          const lit = (w.tick / rate) & 1 ? 1 : 0;
          this.batch.named(`${e.item[i] === GEAR.KEG ? "keg" : "dyn"}${lit}`, x, y, 1);
          if ((w.tick & 3) === 0) {
            this.particles.spawn(
              x + 2,
              y - 6,
              (Math.random() - 0.5) * 8,
              -18,
              0.4,
              3,
              EMBER,
              10,
              BIT.SPARK,
            );
          }
        } else if (kind === EK.CLONK) {
          y = this.easeStep(i, y, (e.flags[i] & EF.GROUNDED) !== 0 && !this.flies(w, i), dt);
          const frame = this.clonkFrame(w, i, x, y);
          // Round in a few frames instead of a snap from one side to the other.
          const want = e.facing[i] < 0 ? -1 : 1;
          const shown = this.turned[i] === 0 ? want : this.turned[i];
          const turned = want > 0 ? Math.min(1, shown + dt * 17) : Math.max(-1, shown - dt * 17);
          this.turned[i] = turned === 0 ? want * 0.01 : turned;
          const flip = Math.abs(turned) < 0.3 ? 0.3 * want : turned;
          // Flash red when badly hurt.
          const hp = e.hp[i];
          let r = 255;
          let g = 255;
          let b = 255;
          if (hp < CLONK_HP / 3 && ((w.tick >> 2) & 1) === 0) {
            g = 150;
            b = 140;
          }
          // The load rides on the back, where it fits a tunnel, not over the head.
          if (dragged(w, i) >= 0) this.drawTow(w, i, x, y, flip);
          else for (let load = e.carry[i], k = 0; load >= 0 && k < 3; load = e.carry[load], k++) {
            this.batch.named(`item${e.item[load]}`, x - flip * (k === 1 ? 4.4 : 3.2), y - 1.4 - (k === 2 ? 4.6 : k * 2.6), flip);
          }
          // Inside the base he stands at the back of the room, in the half light.
          if ((e.flags[i] & EF.INSIDE) !== 0) r = g = b = 150;
          this.batch.named(`worker${e.team[i]}_${frame}`, x, y, flip, r, g, b);
          if (e.player[i] === view.localPlayer) {
            const tc = TEAM_COLORS_RGB[e.team[i]];
            if (i === view.localEnt) {
              // The worker being steered: a chevron bobbing over the helmet.
              const bob = Math.sin(this.time * 4) * 0.8;
              this.batch.named("chevron", x, y - 12 + bob, 1, 255, 255, 255);
              this.batch.named("chevron", x, y - 12.4 + bob, 1, tc[0], tc[1], tc[2]);
            } else if (e.order[i] !== 0 && e.order[i] !== 4) {
              // Where this worker was sent.
              this.batch.named("pin", e.ordX[i] + 1.5, e.ordY[i] - 3.5, 1, tc[0], tc[1], tc[2]);
            }
          }
        }
      }
    }


    // The near side of a basket, in front of whoever stands in it.
    for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.BALLOON) {
      const [bx, by] = balloonPos(i);
      this.batch.named('basket', bx, by - 2.6, 1);
    }
    this.drawLines(w);
    for (let i = 0; i < w.entCount; i++) if (e.kind[i] === EK.PUMP) this.drawHoses(w, i, lerpPos, view);
    this.drawLoam(w, view);
    this.drawArc(w, view);
    this.particles.draw(this.batch);
    this.batch.flush(camX, camY, this.camera.viewW, this.camera.viewH);
    this.post.end(this.canvas.width, this.canvas.height, {
      night: this.day.night,
      glow: this.day.glow,
      camX,
      camY,
      viewW: this.camera.viewW,
      viewH: this.camera.viewH,
      lights: this.terrain.lightData,
      cols: this.terrain.lightCols,
      count: Math.min(this.lights.length, MAX_LIGHTS),
    });

    const ms = performance.now() - t0;
    this.frameMs += (ms - this.frameMs) * 0.1;
  }
}
