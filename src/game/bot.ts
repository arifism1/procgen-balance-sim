import { ITEMS } from './content.ts';
import { act, canSee, isFloor, manhattan, newRun, wouldTake, type GameState, type Intent, type Knobs } from './engine.ts';

/**
 * Scripted player used by the balance tuner and the title-screen attract mode.
 * Policy, in priority order:
 *  1. drink a potion below 40 % HP when an enemy is close (or below 25 % at any time);
 *  2. equip carried gear that beats what is worn;
 *  3. attack an adjacent enemy (lowest HP first);
 *  4. walk toward a visible enemy within 6 steps;
 *  5. pick up visible loot;
 *  6. take the stairs once they are known and the floor is mostly explored (or after a turn budget);
 *  7. otherwise explore the nearest unexplored frontier.
 * It reads only what the player could know (visible enemies, explored cells).
 */
const DIRS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export function botIntent(s: GameState): Intent {
  const p = s.player;
  const visibleEnemies = s.enemies.filter((e) => e.hp > 0 && canSee(s, e.x, e.y) && (e.awake || e.ai !== 'ambusher'));
  const nearest = visibleEnemies.reduce((m, e) => Math.min(m, manhattan(e, p)), Infinity);

  const potionSlot = p.inventory.findIndex((k) => ITEMS[k].type === 'potion');
  if (potionSlot >= 0 && (p.hp < p.maxHp * 0.25 || (p.hp < p.maxHp * 0.4 && nearest <= 3))) return { type: 'use', slot: potionSlot };

  // Read scrolls straight away: mapping finds the stairs, blinking escapes a bad fight later.
  const mapSlot = p.inventory.indexOf('scroll-map');
  if (mapSlot >= 0 && s.stairs && !s.explored[s.stairs.y * s.w + s.stairs.x]) return { type: 'use', slot: mapSlot };
  const blinkSlot = p.inventory.indexOf('scroll-tele');
  if (blinkSlot >= 0 && p.hp < p.maxHp * 0.25 && nearest <= 2 && potionSlot < 0) return { type: 'use', slot: blinkSlot };

  const adjacent = visibleEnemies.filter((e) => manhattan(e, p) === 1).sort((a, b) => a.hp - b.hp)[0];
  if (adjacent) return { type: 'move', dx: adjacent.x - p.x, dy: adjacent.y - p.y };

  if (s.stairs && p.x === s.stairs.x && p.y === s.stairs.y && wantsStairs(s)) return { type: 'descend' };

  const enemyTargets = visibleEnemies.filter((e) => manhattan(e, p) <= 6);
  if (enemyTargets.length) {
    const step = pathStep(s, (x, y) => enemyTargets.some((e) => e.x === x && e.y === y));
    if (step) return step;
  }
  const loot = s.items.filter((it) => canSee(s, it.x, it.y) && wouldTake(p, it.kind));
  if (loot.length) {
    const step = pathStep(s, (x, y) => loot.some((it) => it.x === x && it.y === y));
    if (step) return step;
  }
  if (s.stairs && s.explored[s.stairs.y * s.w + s.stairs.x] && wantsStairs(s)) {
    const st = s.stairs;
    const step = pathStep(s, (x, y) => x === st.x && y === st.y);
    if (step) return step;
  }
  const frontier = pathStep(s, (x, y) => {
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < s.w && ny < s.h && !s.explored[ny * s.w + nx]) return true;
    }
    return false;
  });
  if (frontier) return frontier;
  if (s.stairs) {
    const st = s.stairs;
    const step = pathStep(s, (x, y) => x === st.x && y === st.y);
    if (step) return step;
  }
  return { type: 'wait' };
}

function wantsStairs(s: GameState): boolean {
  if (s.floorTurn > 400) return true;
  let floor = 0, seen = 0;
  for (let i = 0; i < s.grid.length; i++) if (s.grid[i]) { floor++; if (s.explored[i]) seen++; }
  return seen / floor > 0.7;
}

/** BFS over explored floor from the player to the nearest cell matching `goal`; returns the first step. */
/** Enemies do not block the search: walking into one is an attack, which is what a player would do. */
function pathStep(s: GameState, goal: (x: number, y: number) => boolean): Intent | null {
  const p = s.player;
  const prev = new Int32Array(s.w * s.h).fill(-1);
  const q = new Int32Array(s.w * s.h);
  let head = 0, tail = 0;
  const start = p.y * s.w + p.x;
  prev[start] = start; q[tail++] = start;
  while (head < tail) {
    const c = q[head++];
    const x = c % s.w, y = (c / s.w) | 0;
    if (c !== start && goal(x, y)) {
      let cur = c;
      while (prev[cur] !== start) cur = prev[cur];
      return { type: 'move', dx: (cur % s.w) - p.x, dy: ((cur / s.w) | 0) - p.y };
    }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!isFloor(s, nx, ny)) continue;
      const n = ny * s.w + nx;
      if (prev[n] >= 0 || !s.explored[n]) continue;
      prev[n] = c;
      q[tail++] = n;
    }
  }
  return null;
}

export interface BotRun { floorReached: number; win: boolean; turns: number; kills: number; level: number; killedBy: string | null }

/** Plays one full run of the real game rules with the bot. */
export function playRun(seed: number, knobs: Knobs, maxTurns = 4000): BotRun {
  const s = newRun(seed, knobs);
  while (s.status === 'playing' && s.turn < maxTurns) act(s, botIntent(s));
  return { floorReached: s.floor, win: s.status === 'won', turns: s.turn, kills: s.kills, level: s.player.level, killedBy: s.killedBy };
}
