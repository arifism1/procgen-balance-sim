/** FNV-1a over a byte grid: a compact fingerprint for determinism checks. */
export function hashGrid(grid: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < grid.length; i++) { h ^= grid[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
