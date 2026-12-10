/** Cell values in every generated grid (row-major, index = y * w + x). */
export const WALL = 0;
export const FLOOR = 1;

export interface GenStats {
  /** WFC only: restarts after a contradiction. */
  retries?: number;
  /** WFC only: gave up after the retry budget; the grid is the last partial attempt. */
  failed?: boolean;
}

export interface GenResult {
  grid: Uint8Array;
  w: number;
  h: number;
  stats: GenStats;
}

export type GeneratorId = 'bsp' | 'ca' | 'wfc';

export interface Generator {
  id: GeneratorId;
  name: string;
  generate(seed: number, w: number, h: number): GenResult;
}
