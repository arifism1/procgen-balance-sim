import { FLOOR } from '../gen/types.ts';

/**
 * Map-quality metrics shared by the benchmark and the demo's metrics panel.
 * All neighbourhoods are 4-connected (the player moves orthogonally).
 */
export interface Point { x: number; y: number }

export interface MapMetrics {
  floorCells: number;
  /** Floor cells / all cells. */
  floorShare: number;
  /** Number of 4-connected floor components. */
  components: number;
  /** Share of floor cells inside the largest component (1 = fully connected). */
  connectivity: number;
  /** Naive placement: start = floor cell nearest the top-left corner, exit = nearest the bottom-right. */
  naiveStart: Point | null;
  naiveExit: Point | null;
  /** Is the naive exit reachable from the naive start? */
  naiveReachable: boolean;
  /** Floor cells with exactly one floor neighbour. */
  deadEnds: number;
  /** Double-BFS farthest pair inside the largest component, used as start/exit. */
  start: Point | null;
  exit: Point | null;
  /** BFS steps between start and exit (approximate diameter of the largest component). */
  pathLength: number;
}

const idx = (x: number, y: number, w: number) => y * w + x;

/** Label 4-connected floor components. Returns labels (-1 = wall) and component sizes. */
export function labelComponents(grid: Uint8Array, w: number, h: number): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const queue = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (grid[i] !== FLOOR || labels[i] !== -1) continue;
    const id = sizes.length;
    let head = 0, tail = 0, size = 0;
    queue[tail++] = i;
    labels[i] = id;
    while (head < tail) {
      const c = queue[head++];
      size++;
      const x = c % w, y = (c / w) | 0;
      if (x > 0) visit(c - 1);
      if (x < w - 1) visit(c + 1);
      if (y > 0) visit(c - w);
      if (y < h - 1) visit(c + w);
    }
    sizes.push(size);
    function visit(n: number) {
      if (grid[n] === FLOOR && labels[n] === -1) { labels[n] = id; queue[tail++] = n; }
    }
  }
  return { labels, sizes };
}

/** BFS distances from a cell over floor (-1 = unreachable). */
export function bfs(grid: Uint8Array, w: number, h: number, from: Point): Int32Array {
  const dist = new Int32Array(w * h).fill(-1);
  const s = idx(from.x, from.y, w);
  if (grid[s] !== FLOOR) return dist;
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  queue[tail++] = s;
  dist[s] = 0;
  while (head < tail) {
    const c = queue[head++];
    const x = c % w, y = (c / w) | 0, d = dist[c] + 1;
    if (x > 0 && grid[c - 1] === FLOOR && dist[c - 1] < 0) { dist[c - 1] = d; queue[tail++] = c - 1; }
    if (x < w - 1 && grid[c + 1] === FLOOR && dist[c + 1] < 0) { dist[c + 1] = d; queue[tail++] = c + 1; }
    if (y > 0 && grid[c - w] === FLOOR && dist[c - w] < 0) { dist[c - w] = d; queue[tail++] = c - w; }
    if (y < h - 1 && grid[c + w] === FLOOR && dist[c + w] < 0) { dist[c + w] = d; queue[tail++] = c + w; }
  }
  return dist;
}

/** Shortest path (inclusive) from a to b, or [] if unreachable. */
export function shortestPath(grid: Uint8Array, w: number, h: number, a: Point, b: Point): Point[] {
  const dist = bfs(grid, w, h, b);
  if (dist[idx(a.x, a.y, w)] < 0) return [];
  const path: Point[] = [a];
  let { x, y } = a;
  while (x !== b.x || y !== b.y) {
    const d = dist[idx(x, y, w)];
    const steps: Point[] = [{ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }];
    const next = steps.find((p) => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h && dist[idx(p.x, p.y, w)] === d - 1)!;
    x = next.x; y = next.y;
    path.push(next);
  }
  return path;
}

export function countDeadEnds(grid: Uint8Array, w: number, h: number): number {
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (grid[idx(x, y, w)] !== FLOOR) continue;
    let nb = 0;
    if (x > 0 && grid[idx(x - 1, y, w)] === FLOOR) nb++;
    if (x < w - 1 && grid[idx(x + 1, y, w)] === FLOOR) nb++;
    if (y > 0 && grid[idx(x, y - 1, w)] === FLOOR) nb++;
    if (y < h - 1 && grid[idx(x, y + 1, w)] === FLOOR) nb++;
    if (nb === 1) n++;
  }
  return n;
}

/** Floor cell with the smallest Manhattan distance to a corner (ties: scan order). */
function nearestFloor(grid: Uint8Array, w: number, h: number, cx: number, cy: number): Point | null {
  let best: Point | null = null, bestD = Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (grid[idx(x, y, w)] !== FLOOR) continue;
    const d = Math.abs(x - cx) + Math.abs(y - cy);
    if (d < bestD) { bestD = d; best = { x, y }; }
  }
  return best;
}

function farthest(dist: Int32Array, w: number): { p: Point; d: number } {
  let bi = -1, bd = -1;
  for (let i = 0; i < dist.length; i++) if (dist[i] > bd) { bd = dist[i]; bi = i; }
  return { p: { x: bi % w, y: (bi / w) | 0 }, d: bd };
}

export function analyzeMap(grid: Uint8Array, w: number, h: number): MapMetrics {
  let floorCells = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === FLOOR) floorCells++;
  const { labels, sizes } = labelComponents(grid, w, h);
  const largest = sizes.length ? sizes.indexOf(Math.max(...sizes)) : -1;
  const naiveStart = nearestFloor(grid, w, h, 0, 0);
  const naiveExit = nearestFloor(grid, w, h, w - 1, h - 1);
  const naiveReachable = !!naiveStart && !!naiveExit &&
    labels[idx(naiveStart.x, naiveStart.y, w)] === labels[idx(naiveExit.x, naiveExit.y, w)];

  let start: Point | null = null, exit: Point | null = null, pathLength = 0;
  if (largest >= 0) {
    // Double BFS: any cell of the largest component -> farthest A -> farthest B. A/B approximate the diameter.
    const seed = labels.indexOf(largest);
    const a = farthest(bfs(grid, w, h, { x: seed % w, y: (seed / w) | 0 }), w).p;
    const b = farthest(bfs(grid, w, h, a), w);
    start = a; exit = b.p; pathLength = b.d;
  }
  return {
    floorCells,
    floorShare: floorCells / (w * h),
    components: sizes.length,
    connectivity: floorCells ? (sizes[largest] ?? 0) / floorCells : 0,
    naiveStart, naiveExit, naiveReachable,
    deadEnds: countDeadEnds(grid, w, h),
    start, exit, pathLength,
  };
}
