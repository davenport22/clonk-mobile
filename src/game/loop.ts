import { flagBar } from '../sim/outpost';
import { FLAG_COINS } from '../data/config';
import { burnOf, practised } from '../sim/skill';
import { PLANS, PLAN_COINS, knowsPlan, planDone, planOf } from '../sim/plans';
import { SPECIES } from '../sim/animal';
import { CHEST_COINS, GOLD_COINS } from '../data/config';
import { FIND } from '../sim/finds';
import { trunkAt } from '../sim/trunk';
import * as Fx from '../fx/fx';
import { Sfx } from '../audio/audio';
import {
  BATTERY_CHARGE,
  CLONK_H,
  CLONK_HP,
  CREW_MAX,
  HIRE_COST,
  GRID_H,
  GRID_W,
  HASH_PERIOD,
  MAX_BREATH,
  MODE,
  TICK_HZ,
  TICK_MS,
} from '../data/config';
import { CHUNK_KIND, CHUNK_KIND_COUNT, CHUNK_NAMES, LIQUID, MAT } from '../data/materials';
import { markAllChunks, setCell } from '../sim/grid';
import { CMD, crewOf } from '../sim/crew';
import { Controls } from '../input/controls';
import type { Relay } from '../net/client';
import { BOAT_COST } from '../sim/boat';
import { WHEELED } from '../sim/catapult';
import { HH, timberAt } from '../sim/clonk';
import { Lockstep } from '../net/lockstep';
import type { Bundle, ServerMsg } from '../net/protocol';
import {
  canAfford,
} from '../sim/build';
import { stateHash } from '../sim/hash';
import { startRound, tickWorld, ticksRemaining } from '../sim/sim';
import { deserialize, serialize } from '../sim/snapshot';
import { GEAR, GEAR_COUNT, GEAR_NAMES, PACK, RECIPES, hasGear } from '../sim/gear';
import { HOSE_ACT, hoseOffer } from '../sim/hose';
import { gridOf, onLine, wired } from '../sim/wires';
import { BTN, TOOL } from '../sim/input';
import { loadOf } from '../sim/load';
import { RANK_NAMES, RANK_XP, SKILL_COUNT, knows, nameOf, rankOf, toLearn, xpOf } from '../sim/skill';
import { treeInFront } from '../sim/tree';
import { HAZARD } from '../sim/hazard';
import { SCENARIOS, goalsMet } from '../sim/scenario';
import {
  BUILDINGS, BUILDING_NAMES, BUY, CONSUMERS, SELL, costOf, countOf, demandOf, openSite, powerOf, raining, supplyOf, wind,
} from '../sim/settle';
import { EF, EK, EV, atHome, type World } from '../sim/world';
import { Renderer } from '../render/renderer';
import { SKILL_NAMES, type GameOverlay, type PanelState, type WorkerState } from '../ui/gameui';
import { ICONS } from '../ui/icons';
import { Guide, firstStepsDone, markFirstSteps, type Look } from './guide';
import { predictLocal, type Predicted } from './predict';

export interface GameOpts {
  seed: number;
  you: number;
  playerCount: number;
  teamCount: number;
  goldToWin?: number;
  mode?: number;
  bots?: boolean[];
  scenario?: number;
  hazards?: boolean;
  relay: Relay | null;
  isHost: boolean;
  onExit: () => void;
  /** Show a newcomer what to do, one task at a time. */
  guide?: boolean;
  /** A snapshot to continue from instead of a fresh round. */
  resume?: Uint8Array;
  /** Keeps the game, or lets go of it once the round is over (null). False when it could not. */
  onSave?: (data: Uint8Array | null, tick: number) => boolean;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

/**
 * Recomputes a per-column ground height for the terrain shader, which uses it
 * to decide where daylight stops and cave darkness begins.
 *
 * Only ground counts. Tree canopies and trunks sit above the ground, and
 * treating them as the surface would put every tree in its own pool of
 * darkness. Only needed on round start and after a resync.
 */
function isGround(m: number): boolean {
  return m !== MAT.SKY && LIQUID[m] === 0 && m !== MAT.LEAVES && m !== MAT.WOOD && m !== MAT.FIRE && m !== MAT.LADDER && m !== MAT.PROP && m !== MAT.RAIL && m !== MAT.GAS;
}

function surfaceFrom(w: World): Int32Array {
  const out = new Int32Array(GRID_W);
  for (let x = 0; x < GRID_W; x++) {
    let y = 0;
    for (; y < GRID_H; y++) {
      if (isGround(w.mat[y * GRID_W + x])) break;
    }
    out[x] = y;
  }
  return out;
}

/** What comes finished rather than as a site to supply. */
const ready = (k: number) => (k === EK.BOAT ? BOAT_COST : WHEELED[k]);

/** What still opens a building, or null when it is open. */
function planState(w: World, team: number, kind: number): { say: string; done: number; need: number; coins: number; ok: boolean } | null {
  if (knowsPlan(w, team, kind)) return null;
  const k = planOf(kind);
  return { say: PLANS[k].say, done: planDone(w, team, k), need: PLANS[k].need, coins: PLAN_COINS, ok: w.coins[team] >= PLAN_COINS };
}

function denyReason(code: number): string {
  if (code === 17) return 'Stand in your sawmill, foundry, powder house or wind turbine to raise a flag on it';
  if (code === 18) return 'Too close to a base you already have';
  if (code === 15) return 'You have no plan for that yet. The Build window says how to get it';
  if (code === 14) return 'You need your arms to swim. Get your feet on the ground to dig';
  if (code === 0) return 'Not enough material. Chop wood, mine coal';
  if (code === 1) return 'No room here';
  if (code === 2) return 'Needs solid ground';
  if (code === 7) return 'The hose reaches no further';
  if (code === 10) return 'A boat needs open water in front of you';
  if (code === 9) return 'Too high for somebody who cannot climb. Dig a slant up, build a ladder, or learn climbing';
  if (code === 8) return 'A ladder takes wood: 1 for every stretch. Chop a tree';
  if (code === 11) return 'It takes a saw to make logs of a trunk. 5 coins, in the Base window';
  if (code === 16) return 'Your pack is full and the flint slips from your hands. Run!';
  if (code === 13) return 'Your pack is full. Put something back at the base to take the flint';
  if (code === 12) return 'Not enough coins. Bring gold home or sell something';
  return 'Shaft is blocked';
}

/** What runs out comes first; axe and hammer are in the pack from the start. */
const SHELF = [GEAR.SAW, GEAR.FLINT, GEAR.STICK, GEAR.KEG, GEAR.PROP, GEAR.RAIL, GEAR.AXE, GEAR.HAMMER];

/** Said once, the first time a piece of it is picked up. By CHUNK_KIND. */
const GOOD_FOR = [
  'Coal: for smelting metal and making charges. Carry it to the base',
  'Ore: a foundry smelts it into metal, with coal',
  'Gold! Carry it to the base. It counts for the round and pays 10 coins',
  'Metal: for turbines, lifts and rails',
  'Wood: for buildings, ladders and props',
  'Clay: one lump at the base lays one loam bridge',
  'Brimstone: with coal it makes charges and flints',
  'Stone: throw it at somebody, or bring it home for a sawmill',
];

const END_NAMES = ['intake', 'drain'];
/** What the hose button says, by what it would do. */
function hoseWords(act: number, end: number): string {
  if (act === HOSE_ACT.TAKE) return `Take ${END_NAMES[end]}`;
  if (act === HOSE_ACT.LIFT) return `Lift ${END_NAMES[end]}`;
  return act === HOSE_ACT.LAY ? `Lay ${END_NAMES[end]}` : `Hang up ${END_NAMES[end]}`;
}

/** Puts an untouched canvas in the place of one whose picture is lost for good. */
export function anew(old: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = old.cloneNode() as HTMLCanvasElement;
  old.replaceWith(canvas);
  return canvas;
}

export class Game {
  private world: World;
  private surface: Int32Array;
  private renderer: Renderer;
  private overlay: GameOverlay;
  private canvas: HTMLCanvasElement;
  private controls: Controls;
  private lockstep: Lockstep;
  private sfx = new Sfx();
  private opts: GameOpts;
  private raf = 0;
  private last = 0;
  private running = false;
  private rttMs = 60;
  private pingTimer = 0;
  private desyncPaused = false;
  /** Wall-clock ms when a snapshot was last requested, to avoid asking twice
   *  for the same recovery. Zero means nothing is pending. */
  private awaitingSnapshotSince = 0;
  /** Wall-clock ms since the input stream first showed a hole, or 0. */
  private gapSince = 0;
  private predicted: Predicted = { x: 0, y: 0, valid: false };
  private wakeLock: WakeLockSentinelLike | null = null;
  /** Materials whose use has been explained. */
  private insideHints = 0;
  private told = new Set<number>();
  private goldPaid = false;
  private towHints = 0;
  private firstDigDone = false;
  private hudFrame = 0;
  private resultShown = false;
  private aimWorldX = 0;
  private aimWorldY = 0;
  private showAim = false;
  private guide: Guide | null = null;
  private look: Look | null = null;

