# procgen-balance-sim

[![CI](https://github.com/arifism1/procgen-balance-sim/actions/workflows/ci.yml/badge.svg)](https://github.com/arifism1/procgen-balance-sim/actions/workflows/ci.yml)

![The same seed from all three generators, with unreachable regions in red](media/generators.png)

> **Key findings** (from [`results/summary.json`](results/summary.json))
> - **Combat balance on held-out seeds:** median 5 · 18.6% wins. That is 18.6% [17.8%, 19.4%] wins over 10,000 runs on seeds 100,000–109,999, against median 9, 33.5% [32.6%, 34.4%] wins with the naive knobs.
> - **Exit reachable from the start (naive corner placement):** BSP 100% · CA 65% · WFC 25%. Raw cellular automata produce a single region on only 24.1% [21.5%, 26.7%] of maps.
> - **Two knobs were not enough:** 0 of 145 two-knob configs met median floor = 5 with a 15–25% win rate. Every two-knob config with median 5 won at most 5.8% of runs. Adding a floor-growth knob gave 5 feasible configs.

## Overview

This repo asks two questions a roguelike has to answer before it can ship.

1. **Which dungeon generator gives playable maps?** It compares three generators on a 64×48 grid over seeds 1–1,000:
   - **BSP:** binary space partitioning into rooms, joined by L-shaped corridors.
   - **Raw cellular automata (CA):** cave smoothing with no repair pass.
   - **Simple tiled Wave Function Collapse (WFC):** tiles placed by edge-matching rules.

   Each map is measured for connectivity, start-to-exit reachability, dead ends, path length and generation time.
2. **Can the combat be tuned to a target difficulty?** The target is that half of all runs end by floor 5 (median floor = 5) and that 15–25% of runs win.
   - A deterministic 10-floor combat sim is grid-searched on tuning seeds.
   - The chosen config is then checked on 10,000 held-out runs that the tuner never saw.

Every number on this page is copied from `results/`, which `tools/summarize.mjs` generates from the raw benchmark JSON.

## Play

**[Play the demo in the browser](https://gamedev-portfolio-eight.vercel.app/play/procgen-balance-sim/index.html)**

![Demo: BSP seed 1 under fog of war, with the shortest-path overlay](media/demo.png)

Pick a seed and a generator, then walk the dungeon under fog of war. The metrics panel uses the same functions as the benchmark.

| Key | Action |
|---|---|
| Arrows / WASD | Walk. Reaching the exit loads the next seed. |
| N | Random seed (or use the seed box and the **random** button) |
| G | Next generator (or use the select) |
| F | Toggle fog of war |
| P | Show the shortest path from the player to the exit |
| R | Highlight regions the player cannot reach |
| E | Highlight dead-end cells |

The URL hash (`#gen=wfc&seed=42`) reloads a specific map. The demo starts on BSP, the generator chosen in [Decisions](#decisions). `window.__game` exposes the frame counter and state for the Playwright smoke test.

## Tech

- **Code:** TypeScript with no game engine. The demo draws on a 2D canvas with plain shapes, built with Vite 8.4.2.
- **Tests:** Vitest 5.1.2 for unit tests and @playwright/test 1.65.2 for the smoke test. CI runs `npm ci`, `tsc --noEmit` and `vitest run` on Node 22.
- **Randomness:** everything is seeded with mulberry32. Generator output and combat runs are deterministic per seed, and the tests check this with grid hashes and run comparisons.
- **Benchmarks:** written in TypeScript and run directly by Node's built-in type stripping (`node bench/gen.ts`), so there is no build step and no tsx.
- **Statistics and charts:** `tools/stats.mjs` computes a seeded percentile bootstrap (10,000 resamples) for every 95% CI. `tools/svgchart.mjs` draws the dependency-free SVG charts.

```mermaid
flowchart LR
  subgraph Maps
    G["Generator interface<br/>bsp.ts · cellular.ts · wfc.ts"] --> M["analysis/metrics.ts<br/>regions · reachability · dead ends · double BFS"]
    M --> BG["bench/gen.ts<br/>seeds 1–1,000"]
    M --> D["demo (canvas)<br/>metrics panel"]
  end
  subgraph Combat
    S["combat/sim.ts<br/>10 floors, seeded"] --> T["combat/tune.ts<br/>grid search, seeds 0–9,999"]
    T --> H["bench/combat.ts<br/>held-out 100,000–109,999"]
  end
  BG --> R["results/raw/*.json"]
  H --> R
  R --> SU["tools/summarize.mjs<br/>summary.json · tables.md · SVG"]
  SU --> SITE["portfolio site"]
```

| Path | What it does |
|---|---|
| `src/gen/` | Every generator implements `Generator.generate(seed, w, h) → { grid, stats }`, using `rng.ts` (mulberry32). |
| `src/gen/wfc.ts` | Simple tiled WFC. Each tile is a 3×3 block of cells with one socket per edge: wall, corridor or room. Ten base tiles give 29 rotations. Cells are collapsed lowest-entropy first, and a contradiction triggers a restart that is counted as a retry. |
| `src/analysis/metrics.ts` | 4-connected component labelling, BFS, dead-end count, naive corner reachability, and a double-BFS search for the farthest pair of cells (used as start and exit). |
| `src/combat/sim.ts` | Turn-based runs over 10 floors. Starting stats, loot, potions, elites, crits, dodges and level-ups all come from the seed. |
| `src/combat/tune.ts` | Staged grid search with common random numbers and a feasibility check. The loss penalises a median that sits right on the 50% boundary. |
| `bench/`, `tools/` | Benchmarks, summarizer, statistics and charts. |
| `src/demo/` | Canvas renderer, field-of-view, overlays and metrics panel. It only reads generator output and metrics. |

## Experiments

### 1. Generator comparison (no tuning)

- **Setup:** each generator builds one 64×48 map per seed for seeds 1–1,000. The run starts with 30 warm-up maps on unrelated seeds, then times each map with `performance.now()`.
- **Largest-component share:** the fraction of floor cells in the biggest 4-connected region.
- **Fully connected maps:** maps that consist of exactly one region.
- **Corner start→exit reachable:** start is the floor cell nearest the top-left corner and exit is the one nearest the bottom-right. The metric records whether the exit can be reached from the start. This is the placement a generator-agnostic game would do without checking.
- **Dead-end cells:** floor cells with exactly one floor neighbour.
- **Start→exit path:** BFS steps between the farthest pair of cells found by double BFS inside the largest region. This approximates the region's diameter. The demo uses this pair as its start and exit.
- **Generation time:** median and p95 in ms per map.

### 2. Combat tuning, then a held-out check

The target is that the median floor reached is 5 and that the win rate is between 15% and 25%, aiming for 20%. The median is the "lower median": the smallest floor *f* where at least half of all runs end on floor *f* or earlier.

1. **Two knobs:** `hpMult` and `dmgMult` (enemy HP and damage multipliers) on an 11×11 grid from 0.5 to 3.0. Floor growth is fixed at 1. Each config gets 2,000 runs on seeds 0–1,999. A local refinement around the best cell follows.
2. **Third knob:** only if no two-knob config is feasible, the same grid is repeated for floor-growth scales 0, 0.25, 0.5 and 0.75, followed by another local refinement.
3. **Confirm:** the 5 best configs are re-run on seeds 0–9,999, and the best one is kept.
4. **Held-out check:** 10,000 runs on seeds 100,000–109,999, once with the naive knobs (hp×1 dmg×1 floor-growth×1) and once with the tuned ones. These seeds are never used while tuning.

Every config in a stage uses the same seeds (common random numbers). As a result, differences between configs come from the knobs and not from luck.

## Decisions

### Default generator for the demo

- **Options:** BSP rooms, raw cellular automata, WFC tiled.
- **Numbers:** BSP has the highest share of maps where the exit is reachable from the start: 100.0% [100.0%, 100.0%] over 1000 seeds, versus Cellular automata (raw) 64.9% [62.0%, 67.9%] and WFC tiled 24.7% [22.0%, 27.5%]. Its median generation time is 0.01 ms (p95 0.02 ms).
- **Choice:** BSP rooms.
- **Why:** BSP is the only generator whose maps are always one region, because each split is joined by exactly one corridor. It is also the fastest. The trade-off is variety: corridors only join room centres, so the layouts are regular rooms and corridors with no side passages (0.0 [0.0, 0.0] dead-end cells per map).
- **What a less experienced developer would get wrong:** picking the generator whose screenshot looks best. CA caves look the most organic on a hand-picked seed. Over 1,000 seeds, though, only 24.1% [21.5%, 26.7%] of raw CA maps are a single region.

### Ship raw cellular automata without a connectivity pass?

- **Options:** ship raw CA; keep only the largest region with a flood fill; or dig tunnels between regions.
- **Numbers:** Only 24.1% [21.5%, 26.7%] of raw CA maps are a single region. The largest region holds 95.1% [94.6%, 95.7%] of the floor, and the exit is reachable on 64.9% [62.0%, 67.9%] of maps.
- **Choice:** No. CA needs a flood-fill or repair pass before it can ship.
- **Why:** the largest region already holds almost all of the floor. Dropping the small islands, or placing start and exit inside the largest region, therefore costs little floor and makes every map winnable.
- **What a less experienced developer would get wrong:** treating "95% of the floor is connected" as good enough. They place start and exit without checking that one can reach the other, and then ship unwinnable levels: the exit is reachable on only 64.9% [62.0%, 67.9%] of maps.

### WFC contradictions: restart instead of backtracking

- **Options:** restart from scratch with the next random sub-seed, or implement backtracking.
- **Numbers:** 0.021 [0.013, 0.030] restarts per map (max 1), and 0 of 1000 maps hit the retry limit. Median generation time is 1.89 ms (p95 1.98 ms). With naive corner placement, the exit is still unreachable on 75.3% of WFC maps.
- **Choice:** restarting is enough for this tileset.
- **Why:** contradictions are rare and cheap, so backtracking would add complexity without saving time. The real WFC problem is connectivity: only 2.2% [1.3%, 3.1%] of WFC maps are fully connected.
- **What a less experienced developer would get wrong:** assuming WFC's edge-matching (socket) rules give a connected level. Those rules are local: they make every tile fit its neighbours and say nothing about whether the whole map connects. A global connectivity check, or a path constraint, is still needed.

### Two knobs or three?

- **Options:** tune only `hpMult` × `dmgMult`, or also scale how fast enemies grow per floor (`floorScale`).
- **Numbers:** 0 of 145 two-knob configs (coarse grid + refinement, 2000 runs each) met median floor = 5 with a 15–25% win rate. With floor growth fixed, every config with median 5 had a win rate of at most 5.8%. Varying floor growth gave 5 feasible configs.
- **Choice:** three knobs, adding a floor-growth scale.
- **Why:** HP and damage multipliers move the whole difficulty curve up or down. The two targets constrain its *shape*: half of the runs must end by floor 5, yet 15–25% must survive all 10 floors. With the default growth rate, the runs that pass floor 5 mostly die before floor 10. Flattening the growth spreads deaths across the later floors.
- **What a less experienced developer would get wrong:** forcing two knobs to hit both targets by widening the grid, or relaxing a target until something "passes". The tuner checks first whether two knobs can be feasible at all, and records it when they cannot.

### Tuned combat multipliers

- **Options:** the 5 best search-stage configs, re-run on tuning seeds 0–9,999.
- **Numbers:** on held-out seeds 100,000–109,999, median floor 5 [5, 5] (55.3% of runs end by floor 5), win rate 18.6% [17.8%, 19.4%]. This meets the target, so the held-out seeds agree with the tuning seeds (median 5, 19.0% wins on 0–9,999). The naive knobs give median 9, 33.5% [32.6%, 34.4%] wins.
- **Choice:** hp×2.563 dmg×0.75 floor-growth×0.75. The HP value comes from the local refinement step.
- **Why:** this config had the lowest loss on the confirmation seeds and holds up on 10,000 fresh runs.
- **What a less experienced developer would get wrong:**
  - Reporting the numbers from the seeds they tuned on. Grid search picks the config that got lucky on those seeds, so only held-out seeds give an honest number.
  - Using fresh random seeds for every config. Noise then decides between neighbouring configs, which common random numbers avoid.
  - Accepting a median that sits right on the 50% line. Such a median flips to 4 or 6 on new seeds, so the loss penalises it.

## Results

All tables and charts are generated by `tools/summarize.mjs` from `results/raw/*.json`. Values are mean [95% bootstrap CI].

### Generators on a 64×48 map, seeds 1–1,000 (mean [95% bootstrap CI])

| Generator | Largest-component share | Fully connected maps | Corner start→exit reachable | Dead-end cells / map | Start→exit path (cells) | Floor share | Gen ms median | Gen ms p95 | WFC retries / map | Failed maps |
|---|---|---|---|---|---|---|---|---|---|---|
| BSP rooms | 100.0% [100.0%, 100.0%] | 100.0% [100.0%, 100.0%] | 100.0% [100.0%, 100.0%] | 0.0 [0.0, 0.0] | 140.5 [139.3, 141.8] | 32.8% | 0.014 | 0.024 | – | 0 |
| Cellular automata (raw) | 95.1% [94.6%, 95.7%] | 24.1% [21.5%, 26.7%] | 64.9% [62.0%, 67.9%] | 3.9 [3.8, 4.1] | 102.5 [101.6, 103.4] | 58.5% | 0.511 | 0.529 | – | 0 |
| WFC tiled | 70.7% [69.4%, 71.9%] | 2.2% [1.3%, 3.1%] | 24.7% [22.0%, 27.5%] | 5.6 [5.4, 5.7] | 108.5 [106.5, 110.5] | 22.5% | 1.894 | 1.984 | 0.021 [0.013, 0.030] | 0 |

### Combat balance: target median floor 5 and win rate 15–25% (95% bootstrap CI, held-out seeds)

| Config | Knobs | Seeds | Runs | Median floor | Mean floor | Win rate | Meets target |
|---|---|---|---|---|---|---|---|
| Before (naive) | hp×1 dmg×1 floor-growth×1 | 100,000–109,999 | 10000 | 9 [9, 9] | 8.32 [8.28, 8.36] | 33.5% [32.6%, 34.4%] | no |
| After (tuned) | hp×2.563 dmg×0.75 floor-growth×0.75 | 100,000–109,999 | 10000 | 5 [5, 5] | 5.74 [5.68, 5.80] | 18.6% [17.8%, 19.4%] | yes |
| Tuned, on tuning seeds | hp×2.563 dmg×0.75 floor-growth×0.75 | 0–9,999 | 10000 | 5 | 5.70 | 19.0% | yes |

### Charts

![Where runs end: before vs after tuning](results/combat-before-after.svg)

![Two-knob grid (floor growth fixed at 1)](results/tuning-two-knobs.svg)

![Grid at the chosen floor growth (× 0.75)](results/tuning-chosen-slice.svg)

![Exit reachable from start (naive corner placement)](results/gen-reachable.svg)

![Share of floor in the largest connected region](results/gen-connectivity.svg)

![Dead-end cells per map](results/gen-deadends.svg)

![Start→exit path length (double-BFS farthest pair)](results/gen-pathlength.svg)

![Generation time per map (mean)](results/gen-time.svg)

## Reproduce

You need Node 22.18 or newer, because the benchmarks run `.ts` files through Node's built-in type stripping. The results here were produced with Node v24.22.3 on an Apple M2.

```bash
npm ci
npm run typecheck          # tsc --noEmit
npm test                   # vitest run
npm run dev                # demo at http://localhost:5173

npm run build              # production build in dist/
npx playwright install chromium
npm run smoke              # Playwright: built page loads, canvas renders, __game.frame advances, no page errors

npm run bench:quick        # smoke-sized benchmarks, written to results/quick/ (git-ignored)
```

These are the full benchmarks behind `results/`, as run by the sprint's benchmark queue (`bench-queue/p4-procgen-balance-sim.sh`):

```bash
node bench/gen.ts --seeds 1-1000 --gens bsp,ca --out results/raw
node bench/gen.ts --seeds 1-1000 --gens wfc --out results/raw
node bench/combat.ts --stage tune --out results/raw      # search: seeds 0-1,999; confirm: seeds 0-9,999
node bench/combat.ts --stage heldout --out results/raw   # held-out: seeds 100,000-109,999
node tools/summarize.mjs                                 # results/summary.json, tables.md, *.svg
```

Every raw file records the CPU model, `os.loadavg()`, the Node version and the git SHA. All randomness is seeded, so the map metrics and combat outcomes reproduce exactly. Only the millisecond timings vary between machines.

## Limitations

- **Reachability uses naive corner placement on purpose.** A real game would place start and exit inside the largest region, as the demo does, which hides the problem instead of measuring it. The path-length metric is a double-BFS approximation of the region's diameter, not an exact all-pairs value.
- **Timing comes from one machine and one run per map.** Everything was timed on a single Apple M2 with one timed run per map. Other jobs were sometimes running during the benchmark; load averages are recorded in `results/raw/*.json`. BSP times are close to the resolution of `performance.now()`. Only the deterministic metrics are portable to other machines.
- **The generators use hand-picked settings and were not tuned.** The settings are CA fill 0.45 with 5 smoothing steps, a BSP minimum leaf size of 9, and a small WFC tileset of 3×3 tiles. WFC therefore fills 63×48 cells and leaves the last column as wall. WFC contradictions were rare with this tileset, so the restart policy was never stress-tested.
- **The combat model is simple.** It has no positioning, abilities or player choices, and potions are used automatically below 30% HP. The targets constrain the shape of the outcome distribution, not how fun the game is.
- **The third knob was needed.** Hitting both targets required changing the designed floor-growth curve (floor-growth×0.75) rather than only the HP and damage multipliers.
- **Generator choice was not cross-validated.** The generator comparison uses only seeds 1–1,000; nothing was tuned on them, so there is no held-out split for generators.

Built with Claude Code assistance.
