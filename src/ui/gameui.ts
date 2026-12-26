import { GEAR } from '../sim/gear';
import { RANK_NAMES, SKILL_RANK } from '../sim/skill';
import { CHUNK_KIND, CHUNK_NAMES } from '../data/materials';

import { EK } from '../sim/world';
import { ICONS, chunkIcon, gearIcon, sprite } from './icons';
import { TEAM_COLORS } from '../render/atlas';
import { TOOL } from '../sim/input';

/** Radial geometry, shared with the touch handler that positions the box. */
export const RADIAL_BOX = 300;
export const RADIAL_RADIUS = 124;
/** Degrees between slices, the first at -210. */
export const RADIAL_STEP = 24;

export const TOOL_META = [
  { icon: ICONS.shovel, label: 'Dig', verb: 'DIG', tool: TOOL.SHOVEL },
  { icon: 'loam', label: 'Loam', verb: 'LOAM', tool: TOOL.LOAM },
  { icon: 'stick', label: 'Charge', verb: 'BLAST', tool: TOOL.DYNAMITE },
  { icon: 'keg', label: 'Keg', verb: 'KEG', tool: TOOL.KEG },
  { icon: ICONS.prop, label: 'Prop', verb: 'PROP', tool: TOOL.PROP },
  { icon: ICONS.rail, label: 'Rails', verb: 'RAILS', tool: TOOL.RAIL },
  { icon: 'flint', label: 'Flint', verb: 'THROW', tool: TOOL.FLINT },
];

/** What each tool is for, in the order of the bar: in short, and where it comes from. */
const TOOL_HELP: Array<[string, string]> = [
  ['Digs earth, sand and rock. Not gold: that has to be blasted', 'Always with you'],
  ['Wet clay. Lays a bridge or a ramp at any angle', 'Dig up clay, bring it to the base: one lump, one bridge'],
  ['A stick of dynamite. Drops at your feet, 4 seconds to get away', 'Powder house: brimstone and coal'],
  ['A barrel of gunpowder. A much bigger hole, 6 seconds to get away', 'Powder house: brimstone, coal and wood'],
  ['A timber post from floor to roof. Stops a tunnel caving in', 'Base: wood'],
  ['Track along the floor for the lorry that hauls your ore', 'Base: metal and wood'],
  ['A stone that explodes where it lands. Thrown, no fuse', 'Lies in the earth: dig it out. Or base: brimstone and coal'],
];
const WORN: Array<[number, string, string, string]> = [
  [1, 'Axe', 'Fells trees. The trunk then has to be sawn up', 'Works by itself, no need to pick it'],
  [8, 'Saw', 'Cuts a felled trunk into logs. Double tap Dig beside it', 'Base: 5 coins'],
  [2, 'Hammer', 'Needed to put up buildings', 'Works by itself, no need to pick it'],
];

/** Icon of a tool in the bar. Sprites are only cut once a page exists, hence a function. */
const toolIcon = (i: number): string => {
  const ic = TOOL_META[i].icon;
  return ic === 'loam' ? chunkIcon(CHUNK_KIND.LOAM) : ic === 'stick' ? gearIcon(3) : ic === 'keg' ? gearIcon(4) : ic === 'flint' ? gearIcon(7) : ic;
};

const BUILDING_ICON: Record<number, string> = {
  [EK.SAWMILL]: 'sawmill', [EK.FOUNDRY]: 'foundry', [EK.TURBINE]: 'rotor0', [EK.LAB]: 'lab', [EK.ELEVATOR]: 'lift',
  [EK.PUMP]: 'pump', [EK.BATTERY]: 'battery', [EK.ENGINE]: 'engine', [EK.MAST]: 'mast', [EK.LORRY]: 'lorry1', [EK.BOAT]: 'boat', [EK.CATAPULT]: 'catapult0', [EK.BALLOON]: 'balloon',
};

