import { CMD } from '../sim/crew';
import { BTN, TOOL, makeInput, type InputFrame } from '../sim/input';
import { RADIAL_BOX, RADIAL_STEP, TOOL_META, type GameOverlay } from '../ui/gameui';

const RADIAL = TOOL_META.map((t) => t.tool);
const STICK_RADIUS = 46;
/** Two presses within this many milliseconds are one double tap. */
const DOUBLE_TAP = 340;

export type Scheme = 'keys' | 'mouse';
const SCHEME_KEY = 'undermine.controls';

function storedScheme(): Scheme {
  try {
    return localStorage.getItem(SCHEME_KEY) === 'mouse' ? 'mouse' : 'keys';
  } catch {
    return 'keys';
  }
}

/**
 * Input for both targets, from one place.
 *
 * PRD 5.2 designs the phone scheme: a floating-origin thumb stick on the left,
 * one contextual action button on the right, and a press-and-drag radial with
 * four entries. That is the design target and it is what ships.
 *
 * On a PC there are two layouts, swapped with M and remembered. The default
 * needs no mouse: arrows are the legs, and while D is held they steer the
 * shovel instead. Space uses the tool in hand. The other is WASD to walk and the mouse to aim. Either way the
 * shovel feeds the aim channel of the input frame, which is separate from the
 * stick, so nothing about the touch scheme changes to accommodate it.
 *
 * The two modes swap on whichever device the player last touched, so a laptop
 * with a touchscreen works either way.
 */
export class Controls {
  readonly frame: InputFrame = makeInput();
  onTactical: (on: boolean) => void = () => {};
  onToolChange: (tool: number) => void = () => {};
  onZoom: (delta: number) => void = () => {};
  /** Crew order at a screen position: a right click, or a long press on touch. */
  onOrder: (screenX: number, screenY: number) => void = () => {};

  /** Escape with nothing open. */
  onPause: () => void = () => {};
  /** Whether the worker stands at a tree it could fell. */
  atTree: () => boolean = () => false;
  /** Asked before aiming an order: is there anyone to send? */
  canOrder: () => boolean = () => false;
  /** While the game rests, keys belong to the pause card. */
  paused = false;
  /** T: the arrows move a marker, Enter sends the crew there. In CSS pixels. */
  pointing = false;
  pointX = 0;
  pointY = 0;

  /** Moves the order marker with the arrows held; the loop calls this each frame. */
  movePoint(dt: number): void {
    if (!this.pointing) return;
    const step = dt * 420;
    this.pointX += (this.axis(['arrowleft', 'a'], ['arrowright', 'd']) / 64) * step;
    this.pointY += (this.axis(['arrowup', 'w'], ['arrowdown', 's']) / 64) * step;
    this.pointX = Math.max(8, Math.min(window.innerWidth - 8, this.pointX));
    this.pointY = Math.max(8, Math.min(window.innerHeight - 8, this.pointY));
    this.ui.showPoint(this.pointX, this.pointY);
  }

  private point(on: boolean): void {
    this.pointing = on;
    this.keys.clear();
    if (on) {
      this.pointX = window.innerWidth / 2;
      this.pointY = window.innerHeight / 2;
      this.ui.hint('Arrows move the marker, Enter sends the crew, Esc leaves it', 3500);
    } else this.ui.hidePoint();
  }

  /** True while the player is using a mouse and keyboard. */
  desktop = false;
  scheme: Scheme = storedScheme();
  /** Tool picked in the bar; the frame may carry the shovel instead while D digs. */
  private tool = 0;
  /** Cursor position in CSS pixels, for the caller to turn into a world aim. */
  cursorX = 0;
  cursorY = 0;
  hasCursor = false;

  private ui: GameOverlay;
  private stickId = -1;
  private stickOx = 0;
  private stickOy = 0;
  private radialId = -1;
  private radialCx = 0;
  private radialCy = 0;
  private radialSel = 0;
  private actionIds = new Set<number>();
  private activeTouches = 0;
  private tacticalOn = false;
  /** When a first finger went down that could start a two-finger tap, and whether a second made it one. */
  private pairFrom = 0;
  private pair = false;
  private keys = new Set<string>();
  private mouseDown = false;
  private detach: Array<() => void> = [];
  /** Held by the ladder button or L. */
  ladder = false;
  /** Which way the worker looks, 1 or -1: where D digs with no arrow held. */
  facing = 1;
  /** Set by a double tap of the shovel at a tree, until it is down or the player does something else. */
  private chop = false;
  private struck = -1e9;
  private seq = 0;
  private pressId = -1;
  private pressX = 0;
  private pressY = 0;
  private pressTimer = 0;

