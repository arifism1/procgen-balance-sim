/**
 * Combat balance benchmark on the REAL game rules: every run is a full game of Depths played by
 * the scripted bot (src/game/bot.ts), so results are claims about the game for that bot policy.
 *   --stage tune     staged grid search on tuning seeds (search: 0-999; confirm: 0-9,999)
 *   --stage heldout  10,000 runs on held-out seeds 100,000-109,999 for the naive and the tuned knobs
 *   (no --stage)     both, in order
 * Usage: node bench/combat.ts --out results/raw [--stage tune|heldout] [--quick] [--workers N]
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { batchStats } from '../src/combat/stats.ts';
import { steps, tune, TARGET, type TuneReport } from '../src/combat/tune.ts';
import { DEFAULT_KNOBS, type Knobs } from '../src/game/engine.ts';
import { arg, flag, runMeta, writeJson } from './meta.ts';
import { RunPool } from './pool.ts';

const quick = flag('quick');
const out = arg('out', 'results/raw')!;
const stage = arg('stage', 'all');
const workers = arg('workers') ? Number(arg('workers')) : undefined;

const SEARCH = quick ? 120 : 1_000;
const CONFIRM = quick ? 300 : 10_000;
const HELDOUT_FROM = 100_000;
const HELDOUT = quick ? 400 : 10_000;
const HP = quick ? steps(1, 2.5, 0.75) : steps(0.8, 2.6, 0.3);
const DMG = quick ? steps(1, 2.5, 0.75) : steps(0.8, 2.6, 0.3);
const FLOOR_SCALES = quick ? [0.6, 1] : [0.5, 0.75, 1, 1.25];
/** The naive "before": every multiplier at 1. */
const NAIVE: Knobs = { hpMult: 1, dmgMult: 1, floorScale: 1 };

const BOT_POLICY = 'src/game/bot.ts botIntent: potion <40% HP near enemies (or <25%), fight adjacent, chase visible enemies within 6, take visible loot and chests, explore until 70% of the floor is seen, then stairs; boons: Flask below half HP, else might > vigor > leech > guard > keen > second wind > thorns > flask; never dodges telegraphed shots';

const pool = new RunPool(workers);
const t0 = performance.now();

if (stage === 'all' || stage === 'tune') {
  let configs = 0;
  const report: TuneReport = await tune({
    hpValues: HP, dmgValues: DMG, floorScales: FLOOR_SCALES, confirmTop: 5,
    evaluate: async (ks, st) => {
      configs += ks.length;
      const n = st === 'search' ? SEARCH : CONFIRM;
      const res = await Promise.all(ks.map((k) => pool.runs(k, 0, n)));
      return res.map((r) => batchStats(r.floors, r.wins));
    },
  });
  const ms = performance.now() - t0;
  writeJson(out, 'tuning.json', {
    meta: runMeta({ quick, totalMs: ms, configsEvaluated: configs, workers: pool.size, workerMs: pool.busyMs, engine: 'real game rules + bot', botPolicy: BOT_POLICY }),
    seeds: { search: `0-${SEARCH - 1}`, confirm: `0-${CONFIRM - 1}` },
    grid: { hpValues: HP, dmgValues: DMG, floorScales: FLOOR_SCALES },
    ...report,
  });
  const c = report.chosen;
  console.log(`tune: ${configs} configs in ${(ms / 1000).toFixed(1)} s (${pool.size} workers); third knob needed: ${report.thirdKnobNeeded}; chosen ${JSON.stringify(c.knobs)} median ${c.medianFloor} win ${(c.winRate * 100).toFixed(1)}%`);
}

if (stage === 'all' || stage === 'heldout') {
  const tuning = JSON.parse(readFileSync(path.join(out, 'tuning.json'), 'utf8')) as TuneReport;
  const t1 = performance.now();
  const run = async (knobs: Knobs) => {
    const r = await pool.runs(knobs, HELDOUT_FROM, HELDOUT);
    const turns = Array.from(r.turns);
    return { knobs, ...batchStats(r.floors, r.wins), floors: Array.from(r.floors), wins: Array.from(r.wins), meanTurns: turns.reduce((a, b) => a + b, 0) / turns.length, cpuMsPerRun: r.ms / HELDOUT };
  };
  const before = await run(NAIVE);
  const after = await run(tuning.chosen.knobs);
  const ms = performance.now() - t1;
  writeJson(out, 'combat-heldout.json', {
    meta: runMeta({ quick, totalMs: ms, workers: pool.size, engine: 'real game rules + bot', botPolicy: BOT_POLICY, shippedKnobs: DEFAULT_KNOBS }),
    seeds: `${HELDOUT_FROM}-${HELDOUT_FROM + HELDOUT - 1}`,
    target: TARGET,
    before, after,
  });
  console.log(`heldout: before median ${before.medianFloor} win ${(before.winRate * 100).toFixed(1)}%; after median ${after.medianFloor} win ${(after.winRate * 100).toFixed(1)}%; bot ${after.cpuMsPerRun.toFixed(2)} ms/run per core (${(ms / 1000).toFixed(1)} s)`);
}
await pool.close();