type Help = 'keys' | 'mouse' | 'touch';
const K = (...k: string[]): string => k.map((x) => `<kbd>${x}</kbd>`).join('');
const CREW_KEYS: Array<[string, string]> = [
  ['Pick a tool', `${K('1')} to ${K('7')}`],
  ['Throw, or put down in the base', K('Q')],
  ['Go into the base', `${K('↑')} at its door`],
  ['Beat out a fire', `hold ${K('D')} beside the building`],
  ['Throw a flint', `${K('7')} then ${K('Q')} or ${K('Space')}`],
  ['Take hold of a trunk or stone, let go', K('Q')],
  ['Build, Base', K('B', 'E')],
  ['In a window', `arrows, ${K('Enter')}`],
  ['Ladder, costs wood', `hold ${K('R')}`],
  ['Take or lay a pump\'s hose', K('N')],
  ['Crew: call, work, stop', K('C', 'G', 'V')],
  ['Hire, next worker', K('H', 'X')],
  ['Rank and skills', K('K')],
  ['Catapult', `beside it ${K('Q')} or a charge`],
  ['Balloon', 'up beside it climbs in and rises, down sinks'],
  ['Boat', 'arrows sail it, up jumps off, down gets out'],
  ['Zoom, overview', K('+', '−', 'Tab')],
  ['Send crew to a spot', K('T')],
  ['Fullscreen, pause', K('F', 'Esc')],
];
const HELP: Record<Help, Array<[string, string]>> = {
  keys: [
    ['Walk', K('←', '→')],
    ['Jump, climb; climb down', K('↑', '↓')],
    ['Hang from a ceiling, once learned; let go', K('↑', '↓')],
    ['Dig', `hold ${K('D')} and ${K('←', '↓', '→')}`],
    ['Dig a way up, on a slant', `hold ${K('D', '↑', '→')}`],
    ['Fell a tree', `double tap ${K('D')} beside it`],
    ['Use the tool in hand', K('Space')],
    ['Loam bridge', `hold ${K('Space')}, turn with ${K('↑', '↓')}, let go`],
    ...CREW_KEYS,
  ],
  mouse: [
    ['Walk', K('A', 'D')],
    ['Jump, climb; climb down', K('W', 'S')],
    ['Hang from a ceiling, once learned; let go', K('W', 'S')],
    ['Dig, use', 'hold left click'],
    ['Fell a tree', 'double click beside it'],
    ['Loam bridge', 'hold left click, aim, let go'],
    ...CREW_KEYS.map(([a, b]): [string, string] => (a === 'Send crew to a spot' ? [a, `right click or ${K('T')}`] : [a, b])),
  ],
  touch: [
    ['Walk', 'left thumb, anywhere on the left'],
    ['Jump, climb', 'push the thumb up'],
    ['Hang from a ceiling', 'once learned: push up under it, down lets go'],
    ['Catapult', 'beside it: throw, or set a charge; thumb up steep, down flat'],
    ['Boat', 'thumb sails it, up jumps off, down gets out'],
    ['Rank and skills', 'tap the portrait'],
    ['Dig', 'hold Dig, lean where to go'],
    ['Fell a tree', 'double tap Dig beside it'],
    ['Throw, or put down in the base', 'tap Dig in the open'],
    ['Take hold of a trunk, let go', 'tap Dig beside it'],
    ['Loam bridge', 'hold Loam, lean where to, let go'],
    ['Change tool', 'hold Tools, slide, let go'],
    ['Send crew to a spot', 'long press on the right'],
    ['Overview', 'tap with two fingers'],
  ],
};

/** What the base and build panels show. Plain data, so the overlay knows no rules. */
export interface PanelState {
  coins: number;
  home: boolean;
  stock: number[];
  sell: number[];
  buy: number[];
  pack: number[];
  gear: Array<{ id: number; name: string; have: number; queued: number; coins: number; n: number; cost: string; ok: boolean; why: string }>;
  /** Whether a flag can go up here: 0 yes, else why not (outpost.ts). */
  flag: { bar: number; coins: number };
  power: Array<{ kind: number; name: string; n: number; cut: number; on: boolean }>;
  made: number;
  used: number;
  charge: number;
  room: number;
  wind: number;
  buildings: Array<{ plan: { say: string; done: number; need: number; coins: number; ok: boolean } | null; kind: number; name: string; cost: string; ok: boolean }>;
  buildNote: string;
  crew: WorkerState[];
}

export interface WorkerState {
  id: number;
  steered: boolean;
  name: string;
  rank: string;
  team: number;
  xp: number;
  from: number;
  next: number;
  points: number;
  known: boolean[];
  level: number;
  /** Climbing, swimming, digging, 0 to 3. */
  practice: number[];
}

/** By number, as skill.ts has them. */
const SKILLS: Array<{ icon: string; name: string; what: string }> = [
  { icon: ICONS.climb, name: 'Climbing', what: 'Up walls of any height, not just twice your own' },
  { icon: ICONS.hang, name: 'Hanging', what: 'Along ceilings, hand over hand' },
  { icon: ICONS.back, name: 'Strong back', what: 'Carries three chunks instead of one' },
  { icon: ICONS.shovel, name: 'Quick shovel', what: 'Digs a quarter faster' },
  { icon: ICONS.run, name: 'Runner', what: 'Runs faster and jumps further for it' },
  { icon: ICONS.tough, name: 'Thick skin', what: 'Falls, fire and blows hurt half as much' },
  { icon: ICONS.lungs, name: 'Deep breath', what: 'Stays under water twice as long' },
];
export const SKILL_NAMES = SKILLS.map((s) => s.name);

/** Builds and updates the in-game overlay. Plain DOM: nothing React-shaped
 *  belongs anywhere near the game loop (PRD 6.2). */
export class GameOverlay {
  root: HTMLDivElement;
  stick: HTMLDivElement;
  knob: HTMLDivElement;
  btnA: HTMLDivElement;
  btnB: HTMLDivElement;
  radial: HTMLDivElement;
  slices: HTMLDivElement[] = [];
  controls: HTMLDivElement;
  private timer: HTMLDivElement;
  private scores: HTMLDivElement;
  private stock: HTMLDivElement;
  private hintEl: HTMLDivElement;
  private netEl: HTMLDivElement;
  private debugEl: HTMLDivElement;
  private banner: HTMLDivElement;
  private energyFill: HTMLElement;
  private breathBar: HTMLElement;
  private breathFill: HTMLElement;
  private slotEl: HTMLElement;
  private portrait: HTMLElement;
  private tools: HTMLElement[];
  private stockSig = '';
  private scoreSig = '';
  private toolSig = '';
  private vitalSig = '';
  onTool: (index: number) => void = () => {};
  onScheme: () => void = () => {};
  onPause: () => void = () => {};
  /** The button the arrow keys stand on in an open window: its identity and place. */
  private lastPanel: PanelState | null = null;
  private cur = '';
  private curAt = 0;
  private keysEl: HTMLElement;
  private hintTimer = 0;
  private crewSlots: HTMLElement;
  private crewHire: HTMLElement;
  private crewSig = '';
  onTake: (index: number) => void = () => {};
  onHose: () => void = () => {};
  onCall: () => void = () => {};
  onHire: () => void = () => {};
  onWork: () => void = () => {};
  /** Something was pressed in the base or build panel: what, which, how many. */
  onPanel: (act: string, k: number, n: number) => void = () => {};
  /** Whose skills the window shows; -1 for whoever is steered. */
  private who = -1;
  private panel: 'base' | 'build' | 'skills' = 'base';
  private tab = 0;
  private packEl: HTMLElement;
  private packSig = '';
  private town: HTMLElement;
  private market: HTMLElement;
  private marketSig = '';
  private guideEl: HTMLElement;
  private wayEl: HTMLElement;
  private guideSig = '';
  onSkipGuide: () => void = () => {};
  private townSig = '';
  onLadder: (down: boolean) => void = () => {};

