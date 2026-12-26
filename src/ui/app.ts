import { SCENARIOS } from '../sim/scenario';
import { GOLD_TO_WIN_SOLO, MODE, MODE_NAMES, TICK_HZ } from '../data/config';
import { Game, anew } from '../game/loop';
import { FIRST_SEED, firstStepsDone } from '../game/guide';
import { clearSave, listSaves, loadSave, writeSave, type SaveInfo } from '../game/save';
import { Relay, defaultRelayUrl } from '../net/client';
import type { PlayerInfo, ServerMsg } from '../net/protocol';
import { TEAM_COLORS, spriteUrl } from '../render/atlas';
import { WF, WN } from '../render/worker';
import { ICONS, sprite } from './icons';
import { GameOverlay } from './gameui';

const ATTRIBUTION =
  'Inspired by the Clonk series by RedWolf Design. Not affiliated with or endorsed by RedWolf Design. ' +
  'Landscape textures from OpenClonk by Nachtfalter, Matthi and Newton, CC-BY 3.0. ' +
  "'Clonk' is a registered trademark of Matthes Bender.";

function playedFor(ticks: number): string {
  const min = Math.floor(ticks / TICK_HZ / 60);
  return min < 1 ? 'Under a minute' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

function since(at: number): string {
  const min = Math.floor((Date.now() - at) / 60000);
  if (min < 1) return 'saved just now';
  if (min < 60) return `saved ${min} min ago`;
  if (min < 48 * 60) return `saved ${Math.floor(min / 60)} h ago`;
  return `saved ${Math.floor(min / 1440)} days ago`;
}

function roomFromUrl(): string {
  const q = new URLSearchParams(location.search).get('r');
  if (q) return q.toUpperCase();
  const m = location.pathname.match(/\/r\/([A-Z0-9]{4,8})/i);
  return m ? m[1].toUpperCase() : '';
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

/**
 * True for a device whose primary input is a finger. iOS cannot be told to lock
 * orientation (PRD 6.7), so a portrait phone gets an overlay asking politely -
 * but a desktop window that happens to be tall must never be told to rotate a
 * phone it does not have.
 */
function isTouchFirst(): boolean {
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints ?? 0) > 1
  );
}

/** Its own slot, so trying it out never writes over a valley. */
const FIRST = 'first';

export class App {
  private canvas: HTMLCanvasElement;
  private root: HTMLElement;
  private screen: HTMLDivElement | null = null;
  private rotate: HTMLDivElement;
  private overlay: GameOverlay | null = null;
  private game: Game | null = null;
  private relay: Relay | null = null;
  private you = 0;
  private drawn = false;
  private isHost = false;
  private roomCode = '';
  private players: PlayerInfo[] = [];
  private teamCount = 2;
  private mode: number = MODE.GOLD;
  private fillBots = true;
  private name: string;

  constructor(canvas: HTMLCanvasElement, root: HTMLElement) {
    this.canvas = canvas;
    this.root = root;
    this.name = remembered('undermine.name');

    this.rotate = document.createElement('div');
    this.rotate.id = 'rotate';
    this.rotate.innerHTML = '<span><b>Turn your phone sideways</b> to see more. If it stays upright, rotation is locked.</span><button>Play like this</button>';
    root.appendChild(this.rotate);
    // It lies over the game, never instead of it, and goes away for good.
    let upright = false;
    this.rotate.querySelector('button')!.addEventListener('click', () => {
      upright = true;
      checkOrientation();
    });
    const checkOrientation = () => {
      const portrait = window.innerHeight > window.innerWidth * 1.05;
      const show = portrait && !upright && this.game !== null && isTouchFirst();
      this.rotate.classList.toggle('show', show);
    };
    window.addEventListener('keydown', (ev) => this.menuKey(ev));
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    this.checkOrientation = checkOrientation;

    const code = roomFromUrl();
    if (code) this.showMenu(code);
    else this.showMenu('');
  }

