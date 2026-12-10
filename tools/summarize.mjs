// Turns results/raw/*.json into results/summary.json, results/tables.md and results/*.svg.
// Every number in the outputs is computed here from the raw files; nothing is typed by hand.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { bootstrapCI, fmtCI, mdTable, quantile } from './stats.mjs';
import { barChart, groupedBars, heatmap, PALETTE } from './svgchart.mjs';

// Usage: node tools/summarize.mjs [rawDir] [outDir]   (defaults: results/raw results)
const RAW = process.argv[2] ?? 'results/raw';
const OUT = process.argv[3] ?? 'results';
const read = (f) => JSON.parse(readFileSync(`${RAW}/${f}`, 'utf8'));
const svg = (file, content) => { writeFileSync(`${OUT}/${file}`, content); charts.push(file); };
const charts = [];
const chartTitles = {};

const GEN_NAMES = { bsp: 'BSP rooms', ca: 'Cellular automata (raw)', wfc: 'WFC tiled' };
const GEN_COLORS = { bsp: PALETTE[0], ca: PALETTE[1], wfc: PALETTE[2] };
const pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;
const fmtPctCI = (s, d = 1) => (s.n < 2 ? pct(s.mean, d) : `${pct(s.mean, d)} [${pct(s.lo, d)}, ${pct(s.hi, d)}]`);
const quickRuns = [];
/** "100000-109999" -> "100,000–109,999" */
const fmtRange = (r) => String(r).split('-').map((v) => Number(v).toLocaleString('en-US')).join('–');

// ---------- generators ----------
const gens = ['bsp', 'ca', 'wfc'].filter((id) => existsSync(`${RAW}/gen-${id}.json`)).map((id) => {
  const raw = read(`gen-${id}.json`);
  if (raw.meta.quick) quickRuns.push(`gen-${id}`);
  const col = (k) => raw.rows.map((r) => r[k]);
  const ms = col('ms');
  return {
    id, name: GEN_NAMES[id], meta: raw.meta, n: raw.rows.length,
    connectivity: bootstrapCI(col('connectivity')),
    reachable: bootstrapCI(col('naiveReachable')),
    fullyConnected: bootstrapCI(raw.rows.map((r) => (r.components === 1 ? 1 : 0))),
    deadEnds: bootstrapCI(col('deadEnds')),
    pathLength: bootstrapCI(col('pathLength')),
    floorShare: bootstrapCI(col('floorShare')),
    ms: bootstrapCI(ms), msMedian: quantile(ms, 0.5), msP95: quantile(ms, 0.95),
    retries: bootstrapCI(col('retries')), retriesMax: Math.max(...col('retries')),
    failed: col('failed').reduce((a, b) => a + b, 0),
  };
});

const tables = [];
const decisions = [];
const headline = [];
const md = [];

