/**
 * Combat balance benchmark.
 *   --stage tune     grid search on tuning seeds (search: 0-1,999 = 2,000 runs per config; confirm: 0-9,999)
 *   --stage heldout  10,000 runs on held-out seeds 100,000-109,999 for the naive knobs ("before") and the tuned ones ("after")
 *   (no --stage)     both, in order
 * Usage: node bench/combat.ts --out results/raw [--stage tune|heldout] [--quick]
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NAIVE_KNOBS, runBatch, seedRange, type Knobs } from '../src/combat/sim.ts';
import { steps, tune, TARGET, type TuneReport } from '../src/combat/tune.ts';
import { arg, flag, runMeta, writeJson } from './meta.ts';

const quick = flag('quick');
const out = arg('out', 'results/raw')!;
const stage = arg('stage', 'all');

const SEARCH = quick ? seedRange(0, 200) : seedRange(0, 2_000);
const CONFIRM = quick ? seedRange(0, 1_000) : seedRange(0, 10_000);
const HELDOUT = quick ? seedRange(100_000, 500) : seedRange(100_000, 10_000);
const HP = quick ? steps(0.5, 3, 0.5) : steps(0.5, 3, 0.25);
const DMG = quick ? steps(0.5, 3, 0.5) : steps(0.5, 3, 0.25);
const FLOOR_SCALES = quick ? [0.5, 1] : [0, 0.25, 0.5, 0.75, 1];

if (stage === 'all' || stage === 'tune') {
  const t0 = performance.now();
  let configs = 0;
  const report: TuneReport = tune({
    hpValues: HP, dmgValues: DMG, floorScales: FLOOR_SCALES, confirmTop: 5,
    evaluate: (k, st) => { configs++; return runBatch(st === 'search' ? SEARCH : CONFIRM, k).stats; },
  });
  const ms = performance.now() - t0;
  writeJson(out, 'tuning.json', {
    meta: runMeta({ quick, totalMs: ms, configsEvaluated: configs }),
    seeds: { search: `${SEARCH[0]}-${SEARCH.at(-1)}`, confirm: `${CONFIRM[0]}-${CONFIRM.at(-1)}` },
    grid: { hpValues: HP, dmgValues: DMG, floorScales: FLOOR_SCALES },
    ...report,
  });
  const c = report.chosen;
  console.log(`tune: ${configs} configs in ${(ms / 1000).toFixed(1)} s; third knob needed: ${report.thirdKnobNeeded}; chosen ${JSON.stringify(c.knobs)} median ${c.medianFloor} win ${(c.winRate * 100).toFixed(1)}%`);
}

if (stage === 'all' || stage === 'heldout') {
  const tuning = JSON.parse(readFileSync(path.join(out, 'tuning.json'), 'utf8')) as TuneReport;
  const t0 = performance.now();
  const run = (knobs: Knobs) => {
    const r = runBatch(HELDOUT, knobs);
    return { knobs, ...r.stats, floors: Array.from(r.floors), wins: Array.from(r.wins) };
  };
  const before = run(NAIVE_KNOBS);
  const after = run(tuning.chosen.knobs);
  const ms = performance.now() - t0;
  writeJson(out, 'combat-heldout.json', {
    meta: runMeta({ quick, totalMs: ms }),
    seeds: `${HELDOUT[0]}-${HELDOUT.at(-1)}`,
    target: TARGET,
    before, after,
  });
  console.log(`heldout: before median ${before.medianFloor} win ${(before.winRate * 100).toFixed(1)}%; after median ${after.medianFloor} win ${(after.winRate * 100).toFixed(1)}% (${(ms / 1000).toFixed(1)} s)`);
}
