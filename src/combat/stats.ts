import { FLOORS } from '../game/content.ts';

/** Outcome summary of a batch of runs (floor where each run ended, and whether it won). */
export interface BatchStats {
  runs: number;
  /** Lower median: smallest floor f with P(floorReached <= f) >= 0.5. */
  medianFloor: number;
  meanFloor: number;
  winRate: number;
  /** Count of runs ending on floors 1..10 (wins excluded) plus wins at index 10. */
  histogram: number[];
}

export function batchStats(floors: ArrayLike<number>, wins: ArrayLike<number>): BatchStats {
  const n = floors.length;
  const histogram = new Array(FLOORS + 1).fill(0);
  let sum = 0, winCount = 0;
  for (let i = 0; i < n; i++) {
    sum += floors[i];
    if (wins[i]) { winCount++; histogram[FLOORS]++; } else histogram[floors[i] - 1]++;
  }
  const byFloor = new Array(FLOORS + 1).fill(0);
  for (let i = 0; i < n; i++) byFloor[floors[i]]++;
  let cum = 0, medianFloor = FLOORS;
  for (let f = 1; f <= FLOORS; f++) { cum += byFloor[f]; if (cum >= n / 2) { medianFloor = f; break; } }
  return { runs: n, medianFloor, meanFloor: sum / n, winRate: winCount / n, histogram };
}

export const seedRange = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + i);
