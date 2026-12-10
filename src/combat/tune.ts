import type { BatchStats } from './stats.ts';
import type { Knobs } from '../game/engine.ts';

/**
 * Grid-search tuner for the combat knobs.
 * Target: median floor reached = 5 AND win rate in [15 %, 25 %], aiming at 20 %.
 * Stages:
 *   1. coarse grid over hpMult x dmgMult with floorScale = 1 (2 knobs), then a local refinement
 *      (quarter- and half-step offsets) around its best cell;
 *   2. only if no 2-knob config is feasible: the same grid for every other floorScale value
 *      (the 3rd knob), again followed by a local refinement around the new best cell;
 *   3. confirm the top candidates on the larger confirmation seed set and keep the best.
 * Every stage uses common random numbers (the same run seeds for every config), so
 * differences between configs come from the knobs, not from luck of the draw.
 */
export interface Target { median: number; winLo: number; winHi: number; win: number }
export const TARGET: Target = { median: 5, winLo: 0.15, winHi: 0.25, win: 0.2 };

export interface Evaluated {
  knobs: Knobs;
  medianFloor: number;
  meanFloor: number;
  winRate: number;
  runs: number;
  /** Distance of P(run ends by the target floor) from the 50 % line (see medianMargin). */
  medianMargin: number;
  feasible: boolean;
  loss: number;
}

/** Evaluates several configs at once (so a worker pool can run them in parallel). */
export type Evaluate = (knobs: Knobs[], stage: 'search' | 'confirm') => BatchStats[] | Promise<BatchStats[]>;

export const isFeasible = (s: Pick<BatchStats, 'medianFloor' | 'winRate'>, t: Target = TARGET) =>
  s.medianFloor === t.median && s.winRate >= t.winLo && s.winRate <= t.winHi;

/**
 * How far the median sits from flipping: min(P(end <= target) - 0.5, 0.5 - P(end <= target - 1)).
 * A config whose CDF crosses 50 % right at the edge of floor 5 can report median 5 on the tuning
 * seeds and 4 or 6 on fresh seeds, so the loss penalises margins under MIN_MARGIN.
 */
export const MIN_MARGIN = 0.02;
export function medianMargin(s: Pick<BatchStats, 'histogram' | 'runs'>, t: Target = TARGET): number {
  if (!s.histogram?.length) return 1; // synthetic models without a distribution
  const cdf = (f: number) => s.histogram.slice(0, f).reduce((a, b) => a + b, 0) / s.runs;
  return Math.min(cdf(t.median) - 0.5, 0.5 - cdf(t.median - 1));
}

/** Median miss dominates (1 per floor); then distance to the win target; then a small penalty for a fragile median. */
export const lossOf = (s: Pick<BatchStats, 'medianFloor' | 'winRate' | 'histogram' | 'runs'>, t: Target = TARGET) =>
  Math.abs(s.medianFloor - t.median) + 4 * Math.abs(s.winRate - t.win) + 5 * Math.max(0, MIN_MARGIN - medianMargin(s, t));

/** Distance from the naive knobs, used only to break ties (prefer the smallest change). */
const changeSize = (k: Knobs) => Math.abs(k.hpMult - 1) + Math.abs(k.dmgMult - 1) + Math.abs(k.floorScale - 1);

export async function evaluateAll(grid: Knobs[], evaluate: Evaluate, stage: 'search' | 'confirm', t: Target = TARGET): Promise<Evaluated[]> {
  const stats = await evaluate(grid, stage);
  return grid.map((knobs, i) => {
    const s = stats[i];
    return {
      knobs, medianFloor: s.medianFloor, meanFloor: s.meanFloor, winRate: s.winRate, runs: s.runs,
      medianMargin: +medianMargin(s, t).toFixed(4), feasible: isFeasible(s, t), loss: +lossOf(s, t).toFixed(5),
    };
  });
}

export const byLoss = (a: Evaluated, b: Evaluated) => a.loss - b.loss || changeSize(a.knobs) - changeSize(b.knobs);

export interface TuneOptions {
  hpValues: number[];
  dmgValues: number[];
  /** Extra floorScale values tried only if the 2-knob grid has no feasible cell. */
  floorScales: number[];
  evaluate: Evaluate;
  /** How many of the best search-stage configs are re-run on the confirmation seeds. */
  confirmTop?: number;
  target?: Target;
}

export interface TuneReport {
  target: Target;
  /** Feasible configs found with floorScale fixed at 1 (coarse + refine). */
  twoKnobFeasible: number;
  thirdKnobNeeded: boolean;
  /** Coarse grid results, every floorScale slice that was evaluated. */
  coarse: Evaluated[];
  refine: Evaluated[];
  confirm: Evaluated[];
  chosen: Evaluated;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export async function tune(o: TuneOptions): Promise<TuneReport> {
  const t = o.target ?? TARGET;
  const grid = (fs: number) => o.hpValues.flatMap((hpMult) => o.dmgValues.map((dmgMult) => ({ hpMult, dmgMult, floorScale: fs })));

  const hpStep = o.hpValues.length > 1 ? o.hpValues[1] - o.hpValues[0] : 0.1;
  const dmgStep = o.dmgValues.length > 1 ? o.dmgValues[1] - o.dmgValues[0] : 0.1;
  const refineAround = (best: Evaluated): Promise<Evaluated[]> => {
    const offsets = [-0.5, -0.25, 0, 0.25, 0.5];
    const local: Knobs[] = [];
    for (const a of offsets) for (const b of offsets) {
      if (a === 0 && b === 0) continue;
      const hpMult = round3(best.knobs.hpMult + a * hpStep), dmgMult = round3(best.knobs.dmgMult + b * dmgStep);
      if (hpMult > 0 && dmgMult > 0) local.push({ hpMult, dmgMult, floorScale: best.knobs.floorScale });
    }
    return evaluateAll(local, o.evaluate, 'search', t);
  };

  // Two knobs first: the coarse grid plus a local refinement around its best cell.
  const coarse = await evaluateAll(grid(1), o.evaluate, 'search', t);
  const refine = await refineAround([...coarse].sort(byLoss)[0]);
  const twoKnobFeasible = [...coarse, ...refine].filter((e) => e.feasible).length;
  const thirdKnobNeeded = twoKnobFeasible === 0;
  if (thirdKnobNeeded) {
    // Third knob: the same grid for every other floor-growth scale, then refine around the new best.
    const extra = o.floorScales.filter((fs) => fs !== 1).flatMap((fs) => grid(fs));
    coarse.push(...(await evaluateAll(extra, o.evaluate, 'search', t)));
    refine.push(...(await refineAround([...coarse].sort(byLoss)[0])));
  }

  const top = [...coarse, ...refine].sort(byLoss).slice(0, o.confirmTop ?? 5);
  const confirm = (await evaluateAll(top.map((e) => e.knobs), o.evaluate, 'confirm', t)).sort(byLoss);
  return { target: t, twoKnobFeasible, thirdKnobNeeded, coarse, refine, confirm, chosen: confirm[0] };
}

/** Evenly spaced values lo..hi inclusive. */
export const steps = (lo: number, hi: number, step: number): number[] => {
  const out: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) out.push(round3(v));
  return out;
};
