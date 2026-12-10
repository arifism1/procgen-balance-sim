import { bsp } from './bsp.ts';
import { cellular } from './cellular.ts';
import { wfc } from './wfc.ts';
import type { Generator, GeneratorId } from './types.ts';

export const GENERATORS: Record<GeneratorId, Generator> = { bsp, ca: cellular, wfc };
export const MAP_W = 64;
export const MAP_H = 48;
export * from './types.ts';
