import { BOT_BOON_ORDER, ITEMS } from './content.ts';
import { act, canSee, isFloor, manhattan, newRun, wouldTake, type GameState, type Intent, type Knobs } from './engine.ts';

/**
 * Scripted player used by the balance tuner and attract mode. It sees only what a player sees
 * (visible cells, explored cells, its own pack), and follows a fixed policy in priority order:
 *  0. boon choice: Flask if below half HP, else the first offered boon in BOT_BOON_ORDER;
 *  1. drink a potion below 40 % HP when an enemy is within 3 steps, or below 25 % at any time;
 *  2. read mapping when the stairs are unknown; read blinking below 25 % HP with no potion and an enemy adjacent;
 *  3. attack an adjacent enemy (lowest HP first);
 *  4. take the stairs when standing on them and the floor is 70 % explored (or after 400 turns on the floor);
 *  5. walk toward a visible enemy within 6 steps;
 *  6. walk to visible loot it would take, or a visible chest;
 *  7. walk to known stairs when ready to leave; otherwise explore the nearest unexplored frontier.
 * It keeps chasing an enemy it has seen for up to 8 turns, heads for the boss arena on the last floor,
 * ignores telegraphed shots (it does not dodge) and never backtracks for remembered loot.
 * If it catches itself bouncing between two cells it ignores enemies and loot for 20 turns.
 */
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

let prev = new Int32Array(0);
let queue = new Int32Array(0);
let stamp = new Int32Array(0);
let epoch = 0;

export function botIntent(s: GameState): Intent {
  const p = s.player;
  if (s.pendingBoons) {
    const opts = s.pendingBoons;
    let idx = p.hp < p.maxHp / 2 ? opts.indexOf('flask') : -1;
    if (idx < 0) idx = opts.indexOf(BOT_BOON_ORDER.find((b) => opts.includes(b))!);
    return { type: 'boon', index: Math.max(0, idx) };
  }
  let nearest = Infinity;
  let adjacent: GameState['enemies'][number] | null = null;
  for (const e of s.enemies) {
    if (e.hp <= 0 || !canSee(s, e.x, e.y) || (!e.awake && e.ai === 'ambusher')) continue;
    const d = manhattan(e, p);
    if (d < nearest) nearest = d;
    if (d === 1 && (!adjacent || e.hp < adjacent.hp)) adjacent = e;
  }

  let potionSlot = -1, mapSlot = -1, blinkSlot = -1;
  for (let i = 0; i < p.inventory.length; i++) {
    const k = p.inventory[i];
    if (potionSlot < 0 && ITEMS[k].type === 'potion') potionSlot = i;
    if (k === 'scroll-map' && mapSlot < 0) mapSlot = i;
    if (k === 'scroll-tele' && blinkSlot < 0) blinkSlot = i;
  }
  if (potionSlot >= 0 && (p.hp < p.maxHp * 0.25 || (p.hp < p.maxHp * 0.4 && nearest <= 3))) return { type: 'use', slot: potionSlot };
  if (mapSlot >= 0 && s.stairs && !s.explored[s.stairs.y * s.w + s.stairs.x]) return { type: 'use', slot: mapSlot };
  if (blinkSlot >= 0 && potionSlot < 0 && p.hp < p.maxHp * 0.25 && nearest <= 1) return { type: 'use', slot: blinkSlot };

  if (adjacent) return { type: 'move', dx: adjacent.x - p.x, dy: adjacent.y - p.y };
  const ready = wantsStairs(s);
  if (s.stairs && p.x === s.stairs.x && p.y === s.stairs.y && ready) return { type: 'descend' };

  const mem = memory(s);
  mem.trail.push(p.y * s.w + p.x);
  if (mem.trail.length > 8) mem.trail.shift();
  const t = mem.trail;
  if (t.length === 8 && t[7] === t[5] && t[5] === t[3] && t[6] === t[4] && t[4] === t[2] && t[7] !== t[6]) {
    mem.focus = s.turn + 20; // oscillating between two cells: stop reacting to distractions for a while
    mem.huntId = -1;
    plans.delete(s);
  }
  const distracted = s.turn >= mem.focus;

  if (distracted && nearest <= 6) {
    let target: GameState['enemies'][number] | null = null;
    for (const e of s.enemies) {
      if (e.hp <= 0 || !canSee(s, e.x, e.y) || (!e.awake && e.ai === 'ambusher')) continue;
      if (manhattan(e, p) <= 6 && (!target || manhattan(e, p) < manhattan(target, p))) target = e;
    }
    if (target) { mem.huntId = target.id; mem.huntUntil = s.turn + 8; }
  }
  // Keep hunting a seen enemy for a few turns even if it steps out of view.
  if (distracted && mem.huntId >= 0 && s.turn <= mem.huntUntil) {
    const target = s.enemies.find((e) => e.id === mem.huntId && e.hp > 0);
    if (target) {
      const step = pathStep(s, (x, y) => x === target.x && y === target.y);
      if (step) return step;
    }
    mem.huntId = -1;
  }
  // Committed travel (to loot, the stairs or a frontier) continues while nothing hostile is in view.
  const cached = followPlan(s, ready);
  if (cached) return cached;
  let lootVisible = false;
  for (const it of s.items) if (canSee(s, it.x, it.y) && wouldTake(p, it.kind)) { lootVisible = true; break; }
  for (const c of s.chests) if (canSee(s, c.x, c.y)) { lootVisible = true; break; }
  if (lootVisible && distracted) {
    const step = pathStep(s, (x, y) => s.items.some((it) => it.x === x && it.y === y && canSee(s, x, y) && wouldTake(p, it.kind)) || s.chests.some((c) => c.x === x && c.y === y && canSee(s, x, y)), 'loot');
    if (step) return step;
  }
  const st = s.stairs;
  if (st && ready && s.explored[st.y * s.w + st.x]) {
    const step = pathStep(s, (x, y) => x === st.x && y === st.y, 'stairs');
    if (step) return step;
  }
  const frontier = pathStep(s, (x, y) => isFrontier(s, x, y), 'frontier');
  if (frontier) return frontier;
  // Last floor: no stairs, so head for the boss arena once it is known.
  const a = s.arena;
  if (a && s.explored[a.y * s.w + a.x] && manhattan(p, a) > 2) {
    const step = pathStep(s, (x, y) => manhattan({ x, y }, a) <= 1);
    if (step) return step;
  }
  // Nothing left to explore: leave now.
  if (st) {
    if (p.x === st.x && p.y === st.y) return { type: 'descend' };
    const step = pathStep(s, (x, y) => x === st.x && y === st.y);
    if (step) return step;
  }
  return { type: 'wait' };
}