if (gens.length) {
  const g0 = gens[0];
  const seedText = fmtRange(g0.meta.seeds);
  const columns = ['Generator', 'Largest-component share', 'Fully connected maps', 'Corner start→exit reachable', 'Dead-end cells / map', 'Start→exit path (cells)', 'Floor share', 'Gen ms median', 'Gen ms p95', 'WFC retries / map', 'Failed maps'];
  const rows = gens.map((g) => [
    g.name, fmtPctCI(g.connectivity), fmtPctCI(g.fullyConnected), fmtPctCI(g.reachable), fmtCI(g.deadEnds, 1), fmtCI(g.pathLength, 1),
    pct(g.floorShare.mean), g.msMedian.toFixed(3), g.msP95.toFixed(3), g.id === 'wfc' ? fmtCI(g.retries, 3) : '–', g.failed,
  ]);
  const title = `Generators on a ${g0.meta.w}×${g0.meta.h} map, seeds ${seedText} (mean [95% bootstrap CI])`;
  tables.push({ title, columns, rows });
  md.push(`### ${title}\n\n${mdTable(rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))), columns)}`);

  const bars = (key, scale = 1) => gens.map((g) => ({ label: g.name, mean: g[key].mean * scale, lo: g[key].lo * scale, hi: g[key].hi * scale, color: GEN_COLORS[g.id] }));
  const sub = `${g0.n} seeds per generator (${seedText}), ${g0.meta.w}×${g0.meta.h}; whiskers = 95% bootstrap CI`;
  const add = (file, title, content) => { chartTitles[file] = title; svg(file, content); };
  add('gen-reachable.svg', 'Exit reachable from start (naive corner placement)', barChart({ title: 'Exit reachable from start (naive corner placement)', subtitle: sub, unit: '%', bars: bars('reachable', 100), digits: 1 }));
  add('gen-connectivity.svg', 'Share of floor in the largest connected region', barChart({ title: 'Share of floor in the largest connected region', subtitle: sub, unit: '%', bars: bars('connectivity', 100), digits: 1 }));
  add('gen-deadends.svg', 'Dead-end cells per map', barChart({ title: 'Dead-end cells per map', subtitle: sub, unit: 'cells', bars: bars('deadEnds'), digits: 1 }));
  add('gen-pathlength.svg', 'Start→exit path length (double-BFS farthest pair)', barChart({ title: 'Start→exit path length (double-BFS farthest pair)', subtitle: sub, unit: 'steps', bars: bars('pathLength'), digits: 1 }));
  add('gen-time.svg', 'Generation time per map (mean)', barChart({
    title: 'Generation time per map (mean)', subtitle: `${sub}; ${g0.meta.cpu}, Node ${g0.meta.node}`, unit: 'ms', bars: bars('ms'), digits: 3,
  }));

  const byReach = [...gens].sort((a, b) => b.reachable.mean - a.reachable.mean || a.msMedian - b.msMedian);
  const best = byReach[0];
  headline.push({
    label: 'Exit reachable from start (naive corner placement)',
    value: gens.map((g) => `${g.id.toUpperCase()} ${pct(g.reachable.mean, 0)}`).join(' · '),
    detail: `${g0.n} seeds per generator; ${gens.map((g) => `${g.name} ${fmtPctCI(g.reachable)}`).join('; ')}`,
  });
  headline.push({
    label: 'Generation time, median per 64×48 map',
    value: gens.map((g) => `${g.id.toUpperCase()} ${g.msMedian.toFixed(2)} ms`).join(' · '),
    detail: `p95: ${gens.map((g) => `${g.id.toUpperCase()} ${g.msP95.toFixed(2)} ms`).join(', ')}; ${g0.meta.cpu}`,
  });
  decisions.push({
    title: 'Default generator for the demo',
    choice: `${best.name}`,
    evidence: `Highest share of maps where the exit is reachable from the start: ${fmtPctCI(best.reachable)} over ${best.n} seeds, versus ${byReach.slice(1).map((g) => `${g.name} ${fmtPctCI(g.reachable)}`).join(' and ')}. Median generation time ${best.msMedian.toFixed(2)} ms (p95 ${best.msP95.toFixed(2)} ms).`,
  });
  const ca = gens.find((g) => g.id === 'ca');
  if (ca) decisions.push({
    title: 'Ship raw cellular automata without a connectivity pass?',
    choice: ca.fullyConnected.mean < 0.99 ? 'No: CA needs a flood-fill/repair pass before it can ship' : 'Yes: raw CA stayed connected on these seeds',
    evidence: `Only ${fmtPctCI(ca.fullyConnected)} of raw CA maps are a single region; the largest region holds ${fmtPctCI(ca.connectivity)} of the floor, and the exit is reachable on ${fmtPctCI(ca.reachable)} of maps.`,
  });
  const wfcG = gens.find((g) => g.id === 'wfc');
  if (wfcG) decisions.push({
    title: 'WFC contradictions: restart instead of backtracking',
    choice: wfcG.failed === 0 && wfcG.retries.mean < 1 ? 'Restart is enough for this tileset' : 'Restarts are costly here; backtracking would pay off',
    evidence: `${fmtCI(wfcG.retries, 3)} restarts per map (max ${wfcG.retriesMax}), ${wfcG.failed} of ${wfcG.n} maps hit the retry limit; median ${wfcG.msMedian.toFixed(2)} ms, p95 ${wfcG.msP95.toFixed(2)} ms. With naive corner placement the exit is still unreachable on ${pct(1 - wfcG.reachable.mean)} of WFC maps: socket rules are local and say nothing about global connectivity.`,
  });
}

