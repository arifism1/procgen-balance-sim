import { FLOOR, type Generator, type GenResult } from './types.ts';
import { mulberry32, randInt, type Rng } from './rng.ts';

/**
 * Binary space partitioning: split the map recursively, put one room in each leaf,
 * then join sibling subtrees with an L-shaped corridor. Every split is joined once,
 * so the room graph is a spanning tree and the map is connected by construction.
 */
interface Rect { x: number; y: number; w: number; h: number }

const MIN_LEAF = 9;
const MAX_DEPTH = 5;

export function generateBsp(seed: number, w: number, h: number): GenResult {
  const rng = mulberry32(seed);
  const grid = new Uint8Array(w * h);
  const carve = (x: number, y: number) => {
    if (x > 0 && y > 0 && x < w - 1 && y < h - 1) grid[y * w + x] = FLOOR;
  };

  const build = (r: Rect, depth: number): Rect => {
    const canSplitX = r.w >= MIN_LEAF * 2;
    const canSplitY = r.h >= MIN_LEAF * 2;
    if (depth >= MAX_DEPTH || (!canSplitX && !canSplitY) || (depth >= 3 && rng() < 0.2)) {
      return placeRoom(r, rng, carve);
    }
    // Split across the longer side (keeps leaves roughly square), random when both work.
    const splitX = canSplitX && (!canSplitY || r.w > r.h * 1.25 || (r.h <= r.w * 1.25 && rng() < 0.5));
    let a: Rect, b: Rect;
    if (splitX) {
      const cut = randInt(rng, MIN_LEAF, r.w - MIN_LEAF);
      a = { x: r.x, y: r.y, w: cut, h: r.h };
      b = { x: r.x + cut, y: r.y, w: r.w - cut, h: r.h };
    } else {
      const cut = randInt(rng, MIN_LEAF, r.h - MIN_LEAF);
      a = { x: r.x, y: r.y, w: r.w, h: cut };
      b = { x: r.x, y: r.y + cut, w: r.w, h: r.h - cut };
    }
    const ra = build(a, depth + 1);
    const rb = build(b, depth + 1);
    corridor(center(ra), center(rb), rng, carve);
    return rng() < 0.5 ? ra : rb;
  };

  build({ x: 1, y: 1, w: w - 2, h: h - 2 }, 0);
  return { grid, w, h, stats: {} };
}

function placeRoom(leaf: Rect, rng: Rng, carve: (x: number, y: number) => void): Rect {
  const rw = randInt(rng, 4, Math.max(4, leaf.w - 2));
  const rh = randInt(rng, 3, Math.max(3, leaf.h - 2));
  const rx = leaf.x + randInt(rng, 1, Math.max(1, leaf.w - rw - 1));
  const ry = leaf.y + randInt(rng, 1, Math.max(1, leaf.h - rh - 1));
  for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) carve(x, y);
  return { x: rx, y: ry, w: rw, h: rh };
}

const center = (r: Rect) => ({ x: r.x + (r.w >> 1), y: r.y + (r.h >> 1) });

function corridor(a: { x: number; y: number }, b: { x: number; y: number }, rng: Rng, carve: (x: number, y: number) => void) {
  const horizFirst = rng() < 0.5;
  const corner = horizFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  line(a, corner, carve);
  line(corner, b, carve);
}

function line(a: { x: number; y: number }, b: { x: number; y: number }, carve: (x: number, y: number) => void) {
  const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
  let x = a.x, y = a.y;
  carve(x, y);
  while (x !== b.x || y !== b.y) {
    x += dx === 0 || x === b.x ? 0 : dx;
    y += dy === 0 || y === b.y ? 0 : dy;
    carve(x, y);
  }
}

export const bsp: Generator = { id: 'bsp', name: 'BSP rooms + L corridors', generate: generateBsp };
