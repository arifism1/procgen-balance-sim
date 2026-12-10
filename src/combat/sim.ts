import { deriveSeed, mulberry32, randInt } from '../gen/rng.ts';

/**
 * Deterministic roguelike run: 10 floors of turn-based fights.
 * Enemy HP and damage grow per floor; the knobs scale them:
 *   hp  = BASE_HP  * growth(floor) * hpMult
 *   dmg = BASE_DMG * growth(floor) * dmgMult
 *   growth(floor) = 1 + FLOOR_GROWTH * floorScale * (floor - 1)
 * Starting stats, loot, potions, elites, crits, dodges and level-ups all come from the run's seeded RNG,
 * so the same (seed, knobs) always produces the same run.
 */
export interface Knobs {
  hpMult: number;
  dmgMult: number;
  /** Multiplies the per-floor growth; 1 = the designed curve. Only tuned if two knobs are not enough. */
  floorScale: number;
}

export interface RunResult {
  /** Floor the run ended on (1-10); a win also reports 10. */
  floorReached: number;
  win: boolean;
  level: number;
  potionsUsed: number;
  kills: number;
}

export const FLOORS = 10;
export const BASE_HP = 18;
export const BASE_DMG = 5;
export const FLOOR_GROWTH = 0.3;
export const NAIVE_KNOBS: Knobs = { hpMult: 1, dmgMult: 1, floorScale: 1 };

/** Starting stats; each run rolls a little HP and attack spread on top. */
const PLAYER = { hp: 50, atk: 7, def: 1 };
const LEVEL_UP = { hp: 10, atk: 2, def: 1 };

export function simulateRun(seed: number, knobs: Knobs): RunResult {
  const rng = mulberry32(deriveSeed(seed, 7));
  let maxHp = PLAYER.hp + randInt(rng, 0, 20), hp = maxHp, atk = PLAYER.atk + randInt(rng, 0, 2), def = PLAYER.def;
  let level = 1, xp = 0, potions = 1, potionsUsed = 0, kills = 0;

  for (let floor = 1; floor <= FLOORS; floor++) {
    const growth = 1 + FLOOR_GROWTH * knobs.floorScale * (floor - 1);
    const enemies = 3 + randInt(rng, 0, 2) + Math.floor(floor / 4);
    for (let e = 0; e < enemies; e++) {
      const elite = rng() < 0.12;
      let enemyHp = Math.max(1, Math.round(BASE_HP * growth * knobs.hpMult * (elite ? 1.7 : 1) * (0.8 + 0.4 * rng())));
      const enemyDmg = BASE_DMG * growth * knobs.dmgMult * (elite ? 1.4 : 1);
      while (enemyHp > 0) {
        const crit = rng() < 0.1;
        enemyHp -= Math.max(1, Math.round(atk * (0.75 + 0.5 * rng()) * (crit ? 2 : 1)));
        if (enemyHp <= 0) break;
        if (rng() >= 0.12) hp -= Math.max(1, Math.round(enemyDmg * (0.75 + 0.5 * rng()) - def));
        if (hp <= 0) return { floorReached: floor, win: false, level, potionsUsed, kills };
        if (hp < maxHp * 0.3 && potions > 0) {
          potions--; potionsUsed++;
          hp = Math.min(maxHp, hp + Math.round(maxHp * 0.5));
        }
      }
      kills++;
      xp += elite ? 3 : 1;
      while (xp >= 3 + level * 2) {
        xp -= 3 + level * 2;
        level++;
        maxHp += LEVEL_UP.hp; atk += LEVEL_UP.atk; def += LEVEL_UP.def;
        hp = Math.min(maxHp, hp + LEVEL_UP.hp);
      }
      if (rng() < 0.18) potions++;
    }
    // Loot at the end of a floor: gear luck is the main source of run-to-run spread.
    if (rng() < 0.4) {
      if (rng() < 0.6) atk += randInt(rng, 1, 3);
      else def += 1;
    }
    hp = Math.min(maxHp, hp + Math.round(maxHp * 0.2)); // rest between floors
  }
  return { floorReached: FLOORS, win: true, level, potionsUsed, kills };
}

export interface BatchStats {
  runs: number;
  /** Lower median: smallest floor f with P(floorReached <= f) >= 0.5. */
  medianFloor: number;
  meanFloor: number;
  winRate: number;
  /** Count of runs ending on floors 1..10 (wins excluded) plus wins at index 10. */
  histogram: number[];
}

export function runBatch(seeds: Iterable<number>, knobs: Knobs): { floors: Uint8Array; wins: Uint8Array; stats: BatchStats } {
  const arr = Array.from(seeds);
  const floors = new Uint8Array(arr.length), wins = new Uint8Array(arr.length);
  arr.forEach((s, i) => { const r = simulateRun(s, knobs); floors[i] = r.floorReached; wins[i] = r.win ? 1 : 0; });
  return { floors, wins, stats: batchStats(floors, wins) };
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
