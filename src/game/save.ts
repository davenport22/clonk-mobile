/**
 * Saved games. One per kind of game: each scenario has its own, and so has the
 * round against a rival. The world is the same snapshot the relay sends to a
 * client that lost its way, so a loaded game continues bit for bit.
 */
const PREFIX = 'undermine.save.';
/** Raise when a snapshot or the rules change so much that old saves mislead. */
const VERSION = 1;

export interface SaveInfo {
  /** 's0'..'s6' for scenarios, 'rival' for a round, 'first' for the first steps. */
  slot: string;
  name: string;
  scenario: number;
  mode: number;
  tick: number;
  at: number;
}
interface Stored extends SaveInfo {
  v: number;
  data: string;
}

export function pack(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unpack(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** False when the browser refuses: private browsing, or no room left. */
export function writeSave(info: SaveInfo, bytes: Uint8Array): boolean {
  try {
    const rec: Stored = { ...info, v: VERSION, data: pack(bytes) };
    localStorage.setItem(PREFIX + info.slot, JSON.stringify(rec));
    return true;
  } catch {
    return false;
  }
}

function read(key: string): Stored | null {
  try {
    const rec = JSON.parse(localStorage.getItem(key) ?? 'null') as Stored | null;
    return rec && rec.v === VERSION && typeof rec.data === 'string' ? rec : null;
  } catch {
    return null;
  }
}

/** Newest first. */
export function listSaves(): SaveInfo[] {
  const out: SaveInfo[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) ?? '';
      const rec = key.startsWith(PREFIX) ? read(key) : null;
      if (rec) out.push(rec);
    }
  } catch {
    // No storage, no saves.
  }
  return out.sort((a, b) => b.at - a.at);
}

export function loadSave(slot: string): Uint8Array | null {
  const rec = read(PREFIX + slot);
  return rec ? unpack(rec.data) : null;
}

/** A finished round has nothing left to continue. */
export function clearSave(slot: string): void {
  try {
    localStorage.removeItem(PREFIX + slot);
  } catch {
    // Nothing was stored either.
  }
}