  /**
   * Queues a crew command. It rides in every frame from now until the next
   * one, with a fresh sequence number, so the simulation applies it exactly
   * once however the relay batches or repeats frames.
   */
  issue(cmd: number, cx = 0, cy = 0): void {
    this.seq = this.seq >= 255 ? 1 : this.seq + 1;
    this.frame.cmd = cmd;
    this.frame.seq = this.seq;
    this.frame.cx = Math.round(cx);
    this.frame.cy = Math.round(cy);
  }

  constructor(ui: GameOverlay) {
    this.ui = ui;
    this.bind();
    ui.onTool = (i) => this.selectTool(RADIAL[i]);
    ui.onScheme = () => this.toggleScheme();
    this.selectTool(0);
    ui.setHelp('touch');
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) this.setMode(true);
  }

  private toggleScheme(): void {
    this.scheme = this.scheme === 'keys' ? 'mouse' : 'keys';
    try {
      localStorage.setItem(SCHEME_KEY, this.scheme);
    } catch {
      // Private browsing: the choice lasts for this round.
    }
    this.keys.clear();
    this.ui.setHelp(this.scheme);
    this.ui.hint(this.scheme === 'keys' ? 'Arrows walk, D and arrows dig' : 'WASD walks, the mouse digs', 2200);
  }

  private bind(): void {
    const el = this.ui.controls;
    const on = <T extends Event>(
      target: HTMLElement | Window,
      type: string,
      fn: (ev: T) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.detach.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };

    on<PointerEvent>(el, 'pointerdown', (ev) => this.down(ev));
    on<PointerEvent>(el, 'pointermove', (ev) => this.move(ev));
    on<PointerEvent>(el, 'pointerup', (ev) => this.up(ev));
    on<PointerEvent>(el, 'pointercancel', (ev) => this.up(ev));
    // A click let go over a button or outside the window still ends the dig.
    on<PointerEvent>(window, 'pointerup', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button === 0) this.mouseDown = false;
    });
    // The aim follows the cursor even while it crosses the interface.
    on<PointerEvent>(window, 'pointermove', (ev) => {
      if (ev.pointerType !== 'mouse') return;
      this.cursorX = ev.clientX;
      this.cursorY = ev.clientY;
    });
    on<Event>(el, 'contextmenu', (ev) => ev.preventDefault());
    on<WheelEvent>(el, 'wheel', (ev) => this.wheel(ev), { passive: false });

    on<KeyboardEvent>(window, 'keydown', (ev) => this.key(ev, true));
    on<KeyboardEvent>(window, 'keyup', (ev) => this.key(ev, false));
    on<Event>(window, 'blur', () => this.releaseAll());
  }

  private setMode(desktop: boolean): void {
    if (this.desktop === desktop) return;
    this.desktop = desktop;
    this.ui.controls.classList.toggle('desktop', desktop);
    this.ui.setHelp(desktop ? this.scheme : 'touch');
    // Marks the whole document, so anything outside the game overlay - notably
    // the rotate-your-phone prompt - can react to what the player is actually
    // holding rather than to a media query's guess about the device.
    document.body.classList.toggle('using-mouse', desktop);
    if (desktop) {
      // Drop any half-finished touch gesture.
      this.stickId = -1;
      this.radialId = -1;
      this.ui.stick.classList.remove('on');
      this.ui.radial.classList.remove('on');
      this.frame.dx = 0;
      this.frame.dy = 0;
    } else {
      this.hasCursor = false;
      this.frame.ax = 0;
      this.frame.ay = 0;
    }
  }

  private releaseAll(): void {
    this.keys.clear();
    this.chop = false;
    this.actionIds.clear();
    this.mouseDown = false;
    this.frame.dx = 0;
    this.frame.dy = 0;
    this.ui.btnA.classList.remove('down');
  }

  /** The shovel was pressed. Twice in quick succession at a tree takes the axe to it. */
  private strike(): void {
    const now = performance.now();
    // On the move, or with the shovel pointed down, taps are digging: nobody
    // passing a tree brings it down by that.
    const still = Math.abs(this.frame.dx) < 16 && !this.keys.has('arrowup') && !this.keys.has('arrowdown');
    this.chop = still && now - this.struck < DOUBLE_TAP && this.atTree();
    // A tap on the move is no first half of a double tap either.
    this.struck = this.chop || !still ? -1e9 : now;
  }

  private isAction(ev: PointerEvent): boolean {
    return this.ui.btnA.contains(ev.target as Node);
  }

  private isTool(ev: PointerEvent): boolean {
    return this.ui.btnB.contains(ev.target as Node);
  }

  // --- pointer ---------------------------------------------------------------

  private down(ev: PointerEvent): void {
    if (ev.pointerType === 'mouse') {
      this.setMode(true);
      this.cursorX = ev.clientX;
      this.cursorY = ev.clientY;
      this.hasCursor = true;
      if (ev.button === 2) {
        // Right click sends the crew to the spot under the cursor.
        ev.preventDefault();
        this.onOrder(ev.clientX, ev.clientY);
        return;
      }
      if (ev.button === 0) {
        this.ui.closeAll();
        this.mouseDown = true;
        this.strike();
        return;
      }
      return;
    }

    this.setMode(false);
    ev.preventDefault();
    // Two fingers put down together are a tap for the overview. One thumb on a
    // button or already steering is play, however close the other one follows.
    const now = performance.now();
    this.activeTouches++;
    if (this.activeTouches === 1) this.pairFrom = this.isAction(ev) || this.isTool(ev) ? 0 : now;
    else {
      this.pair = this.activeTouches === 2 && now - this.pairFrom < 160 && !this.isAction(ev) && !this.isTool(ev);
      this.pairFrom = this.pair ? now : 0;
    }

    if (this.isAction(ev)) {
      this.actionIds.add(ev.pointerId);
      this.strike();
      this.ui.btnA.classList.add('down');
      return;
    }
    if (this.isTool(ev)) {
      this.radialId = ev.pointerId;
      const r = this.ui.btnB.getBoundingClientRect();
      this.radialCx = r.left + r.width / 2;
      this.radialCy = r.top + r.height / 2;
      this.ui.radial.style.left = `${this.radialCx - RADIAL_BOX / 2}px`;
      this.ui.radial.style.top = `${this.radialCy - RADIAL_BOX / 2}px`;
      this.ui.radial.classList.add('on');
      this.ui.btnB.classList.add('down');
      this.radialSel = Math.max(0, RADIAL.indexOf(this.tool));
      this.paintRadial();
      return;
    }
    if (ev.clientX >= window.innerWidth * 0.62 && this.pressId === -1) {
      // A long press on open screen to the right sends the crew there.
      this.pressId = ev.pointerId;
      this.pressX = ev.clientX;
      this.pressY = ev.clientY;
      clearTimeout(this.pressTimer);
      this.pressTimer = window.setTimeout(() => {
        if (this.pressId === -1) return;
        this.pressId = -1;
        this.onOrder(this.pressX, this.pressY);
        navigator.vibrate?.(18);
      }, 420);
      return;
    }
    if (this.stickId === -1 && ev.clientX < window.innerWidth * 0.62) {
      this.stickId = ev.pointerId;
      this.chop = false;
      this.stickOx = ev.clientX;
      this.stickOy = ev.clientY;
      this.ui.stick.style.left = `${ev.clientX - 58}px`;
      this.ui.stick.style.top = `${ev.clientY - 58}px`;
      this.ui.stick.classList.add('on');
      this.setKnob(0, 0);
    }
  }

  private move(ev: PointerEvent): void {
    if (ev.pointerType === 'mouse') {
      this.setMode(true);
      this.cursorX = ev.clientX;
      this.cursorY = ev.clientY;
      this.hasCursor = true;
      return;
    }

    if (this.pair && this.stickId === ev.pointerId && Math.hypot(ev.clientX - this.stickOx, ev.clientY - this.stickOy) > 14) this.pair = false;
    if (ev.pointerId === this.pressId && Math.hypot(ev.clientX - this.pressX, ev.clientY - this.pressY) > 14) {
      this.pressId = -1;
      clearTimeout(this.pressTimer);
    }
    if (ev.pointerId === this.stickId) {
      let dx = ev.clientX - this.stickOx;
      let dy = ev.clientY - this.stickOy;
      const len = Math.hypot(dx, dy);
      if (len > STICK_RADIUS) {
        dx = (dx / len) * STICK_RADIUS;
        dy = (dy / len) * STICK_RADIUS;
        // Floating origin: drag past the edge and the stick centre follows.
        this.stickOx = ev.clientX - dx;
        this.stickOy = ev.clientY - dy;
        this.ui.stick.style.left = `${this.stickOx - 58}px`;
        this.ui.stick.style.top = `${this.stickOy - 58}px`;
      }
      this.setKnob(dx, dy);
      this.frame.dx = Math.round((dx / STICK_RADIUS) * 64);
      this.frame.dy = Math.round((dy / STICK_RADIUS) * 64);
      return;
    }

    if (ev.pointerId === this.radialId) {
      const dx = ev.clientX - this.radialCx;
      const dy = ev.clientY - this.radialCy;
      if (Math.hypot(dx, dy) > 26) {
        let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (ang > 60) ang -= 360;
        const idx = Math.round((ang + 210) / RADIAL_STEP);
        this.radialSel = Math.max(0, Math.min(RADIAL.length - 1, idx));
        this.paintRadial();
      }
    }
  }

  private up(ev: PointerEvent): void {
    if (ev.pointerType === 'mouse') {
      if (ev.button === 0) this.mouseDown = false;
      return;
    }
    this.activeTouches = Math.max(0, this.activeTouches - 1);
    if (this.pair) {
      this.pair = false;
      if (performance.now() - this.pairFrom < 350) {
        this.tacticalOn = !this.tacticalOn;
        this.onTactical(this.tacticalOn);
      }
    }
    if (ev.pointerId === this.pressId) {
      this.pressId = -1;
      clearTimeout(this.pressTimer);
    }
    if (ev.pointerId === this.stickId) {
      this.stickId = -1;
      this.frame.dx = 0;
      this.frame.dy = 0;
      this.setKnob(0, 0);
      this.ui.stick.classList.remove('on');
    }
    if (this.actionIds.has(ev.pointerId)) {
      this.actionIds.delete(ev.pointerId);
      if (this.actionIds.size === 0) this.ui.btnA.classList.remove('down');
    }
    if (ev.pointerId === this.radialId) {
      this.radialId = -1;
      this.ui.radial.classList.remove('on');
      this.ui.btnB.classList.remove('down');
      this.selectTool(RADIAL[this.radialSel]);
    }
  }

  private wheel(ev: WheelEvent): void {
    ev.preventDefault();
    this.setMode(true);
    this.onZoom(ev.deltaY > 0 ? 1 : -1);
  }

  private setKnob(dx: number, dy: number): void {
    this.ui.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  private paintRadial(): void {
    for (let i = 0; i < this.ui.slices.length; i++) {
      this.ui.slices[i].classList.toggle('sel', i === this.radialSel);
    }
  }

  selectTool(tool: number): void {
    const other = tool !== this.tool;
    this.tool = tool;
    this.frame.sel = tool;
    this.radialSel = Math.max(0, RADIAL.indexOf(tool));
    this.paintRadial();
    this.ui.setTool(this.radialSel);
    if (other) this.ui.explain(this.radialSel);
    this.onToolChange(tool);
  }

  // --- keyboard --------------------------------------------------------------

  private key(ev: KeyboardEvent, down: boolean): void {
    // A shortcut of the browser's own; releases still count, or a key sticks.
    if (down && (ev.metaKey || ev.ctrlKey || ev.altKey)) return;
    const k = ev.key.toLowerCase();
    if (this.paused) {
      this.keys.clear();
      if (down && !ev.repeat && (k === 'escape' || k === 'p')) this.onPause();
      return;
    }
    if (down && this.pointing && (k === 'enter' || k === ' ' || k === 't' || k === 'escape')) {
      ev.preventDefault();
      if (ev.repeat) return;
      if (k === 'enter' || k === ' ') this.onOrder(this.pointX, this.pointY);
      this.point(false);
      return;
    }
    if (down) this.setMode(true);
    if (!down) this.keys.delete(k);
    else if (this.ui.panelOpen && this.ui.panelKey(k)) {
      // An open window has the arrows; the worker waits.
      this.keys.clear();
      ev.preventDefault();
      return;
    } else {
      this.keys.add(k);
      // Hands on the keys: a cursor left lying about must not steer the aim.
      if (this.scheme === 'keys' && !this.mouseDown) this.hasCursor = false;
    }

    // One press, one action: holding a key must not flicker a window.
    if (down && !ev.repeat) {
      if (k.startsWith('arrow')) this.chop = false;
      if (this.scheme === 'keys' && (k === 'd' || k === ' ')) this.strike();
      if (k >= '1' && k <= '9' && !this.ui.pressNumber(Number(k)) && k <= '7') this.selectTool(RADIAL[Number(k) - 1]);
      if (k === 'tab') {
        this.tacticalOn = !this.tacticalOn;
        this.onTactical(this.tacticalOn);
      }
      if (k === 'escape' && !this.ui.closeAll()) this.onPause();
      if (k === 'p') this.onPause();
      if (k === 't') {
        if (this.canOrder()) this.point(true);
        else this.ui.hint('Hire someone first, then you can send them', 2200);
      }
      if (k === 'e') this.ui.togglePanel('base');
      if (k === 'k') this.ui.togglePanel('skills');
      if (k === 'b') this.ui.togglePanel('build');
      if (k === '?' || k === 'f1') this.ui.toggleKeys();
      if (k === 'f') void toggleFullscreen();
      if (k === 'm') this.toggleScheme();
      if (k === 'h') this.ui.onHire();
      if (k === 'x') this.issue(CMD.NEXT);
      if (k === 'c') this.issue(CMD.FOLLOW);
      if (k === 'n') this.issue(CMD.HOSE);
      if (k === 'g') this.issue(CMD.WORK);
      if (k === 'v') this.issue(CMD.STOP);
      if (k === '+' || k === '=') this.onZoom(-1);
      if (k === '-') this.onZoom(1);
    }
    if (k === 'f1') ev.preventDefault();
    if (k === ' ' || k === 'tab' || k.startsWith('arrow')) ev.preventDefault();
  }

  /** -64, 0 or 64 from a pair of opposite keys. */
  private axis(minus: string[], plus: string[]): number {
    const held = (list: string[]): number => (list.some((k) => this.keys.has(k)) ? 64 : 0);
    return held(plus) - held(minus);
  }

  /** Assembles the frame handed to the simulation this tick. */
  devOverride: InputFrame | null = null;

  read(): InputFrame {
    if (this.devOverride) return this.devOverride;
    let buttons = 0;
    if (this.actionIds.size > 0 || this.mouseDown) buttons |= BTN.ACTION;
    if (this.radialId !== -1) buttons |= BTN.ALT;
    this.frame.sel = this.tool;
    if (this.desktop && this.pointing) {
      this.frame.dx = 0;
      this.frame.dy = 0;
      this.frame.buttons = 0;
      return this.frame;
    }
    if (this.desktop) {
      const wasd = this.scheme === 'mouse';
      this.frame.dx = this.axis(wasd ? ['a', 'arrowleft'] : ['arrowleft'], wasd ? ['d', 'arrowright'] : ['arrowright']);
      this.frame.dy = this.axis(wasd ? ['w', 'arrowup'] : ['arrowup'], wasd ? ['s', 'arrowdown'] : ['arrowdown']);
      if (wasd) {
        if (this.keys.has(' ')) buttons |= BTN.JUMP;
      } else {
        if (this.keys.has(' ')) buttons |= BTN.ACTION;
        const ax = this.frame.dx;
        const ay = this.frame.dy;
        const d = this.keys.has('d');
        if (d || (this.keys.has(' ') && this.tool === TOOL.SHOVEL && (ax !== 0 || ay !== 0))) {
          // The arrows point the shovel, and the legs go along sideways, so
          // that where nothing is left to dig the worker walks on. D is always
          // the shovel, so nobody lights a fuse by digging.
          this.frame.ax = ax === 0 && ay === 0 ? this.facing * 64 : ax;
          this.frame.ay = ay;
          this.frame.dy = 0;
          this.frame.sel = TOOL.SHOVEL;
          buttons |= BTN.ACTION;
        } else if (!this.hasCursor) {
          this.frame.ax = 0;
          this.frame.ay = 0;
        }
      }
    }
    if (this.keys.has('q')) buttons |= BTN.THROW;
    if (this.ladder || this.keys.has('r') || this.keys.has('l')) buttons |= BTN.LADDER;
    if (this.chop && (Math.abs(this.frame.dx) >= 16 || !this.atTree())) this.chop = false;
    if (this.chop) buttons |= BTN.CHOP;
    this.frame.buttons = buttons;
    if (!this.desktop) {
      this.frame.ax = 0;
      this.frame.ay = 0;
    }
    return this.frame;
  }

  /** Sets the aim channel from a world-space direction. */
  setAim(dx: number, dy: number): void {
    const len = Math.hypot(dx, dy);
    if (len < 3) {
      this.frame.ax = 0;
      this.frame.ay = 0;
      return;
    }
    this.frame.ax = Math.max(-64, Math.min(64, Math.round((dx / len) * 64)));
    this.frame.ay = Math.max(-64, Math.min(64, Math.round((dy / len) * 64)));
  }

  destroy(): void {
    clearTimeout(this.pressTimer);
    for (const fn of this.detach) fn();
    this.detach = [];
  }
}

async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    // Blocked without a user gesture on some browsers; not fatal.
  }
}