  constructor(canvas: HTMLCanvasElement, overlay: GameOverlay, opts: GameOpts) {
    this.opts = opts;
    this.overlay = overlay;

    const round = startRound({
      seed: opts.seed,
      playerCount: opts.playerCount,
      teamCount: opts.teamCount,
      goldToWin: opts.goldToWin,
      mode: opts.mode,
      bots: opts.bots,
      scenario: opts.scenario,
      hazards: opts.hazards,
    });
    this.world = opts.resume ? deserialize(opts.resume) : round.world;
    this.surface = surfaceFrom(this.world);
    // Dev builds only: a handle for poking the running game from the console
    // and from browser tests. Stripped from production by Vite.
    if (import.meta.env.DEV) {
      const g = window as unknown as Record<string, unknown>;
      g.__game = this;
      g.__dev = { setCell, markAllChunks, MAT };
    }

    this.canvas = canvas;
    this.renderer = new Renderer(canvas);
    if (this.renderer.lost) throw new Error('The picture could not be loaded. Please reload the page.');
    this.controls = new Controls(overlay);
    this.lockstep = new Lockstep(
      opts.playerCount,
      opts.relay ? (f) => opts.relay!.sendInput(f) : null,
    );
    this.controls.onTactical = (on) => {
      this.renderer.camera.tactical = on;
      this.overlay.hint(on ? 'Tactical view' : 'Close view', 1200);
    };
    this.controls.atTree = () => this.treeAt() >= 0 || this.trunkHere() >= 0;
    this.controls.onPause = () => this.togglePause();
    this.overlay.onPause = () => this.togglePause();
    this.controls.canOrder = () => crewOf(this.world, opts.you, []) > 1;
    document.addEventListener('visibilitychange', this.onHide);
    window.addEventListener('pagehide', this.onHide);
    this.controls.onZoom = (d) => this.renderer.camera.nudgeZoom(d);
    this.controls.onOrder = (sx, sy) => {
      const [wx, wy] = this.renderer.camera.toWorld(sx, sy, this.canvas.clientWidth, this.canvas.clientHeight);
      this.controls.issue(CMD.ORDER, wx, wy);
    };
    this.overlay.onTake = (k) => this.controls.issue(CMD.TAKE, k);
    this.overlay.onCall = () => this.controls.issue(CMD.FOLLOW);
    const panelCmd: Record<string, number> = {
      sell: CMD.SELL, buy: CMD.BUY, make: CMD.MAKE, equip: CMD.EQUIP, stow: CMD.STOW, switch: CMD.SWITCH, mark: CMD.MARK, learn: CMD.LEARN, flag: CMD.FLAG, plan: CMD.PLAN,
    };
    this.overlay.onPanel = (act, k, n) => this.controls.issue(panelCmd[act], k, n);
    this.overlay.onHose = () => this.controls.issue(CMD.HOSE);
    this.overlay.onWork = () => this.controls.issue(CMD.WORK);
    this.overlay.onLadder = (down) => (this.controls.ladder = down);
    this.overlay.onHire = () => {
      const w = this.world;
      if (crewOf(w, opts.you, []) >= CREW_MAX) this.overlay.hint('Your crew is full', 1800);
      else if (w.coins[w.playerTeam[opts.you]] < HIRE_COST) this.overlay.hint(`Hiring costs ${HIRE_COST} coins. Sell goods at the base`, 2400);
      else this.controls.issue(CMD.HIRE);
    };

    const id = this.world.playerEnt[opts.you];
    this.renderer.reset(
      this.world,
      this.surface,
      id >= 0 ? Fx.floor(this.world.ents.x[id]) : GRID_W / 2,
      id >= 0 ? Fx.floor(this.world.ents.y[id]) : GRID_H / 2,
    );

    this.sfx.unlock();
    void this.acquireWakeLock();
    // A kept game goes on with the tasks only if they were still open.
    if (opts.guide && !(opts.resume && firstStepsDone())) {
      this.guide = new Guide();
      markFirstSteps(false);
    }
    this.overlay.onSkipGuide = () => this.endGuide('The rest is up to you. The next goal stands top left.');
    if (opts.resume) this.overlay.hint('Welcome back. Everything is where you left it.', 3000);
    else if (!opts.guide) this.overlay.hint(
      !this.controls.desktop
        ? 'Left thumb walks, push up to jump. Hold Dig and lean to dig, double tap it at a tree. Gold has to be blasted.'
        : this.controls.scheme === 'keys'
          ? 'Arrows walk and jump. Hold D and steer with the arrows to dig, double tap D at a tree. Space uses the tool in hand. Gold has to be blasted.'
          : 'A and D walk, W climbs. Hold the left button to dig towards the cursor, double click at a tree. Gold has to be blasted.',
      8000,
    );
  }