  constructor(parent: HTMLElement) {
    const root = document.createElement('div');
    root.className = 'screen';
    root.style.background = 'transparent';
    root.style.pointerEvents = 'none';
    root.style.padding = '0';
    root.innerHTML = `
      <div id="hud">
        <div class="plaque"><span>${ICONS.clock}<b id="timer">15:00</b></span><span id="scores"></span></div>
        <div class="plaque" id="stock"></div>
      </div>
      <div id="crew">
        <div id="crewSlots"></div>
        <div class="crewbtn" id="buildBtn" role="button">${ICONS.build}Build<kbd>B</kbd></div>
        <div class="crewbtn" id="trade" role="button">${ICONS.base}Base<kbd>E</kbd></div>
        <div class="crewbtn" id="ladder" role="button">${ICONS.ladder}Ladder<kbd>R</kbd></div>
        <div class="crewbtn" id="hose" role="button" hidden>${ICONS.hose}<b></b><kbd>N</kbd></div>
        <div class="crewbtn" id="crewCall" role="button">${ICONS.call}Call<kbd>C</kbd></div>
        <div class="crewbtn" id="crewWork" role="button">${ICONS.work}Work<kbd>G</kbd></div>
        <div class="crewbtn" id="crewHire" role="button">${ICONS.hire}Hire<kbd>H</kbd></div>
      </div>
      <div id="town">
        <div id="guide" class="goal" role="status"></div>
        <div id="townInfo"></div>
      </div>
      <div id="way" aria-hidden="true">${ICONS.way}</div>
      <div id="vitals" class="plaque">
        <div id="portrait" role="button" aria-label="Rank and skills"></div>
        <div id="bars">
          <div class="bar energy"><i id="energyFill"></i></div>
          <div class="bar breath" id="breathBar"><i id="breathFill"></i></div>
        </div>
        <div id="slot" title="In hand"></div>
        <div id="pack" title="Pack"></div>
      </div>
      <div id="toolbar" class="plaque">${TOOL_META.map(
        (t, i) => `<div class="tool" data-i="${i}" role="button" aria-label="${t.label}">${toolIcon(i)}<kbd>${i + 1}</kbd><em></em><small>${t.label}</small></div>`,
      ).join('')}</div>
      <div id="market"></div>
      <div id="net"></div>
      <div id="hint"></div>
      <div id="debug"></div>
      <div id="controls">
        <div id="stick"><div id="knob"></div></div>
        <div class="btn" id="btnA"></div>
        <div class="btn" id="btnB">${ICONS.work}<span>Tools</span></div>
        <div id="radial"></div>
      </div>
      <div id="point" aria-hidden="true"></div>
      <div id="menuBtn" class="crewbtn" role="button" aria-label="Pause">${ICONS.rest}</div>
      <div id="helpBtn" class="crewbtn" role="button" aria-label="Keys">${ICONS.help}<kbd>?</kbd></div>
      <div id="keys"></div>
      <div id="banner"><div class="card" id="bannerCard"></div></div>
    `;
    parent.appendChild(root);
    this.root = root;

    this.stick = root.querySelector('#stick')!;
    this.knob = root.querySelector('#knob')!;
    this.btnA = root.querySelector('#btnA')!;
    this.btnB = root.querySelector('#btnB')!;
    this.radial = root.querySelector('#radial')!;
    this.controls = root.querySelector('#controls')!;
    this.timer = root.querySelector('#timer')!;
    this.scores = root.querySelector('#scores')!;
    this.stock = root.querySelector('#stock')!;
    this.hintEl = root.querySelector('#hint')!;
    this.netEl = root.querySelector('#net')!;
    this.debugEl = root.querySelector('#debug')!;
    this.banner = root.querySelector('#banner')!;
    this.energyFill = root.querySelector('#energyFill')!;
    this.breathBar = root.querySelector('#breathBar')!;
    this.breathFill = root.querySelector('#breathFill')!;
    this.slotEl = root.querySelector('#slot')!;
    this.portrait = root.querySelector('#portrait')!;
    this.tools = [...root.querySelectorAll<HTMLElement>('.tool')];
    this.keysEl = root.querySelector('#keys')!;
    this.crewSlots = root.querySelector('#crewSlots')!;
    this.crewHire = root.querySelector('#crewHire')!;
    const tap = (el: Element, fn: (ev: PointerEvent) => void) =>
      el.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        fn(ev as PointerEvent);
      });
    tap(this.crewSlots, (ev) => {
      const slot = (ev.target as HTMLElement).closest('[data-k]') as HTMLElement | null;
      if (slot) this.onTake(Number(slot.dataset.k));
    });
    tap(root.querySelector('#toolbar')!, (ev) => {
      const t = (ev.target as HTMLElement).closest('[data-i]') as HTMLElement | null;
      if (t) this.onTool(Number(t.dataset.i));
    });
    tap(root.querySelector('#helpBtn')!, () => this.toggleKeys());
    // On the way up: the card it opens must not catch the end of this same tap.
    root.querySelector('#menuBtn')!.addEventListener('click', () => this.onPause());
    // A click, not a press: a finger on it may only want to scroll.
    this.keysEl.addEventListener('click', (ev) => ((ev.target as HTMLElement).closest('.mb') ? this.onScheme() : this.toggleKeys()));
    tap(root.querySelector('#hose')!, () => this.onHose());
    tap(root.querySelector('#crewCall')!, () => this.onCall());
    tap(this.crewHire, () => this.onHire());
    this.town = root.querySelector('#townInfo')!;
    this.guideEl = root.querySelector('#guide')!;
    this.wayEl = root.querySelector('#way')!;
    tap(this.guideEl, (ev) => {
      if ((ev.target as HTMLElement).closest('.skip')) this.onSkipGuide();
    });
    this.market = root.querySelector('#market')!;
    this.packEl = root.querySelector('#pack')!;
    tap(root.querySelector('#trade')!, () => this.togglePanel('base'));
    tap(this.portrait, () => this.togglePanel('skills'));
    tap(root.querySelector('#buildBtn')!, () => this.togglePanel('build'));
    this.market.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const b = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
      if (!b || b.classList.contains('no')) return;
      this.press(b.dataset.act!, Number(b.dataset.k), Number(b.dataset.n ?? 0));
    });
    tap(root.querySelector('#crewWork')!, () => this.onWork());
    const ladder = root.querySelector('#ladder')! as HTMLElement;
    tap(ladder, (ev) => {
      ladder.setPointerCapture(ev.pointerId);
      this.onLadder(true);
    });
    for (const t of ['pointerup', 'pointercancel']) ladder.addEventListener(t, () => this.onLadder(false));

    for (let i = 0; i < TOOL_META.length; i++) {
      const s = document.createElement('div');
      s.className = 'slice';
      s.innerHTML = `${toolIcon(i)}<span>${TOOL_META[i].label}</span>`;
      // An arc from below-left to above-right of the button that opens it,
      // spaced so six slices sit side by side without overlapping. Selection is
      // by nearest slice, so the geometry only has to be reachable by one thumb
      // without covering the action button.
      const ang = ((-210 + i * RADIAL_STEP) * Math.PI) / 180;
      s.style.left = `${RADIAL_BOX / 2 + Math.cos(ang) * RADIAL_RADIUS}px`;
      s.style.top = `${RADIAL_BOX / 2 + Math.sin(ang) * RADIAL_RADIUS}px`;
      this.radial.appendChild(s);
      this.slices.push(s);
    }
  }

  setTimer(seconds: number): void {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    this.timer.textContent = `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  setScores(score: Int32Array, teamCount: number, goal: number, icon: 'goal' | 'gold' | 'melee'): void {
    const sig = `${Array.from(score).join()}/${goal}`;
    if (sig === this.scoreSig) return;
    this.scoreSig = sig;
    const mark = icon === 'gold' ? chunkIcon(CHUNK_KIND.GOLD) : icon === 'goal' ? ICONS.goal : ICONS.axe;
    let html = '';
    for (let t = 0; t < teamCount; t++) {
      html += `<span class="s" style="--team:${TEAM_COLORS[t]}">${mark}<b>${score[t]}</b><small>/ ${goal}</small></span>`;
    }
    this.scores.innerHTML = html;
  }

  /** What lies at the base. Kinds you have none of step back rather than vanish. */
  setStock(stock: Int32Array, team: number): void {
    const base = team * CHUNK_NAMES.length;
    const mine = Array.from(stock.subarray(base, base + CHUNK_NAMES.length));
    const sig = mine.join();
    if (sig === this.stockSig) return;
    const old = this.stockSig === '' ? mine : this.stockSig.split(',').map(Number);
    this.stockSig = sig;
    this.stock.innerHTML = mine
      .map((n, k) => `<span class="${n === 0 ? 'none' : ''}${n > old[k] ? ' up' : ''}" title="${CHUNK_NAMES[k]}">${chunkIcon(k)}<b>${n}</b></span>`)
      .join('');
  }

  /** Portrait, energy, breath, and the one thing in hand. */
  setVitals(team: number, hpPercent: number, breathPercent: number, carrying: number, dead: boolean, load: number, rank: number, points: number): void {
    const sig = [team, hpPercent, breathPercent, `${carrying}x${load}`, dead, rank, points].join();
    if (sig === this.vitalSig) return;
    const [oldTeam, , , oldCarry, , oldRank] = this.vitalSig.split(',');
    this.vitalSig = sig;
    if (oldTeam !== String(team) || oldRank !== String(rank)) this.portrait.innerHTML = `${sprite(`worker${team}_0`)}<b class="rank">${rank}</b>`;
    this.portrait.classList.toggle('ripe', points > 0);
    this.portrait.classList.toggle('dead', dead);
    this.energyFill.style.transform = `scaleX(${Math.max(0, Math.min(100, hpPercent)) / 100})`;
    this.energyFill.style.background = hpPercent > 55 ? '#6cc04a' : hpPercent > 25 ? '#ffc845' : '#dd4f42';
    this.breathBar.classList.toggle('hidden', breathPercent >= 99);
    this.breathFill.style.transform = `scaleX(${Math.max(0, Math.min(100, breathPercent)) / 100})`;
    if (oldCarry !== `${carrying}x${load}`) this.slotEl.innerHTML = carrying >= 0 ? `${chunkIcon(carrying)}${load > 1 ? `<b>${load}</b>` : ''}` : '';
  }

  /** Marks the tool in use, in the bar and on the action button. */
  setTool(index: number): void {
    this.tools.forEach((t, i) => t.classList.toggle('on', i === index));
    this.btnA.innerHTML = `${toolIcon(index)}<span>${TOOL_META[index].label}</span>`;
  }

  /**
   * The one celebration in the game: a nugget flies from where it was banked
   * up to the counter, which jumps when it lands.
   */
  flyGold(x: number, y: number): void {
    const target = this.scores.querySelector('.s') ?? this.scores;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = target.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'nugget';
    el.innerHTML = chunkIcon(CHUNK_KIND.GOLD);
    this.root.appendChild(el);
    const tx = to.left + 14;
    const ty = to.top + to.height / 2;
    const at = (px: number, py: number, k: number): string => `translate(${px}px, ${py}px) translate(-50%, -50%) scale(${k})`;
    const flight = el.animate(
      [
        { transform: at(x, y, 0.9), easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
        { transform: at(x, y - 46, 1.7), offset: 0.38, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' },
        { transform: at(tx, ty, 0.8) },
      ],
      { duration: 820 },
    );
    flight.onfinish = () => {
      el.remove();
      target.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    };
  }

  /**
   * The crew bar: one chip per worker, the steered one raised, each with a
   * health strip and a glyph for its standing order. Rebuilt only when what
   * it shows changes.
   */
  setCrew(team: number, members: Array<{ steered: boolean; hp: number; order: number; name: string; rank: number; ripe: boolean }>, canHire: boolean): void {
    const glyph = ['', ICONS.go, ICONS.shovel, ICONS.base, ICONS.rest, ICONS.work, ICONS.shovel];
    let sig = team + (canHire ? '1' : '0');
    for (const m of members) sig += `${m.steered ? 'S' : '-'}${Math.round(m.hp / 10)}${m.order}r${m.rank}${m.ripe ? 'R' : ''}`;
    if (sig === this.crewSig) return;
    this.crewSig = sig;
    let html = '';
    members.forEach((m, k) => {
      html +=
        `<div class="crewchip${m.steered ? ' on' : ''}" data-k="${k}" role="button" title="${m.name}" aria-label="${m.name}, rank ${m.rank}${m.ripe ? ', skill to choose' : ''}" style="--team:${TEAM_COLORS[team]}">` +
        `${sprite(`worker${team}_0`)}<span class="o">${m.steered ? '' : glyph[m.order] ?? ''}</span><b class="rank${m.ripe ? ' ripe' : ''}">${m.rank}</b>` +
        `<i style="width:${Math.max(0, Math.min(100, m.hp))}%"></i></div>`;
    });
    this.crewSlots.innerHTML = html;
    this.crewHire.classList.toggle('no', !canHire);
    // Orders for a crew are noise while there is none.
    this.root.querySelector('#crew')!.classList.toggle('alone', members.length < 2);
  }

  togglePanel(which: 'base' | 'build' | 'skills'): void {
    const open = this.panelOpen && this.panel === which;
    this.panel = which;
    this.who = -1;
    this.market.classList.toggle('show', !open);
    this.root.querySelector('#buildBtn')!.classList.toggle('on', !open && which === 'build');
    this.root.querySelector('#trade')!.classList.toggle('on', !open && which === 'base');
    this.keysEl.classList.remove('show');
    this.marketSig = '';
    this.cur = '';
    this.curAt = 0;
    this.market.scrollTop = 0;
  }

  /** Closes whatever is open; false when nothing was. */
  closeAll(): boolean {
    const any = this.panelOpen || this.keysEl.classList.contains('show');
    if (this.panelOpen) this.togglePanel(this.panel);
    this.keysEl.classList.remove('show');
    return any;
  }

  showPoint(x: number, y: number): void {
    const p = this.root.querySelector<HTMLElement>('#point')!;
    p.classList.add('show');
    p.style.transform = `translate(${x}px, ${y}px)`;
  }

  hidePoint(): void {
    this.root.querySelector('#point')!.classList.remove('show');
  }

  toggleKeys(): void {
    this.keysEl.classList.toggle('show');
  }

  /** Shows the controls the player actually has in their hands. */
  setHelp(kind: Help): void {
    const swap = kind === 'keys' ? 'Play with mouse' : 'Play without mouse';
    this.keysEl.innerHTML =
      `<section><h2>Controls</h2>${HELP[kind].map(([what, how]) => `<div><b>${what}</b><span>${how}</span></div>`).join('')}` +
      (kind === 'touch' ? '' : `<div class="mb" role="button">${swap}${K('M')}</div>`) +
      `</section><section><h2>Tools</h2>${[
        ...TOOL_META.map((t, i) => [toolIcon(i), t.label, ...TOOL_HELP[i]]),
        ...WORN.map(([g, name, what, from]) => [gearIcon(g), name, what, from]),
      ].map(([icon, name, what, from]) => `<p>${icon}<span><b>${name}</b>${what}<small>${from}</small></span></p>`).join('')}</section>`;
  }

  private choices(): HTMLElement[] {
    return [...this.market.querySelectorAll<HTMLElement>('[data-act]:not(.no)')];
  }

  private static ident(b: HTMLElement): string {
    return `${b.dataset.act}/${b.dataset.k}/${Number(b.dataset.n ?? 1) > 1 ? 'all' : ''}`;
  }

  /** Puts the marker back after the window was redrawn, or its button went away. */
  private paintCur(): HTMLElement | null {
    const all = this.choices();
    // Open on the first thing to choose, not on Close.
    let at = this.cur === '' ? all.findIndex((b) => b.dataset.act === 'mark' || b.dataset.act === 'learn' || (b.dataset.act !== 'who' && b.classList.contains('on'))) : all.findIndex((b) => GameOverlay.ident(b) === this.cur);
    if (at < 0) at = Math.min(this.curAt, all.length - 1);
    all.forEach((b, i) => b.classList.toggle('cur', i === at));
    if (at < 0) return null;
    this.cur = GameOverlay.ident(all[at]);
    this.curAt = at;
    return all[at];
  }

  /** Arrows (or WASD) walk an open window, Enter or Space presses. True when used. */
  panelKey(k: string): boolean {
    const dir = ({ arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0], arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1] } as Record<string, number[]>)[k];
    const go = k === 'enter' || k === ' ';
    if (!dir && !go) return false;
    const from = this.paintCur();
    if (!from) return true;
    if (go) {
      this.press(from.dataset.act!, Number(from.dataset.k), Number(from.dataset.n ?? 0));
      return true;
    }
    const a = from.getBoundingClientRect();
    const mid = (q: DOMRect): [number, number] => [q.left + q.width / 2, q.top + q.height / 2];
    const [ax, ay] = mid(a);
    let best: HTMLElement | null = null;
    let least = Infinity;
    for (const b of this.choices()) {
      const [bx, by] = mid(b.getBoundingClientRect());
      const along = (bx - ax) * dir[0] + (by - ay) * dir[1];
      const aside = Math.abs((bx - ax) * dir[1]) + Math.abs((by - ay) * dir[0]);
      // Sideways stays in its row; up and down takes the nearest row first.
      if (along < 8 || (dir[0] !== 0 && aside > 12)) continue;
      const cost = along * (dir[1] !== 0 ? 4 : 1) + aside;
      if (cost < least) {
        least = cost;
        best = b;
      }
    }
    if (best) {
      this.cur = GameOverlay.ident(best);
      this.paintCur()?.scrollIntoView({ block: 'nearest' });
    }
    return true;
  }

  /** The number keys pick from an open build window. True when that used the key. */
  pressNumber(n: number): boolean {
    if (!this.panelOpen) return false;
    const rows = this.market.querySelectorAll<HTMLElement>(this.panel === 'build' ? '[data-act=mark],[data-act=plan]' : this.panel === 'skills' ? '[data-act=learn]' : '[data-act=tab]');
    const b = this.panel === 'skills' ? [...rows].find((r) => Number(r.dataset.k) === n - 1) : rows[n - 1];
    if (b && !b.classList.contains('no')) this.press(b.dataset.act!, Number(b.dataset.k), Number(b.dataset.n ?? 0));
    return true;
  }

  private press(act: string, k: number, n: number): void {
    if (act === 'close') this.togglePanel(this.panel);
    else if (act === 'tab') {
      this.tab = k;
      this.marketSig = '';
      this.market.scrollTop = 0;
      // Turn the page now rather than at the next refresh of the numbers.
      if (this.lastPanel) this.setPanel(this.lastPanel);
    } else if (act === 'who') {
      this.who = k;
      this.marketSig = '';
      if (this.lastPanel) this.setPanel(this.lastPanel);
    } else {
      this.onPanel(act, k, n);
      if (act === 'mark') this.togglePanel('build');
    }
  }

  /** The hose button, there only while there is a hose to do something with. */
  setHose(say: string | null): void {
    const btn = this.root.querySelector<HTMLElement>('#hose')!;
    if (btn.hidden !== (say === null)) btn.hidden = say === null;
    const b = btn.querySelector('b')!;
    if (say && b.textContent !== say) b.textContent = say;
  }

  /** The four places of the pack, always in view beside the health bar. */
  setPack(pack: number[]): void {
    const sig = pack.join();
    if (sig === this.packSig) return;
    this.packSig = sig;
    this.packEl.innerHTML = pack.map((g) => `<span>${gearIcon(g)}</span>`).join('');
  }

  /** Whether a panel is open and wants its contents. */
  get panelOpen(): boolean {
    return this.market.classList.contains('show');
  }

  setPanel(p: PanelState): void {
    this.lastPanel = p;
    if (!this.panelOpen) return;
    const sig = JSON.stringify(p) + this.panel + this.tab;
    if (sig === this.marketSig) return;
    this.marketSig = sig;
    const btn = (act: string, k: number, label: string, ok = true, n = 1): string =>
      `<div class="mb${ok ? '' : ' no'}" data-act="${act}" data-k="${k}" data-n="${n}" role="button">${label}</div>`;
    const close = `<div class="mb x" data-act="close" role="button" aria-label="Close">${ICONS.close}</div>`;
    if (this.panel === 'build') {
      this.market.innerHTML =
        `<div class="mh"><b>Build here</b><span></span>${close}</div><div class="note">${p.buildNote}</div>` +
        p.buildings
          .map((b, i) => b.plan ? `<div class="mr b lock">${sprite(BUILDING_ICON[b.kind])}<span>${b.name}<small>${b.plan.say}${b.plan.need > 1 ? `, ${b.plan.done} of ${b.plan.need}` : ''}</small><i class="deed" role="img" aria-label="${b.plan.done} of ${b.plan.need} done"><i style="width:${Math.floor((b.plan.done * 100) / b.plan.need)}%"></i></i></span>${btn('plan', b.kind, `Plan −${b.plan.coins}`, b.plan.ok)}</div>` : `<div class="mr b">${sprite(BUILDING_ICON[b.kind])}<span>${b.name}<small>${b.cost}</small></span>${btn('mark', b.kind, `Mark out<kbd>${i + 1}</kbd>`, b.ok)}</div>`)
          .join('');
      this.paintCur();
      return;
    }
    if (this.panel === 'skills') {
      const m = p.crew.find((c) => c.id === this.who) ?? p.crew.find((c) => c.steered) ?? null;
      const who =
        p.crew.length > 1
          ? `<div class="who">${p.crew
              .map((c) => `<div class="mb tab${c === m ? ' on' : ''}" data-act="who" data-k="${c.id}" role="button">${c.name}${c.points > 0 ? `<i aria-label="skill to choose">${c.points}</i>` : ''}</div>`)
              .join('')}</div>`
          : '';
      const top = m !== null && m.next === 0;
      const part = !m ? 0 : top ? 100 : Math.floor(((m.xp - m.from) * 100) / (m.next - m.from));
      this.market.innerHTML =
        `<div class="mh"><b>${m ? `${m.name}, ${m.rank}` : 'Nobody here'}</b><span></span>${close}</div>` +
        who +
        (m
          ? `<div class="xp" role="img" aria-label="${top ? 'Highest rank' : `${m.xp} of ${m.next} experience`}"><i style="width:${part}%"></i></div>` +
            `<div class="note">${m.points > 0 ? `<b>Pick ${m.points === 1 ? 'a skill' : `${m.points} skills`}.</b> ` : ''}${top ? 'There is no higher rank.' : `${m.next - m.xp} more experience to the next rank. Every other rank brings a skill, four in all, so choose well. Dig, fell, build and bring goods home.`}</div>` +
            SKILLS.map(
              (s, k) =>
                `<div class="mr b">${s.icon}<span>${s.name}<small>${s.what}</small></span>` +
                (m.known[k] ? '<b class="known">Learned</b>' : m.level < SKILL_RANK[k] ? `<b class="known later">From ${RANK_NAMES[SKILL_RANK[k]]}</b>` : `<div class="mb${m.points > 0 ? '' : ' no'}" data-act="learn" data-k="${k}" data-n="${m.id + 1}" role="button">Learn${m.points > 0 ? `<kbd>${k + 1}</kbd>` : ''}</div>`) +
                '</div>',
            ).join('') +
            `<div class="note"><b>By doing.</b> These come with practice, up to three steps.</div>` +
            [[ICONS.climb, 'Climbing speed'], [ICONS.lungs, 'Swimming speed'], [ICONS.shovel, 'Digging speed']]
              .map(([icon, name], k) => `<div class="mr b">${icon}<span>${name}</span><b class="pips" role="img" aria-label="step ${m.practice[k]} of 3">${[0, 1, 2].map((n) => `<i class="${n < m.practice[k] ? 'on' : ''}"></i>`).join('')}</b></div>`)
              .join('')
          : '');
      this.paintCur();
      return;
    }
    const tabs = ['Pack', 'Workshop', 'Trade', 'Power']
      .map((t, i) => `<div class="mb tab${i === this.tab ? ' on' : ''}" data-act="tab" data-k="${i}">${t}</div>`)
      .join('');
    let body = '';
    if (this.tab === 0) {
      body =
        `<div class="note">${p.home ? 'Pick a place to put it back. Four places in all.' : 'Go to the base to change what you carry.'}</div>` +
        `<div class="packrow">${p.pack.map((g, i) => `<div class="mb slot${g ? '' : ' no'}" data-act="stow" data-k="${i}">${gearIcon(g)}</div>`).join('')}</div>` +
        p.gear
          .map((g) => `<div class="mr b">${gearIcon(g.id)}<span>${g.name}<small>${g.have} at the base${g.n > 1 ? `, ${g.n} for ${g.coins} coins` : ''}</small></span>${btn('make', g.id, `Buy −${g.coins}`, p.coins >= g.coins, 2)}${btn('equip', g.id, 'Take', p.home && g.have > 0 && (p.pack.includes(0) || (g.id !== GEAR.FLINT && p.pack.includes(GEAR.FLINT))))}</div>`)
          .join('') +
        `<div class="mr b">${ICONS.goal}<span>Second base<small>${p.flag.bar === 17 ? 'Stand in one of your buildings, far from home, to raise a flag on it' : p.flag.bar === 18 ? 'Too close to a base you already have' : 'A flag on this building lets you bring gold and goods here'}</small></span>${btn('flag', 0, `Flag −${p.flag.coins}`, p.flag.bar === 0)}</div>`;
    } else if (this.tab === 1) {
      body = p.gear
        .filter((g) => g.cost !== '')
        .map((g) => `<div class="mr b">${gearIcon(g.id)}<span>${g.name}<small>${g.why || g.cost}</small></span><b>${g.queued ? `${g.queued} on the bench` : ''}</b>${btn('make', g.id, 'Make', g.ok)}</div>`)
        .join('');
    } else if (this.tab === 2) {
      CHUNK_NAMES.forEach((name, k) => {
        if (p.sell[k] === 0) return;
        body +=
          `<div class="mr">${chunkIcon(k)}<span>${name}</span><b>${p.stock[k]}</b>` +
          btn('sell', k, `Sell +${p.sell[k]}`, p.stock[k] > 0) +
          btn('sell', k, 'All', p.stock[k] > 1, Math.max(1, p.stock[k])) +
          btn('buy', k, `Buy −${p.buy[k]}`, p.coins >= p.buy[k]) +
          '</div>';
      });
    } else {
      body =
        `<div class="note">Wind ${p.wind}. Making ${p.made}, needing ${p.used}.` +
        `${p.room ? ` Stored ${p.charge} of ${p.room}.` : ' A battery bridges lulls, a steam engine burns coal through them.'}</div>` +
        (p.power
          .filter((c) => c.n > 0)
          .map((c) => `<div class="mr b">${sprite(BUILDING_ICON[c.kind])}<span>${c.name}<small>${c.n} standing${c.cut ? `, ${c.cut} without a line` : ''}</small></span>${btn('switch', c.kind, c.on ? 'On' : 'Off')}</div>`)
          .join('') || '<div class="note">Nothing here runs on power yet.</div>');
    }
    this.market.innerHTML = `<div class="mh"><b>Base</b><span>${ICONS.coin}${p.coins}</span>${close}</div><div class="tabs">${tabs}</div>${body}`;
    this.paintCur();
  }

  /** Money, power and weather, and in a settlement the charter's goals. */
  setTown(coins: number, made: number, used: number, wind: number, rain: boolean, goals: Array<[string, boolean]>): void {
    const sig = [coins, made, used, wind >> 3, rain, goals.map((g) => g[1])].join();
    if (sig === this.townSig) return;
    this.townSig = sig;
    const next = goals.find((g) => !g[1]);
    this.town.innerHTML =
      (goals.length === 0 ? '' : `<div class="goal">${ICONS.goal}<span>${next?.[0] ?? 'All done. The valley is yours.'}</span></div>`) +
      `<div class="chips"><span>${ICONS.coin}<b>${coins}</b></span>` +
      (made + used > 0 ? `<span class="${made < used ? 'low' : ''}">${ICONS.power}<b>${made} of ${used}</b></span>` : '') +
      (made > 0 ? `<span>${ICONS.wind}<b>${wind}</b></span>` : '') +
      (rain ? `<span>${ICONS.rain}</span>` : '') +
      '</div>';
  }

  /** First steps: what to do next, or null to put the card away. */
  setGuide(look: { say: string; step: number; of: number } | null): void {
    const sig = look ? `${look.step} ${look.say}` : '';
    if (sig === this.guideSig) return;
    this.guideSig = sig;
    this.guideEl.classList.toggle('show', look !== null);
    if (!look) return;
    this.guideEl.innerHTML =
      `<b class="step">${look.step + 1}<small>/${look.of}</small></b><span>${look.say}</span>` +
      `<div class="skip" role="button" aria-label="Skip the first steps">Skip</div>`;
    // Restart the entrance, so a new task is noticed.
    this.guideEl.classList.remove('fresh');
    void this.guideEl.offsetWidth;
    this.guideEl.classList.add('fresh');
  }

  /**
   * Points at a place in the world, given in CSS pixels. Off the screen the
   * arrow waits at the edge and turns towards it.
   */
  setWay(x: number, y: number, w: number, h: number): void {
    const [l, r, t, b] = [34, w - 34, 34, h - 34];
    const px = Math.max(l, Math.min(r, x));
    const py = Math.max(t, Math.min(b, y - 26));
    const inside = px === x && py === y - 26;
    const turn = inside ? 0 : (Math.atan2(y - py, x - px) * 180) / Math.PI - 90;
    this.wayEl.classList.add('show');
    this.wayEl.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) rotate(${turn.toFixed(1)}deg)`;
  }

  hideWay(): void {
    this.wayEl.classList.remove('show');
  }

  /** How many of each tool's material are at hand; -1 for a tool that needs none. */
  setToolCounts(counts: number[]): void {
    const sig = counts.join();
    if (sig === this.toolSig) return;
    this.toolSig = sig;
    counts.forEach((n, i) => {
      this.slices[i].classList.toggle('no', n === 0);
      this.tools[i].classList.toggle('no', n === 0);
      this.tools[i].querySelector('em')!.textContent = n > 0 ? String(n) : '';
    });
  }

  /** A goal is met: the same place as a hint, dressed for the occasion. */
  cheer(text: string): void {
    this.hint(text, 4200);
    this.hintEl.insertAdjacentHTML('afterbegin', ICONS.goal);
    this.hintEl.classList.add('good');
  }

  hint(text: string, ms = 2600): void {
    this.hintEl.classList.remove('good');
    this.hintEl.textContent = text;
    this.hintEl.classList.add('show');
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hintEl.classList.remove('show'), ms);
  }

  /** Says what a tool is for, when it is picked. */
  explain(i: number): void {
    this.hint(`${TOOL_META[i].label}: ${TOOL_HELP[i][0]}`, 3600);
  }

  net(text: string | null): void {
    if (text) {
      this.netEl.textContent = text;
      this.netEl.classList.add('show');
    } else {
      this.netEl.classList.remove('show');
    }
  }

  debug(text: string): void {
    this.debugEl.textContent = text;
  }

  showBanner(html: string): HTMLElement {
    const card = this.banner.querySelector('#bannerCard') as HTMLElement;
    card.innerHTML = html;
    this.banner.classList.add('show');
    return card;
  }

  hideBanner(): void {
    this.banner.classList.remove('show');
  }

  destroy(): void {
    clearTimeout(this.hintTimer);
    this.root.remove();
  }
}
