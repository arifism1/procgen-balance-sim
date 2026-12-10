# Depths · procgen-balance-sim

[![CI](https://github.com/arifism1/procgen-balance-sim/actions/workflows/ci.yml/badge.svg)](https://github.com/arifism1/procgen-balance-sim/actions/workflows/ci.yml)

**Depths** is a turn-based roguelike for the browser: ten floors of torch-lit dungeon, one Lich at the bottom, no second chances. Underneath it is a measured engineering project. The map generator was picked by benchmarking three algorithms over 1,000 seeds, and the difficulty was tuned by letting a scripted bot play the real game thousands of times, then checking the result on seeds the tuner never saw.

**[Play Depths in the browser](https://gamedev-portfolio-eight.vercel.app/play/procgen-balance-sim/index.html)**

![Depths: a torch-lit room mid-fight, with HUD, minimap and message log](media/depths.png)

> **Key findings** (from [`results/summary.json`](results/summary.json))
> _These numbers are from the previous benchmark run. They are refreshed from the final real-rules run after the code freeze._
> - **Combat balance on held-out seeds:** median 5 · 18.6% wins. That is 18.6% [17.8%, 19.4%] wins over 10,000 runs on seeds 100,000–109,999, against median 9, 33.5% [32.6%, 34.4%] wins with the naive knobs.
> - **Exit reachable from the start (naive corner placement):** BSP 100% · CA 65% · WFC 25%. Raw cellular automata produce a single region on only 24.1% [21.5%, 26.7%] of maps.
> - **Two knobs were not enough:** 0 of 145 two-knob configs met median floor = 5 with a 15–25% win rate. Every two-knob config with median 5 won at most 5.8% of runs. Adding a floor-growth knob gave 5 feasible configs.

## Overview

Depths is the game; procgen-balance-sim is the lab behind it. Both live in this repo and share one rules engine.

- **The game** (`index.html`, `src/app/`) is a canvas renderer, UI and audio layer around an engine-free rules module (`src/game/`). The renderer only reads game state and sends intents such as "move east" or "drink slot 2".
- **The lab** (`bench/`, `tools/`, `lab.html`) runs the same rules headlessly:
  - a generator benchmark comparing BSP, raw cellular automata and tiled Wave Function Collapse (WFC);
  - a balance tuner that plays complete games with a scripted bot, using worker threads.

The game ships the measured choices: BSP maps, and the enemy multipliers the tuner chose.

## The game

![The Lich's arena on floor 10](media/depths-boss.png)

### Features

- **Floors:** 10 seeded BSP floors, with a boss arena on floor 10.
- **Sight and light:** shadowcasting field of view, remembered tiles in cool shadow, and a flickering torch light with wall torches.
- **Combat:** bump-to-attack, with hit-stop, knockback, damage numbers and death puffs.
  - Ranged enemies telegraph: a dashed aim line appears one turn before they fire, so you can step out of their sight.
  - Ambushers announce themselves with a "!".
- **Loot:** potions, two kinds of scroll, four weapons and two shields. Better gear is equipped as soon as you step on it.
  - Chests hold gold and gear, and some of them are mimics.
  - Gold feeds your score. There is no shop, so gold cannot change the measured balance.
- **Boons:** taking the stairs offers 1 of 3. Examples: Vigor, Might, Guard, Leech, Keen Edge, Flask, Thorns, Second Wind.
- **Threats:** elites with a golden glow that always drop loot, poison from spider bites, and the Lich, who summons the dead, enrages at half HP and blinks around the arena.
- **Ways to play:** daily seed, custom seed, a share-seed button, run history, a top-10 hall of fame and 12 achievements.
- **Score:** 100 × floor + 10 × kills + 25 × elites + gold + 1,000 for the Lich.
- **Audio:** sound effects for every action, plus procedural music with a different mood every three floors, an ambient bed and a boss theme.
- **Presentation:** a loading screen, a title over a live bot-played dungeon, pause (also on tab blur), settings (volumes, shake, tile size, overlay), contextual first-time hints, a minimap and a victory screen.
- **Engineering overlay** (F1 or `): live map metrics, seed, generator, enemy AI labels, the start→stairs path and the bot's balance target.
- **Trailer mode:** `?attract=1` makes the bot play full screen; `?attract=1&floor=10` starts at the boss.

### Controls

| Input | Action |
|---|---|
| Arrows / WASD / hjkl | Move; walk into an enemy to attack or into a chest to open it |
| Click or tap a tile | Walk there; stops when a threat appears or you are hurt |
| Space / > / Enter | Take the stairs (or tap yourself while on them) |
| . or Z | Wait a turn |
| 1–9 | Drink, read or equip from the pack (or tap the hotbar) |
| 1–3 | Choose a boon |
| Esc / P | Pause |
| M | Mute |
| F1 or ` | Engineering overlay |
| Mouse hover / long-press | Enemy tooltip: HP, attack and what it is about to do |
| Gamepad | D-pad or stick to move, A to descend, X to wait, Y to drink, Start to pause |

### Enemies

| Enemy | AI | Notes |
|---|---|---|
| Giant rat | chaser | Floors 1–4. Weak, often in packs. |
| Cave bat | erratic | Fast, with random moves. |
| Goblin archer | ranged | Aims, then fires. Backs away when you get close. |
| Cave spider | ambusher | Hidden until you are within 2 tiles. Its bite poisons. |
| Green slime | chaser (slow) | Moves every other turn. Tough. |
| Horned brute | chaser | Floor 5 and deeper. Hits hard. |
| Mimic | chaser | Comes out of a chest. Drops extra gold. |
| The Lich | boss | Aimed bolts and summoning. At half HP it enrages: summons in pairs and blinks. |

### Boons

Each time you take the stairs you pick 1 of 3. Boons stack, except Second Wind.

| Boon | Effect |
|---|---|
| Vigor | +10 max HP and heal 10 |
| Might | +2 attack |
| Guard | +1 defence |
| Leech | Heal 20% of the damage you deal |
| Keen Edge | +12% critical-hit chance |
| Flask | Two healing potions, right now |
| Thorns | Melee attackers take 3 damage |
| Second Wind | Regenerate 1 HP every 4 turns instead of 9 |

### Credits

| Asset | Author | Source | Licence |
|---|---|---|---|
| Tiny Dungeon (sprites) | Kenney | https://opengameart.org/content/tiny-dungeon | CC0 1.0 |
| 50 RPG sound effects | Kenney | https://opengameart.org/content/50-rpg-sound-effects | CC0 1.0 |
| Interface Sounds | Kenney | https://opengameart.org/content/interface-sounds | CC0 1.0 |
| Music, ambient bed and some effects | this project | synthesized at runtime with WebAudio (`src/app/audio.ts`) | original |

Only the files the game uses are copied into `public/`, with Kenney's licence files alongside them.

## Play

**[Play Depths](https://gamedev-portfolio-eight.vercel.app/play/procgen-balance-sim/index.html)**. The original generator demo is at `lab.html`: one map per seed for each generator, with live metrics.

## Tech

- **Code:** TypeScript with no game engine. The game draws on a 2D canvas, built with Vite 8.4.2.
- **Tests:** Vitest 5.1.2 for unit tests and @playwright/test 1.65.2 for end-to-end tests: smoke, scripted runs to victory and to death, pause on blur, attract mode at a steady frame rate, the boss clip, and phone landscape with touch. CI runs `npm ci`, `tsc --noEmit` and `vitest run` on Node 22.
- **Rules engine** (`src/game/engine.ts`): seeded, deterministic, no DOM, no timers.
  - `act(state, intent)` applies one player intent, then every enemy acts. It returns events that the renderer animates and the audio layer plays.
  - Field of view uses allocation-free shadowcasting, cached per cell for each floor.
- **Bot** (`src/game/bot.ts`): plays from the same information a player has, meaning visible and explored cells and its own pack. The bench runs it in worker threads (`bench/pool.ts`).
- **Statistics and charts:** `tools/stats.mjs` computes a seeded percentile bootstrap for every 95% CI. `tools/svgchart.mjs` draws the dependency-free SVG charts.

```mermaid
flowchart LR
  subgraph Engine["Rules engine (src/game, no DOM)"]
    GEN["BSP generator<br/>src/gen"] --> ENG["engine.ts<br/>act(state, intent) → events"]
    FOV["shadowcast FOV"] --> ENG
  end
  ENG --> APP["Depths app<br/>canvas renderer · UI · audio"]
  ENG --> BOT["bot.ts<br/>scripted player"]
  BOT --> POOL["bench/combat.ts<br/>worker-thread pool"]
  POOL --> TUNE["tune.ts<br/>grid search · refine · confirm"]
  TUNE --> HELD["held-out check<br/>seeds 100,000+"]
  GBENCH["bench/gen.ts<br/>BSP · CA · WFC × 1,000 seeds"] --> RAW["results/raw/*.json"]
  HELD --> RAW
  RAW --> SUM["tools/summarize.mjs<br/>summary.json · SVG"] --> SITE["portfolio site"]
```

### The balance claim is about this bot

"Median floor 5 and 15–25% wins" is measured by having `src/game/bot.ts` play the real rules. It is not a claim about human players. The bot's policy is fixed and written down in the code, and the bench records it with every result:

- **Potions:** drinks one below 40% HP when an enemy is close, or below 25% at any time.
- **Fighting:** attacks an adjacent enemy, chases visible enemies within 6 tiles, and keeps chasing one it has seen for up to 8 turns.
- **Loot:** takes visible loot and opens visible chests.
- **Exploration:** explores until 70% of the floor is seen (or 400 turns have passed), then takes the stairs.
- **Boons:** takes Flask when below half HP, otherwise the first offered in this order: Might > Vigor > Leech > Guard > Keen > Second Wind > Thorns > Flask.
- **Limits:** it never dodges telegraphed shots, and it never backtracks for remembered loot.

A careful human who dodges aim lines and plans boons should do better than the bot. A reckless one will do worse. The numbers describe the game as experienced by this policy, which keeps them reproducible and comparable between builds.

## Experiments

### 1. Generator comparison (no tuning)

![The same seed from all three generators, with unreachable regions in red](media/generators.png)

- **Setup:** each generator builds one 64×48 map per seed for seeds 1–1,000. The run starts with 30 warm-up maps on unrelated seeds, then times each map with `performance.now()`.
- **Largest-component share:** the fraction of floor cells in the biggest 4-connected region.
- **Fully connected maps:** maps that consist of exactly one region.
- **Corner start→exit reachable:** start is the floor cell nearest the top-left corner and exit is the one nearest the bottom-right. The metric records whether the exit can be reached from the start. This is the placement a generator-agnostic game would do without checking.
- **Dead-end cells:** floor cells with exactly one floor neighbour.
- **Start→exit path:** BFS steps between the farthest pair of cells found by double BFS inside the largest region. This approximates the region's diameter. The demo uses this pair as its start and exit.
- **Generation time:** median and p95 in ms per map.

### 2. Combat tuning on the real rules, then a held-out check

The target is that the median floor reached is 5 and that the win rate is between 15% and 25%, aiming for 20%. The median is the "lower median": the smallest floor *f* where at least half of all runs end on floor *f* or earlier. Every run is a full game of Depths played by the bot: generation, combat, items, boons and the Lich. The bench spreads runs over a pool of worker threads, and results are reassembled in seed order, so the output does not depend on the number of workers.

1. **Two knobs:** `hpMult` and `dmgMult` on a 7×7 grid from 0.8 to 2.6, with floor growth fixed at 1. Each config gets 1,000 bot runs on seeds 0–999, followed by a local refinement around the best cell.
2. **Third knob:** only if no two-knob config is feasible, the same grid is repeated for floor-growth scales 0.5, 0.75 and 1.25.
3. **Confirm:** the 5 best configs are re-run on seeds 0–9,999, and the best one is kept. That config ships in the game (`SHIPPED_KNOBS`).
4. **Held-out check:** 10,000 runs on seeds 100,000–109,999, once with the naive knobs (all multipliers at 1) and once with the tuned ones. These seeds are never used while tuning.

Every config in a stage uses the same seeds (common random numbers). The loss penalises a median sitting right on the 50% line, because such a median flips on fresh seeds.

## Decisions

_The combat decisions and tables below come from the previous benchmark run, which used a simplified combat model. They are rewritten from the final real-rules run after the code freeze._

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
npm run dev                # game at http://localhost:5104 (generator lab at /lab.html)

npm run build              # production build in dist/
npx playwright install chromium
npm run smoke              # Playwright: smoke + QA (runs to victory/death, blur pause, attract fps, boss clip, phone touch, gamepad)

npm run bench:quick        # smoke-sized benchmarks, written to results/quick/ (git-ignored)
```

These are the full benchmarks behind `results/`, as run by the sprint's benchmark queue (`bench-queue/p4-procgen-balance-sim.sh`):

```bash
node bench/gen.ts --seeds 1-1000 --gens bsp,ca --out results/raw
node bench/gen.ts --seeds 1-1000 --gens wfc --out results/raw
node bench/combat.ts --stage tune --out results/raw      # real rules + bot, worker threads; search: seeds 0-999 per config; confirm: 0-9,999
node bench/combat.ts --stage heldout --out results/raw   # held-out: 10,000 runs per config on seeds 100,000-109,999
node tools/summarize.mjs                                 # results/summary.json, tables.md, *.svg
```

Every raw file records the CPU model, `os.loadavg()`, the Node version and the git SHA. The combat files also record the bot policy and the worker count. All randomness is seeded, so the map metrics and combat outcomes reproduce exactly, whatever the number of workers (`--workers N`). Only the millisecond timings vary between machines.

## Limitations

- **Reachability uses naive corner placement on purpose.** A real game would place start and exit inside the largest region, as the demo does, which hides the problem instead of measuring it. The path-length metric is a double-BFS approximation of the region's diameter, not an exact all-pairs value.
- **Timing comes from one machine and one run per map.** Everything was timed on a single Apple M2 with one timed run per map. Other jobs were sometimes running during the benchmark; load averages are recorded in `results/raw/*.json`. BSP times are close to the resolution of `performance.now()`. Only the deterministic metrics are portable to other machines.
- **The generators use hand-picked settings and were not tuned.** The settings are CA fill 0.45 with 5 smoothing steps, a BSP minimum leaf size of 9, and a small WFC tileset of 3×3 tiles. WFC therefore fills 63×48 cells and leaves the last column as wall. WFC contradictions were rare with this tileset, so the restart policy was never stress-tested.
- **The balance numbers describe one bot, not people.** The tuner's targets hold for `src/game/bot.ts`, a fixed policy that never dodges telegraphed shots and picks boons from a fixed priority list. Human players will land elsewhere; the value is a reproducible, comparable difficulty measure between builds.
- **The difficulty knobs are global multipliers.** Enemy HP and damage multipliers, plus a floor-growth scale kept in reserve, shape the outcome distribution. They do not tune individual enemies, item drop rates or boon strength.
- **The engine rules were frozen before the final tuning run.** Any later rule change invalidates the shipped knobs until the bench is re-run.
- **Generator choice was not cross-validated.** The generator comparison uses only seeds 1–1,000; nothing was tuned on them, so there is no held-out split for generators.

Built with Claude Code assistance.