  private endGuide(say: string): void {
    this.guide = null;
    this.look = null;
    this.overlay.setGuide(null);
    this.overlay.hideWay();
    markFirstSteps(true);
    this.overlay.cheer(say);
  }

  /** Keeps the arrow of the first steps on its spot while the view moves. */
  private pointWay(): void {
    const at = this.look?.at;
    if (!at || this.overlay.panelOpen) {
      if (this.guide) this.overlay.hideWay();
      return;
    }
    const cam = this.renderer.camera;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.overlay.setWay(((at[0] - cam.x) / cam.viewW) * w, ((at[1] - cam.y) / cam.viewH) * h, w, h);
  }

  // --- lifecycle -----------------------------------------------------------

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const frame = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(frame);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(frame);
  }

  // --- saving and pausing --------------------------------------------------

  private paused = false;
  private saveTimer = 0;

  /** A phone may end the page any moment after it is hidden, so keep it now. */
  private onHide = (ev: Event): void => {
    if (ev.type === 'visibilitychange' && document.visibilityState !== 'hidden') return;
    this.save();
    if (!this.paused && this.lockstep.solo && this.world.phase !== 1) this.togglePause();
  };

  private save(): boolean {
    if (!this.running || !this.opts.onSave || this.world.phase === 1) return false;
    this.saveTimer = 0;
    return this.opts.onSave(serialize(this.world), this.world.tick);
  }

  private togglePause(): void {
    if (this.resultShown || !this.running) return;
    this.paused = !this.paused;
    this.controls.paused = this.paused;
    if (!this.paused) {
      this.overlay.hideBanner();
      this.sfx.suspend(false);
      return;
    }
    const solo = this.lockstep.solo;
    const kept = this.save();
    // With others in the room the world goes on; only the card is yours.
    if (solo) this.sfx.suspend(true);
    const card = this.overlay.showBanner(`
      <h1>${solo ? 'Paused' : 'Menu'}</h1>
      <div class="tag">${solo ? (kept ? 'Saved. You can continue from the start screen.' : 'This browser does not let the game save.') : 'The others play on while this is open.'}</div>
      <button class="primary" id="resume">Continue</button>
      <button id="sound"></button>
      <button id="music"></button>
      <button id="leave">${solo ? (kept ? 'Save and leave' : 'Leave without saving') : 'Leave the room'}</button>
    `);
    const sound = card.querySelector<HTMLButtonElement>('#sound')!;
    const music = card.querySelector<HTMLButtonElement>('#music')!;
    const label = (): void => {
      music.innerHTML = `${ICONS.music}Music: ${this.sfx.tunes ? 'on' : 'off'}`;
      music.disabled = !this.sfx.enabled;
      sound.innerHTML = `${ICONS.sound}Sound: ${this.sfx.enabled ? 'on' : 'off'}`;
    };
    label();
    sound.addEventListener('click', () => {
      this.sfx.setEnabled(!this.sfx.enabled);
      label();
    });
    music.addEventListener('click', () => {
      this.sfx.setTunes(!this.sfx.tunes);
      label();
    });
    const resume = card.querySelector<HTMLButtonElement>('#resume')!;
    resume.addEventListener('click', () => this.togglePause());
    card.querySelector('#leave')!.addEventListener('click', () => {
      this.overlay.hideBanner();
      this.opts.onExit();
    });
    if (this.controls.desktop) resume.focus();
  }

  /** Development hook: advances the loop by hand, for headless verification. */
  stepFrames(count: number, msPerFrame = 1000 / 60): void {
    for (let i = 0; i < count; i++) {
      this.last = performance.now() - msPerFrame;
      this.frame(performance.now());
    }
  }

  /** Development hook: the live input frame, so tests can drive the clonk. */
  devControls(): Controls {
    return this.controls;
  }

  private atTrunk = 0;
  private trunkHints = 0;

  /** The tree the steered worker could fell where it stands, or -1. */
  private treeAt(): number {
    const w = this.world;
    const id = w.playerEnt[this.opts.you];
    if (id < 0) return -1;
    const cell = timberAt(w, id, w.ents.facing[id]);
    return cell >= 0 ? cell : treeInFront(w, Fx.floor(w.ents.x[id]), Fx.floor(w.ents.y[id]) + HH, w.ents.facing[id], 0);
  }

  /** The felled trunk within reach of the steered worker, or -1. */
  private trunkHere(): number {
    const id = this.world.playerEnt[this.opts.you];
    return id < 0 ? -1 : trunkAt(this.world, id);
  }

  /** Development hook: read-only view of simulation state for assertions. */
  probe(): Record<string, number> {
    const w = this.world;
    const id = w.playerEnt[this.opts.you];
    return {
      tick: w.tick,
      phase: w.phase,
      gold: w.gold[0],
      entCount: w.entCount,
      x: id >= 0 ? Fx.floor(w.ents.x[id]) : -1,
      y: id >= 0 ? Fx.floor(w.ents.y[id]) : -1,
      carry: id >= 0 ? w.ents.carry[id] : -1,
      frameMs: this.renderer.frameMs,
      hash: stateHash(w),
      streamHash: this.lockstep.streamHash,
      buffered: this.lockstep.buffered,
      stalls: this.lockstep.stalls,
      stale: this.lockstep.stale,
      gap: this.lockstep.gap ? 1 : 0,
    };
  }

  private lostAt = 0;