function isFrontier(s: GameState, x: number, y: number): boolean {
  for (let k = 0; k < 4; k++) {
    const nx = x + DX[k], ny = y + DY[k];
    if (nx >= 0 && ny >= 0 && nx < s.w && ny < s.h && !s.explored[ny * s.w + nx]) return true;
  }
  return false;
}

/** Per-game bot memory: recent cells (oscillation check), focus deadline and current hunt target. */
interface Memory { trail: number[]; focus: number; huntId: number; huntUntil: number }
const memories = new WeakMap<GameState, Memory>();
function memory(s: GameState): Memory {
  let m = memories.get(s);
  if (!m) { m = { trail: [], focus: 0, huntId: -1, huntUntil: 0 }; memories.set(s, m); }
  return m;
}

/** Cached travel route per game: cells to walk, the goal cell and the floor it belongs to. */
type PlanKind = 'loot' | 'stairs' | 'frontier';
interface Plan { cells: number[]; i: number; floor: number; goal: number; kind: PlanKind }
const plans = new WeakMap<GameState, Plan>();

function followPlan(s: GameState, ready: boolean): Intent | null {
  const plan = plans.get(s);
  if (!plan || plan.floor !== s.floor || plan.i >= plan.cells.length) return null;
  const gx = plan.goal % s.w, gy = (plan.goal / s.w) | 0;
  const valid = plan.kind === 'stairs' ? ready
    : plan.kind === 'frontier' ? isFrontier(s, gx, gy)
      : s.items.some((it) => it.x === gx && it.y === gy && wouldTake(s.player, it.kind)) || s.chests.some((c) => c.x === gx && c.y === gy);
  if (!valid) { plans.delete(s); return null; }
  const c = plan.cells[plan.i];
  const x = c % s.w, y = (c / s.w) | 0;
  const p = s.player;
  if (Math.abs(x - p.x) + Math.abs(y - p.y) !== 1 || (!isFloor(s, x, y) && !s.chests.some((ch) => ch.x === x && ch.y === y))) { plans.delete(s); return null; }
  for (const e of s.enemies) if (e.hp > 0 && e.x === x && e.y === y) { plans.delete(s); return null; }
  plan.i++;
  return { type: 'move', dx: x - p.x, dy: y - p.y };
}

function wantsStairs(s: GameState): boolean {
  return s.floorTurn > 400 || s.exploredFloor / s.floorCells > 0.7;
}

/**
 * BFS over explored walkable cells from the player to the nearest cell matching `goal`; returns the
 * first step. Enemies and chests do not block the search: walking into one attacks or opens it.
 * Buffers are reused between calls (epoch stamps instead of clearing).
 */
function pathStep(s: GameState, goal: (x: number, y: number) => boolean, remember: PlanKind | null = null): Intent | null {
  const n = s.w * s.h;
  if (prev.length !== n) { prev = new Int32Array(n); queue = new Int32Array(n); stamp = new Int32Array(n); epoch = 0; }
  epoch++;
  const p = s.player;
  let head = 0, tail = 0;
  const start = p.y * s.w + p.x;
  prev[start] = start; stamp[start] = epoch; queue[tail++] = start;
  while (head < tail) {
    const c = queue[head++];
    const x = c % s.w, y = (c / s.w) | 0;
    if (c !== start && goal(x, y)) {
      const route: number[] = [];
      let cur = c;
      while (cur !== start) { route.push(cur); cur = prev[cur]; }
      route.reverse();
      if (remember) plans.set(s, { cells: route, i: 1, floor: s.floor, goal: c, kind: remember });
      const first = route[0];
      return { type: 'move', dx: (first % s.w) - p.x, dy: ((first / s.w) | 0) - p.y };
    }
    for (let k = 0; k < 4; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= s.w || ny >= s.h) continue;
      const nb = ny * s.w + nx;
      if (stamp[nb] === epoch || !s.explored[nb]) continue;
      if (!isFloor(s, nx, ny) && !s.chests.some((ch) => ch.x === nx && ch.y === ny)) continue;
      stamp[nb] = epoch;
      prev[nb] = c;
      queue[tail++] = nb;
    }
  }
  return null;
}

export interface BotRun { floorReached: number; win: boolean; turns: number; kills: number; level: number; gold: number; killedBy: string | null }

/** Plays one full run of the real game rules with the bot. */
export function playRun(seed: number, knobs: Knobs, maxTurns = 4000): BotRun {
  const s = newRun(seed, knobs);
  while (s.status === 'playing' && s.turn < maxTurns) act(s, botIntent(s));
  return { floorReached: s.floor, win: s.status === 'won', turns: s.turn, kills: s.kills, level: s.player.level, gold: s.gold, killedBy: s.status === 'dead' ? s.killedBy : null };
}
