/** Settings and run history, persisted in localStorage (fails soft when storage is blocked). */
export interface Settings {
  master: number;
  sfx: number;
  music: number;
  shake: boolean;
  zoom: number;
  overlay: boolean;
}

export interface RunRecord {
  date: string;
  seed: number;
  mode: 'new' | 'daily' | 'custom';
  won: boolean;
  floor: number;
  turns: number;
  kills: number;
  level: number;
  killedBy: string | null;
  gold?: number;
  boons?: number;
  damage?: number;
  score?: number;
}

const DEFAULTS: Settings = { master: 0.8, sfx: 0.9, music: 0.5, shake: true, zoom: 3, overlay: false };
const KEY_SETTINGS = 'depths.settings.v1';
const KEY_HISTORY = 'depths.history.v1';

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? { ...fallback, ...JSON.parse(v) } : fallback;
  } catch { return fallback; }
}

export function loadSettings(): Settings { return read(KEY_SETTINGS, DEFAULTS); }
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY_SETTINGS, JSON.stringify(s)); } catch { /* ignore */ } }

export function loadHistory(): RunRecord[] {
  try { return JSON.parse(localStorage.getItem(KEY_HISTORY) ?? '[]') as RunRecord[]; } catch { return []; }
}
export function pushHistory(r: RunRecord) {
  const h = [r, ...loadHistory()].slice(0, 30);
  try { localStorage.setItem(KEY_HISTORY, JSON.stringify(h)); } catch { /* ignore */ }
}

const KEY_FAME = 'depths.halloffame.v1';
/** Local top-10 runs by score. */
export function loadFame(): RunRecord[] {
  try { return JSON.parse(localStorage.getItem(KEY_FAME) ?? '[]') as RunRecord[]; } catch { return []; }
}
/** Adds a run; returns its rank (1-based) if it made the top 10, else 0. */
export function pushFame(r: RunRecord): number {
  const list = [...loadFame(), r].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 10);
  try { localStorage.setItem(KEY_FAME, JSON.stringify(list)); } catch { /* ignore */ }
  const i = list.indexOf(r);
  return i >= 0 ? i + 1 : 0;
}