  /**
   * Gets the picture back after the browser took it away. The game itself is
   * unharmed, so all it needs is a fresh canvas and everything loaded again.
   * Returns whether there is something to draw on.
   */
  private sighted(now: number): boolean {
    if (!this.renderer.lost) return true;
    // A phone may refuse for a while: once a second is often enough.
    if (now - this.lostAt < 1000) return false;
    this.lostAt = now;
    const canvas = anew(this.canvas);
    this.canvas = canvas;
    try {
      const { zoomBias, tactical } = this.renderer.camera;
      const r = new Renderer(canvas);
      r.camera.zoomBias = zoomBias;
      r.camera.tactical = tactical;
      const w = this.world;
      const id = w.playerEnt[this.opts.you];
      r.reset(w, this.surface, id >= 0 ? Fx.floor(w.ents.x[id]) : GRID_W / 2, id >= 0 ? Fx.floor(w.ents.y[id]) : GRID_H / 2);
      this.renderer = r;
      return true;
    } catch {
      this.overlay.hint('Your phone is short of memory. Close other tabs, or reload: your game is kept', 3000);
      return false;
    }
  }

  stop(): void {
    this.save();
    this.renderer.dispose();
    this.running = false;
    document.removeEventListener('visibilitychange', this.onHide);
    window.removeEventListener('pagehide', this.onHide);
    this.sfx.close();
    cancelAnimationFrame(this.raf);
    this.controls.destroy();
    void this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
  }

  // --- net -----------------------------------------------------------------

  pushBundle(b: Bundle): void {
    this.lockstep.pushBundle(b);
  }

  handleControl(msg: ServerMsg): void {
    if (msg.t === 'pong') {
      this.rttMs = Math.max(8, performance.now() - msg.ts);
    } else if (msg.t === 'desync' || msg.t === 'needSnapshot') {
      if (msg.t === 'desync') {
        this.desyncPaused = true;
        // A snapshot is already on its way, so do not also ask for one.
        this.awaitingSnapshotSince = performance.now();
        this.overlay.net('Out of step, resyncing…');
      }
      if (this.opts.isHost && this.opts.relay) {
        const snap = serialize(this.world);
        this.opts.relay.sendSnapshot(this.world.tick, snap);
        // The host rebuilds from its own snapshot too, so every peer ends up
        // with identical material *and* identical pending-chunk scheduling.
        this.applySnapshot(snap);
      }
    }
  }

  /** Replaces local state with the host's snapshot. Ugly but honest (PRD 6.4). */
  applySnapshot(payload: Uint8Array): void {
    try {
      const w = deserialize(payload);
      this.world = w;
      this.surface = surfaceFrom(w);
      const id = w.playerEnt[this.opts.you];
      this.renderer.reset(
        w,
        this.surface,
        id >= 0 ? Fx.floor(w.ents.x[id]) : GRID_W / 2,
        id >= 0 ? Fx.floor(w.ents.y[id]) : GRID_H / 2,
      );
      this.lockstep.dropUntil(w.tick);
      this.desyncPaused = false;
      this.awaitingSnapshotSince = 0;
      this.gapSince = 0;
      this.overlay.net(null);
      this.overlay.hint('Resynced', 1500);
    } catch (err) {
      this.overlay.net(`Resync failed: ${(err as Error).message}`);
    }
  }

  // --- frame ---------------------------------------------------------------

  private frame(now: number): void {
    const dtMs = Math.min(now - this.last, 250);
    this.last = now;
    const dt = dtMs / 1000;
    const resting = this.paused && this.lockstep.solo;
    this.controls.movePoint(dt);
    this.updateAim();
    const local = this.controls.read();
    // Someone holding the shovel at a trunk may be waiting for it to fall.
    const idle = (local.buttons & (BTN.ACTION | BTN.CHOP)) === BTN.ACTION && local.sel === TOOL.SHOVEL && this.treeAt() >= 0;
    this.atTrunk = idle ? this.atTrunk + dt : 0;
    if (this.atTrunk > 0.8 && this.trunkHints < 3) {
      this.trunkHints++;
      this.atTrunk = -6;
      this.overlay.hint(!this.controls.desktop ? 'To fell the tree, stand still and double tap Dig' : this.controls.scheme === 'keys' ? 'To fell the tree, stand still and double tap D' : 'To fell the tree, stand still and double click', 2600);
    }
    if (this.opts.onSave && !resting) {
      this.saveTimer += dt;
      if (this.saveTimer > 20) this.save();
    }

    if (this.opts.relay) {
      this.pingTimer += dtMs;
      if (this.pingTimer > 2000) {
        this.pingTimer = 0;
        this.opts.relay.send({ t: 'ping', ts: performance.now() });
      }
    }

    if (this.lockstep.gap) {
      if (this.gapSince === 0) this.gapSince = now;
    } else {
      this.gapSince = 0;
    }

    // A hole in the input stream is only fatal if it does not fill in: the
    // relay may be replaying the missing ticks right now.
    const stuckOnGap = this.gapSince > 0 && now - this.gapSince > 500;
    if (this.opts.relay && (this.lockstep.needsResync || stuckOnGap)) {
      const pending = this.awaitingSnapshotSince > 0 && now - this.awaitingSnapshotSince < 5000;
      if (!pending) {
        this.awaitingSnapshotSince = now;
        this.desyncPaused = true;
        this.overlay.net(stuckOnGap ? 'Lost sync, recovering…' : 'Catching up…');
        this.opts.relay.send({ t: 'resync' });
      }
    }

    if (!this.desyncPaused && !resting) {
      for (const inputs of this.lockstep.pump(dtMs, local, this.world.tick)) {
        this.renderer.capturePrev(this.world);
        tickWorld(this.world, inputs);
        this.drainEvents();
        if (this.opts.relay && this.world.tick % HASH_PERIOD === 0) {
          this.opts.relay.send({
            t: 'hash',
            tick: this.world.tick,
            hash: stateHash(this.world),
            stream: this.lockstep.streamHash,
          });
        }
      }
    }

    const localEnt = this.world.playerEnt[this.opts.you];
    if (!this.lockstep.solo && !this.desyncPaused) {
      const latencyTicks = Math.ceil(this.rttMs / TICK_MS) + this.lockstep.buffered;
      predictLocal(this.world, localEnt, local, Math.min(latencyTicks, 6), this.predicted);
    } else {
      this.predicted.valid = false;
    }

    if (this.sighted(now)) this.renderer.frame(
      this.world,
      {
        localEnt,
        localPlayer: this.opts.you,
        predictX: this.predicted.x,
        predictY: this.predicted.y,
        loam: local.sel === TOOL.LOAM,
        arc: localEnt >= 0 && this.world.phase === 0 && (this.world.ents.carry[localEnt] >= 0 || local.sel === TOOL.DYNAMITE || local.sel === TOOL.KEG || local.sel === TOOL.FLINT) ? [local.dx, local.dy] : null,
        usePredicted: this.predicted.valid,
        alpha: this.lockstep.alpha,
        aimX: this.aimWorldX,
        aimY: this.aimWorldY,
        showAim: this.showAim,
      },
      resting ? 0 : dt,
    );

    if (!resting) this.surroundings();
    this.pointWay();
    this.updateHud();
  }