// ---------- combat tuning ----------
const knobText = (k) => `hp×${k.hpMult} dmg×${k.dmgMult} floor-growth×${k.floorScale}`;
let tuning = null;
if (existsSync(`${RAW}/tuning.json`)) {
  tuning = read('tuning.json');
  if (tuning.meta.quick) quickRuns.push('tuning');
  const { hpValues, dmgValues } = tuning.grid;
  const slice = (fs) => {
    const cells = tuning.coarse.filter((e) => e.knobs.floorScale === fs);
    const at = (h, d) => cells.find((e) => e.knobs.hpMult === h && e.knobs.dmgMult === d);
    return {
      values: hpValues.map((h) => dmgValues.map((d) => at(h, d)?.winRate * 100)),
      labels: hpValues.map((h) => dmgValues.map((d) => { const e = at(h, d); return e ? `${e.medianFloor}·${Math.round(e.winRate * 100)}` : ''; })),
    };
  };
  const nearest = (vals, v) => vals.reduce((bi, x, i) => (Math.abs(x - v) < Math.abs(vals[bi] - v) ? i : bi), 0);
  const ch = tuning.chosen;
  const sub = (fs) => `cell = median floor · win %; ${tuning.coarse[0].runs} runs per cell (seeds ${fmtRange(tuning.seeds.search)}); target 5 · 15–25`;
  const fsList = [...new Set(tuning.coarse.map((e) => e.knobs.floorScale))];
  if (fsList.includes(1)) {
    const s = slice(1);
    chartTitles['tuning-two-knobs.svg'] = 'Two-knob grid (floor growth fixed at 1)';
    svg('tuning-two-knobs.svg', heatmap({
      title: 'Two-knob grid (floor growth fixed at 1)', subtitle: sub(1), xLabel: 'dmgMult', yLabel: 'hpMult',
      xs: dmgValues, ys: hpValues, values: s.values, labels: s.labels, min: 0, max: 100, width: 700,
      highlight: ch.knobs.floorScale === 1 ? { xi: nearest(dmgValues, ch.knobs.dmgMult), yi: nearest(hpValues, ch.knobs.hpMult) } : undefined,
    }));
  }
  if (ch.knobs.floorScale !== 1 && fsList.includes(ch.knobs.floorScale)) {
    const s = slice(ch.knobs.floorScale);
    const f = 'tuning-chosen-slice.svg';
    chartTitles[f] = `Grid at the chosen floor growth (× ${ch.knobs.floorScale})`;
    svg(f, heatmap({
      title: chartTitles[f], subtitle: `${sub(ch.knobs.floorScale)}; outline = grid cell nearest the chosen ${knobText(ch.knobs)}`, xLabel: 'dmgMult', yLabel: 'hpMult',
      xs: dmgValues, ys: hpValues, values: s.values, labels: s.labels, min: 0, max: 100, width: 700,
      highlight: { xi: nearest(dmgValues, ch.knobs.dmgMult), yi: nearest(hpValues, ch.knobs.hpMult) },
    }));
  }
  const all = [...tuning.coarse, ...tuning.refine];
  decisions.push({
    title: 'Two knobs or three?',
    choice: tuning.thirdKnobNeeded ? 'Three: added a floor-growth scale knob' : 'Two knobs (hpMult, dmgMult) were enough',
    evidence: tuning.thirdKnobNeeded
      ? `0 of ${all.filter((e) => e.knobs.floorScale === 1).length} two-knob configs (coarse grid + refinement, ${tuning.coarse[0].runs} runs each) met median floor = 5 with a 15–25% win rate: with floor growth fixed, every config with median 5 had a win rate of at most ${pct(Math.max(0, ...all.filter((e) => e.knobs.floorScale === 1 && e.medianFloor === 5).map((e) => e.winRate)))}. Varying floor growth gave ${all.filter((e) => e.feasible).length} feasible configs.`
      : `${tuning.twoKnobFeasible} of ${all.filter((e) => e.knobs.floorScale === 1).length} two-knob configs (coarse grid + refinement, ${tuning.coarse[0].runs} runs each) met median floor = 5 with a 15–25% win rate, so floor growth stays at its designed value.`,
  });
}

