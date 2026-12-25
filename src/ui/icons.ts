/**
 * The interface's own icons: small painted objects in the same hand as the
 * world, with its brown outline. No emoji, which look different on every
 * device. Things that exist as sprites use the sprite itself (see spriteUrl).
 */
import { spriteUrl } from '../render/atlas';

const LINE = '#3a2415';
const svg = (body: string): string =>
  `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" stroke="${LINE}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" fill="none">${body}</svg>`;
const wood = 'fill="#b9824c"';
const steel = 'fill="#d5dbe0"';
const brass = 'fill="#ffc845"';
const red = 'fill="#dd4f42"';

export const ICONS = {
  shovel: svg(`<path ${wood} d="M4.2 2.8 6 1.9l8 11-1.9 1.3z"/><path ${steel} d="m10.8 14.6 4.5-3.2c3.4 1.2 5.6 5 5.3 10-4.8-.9-8.6-3.3-9.8-6.8z"/>`),
  saw: svg(`<path ${steel} d="M8.5 8.2 22 11.6v2.6l-1.6 1.7-1.6-1.4-1.6 1.7-1.6-1.4-1.6 1.7-1.6-1.4-1.6 1.7-1.5-1.4-2 1.6z"/><path ${wood} d="M3.4 6.8c2-1.5 5.6-.6 6 1.4l-.9 8.2c-.6 2-4.4 2.4-5.8 1z"/>`),
  axe: svg(`<path ${wood} d="m4 20.3 10.6-14 2 1.5L6 21.8z"/><path ${steel} d="M11.6 6.5c1-3.2 3.3-4.7 6.3-4.6-.2 1.6.2 2.7 1.1 3.5s2 1.2 3.4 1.1c-.7 3-2.5 4.9-5.8 5.1z"/>`),
  hammer: svg(`<path ${wood} d="m3.5 19.8 9.3-9.9 2 1.9-9.3 9.9z"/><path ${steel} d="m9.7 7.6 4.7-4.8c2.6-.4 4.7.2 6.3 2l-1 1 1.9 2-3 3-2-1.9-1.3 1.3z"/>`),
  prop: svg(`<path ${wood} d="M2.5 3h19v4h-19zM5 7h3.5v14.5H5zM15.5 7H19v14.5h-3.5z"/><path d="m8.5 11 3-4m4 4-3-4"/>`),
  rail: svg(`<path ${wood} d="M3 7h3v11H3zM10.5 7h3v11h-3zM18 7h3v11h-3z"/><path ${steel} d="M1.5 8.5h21v2.6h-21zM1.5 14h21v2.6h-21z"/>`),
  hose: svg(`<path stroke-width="5" d="M3 5h7a5 5 0 0 1 0 10H8a3 3 0 0 0 0 6h6"/><path stroke="#4f8fd0" stroke-width="2.4" d="M3 5h7a5 5 0 0 1 0 10H8a3 3 0 0 0 0 6h6"/><path fill="#ffc94d" d="M14 18h7v6h-7z"/>`),
  ladder: svg(`<path ${wood} d="M5.5 2h2.7v20H5.5zM15.8 2h2.7v20h-2.7z"/><path stroke-width="4.2" d="M8.5 6.5h7M8.5 12h7M8.5 17.5h7"/><path stroke="#d9a468" stroke-width="1.8" d="M8.5 6.5h7M8.5 12h7M8.5 17.5h7"/>`),
  climb: svg(`<path fill="#9a8a7a" d="M15 1.5h7.5v21H13l2-5-1.8-4 2.6-4.5z"/><circle cx="8.6" cy="6" r="2.9" fill="#f0c39c"/><path ${red} d="M5.5 10h5.2l1 6.5-6 .5z"/><path stroke-width="2.4" d="m10.4 11 4-3.4M10.5 16.4l3.4 2M7 17l-1.6 4.5"/>`),
  hang: svg(`<path fill="#9a8a7a" d="M1.5 1.5h21V5l-4 1.6-5-1.2-5 1.4-7-1.8z"/><path stroke-width="2.4" d="M9 6.5v5M15 6.5v5"/><circle cx="12" cy="11" r="2.8" fill="#f0c39c"/><path ${red} d="M8.8 14.5h6.4v4H8.8z"/><path stroke-width="2.4" d="m10 19-1.5 3.3M14 19l2 3"/>`),
  back: svg(`<path fill="#8d6a4a" d="m3 9 4-3.5 5 1 1 4.500-4 3-5-1z"/><path fill="#5a6470" d="m12 8 4-3 5 1.500.5 4.500-4.500 2.500-4.500-2z"/><path fill="#ffc845" d="m7.500 15.500 4-3 5 1 1 4.500-4.500 3-5-1.500z"/>`),
  run: svg(`<circle cx="15.500" cy="4.500" r="2.700" fill="#f0c39c"/><path ${red} d="m10 8.500 5-.5 1 5-4.500 1.500z"/><path stroke-width="2.400" d="m12 14.500 4 3-1 4.500M11.500 14 8 17l-4.500-.5M15.500 9.500l4.500 2M10 9l-3.500 3"/><path d="M2 7h4M1.500 11h2.500"/>`),
  tough: svg(`<path ${steel} d="M12 2 20.500 5v7c0 5-3.500 8.300-8.500 10-5-1.700-8.500-5-8.500-10V5z"/><path ${red} d="M12 5.500 17.500 7.300v4.900c0 3.200-2.200 5.400-5.500 6.700z"/>`),
  lungs: svg(`<circle cx="9" cy="14.500" r="6.500" fill="#8fd0f2"/><circle cx="17.500" cy="8" r="3.700" fill="#8fd0f2"/><circle cx="11.500" cy="4" r="2" fill="#8fd0f2"/><path stroke="#fff" d="M5.800 13.500a3.600 3.600 0 0 1 2.400-2.600"/>`),
  build: svg(`<path fill="#f1dcae" d="M5 11h14v10.5H5z"/><path ${red} d="M2 11.5 12 3l10 8.5-1.8 1.6L12 6.4l-8.2 6.7z"/><path ${wood} d="M10 15h4v6.5h-4z"/>`),
  base: svg(`<path ${wood} d="M3 9.5h18V21H3z"/><path fill="#8b5a2f" d="M3 9.5 5.2 4h13.6L21 9.5z"/><path ${brass} d="M10 8h4v5.5h-4z"/><path d="M3 15.5h7m4 0h7"/>`),
  hire: svg(`<circle cx="9.5" cy="8" r="4.3" fill="#f0c39c"/><path ${steel} d="M4.5 7.2a5 5 0 0 1 10 0z"/><path ${red} d="M2 21c0-5 3-7.5 7.5-7.5S17 16 17 21z"/><path stroke-width="4.5" d="M19 6v6m-3-3h6"/><path stroke="#ffc845" stroke-width="2" d="M19 6v6m-3-3h6"/>`),
  call: svg(`<path ${brass} d="M3 9.5h4l9-5.5v16l-9-5.5H3z"/><path d="M19 8.5c1.6 2.2 1.6 4.8 0 7"/>`),
  work: svg(`<path ${wood} d="m5 20 11.5-13 1.8 1.6L7 21.7z"/><path ${steel} d="M7.5 4.3C13 1.9 19 4.8 21.8 11 18.6 8.3 13 6 7.5 4.3z"/>`),
  coin: svg(`<circle cx="12" cy="12" r="8.8" ${brass}/><circle cx="12" cy="12" r="5.6" fill="#f2a92c" stroke-width="1"/><path stroke="#fff3c4" d="M9.3 10a3.8 3.8 0 0 1 2.4-1.7"/>`),
  power: svg(`<path ${brass} d="M13.5 1.8 4.5 13.5h6l-1.5 8.7 10-12.5h-6.3z"/>`),
  wind: svg(`<path stroke-width="4" d="M2.5 9h11a3 3 0 1 0-2.8-4M2.5 14h15.5a3 3 0 1 1-2.8 4"/><path stroke="#dcecf5" stroke-width="1.7" d="M2.5 9h11a3 3 0 1 0-2.8-4M2.5 14h15.5a3 3 0 1 1-2.8 4"/>`),
  rain: svg(`<path fill="#dfe9f0" d="M7 14.5a4.3 4.3 0 0 1 .4-8.6 5.6 5.6 0 0 1 10.6 1.7 3.5 3.5 0 0 1-.7 6.9z"/><path stroke="#4d9ad0" stroke-width="2" d="m8 17.5-1 3m5.5-3-1 3m5.5-3-1 3"/>`),
  goal: svg(`<path ${wood} d="M5 2h2.5v20H5z"/><path ${red} d="M7.5 3.5 20 7.3 7.5 11.5z"/>`),
  clock: svg(`<circle cx="12" cy="12" r="9" fill="#fff6e0"/><path stroke-width="2" d="M12 6.8V12l3.4 2.2"/>`),
  close: svg(`<path stroke="currentColor" stroke-width="3" d="m6 6 12 12M18 6 6 18"/>`),
  help: svg(`<path stroke="currentColor" stroke-width="3" d="M8.5 8.5a3.6 3.6 0 1 1 5.3 3.2c-1.3.7-1.8 1.3-1.8 2.8M12 19.2v.1"/>`),
  rest: svg(`<path stroke="currentColor" stroke-width="2.6" d="M8 6v12M16 6v12"/>`),
  music: svg(`<path fill="currentColor" d="M9 17.2a3 2.6 0 1 1-2-2.45V5.2L19 3v11.7a3 2.6 0 1 1-2-2.45V7.3L9 8.8z"/>`),
  sound: svg(`<path fill="currentColor" stroke="currentColor" stroke-width="1.6" d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path stroke="currentColor" stroke-width="2.4" d="M15.5 9a4.4 4.4 0 0 1 0 6M18.3 6.4a8 8 0 0 1 0 11.2"/>`),
  way: svg(`<path ${brass} stroke-width="1.8" d="M9 2.5h6v9h5L12 21.5 4 11.5h5z"/>`),
  go: svg(`<path stroke="currentColor" stroke-width="2.8" d="M4 12h15m-6-6 6 6-6 6"/>`),
};

export const sprite = (name: string): string => `<img class="i" src="${spriteUrl(name)}" alt="" draggable="false">`;
/** A carried material, by CHUNK_KIND. */
export const chunkIcon = (kind: number): string => sprite(`item${kind}`);
/** A piece of gear, by GEAR id. */
export const gearIcon = (g: number): string =>
  [ '', ICONS.axe, ICONS.hammer, '', '', ICONS.prop, ICONS.rail, '', ICONS.saw ][g] || (g === 3 ? sprite('dyn0') : g === 4 ? sprite('keg0') : g === 7 ? sprite('flint') : '');