  private stepX = 0;
  private airFrame = 0;

  /** Footsteps and the air around the worker being steered. */
  private surroundings(): void {
    const w = this.world;
    const id = w.playerEnt[this.opts.you];
    if (id < 0) return;
    const x = w.ents.x[id] / Fx.ONE;
    const y = Fx.floor(w.ents.y[id]);
    if ((w.ents.flags[id] & EF.GROUNDED) !== 0 && Math.abs(x - this.stepX) > 6.5) {
      this.stepX = x;
      const under = w.mat[Math.min(GRID_H - 1, y + (CLONK_H >> 1) + 1) * GRID_W + Fx.floor(w.ents.x[id])];
      this.sfx.step(under !== MAT.EARTH && under !== MAT.SAND);
    }
    if (++this.airFrame % 20 === 0) {
      const depth = Math.max(0, Math.min(1, (y - this.surface[Fx.floor(w.ents.x[id])]) / 60));
      this.sfx.air(depth, Math.min(1, Math.abs(wind(w)) / 100), raining(w));
    }
  }

  /**
   * Turns the mouse cursor into the aim channel of the input frame.
   *
   * Done here rather than in the input layer because this is the only place
   * that knows both the camera and where the clonk actually is. The result goes
   * through the relay like any other input, so a desktop player's aim is as
   * deterministic as a phone player's stick.
   */
  private updateAim(): void {
    const me = this.world.playerEnt[this.opts.you];
    if (me >= 0) this.controls.facing = this.world.ents.facing[me] < 0 ? -1 : 1;
    if (!this.controls.desktop || !this.controls.hasCursor) {
      this.aimWorldX = 0;
      this.aimWorldY = 0;
      this.showAim = false;
      return;
    }
    const id = this.world.playerEnt[this.opts.you];
    if (id < 0) {
      this.showAim = false;
      return;
    }
    const [wx, wy] = this.renderer.camera.toWorld(
      this.controls.cursorX,
      this.controls.cursorY,
      this.canvas.clientWidth,
      this.canvas.clientHeight,
    );
    const cx = this.predicted.valid ? this.predicted.x : Fx.floor(this.world.ents.x[id]);
    const cy = this.predicted.valid ? this.predicted.y : Fx.floor(this.world.ents.y[id]);
    this.controls.setAim(wx - cx, wy - cy);
    this.aimWorldX = wx;
    this.aimWorldY = wy;
    this.showAim = true;
  }

