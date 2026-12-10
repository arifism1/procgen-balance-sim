import { describe, expect, it } from 'vitest';
import { batchStats, type BatchStats } from '../src/combat/stats.ts';
import { isFeasible, medianMargin, steps, tune, TARGET } from '../src/combat/tune.ts';
import { playRun } from '../src/game/bot.ts';
import type { Knobs } from '../src/game/engine.ts';

describe('batch stats', () => {
  it('lower median, histogram includes wins in the last bucket', () => {
    const s = batchStats([1, 2, 3, 10, 10], [0, 0, 0, 0, 1]);
    expect(s.medianFloor).toBe(3);
    expect(s.winRate).toBeCloseTo(0.2);
    expect(s.histogram).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1]);
  });
});

describe('tuner', () => {
  /** Synthetic model: difficulty = hp * dmg * fs; median falls and wins drop as difficulty rises. */
  const synthetic = (k: Knobs): BatchStats => {
    const d = k.hpMult * k.dmgMult * (0.5 + k.floorScale / 2);
    const medianFloor = Math.max(1, Math.min(10, Math.round(10 - 5 * (d - 0.5))));
    const winRate = Math.max(0, Math.min(1, 0.95 - 0.5 * d));
    return { runs: 100, medianFloor, meanFloor: medianFloor, winRate, histogram: [] };
  };
  const many = (f: (k: Knobs) => BatchStats) => (ks: Knobs[]) => ks.map(f);

  it('finds a config that meets the targets on a synthetic model', async () => {
    const r = await tune({ hpValues: steps(0.5, 2, 0.25), dmgValues: steps(0.5, 2, 0.25), floorScales: [0.5, 1], evaluate: many(synthetic) });
    expect(isFeasible(r.chosen)).toBe(true);
    expect(r.chosen.winRate).toBeGreaterThanOrEqual(TARGET.winLo);
  });

  it('adds the third knob only when two knobs cannot meet the targets', async () => {
    const coupled = (k: Knobs): BatchStats => {
      const s = synthetic(k);
      return { ...s, winRate: k.floorScale === 1 ? Math.min(s.winRate, 0.05) : s.winRate };
    };
    const r = await tune({ hpValues: steps(0.5, 2, 0.25), dmgValues: steps(0.5, 2, 0.25), floorScales: [0.5, 1], evaluate: many(coupled) });
    expect(r.thirdKnobNeeded).toBe(true);
    expect(r.chosen.knobs.floorScale).toBe(0.5);
    expect(isFeasible(r.chosen)).toBe(true);
  });

  it('runs on the real game rules on a tiny budget, deterministically', async () => {
    const evaluate = (ks: Knobs[]) => ks.map((k) => {
      const runs = Array.from({ length: 12 }, (_, i) => playRun(i, k));
      return batchStats(runs.map((r) => r.floorReached), runs.map((r) => (r.win ? 1 : 0)));
    });
    const opts = { hpValues: [1, 2.5], dmgValues: [1, 2.5], floorScales: [1], confirmTop: 1, evaluate };
    const a = await tune(opts);
    const b = await tune(opts);
    expect(a.chosen).toEqual(b.chosen);
    // Harder knobs end runs earlier on the same seeds.
    const easy = a.coarse.find((e) => e.knobs.hpMult === 1 && e.knobs.dmgMult === 1)!;
    const hard = a.coarse.find((e) => e.knobs.hpMult === 2.5 && e.knobs.dmgMult === 2.5)!;
    expect(hard.meanFloor).toBeLessThan(easy.meanFloor);
  }, 60_000);
});

describe('median margin', () => {
  it('is small when the CDF crosses 50 % at the edge of the target floor', () => {
    const fragile = { runs: 100, histogram: [10, 10, 10, 19, 1, 10, 10, 10, 10, 0, 10] };
    const solid = { runs: 100, histogram: [10, 10, 10, 10, 15, 10, 10, 5, 0, 0, 20] };
    expect(medianMargin(fragile)).toBeCloseTo(0);
    expect(medianMargin(solid)).toBeCloseTo(0.05);
  });
});
