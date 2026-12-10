import { FLOOR, WALL, type Generator, type GenResult } from './types.ts';
import { mulberry32, type Rng } from './rng.ts';

/**
 * Simple tiled Wave Function Collapse.
 * Each tile is a 3x3 block of cells described by one socket per edge:
 *   W = solid wall, C = 1-wide corridor opening, R = open room edge.
 * Two tiles may touch only if the shared edge has the same socket. The tileset is
 * intentionally incomplete (e.g. there is no tile with sockets R,W,C,R), so a cell can
 * end up with no legal tile: a contradiction. We then restart with the next sub-seed
 * and count the retry; after MAX_ATTEMPTS the result is flagged as failed.
 */
export const TILE = 3;
export const MAX_ATTEMPTS = 30;

type Socket = 'W' | 'C' | 'R';
/** Sockets in N, E, S, W order. */
export interface TileDef { name: string; sockets: [Socket, Socket, Socket, Socket]; weight: number }

const BASE: TileDef[] = [
  { name: 'empty', sockets: ['W', 'W', 'W', 'W'], weight: 6 },
  { name: 'room', sockets: ['R', 'R', 'R', 'R'], weight: 1.2 },
  { name: 'room-edge', sockets: ['W', 'R', 'R', 'R'], weight: 1.2 },
  { name: 'room-corner', sockets: ['W', 'W', 'R', 'R'], weight: 1.2 },
  { name: 'room-door', sockets: ['C', 'R', 'R', 'R'], weight: 0.8 },
  { name: 'corridor', sockets: ['C', 'W', 'C', 'W'], weight: 2 },
  { name: 'bend', sockets: ['C', 'C', 'W', 'W'], weight: 1.2 },
  { name: 'tee', sockets: ['C', 'C', 'C', 'W'], weight: 0.5 },
  { name: 'cross', sockets: ['C', 'C', 'C', 'C'], weight: 0.15 },
  { name: 'dead-end', sockets: ['C', 'W', 'W', 'W'], weight: 0.2 },
];

/** All distinct rotations of the base tiles. */
export const TILES: TileDef[] = (() => {
  const out: TileDef[] = [];
  const seen = new Set<string>();
  for (const t of BASE) {
    let s = t.sockets;
    const variants: TileDef[] = [];
    for (let r = 0; r < 4; r++) {
      const key = s.join('');
      if (!seen.has(key)) { seen.add(key); variants.push({ name: `${t.name}@${r * 90}`, sockets: s, weight: 0 }); }
      s = [s[3], s[0], s[1], s[2]];
    }
    for (const v of variants) { v.weight = t.weight / variants.length; out.push(v); }
  }
  return out;
})();

const N_TILES = TILES.length; // 29, fits a 32-bit mask
const ALL = N_TILES === 32 ? 0xffffffff : ((1 << N_TILES) - 1) >>> 0;
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const OPP = [2, 3, 0, 1];

/** COMPAT[t * 4 + d] = mask of tiles allowed on side d of tile t. */
const COMPAT = (() => {
  const c = new Uint32Array(N_TILES * 4);
  for (let t = 0; t < N_TILES; t++) for (let d = 0; d < 4; d++) {
    let m = 0;
    for (let u = 0; u < N_TILES; u++) if (TILES[t].sockets[d] === TILES[u].sockets[OPP[d]]) m |= 1 << u;
    c[t * 4 + d] = m >>> 0;
  }
  return c;
})();
/** Tiles whose side d is a wall: the only ones allowed against the map border. */
const WALL_SIDE = [0, 1, 2, 3].map((d) => {
  let m = 0;
  for (let t = 0; t < N_TILES; t++) if (TILES[t].sockets[d] === 'W') m |= 1 << t;
  return m >>> 0;
});
const WEIGHTS = TILES.map((t) => t.weight);
const W_LOG_W = TILES.map((t) => t.weight * Math.log(t.weight));

/** 3x3 stamp of each tile: corners open only between two room edges. */
export const STAMPS: Uint8Array[] = TILES.map((t) => {
  const [n, e, s, w] = t.sockets;
  const open = (k: Socket) => k !== 'W';
  const room = (a: Socket, b: Socket) => a === 'R' && b === 'R';
  const any = t.sockets.some(open);
  return Uint8Array.from([
    room(n, w) ? 1 : 0, open(n) ? 1 : 0, room(n, e) ? 1 : 0,
    open(w) ? 1 : 0, any ? 1 : 0, open(e) ? 1 : 0,
    room(s, w) ? 1 : 0, open(s) ? 1 : 0, room(s, e) ? 1 : 0,
  ]);
});