  private checkOrientation: () => void;

  private mount(html: string): HTMLDivElement {
    this.screen?.remove();
    const el = document.createElement('div');
    el.className = 'screen';
    el.innerHTML = html;
    this.root.appendChild(el);
    this.screen = el;
    return el;
  }

  /** Up and down walk through a menu or the end-of-round card; Enter presses. */
  private menuKey(ev: KeyboardEvent): void {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const card = document.querySelector('#banner.show') ?? (this.screen?.isConnected ? this.screen : null);
    if (!card) return;
    const items = [...card.querySelectorAll<HTMLElement>('button, input, summary')].filter((b) => b.offsetParent !== null && !(b as HTMLButtonElement).disabled);
    if (items.length === 0) return;
    ev.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = ev.key === 'ArrowDown' ? 1 : -1;
    const next = at < 0 ? 0 : (at + step + items.length) % items.length;
    items[next].focus();
    items[next].scrollIntoView({ block: 'nearest' });
  }

  // --- menu ----------------------------------------------------------------

  showMenu(prefillCode: string, error = ''): void {
    this.teardownGame();
    const saves = listSaves();
    // Whoever has never been here starts with the first steps.
    const fresher = saves.length === 0 && !firstStepsDone();
    const first = `<button class="${fresher ? 'saved primary' : ''}" id="first">${sprite('item2')}<span><b>First steps</b><small>To your first gold, one task at a time.</small></span></button>`;
    const installHint =
      isIos() && !isStandalone()
        ? '<p class="muted">Tip: Share, then Add to Home Screen, for full screen without browser bars.</p>'
        : '';
    const el = this.mount(`
      <div class="scene" aria-hidden="true">
        <svg viewBox="0 0 1200 400" preserveAspectRatio="xMidYMax slice">
          <path fill="#a9c3df" d="M0 210 120 90l70 60 110-120 120 130 80-60 130 110 110-90 130 100 100-130 130 140 100-60v230H0z"/>
          <path fill="#eef4fa" d="m120 90 34 29-22 6-16-8-26 5zM300 30l44 48-26 4-18-10-34 16-14-12zM970 90l42 45-24 2-18-9-30 12-8-8z"/>
          <path fill="#6fa58f" d="M0 260q160-90 330-20t330-10 300-10 240-20v200H0z"/>
          <path fill="#4f8f57" d="M0 310q200-60 420-14t420-8 360-16v130H0z"/>
        </svg>
        <div class="ground"></div>
        <img class="home" src="${spriteUrl('base0_0')}" alt="">
        <img class="cart" src="${spriteUrl('lorry1')}" alt="">
        <img class="lump" src="${spriteUrl('item2')}" alt="">
        <img class="miner" id="digger" src="${spriteUrl(`worker0_${WF.DIG}`)}" alt="">
        <img class="miner" id="walker" src="${spriteUrl(`worker0_${WF.WALK}`)}" alt="">
      </div>
      <div class="menu">
        <header>
          <h1><img src="/icon.svg" alt=""><span>Undermine</span></h1>
          <p>Dig, build, blast. Take your time.</p>
        </header>
        <div class="card">
          ${saves.map((v, i) => `<button class="saved${i === 0 ? ' primary' : ''}" data-save="${v.slot}">${ICONS.go}<span><b>Continue: ${v.name}</b><small>${playedFor(v.tick)} played, ${since(v.at)}</small></span></button>`).join('')}
          ${fresher ? first : ''}
          <button class="${saves.length || fresher ? '' : 'primary'}" id="settle">${ICONS.shovel}${saves.length ? 'New quiet valley' : 'Play in peace'}</button>
          <button id="solo">${ICONS.axe}Play against a rival</button>
          <h2>Scenarios</h2>
          <div id="scen">${SCENARIOS.map((c, i) => (i === 0 ? '' : `<button data-s="${i}">${sprite(['', 'pump', 'lorry1', 'rotor0', 'hare0', 'fish0', 'item6'][i] ?? 'item2')}<span><b>${c.name}</b><small>${c.blurb}</small></span></button>`)).join('')}${fresher ? '' : first}</div>
          <details ${prefillCode || error ? 'open' : ''}>
            <summary>Play with friends</summary>
            <input id="name" placeholder="Your name" aria-label="Your name" maxlength="16" value="${escapeHtml(this.name)}" />
            <button id="host">Create a room</button>
            <div class="row">
              <input id="code" placeholder="Room code" aria-label="Room code" maxlength="6" value="${escapeHtml(prefillCode)}"
                     autocapitalize="characters" autocomplete="off" spellcheck="false" />
              <button id="join">Join</button>
            </div>
            <label class="muted" for="relay">Relay server</label>
            <input id="relay" value="${escapeHtml(defaultRelayUrl())}" />
          </details>
          <div class="err" id="err" role="alert">${escapeHtml(error)}</div>
          ${installHint}
          <details>
            <summary>Credits</summary>
            <p class="muted">${ATTRIBUTION} Typeface: Fredoka, SIL Open Font License.</p>
          </details>
        </div>
      </div>
    `);
    this.animateScene(el);
    el.querySelectorAll<HTMLButtonElement>('[data-save]').forEach((b) =>
      b.addEventListener('click', () => {
        const info = saves.find((v) => v.slot === b.dataset.save)!;
        const data = loadSave(info.slot);
        if (data) this.startSolo(info.mode === MODE.SETTLE, info.scenario, data, info.slot === FIRST);
      }),
    );
    // Starting over would write across a kept game, so the button asks once.
    const fresh = (b: HTMLButtonElement, slot: string, go: () => void): void => {
      if (saves.some((v) => v.slot === slot) && b.dataset.sure !== '1') {
        b.dataset.sure = '1';
        const say = b.querySelector('small') ?? b;
        say.textContent = 'This replaces your saved game. Press again to start over.';
        return;
      }
      go();
    };

    const nameEl = el.querySelector<HTMLInputElement>('#name')!;
    const codeEl = el.querySelector<HTMLInputElement>('#code')!;
    const relayEl = el.querySelector<HTMLInputElement>('#relay')!;
    const errEl = el.querySelector<HTMLDivElement>('#err')!;

    const persist = () => {
      this.name = nameEl.value.trim();
      const url = relayEl.value.trim();
      try {
        localStorage.setItem('undermine.name', this.name);
        if (url) localStorage.setItem('undermine.relay', url);
      } catch {
        // Storage is blocked in some embeds and private windows. Play on.
      }
    };

    el.querySelector('#solo')!.addEventListener('click', (ev) => {
      fresh(ev.currentTarget as HTMLButtonElement, 'rival', () => {
        persist();
        this.startSolo();
      });
    });
    el.querySelector('#settle')!.addEventListener('click', (ev) => {
      fresh(ev.currentTarget as HTMLButtonElement, 's0', () => {
        persist();
        this.startSolo(true);
      });
    });
    el.querySelector('#first')!.addEventListener('click', (ev) => {
      fresh(ev.currentTarget as HTMLButtonElement, FIRST, () => {
        persist();
        this.startSolo(true, 0, undefined, true);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('#scen [data-s]').forEach((b) =>
      b.addEventListener('click', () => {
        fresh(b, `s${b.dataset.s}`, () => {
          persist();
          this.startSolo(true, Number(b.dataset.s));
        });
      }),
    );
    el.querySelector('#host')!.addEventListener('click', () => {
      persist();
      void this.connectAndSend({ t: 'create', name: this.name || 'Host' }, errEl);
    });
    el.querySelector('#join')!.addEventListener('click', () => {
      persist();
      const code = codeEl.value.trim().toUpperCase();
      if (code.length < 4) {
        errEl.textContent = 'Enter the six character room code.';
        return;
      }
      void this.connectAndSend({ t: 'join', room: code, name: this.name || 'Player' }, errEl);
    });
    codeEl.addEventListener('keydown', (ev) => {
      if ((ev as KeyboardEvent).key === 'Enter') el.querySelector<HTMLElement>('#join')!.click();
    });
  }

  /** Two miners at work under the title, for as long as the menu is up. */
  private animateScene(el: HTMLElement): void {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const digger = el.querySelector<HTMLImageElement>('#digger')!;
    const walker = el.querySelector<HTMLImageElement>('#walker')!;
    const digs = Array.from({ length: WN.DIG }, (_, f) => spriteUrl(`worker0_${WF.DIG + f}`));
    const walks = Array.from({ length: WN.WALK }, (_, f) => spriteUrl(`worker0_${WF.WALK + f}`));
    const t0 = performance.now();
    const step = (now: number): void => {
      if (!el.isConnected) return;
      requestAnimationFrame(step);
      const t = (now - t0) / 1000;
      digger.src = digs[Math.floor(t * 2 * WN.DIG) % WN.DIG];
      // There and back along the meadow, feet matched to the distance.
      const span = el.clientWidth * 0.3;
      const way = (t * 62) % (span * 2);
      const back = way > span;
      const x = back ? span * 2 - way : way;
      walker.src = walks[Math.floor(way / 6.5) % WN.WALK];
      walker.style.transform = `translateX(${x}px) scaleX(${back ? -1 : 1})`;
    };
    requestAnimationFrame(step);
  }

  // --- lobby ---------------------------------------------------------------

  private showLobby(): void {
    const link = `${location.origin}${location.pathname.replace(/index\.html$/, '')}?r=${this.roomCode}`;
    const el = this.mount(`
      <div class="card">
        <h1>Room ready</h1>
        <div class="tag">Send the link. No accounts, no downloads.</div>
        <div class="code">${this.roomCode}</div>
        <button id="share">Copy invite link</button>
        <ul class="players" id="list"></ul>
        <button id="teams">Teams: 2</button>
        <button id="mode">Mode: Gold Rush</button>
        <button id="bots">Fill empty slots with bots: on</button>
        <button class="primary" id="go">Start round</button>
        <button id="leave">Leave</button>
        <div class="err" id="err"></div>
      </div>
    `);

    el.querySelector('#share')!.addEventListener('click', async () => {
      const btn = el.querySelector<HTMLButtonElement>('#share')!;
      try {
        const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
        if (nav.share) await nav.share({ title: 'Undermine', text: 'Dig with me', url: link });
        else await navigator.clipboard.writeText(link);
        btn.textContent = 'Link copied';
      } catch {
        btn.textContent = link;
      }
    });
    el.querySelector('#teams')!.addEventListener('click', () => {
      this.teamCount = this.teamCount === 2 ? 4 : this.teamCount === 4 ? 1 : 2;
      this.renderLobby();
    });
    el.querySelector('#mode')!.addEventListener('click', () => {
      this.mode = (this.mode + 1) % MODE_NAMES.length;
      if (this.mode === MODE.SETTLE) this.teamCount = 1;
      this.renderLobby();
    });
    el.querySelector('#bots')!.addEventListener('click', () => {
      this.fillBots = !this.fillBots;
      this.renderLobby();
    });
    el.querySelector('#go')!.addEventListener('click', () => {
      this.relay?.send({
        t: 'start',
        teamCount: this.teamCount,
        mode: this.mode,
        fillBots: this.fillBots,
      });
    });
    el.querySelector('#leave')!.addEventListener('click', () => {
      this.relay?.close();
      this.relay = null;
      this.showMenu('');
    });
    this.renderLobby();
  }

  private renderLobby(): void {
    if (!this.screen) return;
    const list = this.screen.querySelector('#list');
    const teams = this.screen.querySelector<HTMLButtonElement>('#teams');
    const modeBtn = this.screen.querySelector<HTMLButtonElement>('#mode');
    const botsBtn = this.screen.querySelector<HTMLButtonElement>('#bots');
    const go = this.screen.querySelector<HTMLButtonElement>('#go');
    if (!list || !teams || !go || !modeBtn || !botsBtn) return;

    modeBtn.textContent = `Mode: ${MODE_NAMES[this.mode]}`;
    modeBtn.disabled = !this.isHost;
    botsBtn.textContent = `Fill empty slots with bots: ${this.fillBots ? 'on' : 'off'}`;
    botsBtn.disabled = !this.isHost;

    list.innerHTML = this.players
      .map((p, i) => {
        const team = this.teamCount > 1 ? i % this.teamCount : 0;
        const you = p.id === this.you ? ' (you)' : '';
        const host = i === 0 ? ' · host' : '';
        return `<li><span class="dot" style="background:${TEAM_COLORS[team]}"></span>${escapeHtml(p.name)}${you}${host}</li>`;
      })
      .join('');

    teams.textContent =
      this.teamCount === 1 ? 'Teams: free-for-all' : `Teams: ${this.teamCount}`;
    teams.disabled = !this.isHost;
    go.disabled = !this.isHost;
    go.textContent = this.isHost
      ? this.players.length > 1
        ? `Start round (${this.players.length} players)`
        : 'Start round (solo in a room)'
      : 'Waiting for the host';
  }

  // --- transitions ---------------------------------------------------------

  private async connectAndSend(
    msg: { t: 'create'; name: string } | { t: 'join'; room: string; name: string },
    errEl: HTMLElement,
  ): Promise<void> {
    errEl.textContent = 'Connecting…';
    this.relay?.close();
    const relay = new Relay(defaultRelayUrl(), {
      onControl: (m) => this.onControl(m),
      onBundle: (b) => this.gameLockstepPush(b),
      onSnapshot: (_tick, payload) => this.game?.applySnapshot(payload),
      onClose: (reason) => {
        if (this.game) this.showMenu('', `Disconnected: ${reason}`);
        else if (this.screen?.querySelector('#err')) {
          this.screen.querySelector('#err')!.textContent = `Disconnected: ${reason}`;
        }
      },
    });
    try {
      await relay.connect();
      this.relay = relay;
      relay.send(msg);
      errEl.textContent = '';
    } catch (err) {
      errEl.textContent = `${(err as Error).message}. Start the relay with \`npm run relay\`, or set the relay URL below.`;
    }
  }

  private gameLockstepPush(b: import('../net/protocol').Bundle): void {
    this.pendingBundles.push(b);
    this.flushBundles();
  }

  private pendingBundles: import('../net/protocol').Bundle[] = [];
  private bundleSink: ((b: import('../net/protocol').Bundle) => void) | null = null;

  private flushBundles(): void {
    if (!this.bundleSink) return;
    for (const b of this.pendingBundles) this.bundleSink(b);
    this.pendingBundles.length = 0;
  }

  private onControl(msg: ServerMsg): void {
    if (msg.t === 'joined') {
      this.roomCode = msg.room;
      this.you = msg.you;
      this.players = msg.players;
      this.isHost = msg.host === msg.you;
      history.replaceState(null, '', `?r=${msg.room}`);
      this.showLobby();
    } else if (msg.t === 'players') {
      this.players = msg.players;
      this.isHost = msg.host === this.you;
      this.renderLobby();
    } else if (msg.t === 'start') {
      this.you = msg.you;
      this.players = msg.players;
      this.isHost = msg.host === msg.you;
      this.teamCount = msg.teamCount;
      this.mode = msg.mode;
      // Bots occupy player slots, so the simulation's player count is the
      // length of the bot mask, not the number of people in the room.
      const bots = msg.bots ?? [];
      const count = Math.max(msg.players.length, bots.length);
      this.startOnline(msg.seed, count, msg.teamCount, msg.mode, bots);
    } else if (msg.t === 'error') {
      const err = this.screen?.querySelector('#err');
      if (err) err.textContent = msg.msg;
      else this.showMenu('', msg.msg);
    } else if (msg.t === 'ended') {
      this.showMenu('', msg.reason);
    } else {
      this.game?.handleControl(msg);
    }
  }

  /**
   * Solo is a real round against bots, not an empty island.
   *
   * PRD R9 is "nobody to play with", and the first thing anyone does with a
   * link is tap the single-player button to see what the game is. Dropping them
   * alone onto an island answers that question badly.
   */
  private startSolo(settle = false, scenario = 0, resume?: Uint8Array, first = false): void {
    this.relay?.close();
    this.relay = null;
    // ?seed=N replays a known island, for screenshots and bug reports.
    const fixed = Number.parseInt(new URLSearchParams(location.search).get('seed') ?? '', 10);
    this.launch({
      seed: Number.isFinite(fixed) ? fixed : first ? FIRST_SEED : SCENARIOS[scenario].seed > 0 ? SCENARIOS[scenario].seed : (Math.random() * 0x7fffffff) | 0,
      you: 0,
      // A settlement is one team alone with the land; a round has rivals.
      playerCount: settle ? 1 : 2,
      teamCount: settle ? 1 : 2,
      goldToWin: GOLD_TO_WIN_SOLO,
      mode: settle ? MODE.SETTLE : MODE.GOLD,
      bots: settle ? [false] : [false, true],
      scenario,
      hazards: !settle || SCENARIOS[scenario].hazards,
      relay: null,
      isHost: true,
      resume,
      guide: first,
      onSave: (data, tick) => {
        const info: SaveInfo = {
          slot: first ? FIRST : settle ? `s${scenario}` : 'rival',
          name: first ? 'First steps' : settle ? SCENARIOS[scenario].name : 'Against a rival',
          scenario,
          mode: settle ? MODE.SETTLE : MODE.GOLD,
          tick,
          at: Date.now(),
        };
        if (data) return writeSave(info, data);
        clearSave(info.slot);
        return true;
      },
      onExit: () => this.showMenu(''),
    });
  }

  private startOnline(
    seed: number,
    playerCount: number,
    teamCount: number,
    mode: number,
    bots: boolean[],
  ): void {
    this.launch({
      seed,
      you: this.you,
      playerCount,
      teamCount,
      mode,
      bots,
      relay: this.relay,
      isHost: this.isHost,
      onExit: () => {
        this.relay?.close();
        this.relay = null;
        this.showMenu('');
      },
    });
  }

  private launch(opts: ConstructorParameters<typeof Game>[2]): void {
    this.screen?.remove();
    this.screen = null;
    this.teardownGame();
    this.overlay = new GameOverlay(this.root);
    // Always the canvas in the page: a game replaces one whose picture was lost.
    this.canvas = document.querySelector<HTMLCanvasElement>('#gl') ?? this.canvas;
    // Asked only of a canvas already drawn on: the first asking settles its options.
    if (this.drawn && this.canvas.getContext('webgl2')?.isContextLost()) this.canvas = anew(this.canvas);
    this.drawn = true;
    try {
      this.game = new Game(this.canvas, this.overlay, opts);
    } catch (err) {
      this.overlay.destroy();
      this.overlay = null;
      this.showMenu('', (err as Error).message);
      return;
    }
    this.bundleSink = (b) => this.game?.pushBundle(b);
    this.flushBundles();
    this.game.start();
    this.checkOrientation();
    if (import.meta.env.DEV) {
      (window as unknown as { __undermine: unknown }).__undermine = {
        app: this,
        game: this.game,
        controls: this.game.devControls(),
      };
    }
  }

  private teardownGame(): void {
    this.game?.stop();
    this.game = null;
    this.overlay?.destroy();
    this.overlay = null;
    this.bundleSink = null;
    this.pendingBundles.length = 0;
    this.rotate.classList.remove('show');
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

/** A remembered setting, or nothing where the browser blocks storage. */
function remembered(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
