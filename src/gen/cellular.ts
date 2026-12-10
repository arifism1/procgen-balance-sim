import { FLOOR, WALL, type Generator, type GenResult } from './types.ts';
import { mulberry32 } from './rng.ts';

/**
 * Cellular-automata caves, deliberately raw: random fill, then the 4-5 smoothing rule.
 * There is no connectivity repair (no flood fill, no tunnel digging), so the
 * benchmark shows how often plain CA leaves islands the player cannot reach.
 */
export const CA_FILL = 0.45;
export const CA_STEPS = 5;

export function generateCellular(seed: number, w: number, h: number): GenResult {
  const rng = mulberry32(seed);
  let cur = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      cur[y * w + x] = border || rng() < CA_FILL ? WALL : FLOOR;
    }
  }
  let next = new Uint8Array(w * h);
  for (let step = 0; step < CA_STEPS; step++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { next[y * w + x] = WALL; continue; }
        // Walls in the 3x3 block including the cell itself; a cell with >= 5 becomes wall.
        let walls = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (cur[(y + dy) * w + (x + dx)] === WALL) walls++;
        }
        next[y * w + x] = walls >= 5 ? WALL : FLOOR;
      }
    }
    [cur, next] = [next, cur];
  }
  return { grid: cur, w, h, stats: {} };
}

export const cellular: Generator = { id: 'ca', name: 'Cellular automata (raw)', generate: generateCellular };
