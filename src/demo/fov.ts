import { FLOOR } from '../gen/types.ts';

/**
 * Field of view: every cell within `radius` whose Bresenham line from the viewer
 * is not blocked by a wall (the target itself may be a wall, so walls are lit).
 */
export function computeVisible(grid: Uint8Array, w: number, h: number, px: number, py: number, radius: number, out: Uint8Array): void {
  out.fill(0);
  const r2 = radius * radius;
  for (let y = Math.max(0, py - radius); y <= Math.min(h - 1, py + radius); y++) {
    for (let x = Math.max(0, px - radius); x <= Math.min(w - 1, px + radius); x++) {
      const dx = x - px, dy = y - py;
      if (dx * dx + dy * dy > r2) continue;
      if (lineClear(grid, w, px, py, x, y)) out[y * w + x] = 1;
    }
  }
}

function lineClear(grid: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, x = x0, y = y0;
  while (x !== x1 || y !== y1) {
    if ((x !== x0 || y !== y0) && grid[y * w + x] !== FLOOR) return false;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return true;
}