  private drainEvents(): void {
    const ev = this.world.events;
    for (let i = 0; i < ev.length; i += 5) {
      const type = ev[i];
      const cam = this.renderer.camera;
      const off = (ev[i + 1] - cam.x) / cam.viewW - 0.5;
      const up = (ev[i + 2] - cam.y) / cam.viewH - 0.5;
      this.sfx.from(off * 1.4, Math.hypot(off, up) * 2);
      if (type === EV.DIG) {
        this.sfx.dig(ev[i + 3]);
        if (ev[i + 3] === MAT.ROCK && !this.guide && !this.told.has(-1) && ev[i + 4] === this.world.playerTeam[this.opts.you]) {
          this.told.add(-1);
          this.overlay.hint(this.controls.desktop ? 'Rock breaks into stones. Q picks one up' : 'Rock breaks into stones. Tap Dig beside one to pick it up', 4500);
        }
        if (!this.firstDigDone && !this.guide) {
          this.firstDigDone = true;
          this.overlay.hint('Carry what you dig into your winding house to bank it.', 4500);
        }
      } else if (type === EV.DEPOSIT) {
        this.sfx.deposit();
        if (ev[i + 3] === CHUNK_KIND.GOLD && ev[i + 4] === this.world.playerTeam[this.opts.you]) {
          this.overlay.flyGold(
            ((ev[i + 1] - cam.x) / cam.viewW) * this.canvas.clientWidth,
            ((ev[i + 2] - cam.y) / cam.viewH) * this.canvas.clientHeight,
          );
          if (!this.goldPaid && !this.guide) {
            this.goldPaid = true;
            this.overlay.hint(`Gold home: ${GOLD_COINS} coins. Spend them in the Base window`, 4500);
          }
        }
      } else if (type === EV.MEAL) {
        if (ev[i + 3] === SPECIES.FISH) this.sfx.splash();
        else this.sfx.load();
        if (ev[i + 4] === this.opts.you) this.overlay.hint(ev[i + 3] === SPECIES.FISH ? 'A fresh fish. That does you good.' : ev[i + 3] === SPECIES.SHROOM ? 'A cave mushroom. That does you good.' : 'Roast hare. That does you good.', 2000);
      } else if (type === EV.HUNT) {
        this.sfx.clang();
        if (ev[i + 4] === this.opts.you) this.overlay.hint('Got it! Walk over the hare when you are hurt, it heals you.', 3500);
      } else if (type === EV.BUILD) {
        this.sfx.build();
        if (ev[i + 4] === this.world.playerTeam[this.opts.you] && this.standsAlone(ev[i + 3], ev[i + 1])) {
          this.overlay.hint('Too far from the others for a power line. Put up a mast in between.', 7000);
        } else if (ev[i + 3] === EK.PUMP && ev[i + 4] === this.world.playerTeam[this.opts.you]) {
          this.overlay.hint('Lead the intake into the water and the drain to where it may go. What you pump out comes out there.', 7000);
        }
      } else if (type === EV.SPLASH) {
        this.sfx.splash();
      } else if (type === EV.EXPLODE) {
        this.sfx.explode();
      } else if (type === EV.FUSE) {
        this.sfx.fuse();
        this.overlay.hint('Fuse lit. Get clear.', 1600);
      } else if (type === EV.SAW) {
        this.sfx.saw();
      } else if (type === EV.PICKUP) {
        const me = this.world.playerEnt[this.opts.you];
        const kind = ev[i + 3];
        const e = this.world.ents;
        if (me >= 0 && !this.guide && GOOD_FOR[kind] && !this.told.has(kind) && e.carry[me] >= 0 && e.item[e.carry[me]] === kind && Math.abs(Fx.floor(e.x[me]) - ev[i + 1]) < 4) {
          this.told.add(kind);
          this.overlay.hint(GOOD_FOR[kind], 4500);
        }
      } else if (type === EV.FIND) {
        this.sfx.deposit();
        if (ev[i + 3] === FIND.CHEST && ev[i + 4] === this.world.playerTeam[this.opts.you]) this.overlay.hint(`A buried chest! ${CHEST_COINS} coins for the base`, 4000);
      } else if (type === EV.THUD) {
        this.sfx.timber();
        const me = this.world.playerEnt[this.opts.you];
        if (me >= 0 && !this.guide && this.towHints < 3 && Math.abs(Fx.floor(this.world.ents.x[me]) - ev[i + 1]) < 60) {
          this.towHints++;
          const milled = countOf(this.world, this.world.playerTeam[this.opts.you], EK.SAWMILL) > 0;
          const hands = !this.controls.desktop ? 'Double tap Dig' : this.controls.scheme === 'keys' ? 'Double tap D' : 'Double click';
          this.overlay.hint(
            hasGear(this.world, me, GEAR.SAW) ? `${hands} beside the trunk and hold, to saw it into logs. ${this.controls.desktop ? 'Q takes hold of it, to drag it along' : 'One tap takes hold of it, to drag it along'}`
              : milled ? (this.controls.desktop ? 'Q takes hold of the trunk. Drag it to the sawmill and press Q again' : 'Tap Dig beside the trunk to take hold. Drag it to the sawmill and tap again')
              : 'The trunk has to be sawn into logs. A saw costs 5 coins, in the Base window',
            6000);
        }
      } else if (type === EV.FLING) {
        this.sfx.fling();
      } else if (type === EV.HIT) {
        this.sfx.clang();
      } else if (type === EV.LOAD || type === EV.UNLOAD) {
        if (type === EV.UNLOAD) this.sfx.deposit();
        else this.sfx.load();
      } else if (type === EV.WARN) {
        if (ev[i + 3] === HAZARD.QUAKE) {
          this.sfx.timber();
          this.overlay.hint('The ground rumbles. Get out from under bare roofs, or prop them.', 3500);
        } else this.sfx.clang();
        if (ev[i + 3] === HAZARD.ROOF) this.overlay.hint('The roof creaks. Prop it or get out.', 2500);
        if (ev[i + 3] === HAZARD.BOMB) this.overlay.hint('The mountain spits. Watch the sky.', 2500);
      } else if (type === EV.PLAN) {
        if (ev[i + 4] === this.world.playerTeam[this.opts.you]) {
          this.sfx.goal();
          this.overlay.cheer(`New plan: ${BUILDING_NAMES[ev[i + 3]]}. ${ev[i + 3] === EK.BALLOON ? 'Up beside it climbs in' : 'You can build it now'}`);
        }
      } else if (type === EV.RAISE) {
        this.sfx.build();
        if (ev[i + 4] === this.world.playerTeam[this.opts.you]) this.overlay.cheer(`${BUILDING_NAMES[ev[i + 3]]} is a base now. Bring gold and goods here too`);
      } else if (type === EV.SEASON) {
        this.sfx.goal();
        this.overlay.hint(ev[i + 3] === 1 ? 'Winter is coming. Lakes will freeze over and showers turn to snow.' : 'It is getting warmer. The ice will not hold much longer.', 5000);
      } else if (type === EV.GNAW) {
        if (ev[i + 3] === 1 && ev[i + 4] === this.opts.you) {
          this.sfx.timber();
          this.overlay.hint('Something gnaws its way towards you! Hit it with the shovel, throw things, or get out.', 4500);
        } else if (ev[i + 3] >= 2) this.sfx.clang();
      } else if (type === EV.ALIGHT) {
        this.sfx.hurt();
        const me = this.world.playerEnt[this.opts.you];
        if (me >= 0 && ev[i + 4] === this.opts.you && burnOf(this.world, me) > 0) this.overlay.hint('You are on fire! Jump into water or run into the base', 3500);
      } else if (type === EV.TRAIN) {
        if (ev[i + 4] === this.opts.you) {
          this.sfx.build();
          this.overlay.cheer(['Practice pays: climbs faster', 'Practice pays: swims faster', 'Practice pays: digs faster'][ev[i + 3]]);
        }
      } else if (type === EV.QUAKE) {
        this.sfx.timber();
      } else if (type === EV.BURN) {
        this.sfx.wreck();
        if (ev[i + 4] === this.world.playerTeam[this.opts.you]) this.overlay.hint(`${BUILDING_NAMES[ev[i + 3]]} on fire! ${this.controls.desktop ? 'Hold D' : 'Hold Dig'} beside it to beat out the flames`, 6000);
      } else if (type === EV.QUENCH) {
        this.sfx.splash();
      } else if (type === EV.HEAL) {
        this.sfx.deposit();
      } else if (type === EV.ENTER) {
        this.sfx.load();
        if (ev[i + 3] === 1 && ev[i + 4] === this.opts.you && this.insideHints < 2) {
          this.insideHints++;
          this.overlay.hint('You are inside. Goods are put away, and a coin heals 20. Step sideways to leave.', 4500);
        }
      } else if (type === EV.CAVE || type === EV.BOLT) {
        this.sfx.explode();
      } else if (type === EV.RANK) {
        if (ev[i + 4] === this.opts.you) {
          const me = this.world.playerEnt[this.opts.you];
          const mine = me >= 0 && rankOf(this.world, me) === ev[i + 3] && Math.abs(Fx.floor(this.world.ents.x[me]) - ev[i + 1]) < 12;
          this.sfx.goal();
          this.overlay.cheer(
            mine
              ? `${nameOf(this.world, me)} is a ${RANK_NAMES[ev[i + 3]].toLowerCase()} now. ${(ev[i + 3] & 1) === 0 ? 'Fresh as new. The next rank brings a skill' : `${this.controls.desktop ? 'Press K' : 'Tap the portrait'} to pick a skill`}`
              : `One of your crew is a ${RANK_NAMES[ev[i + 3]].toLowerCase()} now${(ev[i + 3] & 1) === 0 ? '' : '. Take over and pick a skill'}`,
          );
        }
      } else if (type === EV.LEARN) {
        if (ev[i + 4] === this.opts.you) {
          this.sfx.build();
          this.overlay.cheer(`Learned: ${SKILL_NAMES[ev[i + 3]]}`);
        }
      } else if (type === EV.FLINT) {
        if (ev[i + 4] === this.opts.you) {
          this.sfx.build();
          if (this.controls.desktop && this.controls.scheme === 'keys') this.controls.selectTool(TOOL.FLINT);
          this.overlay.hint(this.controls.desktop ? (this.controls.scheme === 'keys' ? 'A flint! Q or Space throws it. It goes off where it hits.' : 'A flint! Pick it with 7, Q throws it. It goes off where it hits.') : 'A flint! Pick it under Tools and throw it. It goes off where it hits.', 5000);
        }
      } else if (type === EV.TRADE) {
        this.sfx.deposit();
      } else if (type === EV.PLACE) {
        this.sfx.place();
      } else if (type === EV.WRECK) {
        this.sfx.wreck();
      } else if (type === EV.HURT) {
        if (ev[i + 4] === this.world.playerTeam[this.opts.you]) this.sfx.hurt();
      } else if (type === EV.DIE) {
        this.sfx.die();
        if (this.world.playerTeam[this.opts.you] === ev[i + 3]) {
          this.overlay.hint(w0Crew(this.world, this.opts.you) > 0 ? 'A worker died. You now steer the next one.' : 'Your crew is gone. A new worker is on the way.', 2600);
        }
      } else if (type === EV.DENY) {
        this.sfx.deny();
        this.overlay.hint(denyReason(ev[i + 3]), ev[i + 3] === 9 ? 4200 : 1800);
      }
    }
    this.sfx.here();
    this.renderer.consumeEvents(this.world);
  }

