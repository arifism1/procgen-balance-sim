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

// Module-level state for castGrid (no closures, no allocation per call).
let G: Uint8Array, GW = 0, GH = 0, OX = 0, OY = 0, RAD = 0, R2 = 0;
let VIS: Uint8Array, LIT: Int32Array, EXP: Uint8Array, COUNT = 0, NEWF = 0;

function markCell(i: number) {
  if (VIS[i]) return;
  VIS[i] = 1;
  LIT[COUNT++] = i;
  if (!EXP[i]) { EXP[i] = 1; if (G[i] === 1) NEWF++; }
}

function castOctant(row: number, start: number, end: number, xx: number, xy: number, yx: number, yy: number) {
  if (start < end) return;
  let newStart = 0;
  for (let j = row; j <= RAD; j++) {
    const dy = -j;
    let blocked = false;
    for (let dx = -j; dx <= 0; dx++) {
      const rSlope = (dx + 0.5) / (dy - 0.5);
      if (start < rSlope) continue;
      const lSlope = (dx - 0.5) / (dy + 0.5);
      if (end > lSlope) break;
      const X = OX + dx * xx + dy * xy, Y = OY + dx * yx + dy * yy;
      const inside = X >= 0 && Y >= 0 && X < GW && Y < GH;
      const idx = Y * GW + X;
      if (inside && dx * dx + dy * dy <= R2) markCell(idx);
      const op = !inside || G[idx] !== 1;
      if (blocked) {
        if (op) { newStart = rSlope; continue; }
        blocked = false;
        start = newStart;
      } else if (op && j < RAD) {
        blocked = true;
        castOctant(j + 1, start, lSlope, xx, xy, yx, yy);
        newStart = rSlope;
      }
    }
    if (blocked) break;
  }
}

/**
 * Allocation-free shadowcasting over a byte grid (1 = transparent floor), used by the engine every turn.
 * Clears the previous lit cells, writes 1 into `visible` for lit cells and lists them in `lit`.
 * Cells not yet in `explored` are marked; `newFloor` counts newly seen floor cells.
 */
export function castGrid(
  grid: Uint8Array, w: number, h: number, ox: number, oy: number, radius: number,
  visible: Uint8Array, lit: Int32Array, litCount: number, explored: Uint8Array,
): { count: number; newFloor: number } {
  for (let i = 0; i < litCount; i++) visible[lit[i]] = 0;
  G = grid; GW = w; GH = h; OX = ox; OY = oy; RAD = radius; R2 = radius * radius;
  VIS = visible; LIT = lit; EXP = explored; COUNT = 0; NEWF = 0;
  markCell(oy * w + ox);
  for (let o = 0; o < 8; o++) castOctant(1, 1, 0, MULT[0][o], MULT[1][o], MULT[2][o], MULT[3][o]);
  return { count: COUNT, newFloor: NEWF };
}
