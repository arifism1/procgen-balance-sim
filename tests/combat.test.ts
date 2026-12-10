import { describe, expect, it } from 'vitest';
import { batchStats, NAIVE_KNOBS, runBatch, seedRange, simulateRun, type BatchStats, type Knobs } from '../src/combat/sim.ts';
import { isFeasible, steps, tune, TARGET } from '../src/combat/tune.ts';

describe('combat sim', () => {
  it('is deterministic per seed', () => {
    for (const seed of [0, 1, 100_000, 123_456]) {
      expect(simulateRun(seed, NAIVE_KNOBS)).toEqual(simulateRun(seed, NAIVE_KNOBS));
    }
    const a = runBatch(seedRange(0, 300), NAIVE_KNOBS), b = runBatch(seedRange(0, 300), NAIVE_KNOBS);
    expect(Array.from(a.floors)).toEqual(Array.from(b.floors));
  });

  it('harder knobs never make the batch easier on the same seeds', () => {
    const seeds = seedRange(0, 500);
    const easy = runBatch(seeds, { hpMult: 0.75, dmgMult: 0.75, floorScale: 1 }).stats;
    const hard = runBatch(seeds, { hpMult: 2, dmgMult: 2, floorScale: 1 }).stats;
    expect(hard.meanFloor).toBeLessThan(easy.meanFloor);
    expect(hard.winRate).toBeLessThanOrEqual(easy.winRate);
  });

  it('batch stats: lower median, histogram includes wins in the last bucket', () => {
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

  it('finds a config that meets the targets on a synthetic model', () => {
    const r = tune({ hpValues: steps(0.5, 2, 0.25), dmgValues: steps(0.5, 2, 0.25), floorScales: [0.5, 1], evaluate: synthetic });
    expect(isFeasible(r.chosen)).toBe(true);
    expect(r.chosen.winRate).toBeGreaterThanOrEqual(TARGET.winLo);
  });

  it('adds the third knob only when two knobs cannot meet the targets', () => {
    // Coupled model: with floorScale 1 the median-5 configs never win enough.
    const coupled = (k: Knobs): BatchStats => {
      const s = synthetic(k);
      return { ...s, winRate: k.floorScale === 1 ? Math.min(s.winRate, 0.05) : s.winRate };
    };
    const r = tune({ hpValues: steps(0.5, 2, 0.25), dmgValues: steps(0.5, 2, 0.25), floorScales: [0.5, 1], evaluate: coupled });
    expect(r.thirdKnobNeeded).toBe(true);
    expect(r.chosen.knobs.floorScale).toBe(0.5);
    expect(isFeasible(r.chosen)).toBe(true);
  });

  it('meets the targets with the real sim on a tiny budget', () => {
    const r = tune({
      hpValues: steps(1, 3, 0.5), dmgValues: steps(0.5, 1.5, 0.25), floorScales: [0.75, 1], confirmTop: 3,
      evaluate: (k, stage) => runBatch(seedRange(0, stage === 'search' ? 300 : 600), k).stats,
    });
    expect(r.chosen.medianFloor).toBe(5);
    expect(r.chosen.winRate).toBeGreaterThan(0.1);
    expect(r.chosen.winRate).toBeLessThan(0.3);
  });
});

describe('median margin', () => {
  it('is small when the CDF crosses 50 % at the edge of the target floor', async () => {
    const { medianMargin } = await import('../src/combat/tune.ts');
    // 100 runs: 49 end by floor 4, 1 on floor 5 -> CDF(5) = 0.50 exactly: median 5 but fragile.
    const fragile = { runs: 100, histogram: [10, 10, 10, 19, 1, 10, 10, 10, 10, 0, 10] };
    const solid = { runs: 100, histogram: [10, 10, 10, 10, 15, 10, 10, 5, 0, 0, 20] };
    expect(medianMargin(fragile)).toBeCloseTo(0);
    expect(medianMargin(solid)).toBeCloseTo(0.05);
  });
});