// ---------- combat held-out ----------
if (existsSync(`${RAW}/combat-heldout.json`)) {
  const h = read('combat-heldout.json');
  h.seeds = fmtRange(h.seeds);
  if (h.meta.quick) quickRuns.push('combat-heldout');
  const lowerMedian = (xs) => {
    const c = new Array(12).fill(0);
    for (const x of xs) c[x]++;
    let cum = 0;
    for (let f = 1; f <= 10; f++) { cum += c[f]; if (cum >= xs.length / 2) return f; }
    return 10;
  };
  const side = (r) => ({
    knobs: r.knobs, runs: r.runs, histogram: r.histogram,
    median: bootstrapCI(r.floors, { stat: lowerMedian }),
    meanFloor: bootstrapCI(r.floors),
    win: bootstrapCI(r.wins),
    meets: r.medianFloor === h.target.median && r.winRate >= h.target.winLo && r.winRate <= h.target.winHi,
  });
  const before = side(h.before), after = side(h.after);
  const columns = ['Config', 'Knobs', 'Seeds', 'Runs', 'Median floor', 'Mean floor', 'Win rate', 'Meets target'];
  const rows = [
    ['Before (naive)', knobText(before.knobs), h.seeds, before.runs, `${before.median.mean} [${before.median.lo}, ${before.median.hi}]`, fmtCI(before.meanFloor, 2), fmtPctCI(before.win), before.meets ? 'yes' : 'no'],
    ['After (tuned)', knobText(after.knobs), h.seeds, after.runs, `${after.median.mean} [${after.median.lo}, ${after.median.hi}]`, fmtCI(after.meanFloor, 2), fmtPctCI(after.win), after.meets ? 'yes' : 'no'],
  ];
  if (tuning) {
    const c = tuning.chosen;
    rows.push(['Tuned, on tuning seeds', knobText(c.knobs), fmtRange(tuning.seeds.confirm), c.runs, `${c.medianFloor}`, c.meanFloor.toFixed(2), pct(c.winRate), c.feasible ? 'yes' : 'no']);
  }
  const title = 'Combat balance: target median floor 5 and win rate 15–25% (95% bootstrap CI, held-out seeds)';
  tables.push({ title, columns, rows });
  md.push(`### ${title}\n\n${mdTable(rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))), columns)}`);

  const cats = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'win'];
  const f = 'combat-before-after.svg';
  chartTitles[f] = 'Where runs end: before vs after tuning';
  svg(f, groupedBars({
    title: chartTitles[f], subtitle: `${after.runs.toLocaleString('en-US')} held-out runs each (seeds ${h.seeds}); bars = share of runs ending on each floor`,
    categories: cats, xLabel: 'floor where the run ended (win = cleared floor 10)', yLabel: 'share of runs', percent: true,
    series: [
      { name: `before: ${knobText(before.knobs)}`, values: before.histogram.map((v) => v / before.runs), color: PALETTE[1] },
      { name: `after: ${knobText(after.knobs)}`, values: after.histogram.map((v) => v / after.runs), color: PALETTE[0] },
    ],
  }));
  headline.unshift({
    label: `Combat balance on held-out seeds, ${h.meta?.engine ? 'real game rules played by the scripted bot' : 'combat model'} (target: median floor 5, 15–25% wins)`,
    value: `median ${after.median.mean} · ${pct(after.win.mean)} wins`,
    detail: `Before (naive knobs): median ${before.median.mean}, ${fmtPctCI(before.win)} wins. After (${knobText(after.knobs)}): ${fmtPctCI(after.win)} wins over ${after.runs.toLocaleString('en-US')} runs on seeds ${h.seeds}.`,
  });
  decisions.push({
    title: 'Tuned combat multipliers',
    choice: knobText(after.knobs),
    evidence: `${h.meta?.engine ? 'For the scripted bot (src/game/bot.ts) playing the real rules. ' : ''}Held-out seeds ${h.seeds}: median floor ${after.median.mean} [${after.median.lo}, ${after.median.hi}] (${pct(after.histogram.slice(0, 5).reduce((a, b) => a + b, 0) / after.runs)} of runs end by floor 5), win rate ${fmtPctCI(after.win)}; ${after.meets ? 'meets' : 'misses'} the target${tuning ? `, so the held-out seeds ${after.meets === tuning.chosen.feasible ? 'agree' : 'disagree'} with the tuning seeds (median ${tuning.chosen.medianFloor}, ${pct(tuning.chosen.winRate)} wins on ${fmtRange(tuning.seeds.confirm)})` : ''}. Naive knobs: median ${before.median.mean}, ${fmtPctCI(before.win)} wins.`,
  });
}