function popcount(m: number): number {
  m = m - ((m >>> 1) & 0x55555555);
  m = (m & 0x33333333) + ((m >>> 2) & 0x33333333);
  return (((m + (m >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function entropy(mask: number): number {
  let sw = 0, swl = 0;
  for (let t = 0; t < N_TILES; t++) if (mask & (1 << t)) { sw += WEIGHTS[t]; swl += W_LOG_W[t]; }
  return Math.log(sw) - swl / sw;
}

export interface WfcTiles {
  /** Tile index per tile cell, -1 where a contradiction left the cell empty. */
  tiles: Int16Array;
  tw: number;
  th: number;
  retries: number;
  failed: boolean;
}

/** One collapse attempt. Returns the wave (one mask per tile cell) or null on contradiction. */
function attempt(rng: Rng, tw: number, th: number): Uint32Array | null {
  const n = tw * th;
  const wave = new Uint32Array(n).fill(ALL);
  const ent = new Float64Array(n);
  const stack: number[] = [];
  // Border constraint: tiles on the edge must present a wall to the outside.
  for (let i = 0; i < n; i++) {
    const x = i % tw, y = (i / tw) | 0;
    let m = ALL;
    if (y === 0) m &= WALL_SIDE[0];
    if (x === tw - 1) m &= WALL_SIDE[1];
    if (y === th - 1) m &= WALL_SIDE[2];
    if (x === 0) m &= WALL_SIDE[3];
    wave[i] = m >>> 0;
    if (m !== ALL) stack.push(i);
  }
  const propagate = (): boolean => {
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % tw, y = (i / tw) | 0;
      const m = wave[i];
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= tw || ny >= th) continue;
        let allowed = 0;
        for (let t = 0; t < N_TILES; t++) if (m & (1 << t)) allowed |= COMPAT[t * 4 + d];
        const j = ny * tw + nx;
        const nm = (wave[j] & allowed) >>> 0;
        if (nm !== wave[j]) {
          if (nm === 0) return false;
          wave[j] = nm;
          stack.push(j);
        }
      }
    }
    return true;
  };
  if (!propagate()) return null;
  for (let i = 0; i < n; i++) ent[i] = entropy(wave[i]);

  for (;;) {
    // Min-entropy cell among the undecided ones; tiny noise breaks ties.
    let best = -1, bestE = Infinity;
    for (let i = 0; i < n; i++) {
      if (popcount(wave[i]) <= 1) continue;
      const e = ent[i] + rng() * 1e-6;
      if (e < bestE) { bestE = e; best = i; }
    }
    if (best < 0) return wave;
    // Weighted pick among the remaining tiles.
    const m = wave[best];
    let total = 0;
    for (let t = 0; t < N_TILES; t++) if (m & (1 << t)) total += WEIGHTS[t];
    let r = rng() * total, pick = -1;
    for (let t = 0; t < N_TILES; t++) if (m & (1 << t)) { pick = t; r -= WEIGHTS[t]; if (r <= 0) break; }
    wave[best] = (1 << pick) >>> 0;
    stack.push(best);
    const before = wave.slice();
    if (!propagate()) return null;
    for (let i = 0; i < n; i++) if (wave[i] !== before[i]) ent[i] = entropy(wave[i]);
  }
}

export function generateWfcTiles(seed: number, tw: number, th: number, maxAttempts = MAX_ATTEMPTS): WfcTiles {
  const rng = mulberry32(seed);
  let retries = 0;
  for (let a = 0; a < maxAttempts; a++) {
    const wave = attempt(rng, tw, th);
    if (wave) {
      const tiles = new Int16Array(tw * th);
      for (let i = 0; i < wave.length; i++) tiles[i] = 31 - Math.clz32(wave[i]);
      return { tiles, tw, th, retries, failed: false };
    }
    retries++;
  }
  return { tiles: new Int16Array(tw * th).fill(-1), tw, th, retries, failed: true };
}

export function generateWfc(seed: number, w: number, h: number): GenResult {
  const tw = Math.floor(w / TILE), th = Math.floor(h / TILE);
  const res = generateWfcTiles(seed, tw, th);
  const grid = new Uint8Array(w * h).fill(WALL);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    const t = res.tiles[ty * tw + tx];
    if (t < 0) continue;
    const stamp = STAMPS[t];
    for (let sy = 0; sy < TILE; sy++) for (let sx = 0; sx < TILE; sx++) {
      if (stamp[sy * TILE + sx]) grid[(ty * TILE + sy) * w + tx * TILE + sx] = FLOOR;
    }
  }
  return { grid, w, h, stats: { retries: res.retries, failed: res.failed } };
}

export const wfc: Generator = { id: 'wfc', name: 'WFC simple tiled', generate: generateWfc };
