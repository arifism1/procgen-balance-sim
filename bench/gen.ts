/**
 * Generator benchmark: every generator x every seed on a 64x48 map.
 * Usage: node bench/gen.ts --seeds 1-1000 --gens bsp,ca,wfc --out results/raw [--quick]
 * Writes one file per generator (results/raw/gen-<id>.json) so the queue can run them as separate chunks.
 */
import { GENERATORS, MAP_H, MAP_W, type GeneratorId } from '../src/gen/index.ts';
import { analyzeMap } from '../src/analysis/metrics.ts';
import { arg, flag, parseRange, runMeta, writeJson } from './meta.ts';

const quick = flag('quick');
const seeds = parseRange(arg('seeds', quick ? '1-20' : '1-1000')!);
const gens = arg('gens', 'bsp,ca,wfc')!.split(',') as GeneratorId[];
const out = arg('out', 'results/raw')!;
const WARMUP = 30;

for (const id of gens) {
  const gen = GENERATORS[id];
  if (!gen) throw new Error(`unknown generator ${id}`);
  // Warm the JIT on seeds outside the measured range so the first measured seeds are not penalised.
  for (let i = 0; i < WARMUP; i++) gen.generate(1_000_000 + i, MAP_W, MAP_H);
  const rows = [];
  const t0 = performance.now();
  for (const seed of seeds) {
    const s = performance.now();
    const res = gen.generate(seed, MAP_W, MAP_H);
    const ms = performance.now() - s;
    const m = analyzeMap(res.grid, res.w, res.h);
    rows.push({
      seed, ms: +ms.toFixed(4),
      connectivity: +m.connectivity.toFixed(5), components: m.components,
      naiveReachable: m.naiveReachable ? 1 : 0, deadEnds: m.deadEnds, pathLength: m.pathLength,
      floorShare: +m.floorShare.toFixed(5), retries: res.stats.retries ?? 0, failed: res.stats.failed ? 1 : 0,
    });
  }
  const total = performance.now() - t0;
  writeJson(out, `gen-${id}.json`, {
    meta: runMeta({ quick, generator: id, name: gen.name, w: MAP_W, h: MAP_H, seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, totalMs: total }),
    rows,
  });
  console.log(`${id}: ${seeds.length} seeds in ${(total / 1000).toFixed(1)} s`);
}