  /** Everything the base and build panels show, gathered in one place. */
  private panelState(team: number, me: number, pack: number[]): PanelState {
    const w = this.world;
    const e = w.ents;
    const words = (cost: Array<{ kind: number; n: number }>): string => cost.map((c) => `${c.n} ${CHUNK_NAMES[c.kind].toLowerCase()}`).join(', ');
    const has = (cost: Array<{ kind: number; n: number }>): boolean => cost.every((c) => w.stock[team * CHUNK_KIND_COUNT + c.kind] >= c.n);
    const labbed = countOf(w, team, EK.LAB) > 0;
    const hammer = pack.includes(GEAR.HAMMER);
    const busy = openSite(w, team) >= 0;
    const grid = gridOf(w, team);
    const cut = (k: number): number => grid.nodes.filter((id) => e.kind[id] === k && !onLine(w, grid, id)).length;
    return {
      coins: w.coins[team],
      home: me >= 0 && atHome(w, team, Fx.floor(e.x[me]), Fx.floor(e.y[me])),
      stock: Array.from(w.stock.subarray(team * CHUNK_KIND_COUNT, (team + 1) * CHUNK_KIND_COUNT)),
      sell: SELL,
      buy: BUY,
      pack,
      gear: SHELF.map((g) => ({
        id: g,
        name: GEAR_NAMES[g],
        have: w.gear[team * GEAR_COUNT + g],
        queued: w.queue[team * GEAR_COUNT + g],
        coins: RECIPES[g].coins,
        n: RECIPES[g].n,
        cost: RECIPES[g].cost.length === 0 ? '' : `${words(RECIPES[g].cost)} for ${RECIPES[g].n}`,
        ok: has(RECIPES[g].cost) && (!RECIPES[g].powder || labbed),
        why: RECIPES[g].powder && !labbed ? 'Needs a powder house' : '',
      })),
      flag: { bar: me >= 0 ? flagBar(w, me) : 17, coins: FLAG_COINS },
      power: [EK.ENGINE, ...CONSUMERS].map((k) => ({ kind: k, name: BUILDING_NAMES[k], n: countOf(w, team, k), cut: cut(k), on: (w.off[team] & (1 << k)) === 0 })),
      made: powerOf(w, team),
      used: demandOf(w, team),
      charge: w.charge[team],
      room: countOf(w, team, EK.BATTERY) * BATTERY_CHARGE,
      wind: wind(w),
      buildings: [...BUILDINGS.filter((k) => k !== EK.MAST || w.mode === MODE.SETTLE), EK.LORRY, EK.CATAPULT, EK.BOAT, EK.BALLOON].map((k) => ({
        plan: planState(w, team, k),
        kind: k,
        name: BUILDING_NAMES[k],
        cost: words(ready(k) ?? costOf(k)),
        ok: ready(k) ? canAfford(w, team, ready(k)!) : hammer && !busy,
      })),
      buildNote: !hammer ? 'You need a hammer in your pack.' : busy ? 'Finish the site you have first.' : 'It goes where you stand. Then carry the material there.',
      crew: this.crewStates(me),
    };
  }

  private crewStates(me: number): WorkerState[] {
    const crew: number[] = [];
    crewOf(this.world, this.opts.you, crew);
    return crew.map((id) => this.workerState(id, id === me));
  }

  private workerState(id: number, steered: boolean): WorkerState {
    const w = this.world;
    const rank = rankOf(w, id);
    return {
      id,
      steered,
      name: nameOf(w, id),
      rank: RANK_NAMES[rank],
      team: w.ents.team[id],
      xp: xpOf(w, id),
      from: RANK_XP[rank],
      next: RANK_XP[rank + 1] ?? 0,
      points: toLearn(w, id),
      level: rank,
      practice: [0, 1, 2].map((k) => practised(w, id, k)),
      known: Array.from({ length: SKILL_COUNT }, (_, k) => knows(w, id, k)),
    };
  }

  /** Frame timing and tick, for bug reports: add ?stats to the address. */
  private readonly showStats = new URLSearchParams(location.search).has('stats');

  /** Whether a machine just put up here hangs on no line while there is one to hang on. */
  private standsAlone(kind: number, x: number): boolean {
    const w = this.world;
    if (!wired(kind)) return false;
    const g = gridOf(w, w.playerTeam[this.opts.you]);
    const k = g.nodes.findIndex((id) => w.ents.kind[id] === kind && Math.abs(Fx.floor(w.ents.x[id]) - x) < 3);
    return k >= 0 && g.nodes.length > 1 && g.net.filter((n) => n === g.net[k]).length === 1;
  }

  private metBefore: boolean[] | null = null;

