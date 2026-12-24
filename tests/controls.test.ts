import { afterEach, expect, it, vi } from 'vitest';
import { Controls } from '../src/input/controls';
import { BTN, TOOL } from '../src/sim/input';
import type { GameOverlay } from '../src/ui/gameui';

afterEach(() => vi.unstubAllGlobals());

it.each(['ArrowLeft', 'ArrowRight'])('requires Dig for a downward diagonal with %s', side => {
  const events = new EventTarget();
  const el = Object.assign(new EventTarget(), { classList: { toggle() {}, remove() {} } });
  vi.stubGlobal('window', events);
  vi.stubGlobal('document', { body: el });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const c = new Controls({
    controls: el, stick: el, radial: el, btnA: el, btnB: el, slices: [], setTool() {}, setHelp() {},
  } as unknown as GameOverlay);
  const key = (key: string, down = true) => events.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { key }));
  key(side);
  key('ArrowDown');
  const dx = side === 'ArrowLeft' ? -64 : 64;
  expect(c.read()).toMatchObject({ dx, dy: 64, buttons: 0 });
  key(' ');
  expect(c.read()).toMatchObject({ ax: dx, ay: 64, buttons: BTN.ACTION, sel: TOOL.SHOVEL });
  key(' ', false);
  expect(c.read()).toMatchObject({ dx, dy: 64, buttons: 0 });
  key('s');
  expect(c.read().buttons).toBe(0);
  c.destroy();
});
