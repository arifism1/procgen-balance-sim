/**
 * Recursive shadowcasting field of view (8 octants), after Björn Bergström's algorithm.
 * Engine-free: callers pass an opacity test and receive every lit cell through `mark`.
 */
const MULT = [
  [1, 0, 0, -1, -1, 0, 0, 1],
  [0, 1, -1, 0, 0, -1, 1, 0],
  [0, 1, 1, 0, 0, -1, -1, 0],
  [1, 0, 0, 1, -1, 0, 0, -1],
];

export function shadowcast(
  w: number, h: number, ox: number, oy: number, radius: number,
  opaque: (x: number, y: number) => boolean, mark: (x: number, y: number) => void,
): void {
  mark(ox, oy);
  const r2 = radius * radius;
  const cast = (row: number, start: number, end: number, xx: number, xy: number, yx: number, yy: number) => {
    if (start < end) return;
    let newStart = 0;
    for (let j = row; j <= radius; j++) {
      let dx = -j - 1;
      const dy = -j;
      let blocked = false;
      while (dx <= 0) {
        dx++;
        const X = ox + dx * xx + dy * xy, Y = oy + dx * yx + dy * yy;
        const lSlope = (dx - 0.5) / (dy + 0.5), rSlope = (dx + 0.5) / (dy - 0.5);
        if (start < rSlope) continue;
        if (end > lSlope) break;
        const inside = X >= 0 && Y >= 0 && X < w && Y < h;
        if (inside && dx * dx + dy * dy <= r2) mark(X, Y);
        const op = !inside || opaque(X, Y);
        if (blocked) {
          if (op) { newStart = rSlope; continue; }
          blocked = false;
          start = newStart;
        } else if (op && j < radius) {
          blocked = true;
          cast(j + 1, start, lSlope, xx, xy, yx, yy);
          newStart = rSlope;
        }
      }
      if (blocked) break;
    }
  };
  for (let o = 0; o < 8; o++) cast(1, 1, 0, MULT[0][o], MULT[1][o], MULT[2][o], MULT[3][o]);
}

/** Bresenham line of sight between two cells (endpoints excluded from the opacity test). */
export function lineOfSight(x0: number, y0: number, x1: number, y1: number, opaque: (x: number, y: number) => boolean): boolean {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, x = x0, y = y0;
  while (x !== x1 || y !== y1) {
    if ((x !== x0 || y !== y0) && opaque(x, y)) return false;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return true;
}