  private updateHud(): void {
    const w = this.world;
    if (this.lockstep.waiting) this.overlay.net('Waiting for players…');
    else if (!this.desyncPaused) this.overlay.net(null);


    if (++this.hudFrame % 4 === 0) {
      const team = w.playerTeam[this.opts.you];
      const crew: number[] = [];
      crewOf(w, this.opts.you, crew);
      this.overlay.setCrew(
        team,
        crew.map((c) => ({
          steered: c === w.playerEnt[this.opts.you],
          hp: (w.ents.hp[c] * 100) / CLONK_HP,
          order: w.ents.order[c],
          name: nameOf(w, c),
          rank: rankOf(w, c),
          ripe: toLearn(w, c) > 0,
        })),
        w.coins[team] >= HIRE_COST && crew.length < CREW_MAX,
      );
      const id = w.playerEnt[this.opts.you];
      const carry = id >= 0 && w.ents.carry[id] >= 0 ? w.ents.item[w.ents.carry[id]] : -1;
      const settling = w.mode === MODE.SETTLE;
      // A settlement has no deadline, so its clock counts up.
      this.overlay.setTimer(settling ? w.tick / TICK_HZ : ticksRemaining(w) / TICK_HZ);
      const used = demandOf(w, team);
      const goals = settling ? (SCENARIOS[w.meta[1]] ?? SCENARIOS[0]).goals : [];
      const met = settling ? goalsMet(w, team) : [];
      if (this.guide && this.hudFrame % 12 === 0) {
        const before = this.guide.step;
        this.look = this.guide.look(w, this.opts.you, !this.controls.desktop ? 'touch' : this.controls.scheme);
        if (this.look || id < 0) {
          this.overlay.setGuide(this.look);
          if (this.guide.step > before) this.sfx.goal();
        } else this.endGuide('Your first gold. That is the whole trade: dig, blast, carry home.');
      }
      // The first look only takes note, so a loaded game does not cheer again.
      if (this.metBefore) {
        const fresh = met.findIndex((m, i) => m && !this.metBefore![i]);
        if (fresh >= 0) {
          this.sfx.goal();
          const left = met.filter((m) => !m).length;
          this.overlay.cheer(left === 0 ? 'That was the last goal. The valley is yours.' : `Goal reached. ${left} to go.`);
        }
      }
      if (settling) this.metBefore = met.map((m, i) => m || (this.metBefore?.[i] ?? false));
      this.overlay.setTown(
        w.coins[team],
        supplyOf(w, team),
        used,
        wind(w),
        raining(w),
        this.guide ? [] : met.map((done, i) => [goals[i].say, done]),
      );
      const me = w.playerEnt[this.opts.you];
      const pack = me >= 0 ? Array.from(w.pack.subarray(me * PACK, me * PACK + PACK)) : [0, 0, 0, 0];
      this.overlay.setPack(pack);
      const hose = hoseOffer(w, me);
      this.overlay.setHose(hose ? hoseWords(hose.act, hose.end) : null);
      if (this.overlay.panelOpen) this.overlay.setPanel(this.panelState(team, me, pack));
      const melee = w.mode === MODE.MELEE;
      this.overlay.setScores(
        settling ? Int32Array.of(met.filter(Boolean).length) : melee ? w.kills : w.gold,
        w.teamCount,
        settling ? met.length : melee ? w.killsToWin : w.goldToWin,
        settling ? 'goal' : melee ? 'melee' : 'gold',
      );
      this.overlay.setStock(w.stock, team);
      this.overlay.setVitals(
        team,
        id >= 0 ? Fx.idiv(w.ents.hp[id] * 100, CLONK_HP) : 0,
        id >= 0 ? Fx.idiv(w.ents.breath[id] * 100, MAX_BREATH) : 100,
        carry,
        id < 0,
        id >= 0 ? loadOf(w, id) : 0,
        id >= 0 ? rankOf(w, id) : 0,
        id >= 0 ? toLearn(w, id) : 0,
      );
      const packs = (g: number): number => pack.filter((p) => p === g).length;
      this.overlay.setToolCounts([
        -1,
        w.stock[team * CHUNK_KIND_COUNT + CHUNK_KIND.LOAM],
        packs(GEAR.STICK),
        packs(GEAR.KEG),
        packs(GEAR.PROP),
        packs(GEAR.RAIL),
        packs(GEAR.FLINT),
      ]);
      if (this.showStats) this.overlay.debug(
        `${this.renderer.frameMs.toFixed(1)} ms/frame  tick ${w.tick}  ` +
          (this.lockstep.solo
            ? 'solo'
            : `rtt ${Math.round(this.rttMs)} ms  buf ${this.lockstep.buffered}  stalls ${this.lockstep.stalls}`),
      );
    }

    if (w.phase === 1 && !this.resultShown) this.showResult();
  }

  private showResult(): void {
    this.resultShown = true;
    this.controls.paused = true;
    this.paused = false;
    this.opts.onSave?.(null, this.world.tick);
    const w = this.world;
    const team = w.playerTeam[this.opts.you];
    const won = w.winner === team;
    this.sfx.over(won);
    const title = w.winner < 0 ? 'Draw' : won ? 'You win' : 'You lose';
    let rows = '';
    for (let t = 0; t < w.teamCount; t++) {
      let hauled = 0;
      for (let k = 0; k < CHUNK_KIND_COUNT; k++) hauled += w.stock[t * CHUNK_KIND_COUNT + k];
      rows +=
        `<li><span class="dot" style="background:var(--gold)"></span>` +
        `Team ${t + 1}: ${w.gold[t]} gold banked, ${hauled} chunks hauled</li>`;
    }
    const card = this.overlay.showBanner(`
      <h1>${title}</h1>
      <div class="tag">Round over after ${Math.round(w.tick / TICK_HZ)} s</div>
      <ul class="players">${rows}</ul>
      <button class="primary" id="again">Back to menu</button>
    `);
    card.querySelector('#again')!.addEventListener('click', () => {
      this.overlay.hideBanner();
      this.opts.onExit();
    });
  }

  private async acquireWakeLock(): Promise<void> {
    // iOS 18.4+ in a home-screen PWA. A screen sleeping mid-round kills the
    // session, so this matters more than it looks (PRD 6.7).
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (nav.wakeLock) this.wakeLock = await nav.wakeLock.request('screen');
    } catch {
      // Not fatal on platforms without it.
    }
  }
}

/** How many workers a player has left. */
function w0Crew(w: World, p: number): number {
  return crewOf(w, p, []);
}