// The rules engine is the simulation: cost of a bot run, from the held-out stage.
if (existsSync(`${RAW}/combat-heldout.json`)) {
  const h = read('combat-heldout.json');
  if (h.meta?.engine && h.after?.cpuMsPerRun) {
    const runs = h.before.runs + h.after.runs;
    decisions.push({
      title: 'Balance the real game, not a model of it',
      choice: `The bench plays complete games of Depths with the scripted bot in ${h.meta.workers} worker threads`,
      evidence: `A tuned bot run costs ${h.after.cpuMsPerRun.toFixed(2)} ms per core and lasts ${h.after.meanTurns.toFixed(0)} turns on average; the ${runs.toLocaleString('en-US')} held-out runs took ${(h.meta.totalMs / 1000).toFixed(1)} s of wall time on ${h.meta.cpu}. Results are reassembled in seed order, so they do not depend on the worker count.`,
    });
  }
}

// Put the strongest single chart first (the site shows the first one that exists).
const order = ['combat-before-after.svg', 'gen-reachable.svg', 'tuning-two-knobs.svg', 'tuning-chosen-slice.svg', 'gen-connectivity.svg', 'gen-deadends.svg', 'gen-pathlength.svg', 'gen-time.svg'];
charts.sort((a, b) => order.indexOf(a) - order.indexOf(b));

const summary = {
  project: 'procgen-balance-sim',
  generatedAt: new Date().toISOString(),
  seeds: { tuning: 'generators: 1–1000 (no tuning); combat tuning run seeds 0–9,999', heldOut: 'combat 100,000–109,999' },
  headline,
  tables,
  charts: charts.map((file) => ({ file, title: chartTitles[file] ?? file })),
  decisions,
};
if (quickRuns.length) summary.quick = quickRuns;
writeFileSync(`${OUT}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
writeFileSync(`${OUT}/tables.md`, `<!-- generated by tools/summarize.mjs -->\n\n${md.join('\n\n')}\n`);
console.log(`summary: ${headline.length} headline, ${tables.length} tables, ${charts.length} charts, ${decisions.length} decisions${quickRuns.length ? ` (QUICK data: ${quickRuns.join(', ')})` : ''}`);

