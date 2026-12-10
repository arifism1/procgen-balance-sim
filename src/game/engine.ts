import { generateBsp } from '../gen/bsp.ts';
import { deriveSeed } from '../gen/rng.ts';
import { FLOOR } from '../gen/types.ts';
import { bfs, type Point } from '../analysis/metrics.ts';
import {
  BOONS, ENEMIES, FLOORS, INVENTORY_SIZE, ITEMS, MAP_H, MAP_W, SPRITES, VIEW_RADIUS,
  type AiKind, type BoonKind, type EnemyKind, type ItemKind,
} from './content.ts';
import { chance, int, makeRng, next, pick, weighted, type Rng } from './rng.ts';
import { castGrid, lineOfSight } from './fov.ts';

/**
 * The rules engine. It is the game AND the headless balance sim: the renderer and the bot
 * both drive it with the same intents, and it reports what happened as events.
 * No DOM, no timers, no Math.random: (seed, intents) -> identical state.
 */
export interface Knobs { hpMult: number; dmgMult: number; floorScale: number }
/** Knobs the game ships with (chosen by the reduced tuning pass; the full benchmark re-checks them). */
export const SHIPPED_KNOBS: Knobs = { hpMult: 2.15, dmgMult: 1.475, floorScale: 1 };
export const DEFAULT_KNOBS: Knobs = SHIPPED_KNOBS;

export interface Actor {
  id: number;
  kind: EnemyKind | 'player';
  name: string;
  sprite: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  speed: number;
  energy: number;
  ai: AiKind | 'player';
  awake: boolean;
  cooldown: number;
  xp: number;
  elite: boolean;
  /** Ranged telegraph: the cell this enemy is aiming at; it fires next turn. */
  aim: Point | null;
  phase: number;
}

export interface Player extends Actor {
  level: number;
  xpTotal: number;
  xpNext: number;
  baseAtk: number;
  baseDef: number;
  inventory: ItemKind[];
  weapon: ItemKind | null;
  armor: ItemKind | null;
  poison: number;
  lifesteal: number;
  crit: number;
  thorns: number;
  regenEvery: number;
}

export interface FloorItem { id: number; kind: ItemKind; x: number; y: number }
export interface Chest { id: number; x: number; y: number; mimic: boolean }
export type LogKind = 'info' | 'good' | 'bad' | 'loot' | 'level' | 'boss';
export interface LogLine { text: string; kind: LogKind; turn: number }

export interface GameState {
  seed: number;
  knobs: Knobs;
  floor: number;
  turn: number;
  rng: Rng;
  w: number;
  h: number;
  grid: Uint8Array;
  /** Blocking decor sprite per cell (-1 = none). Decor blocks movement, not sight. */
  decor: Int16Array;
  explored: Uint8Array;
  visible: Uint8Array;
  exploredFloor: number;
  floorCells: number;
  start: Point;
  stairs: Point | null;
  arena: { x: number; y: number; r: number } | null;
  player: Player;
  enemies: Actor[];
  items: FloorItem[];
  chests: Chest[];
  status: 'playing' | 'dead' | 'won';
  killedBy: string | null;
  kills: number;
  gold: number;
  boons: BoonKind[];
  /** Three boons to choose from after taking the stairs; every other intent waits until one is picked. */
  pendingBoons: BoonKind[] | null;
  nextId: number;
  log: LogLine[];
  floorTurn: number;
  stats: { damageDealt: number; damageTaken: number; potionsUsed: number; itemsFound: number; chests: number; elites: number };
}

export type Intent =
  | { type: 'move'; dx: number; dy: number }
  | { type: 'wait' }
  | { type: 'use'; slot: number }
  | { type: 'descend' }
  | { type: 'boon'; index: number };

export type GameEvent =
  | { t: 'move'; id: number; fromX: number; fromY: number; x: number; y: number }
  | { t: 'bump'; id: number; dx: number; dy: number }
  | { t: 'hit'; src: number; dst: number; dmg: number; crit: boolean; x: number; y: number; dx: number; dy: number }
  | { t: 'aim'; id: number; x: number; y: number }
  | { t: 'shot'; src: number; fromX: number; fromY: number; x: number; y: number; bolt: boolean }
  | { t: 'die'; id: number; kind: string; x: number; y: number; elite: boolean }
  | { t: 'heal'; id: number; amount: number; x: number; y: number }
  | { t: 'poison'; dmg: number; x: number; y: number }
  | { t: 'gold'; amount: number; x: number; y: number }
  | { t: 'chest'; x: number; y: number; mimic: boolean }
  | { t: 'pickup'; kind: ItemKind }
  | { t: 'equip'; kind: ItemKind }
  | { t: 'levelup'; level: number }
  | { t: 'notice'; id: number; x: number; y: number }
  | { t: 'summon'; id: number; x: number; y: number }
  | { t: 'phase'; id: number; x: number; y: number }
  | { t: 'teleport'; id: number; fromX: number; fromY: number; x: number; y: number }
  | { t: 'descend'; floor: number }
  | { t: 'boons'; options: BoonKind[] }
  | { t: 'boon'; kind: BoonKind }
  | { t: 'reveal' }
  | { t: 'blink'; x: number; y: number }
  | { t: 'blocked' }
  | { t: 'onStairs' }
  | { t: 'playerDied'; by: string }
  | { t: 'won' };

const DIRS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const MAX_LOG = 60;
/** Per-floor enemy growth before the floorScale knob is applied. */
const HP_GROWTH = 0.22;
const ATK_GROWTH = 0.14;
const ELITE_CHANCE = 0.12;

export const manhattan = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export function newRun(seed: number, knobs: Knobs = DEFAULT_KNOBS): GameState {
  const player: Player = {
    id: 1, kind: 'player', name: 'you', sprite: SPRITES.player, x: 0, y: 0, hp: 30, maxHp: 30, atk: 3, def: 0, speed: 100, energy: 0,
    ai: 'player', awake: true, cooldown: 0, xp: 0, elite: false, aim: null, phase: 0,
    level: 1, xpTotal: 0, xpNext: 10, baseAtk: 3, baseDef: 0, inventory: ['potion'], weapon: null, armor: null,
    poison: 0, lifesteal: 0, crit: 0.1, thorns: 0, regenEvery: 9,
  };
  const s: GameState = {
    seed: seed >>> 0, knobs, floor: 0, turn: 0, rng: makeRng(deriveSeed(seed, 101)), w: MAP_W, h: MAP_H,
    grid: new Uint8Array(0), decor: new Int16Array(0), explored: new Uint8Array(0), visible: new Uint8Array(0), exploredFloor: 0, floorCells: 1,
    start: { x: 0, y: 0 }, stairs: null, arena: null, player, enemies: [], items: [], chests: [], status: 'playing', killedBy: null,
    kills: 0, gold: 0, boons: [], pendingBoons: null, nextId: 2, log: [], floorTurn: 0,
    stats: { damageDealt: 0, damageTaken: 0, potionsUsed: 0, itemsFound: 0, chests: 0, elites: 0 },
  };
  enterFloor(s, 1);
  say(s, 'You descend into the depths. Find the stairs; ten floors below waits the Lich.', 'info');
  return s;
}

/** Walkable: floor and no blocking decor. */
export const isFloor = (s: GameState, x: number, y: number) => x >= 0 && y >= 0 && x < s.w && y < s.h && s.grid[y * s.w + x] === FLOOR && s.decor[y * s.w + x] < 0;
const isOpaque = (s: GameState, x: number, y: number) => x < 0 || y < 0 || x >= s.w || y >= s.h || s.grid[y * s.w + x] !== FLOOR;
export const enemyAt = (s: GameState, x: number, y: number) => {
  for (const e of s.enemies) if (e.hp > 0 && e.x === x && e.y === y) return e;
  return undefined;
};
export const chestAt = (s: GameState, x: number, y: number) => s.chests.find((c) => c.x === x && c.y === y);
const occupied = (s: GameState, x: number, y: number) => (s.player.x === x && s.player.y === y) || !!enemyAt(s, x, y) || !!chestAt(s, x, y);

function say(s: GameState, text: string, kind: LogKind = 'info') {
  s.log.push({ text, kind, turn: s.turn });
  if (s.log.length > MAX_LOG) s.log.shift();
}

/** Builds floor `n`: BSP map, start/stairs as the double-BFS farthest pair, then decor, enemies and loot. */
export function enterFloor(s: GameState, n: number) {
  s.floor = n;
  s.floorTurn = 0;
  const map = generateBsp(deriveSeed(s.seed, n), MAP_W, MAP_H);
  s.grid = map.grid;
  const pair = farthestPair(map.grid, MAP_W, MAP_H);
  const m = { start: pair.a, exit: pair.b };
  s.start = m.start;
  s.stairs = n < FLOORS ? m.exit : null;
  s.arena = null;
  const r = s.rng;
  if (n === FLOORS) {
    // Boss arena: carve a round hall around the far end of the floor (only adds floor, so it stays connected).
    const R = 5;
    const cx = Math.min(MAP_W - 2 - R, Math.max(1 + R, m.exit.x)), cy = Math.min(MAP_H - 2 - R, Math.max(1 + R, m.exit.y));
    for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= R * R + 1) s.grid[y * MAP_W + x] = FLOOR;
    }
    // Join the arena to the exit cell in case the clamp moved the centre.
    for (let x = Math.min(cx, m.exit.x); x <= Math.max(cx, m.exit.x); x++) s.grid[cy * MAP_W + x] = FLOOR;
    for (let y = Math.min(cy, m.exit.y); y <= Math.max(cy, m.exit.y); y++) s.grid[y * MAP_W + m.exit.x] = FLOOR;
    s.arena = { x: cx, y: cy, r: R };
  }
  s.decor = new Int16Array(MAP_W * MAP_H).fill(-1);
  s.explored = new Uint8Array(MAP_W * MAP_H);
  s.visible = new Uint8Array(MAP_W * MAP_H);
  s.exploredFloor = 0;
  s.player.x = s.start.x; s.player.y = s.start.y; s.player.energy = 0;
  s.enemies = [];
  s.items = [];
  s.chests = [];

  const cells: Point[] = [];
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) if (s.grid[y * MAP_W + x] === FLOOR) cells.push({ x, y });
  s.floorCells = cells.length;
  const g = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H && s.grid[y * MAP_W + x] === FLOOR;
  const reserved = (p: Point) => (p.x === s.start.x && p.y === s.start.y) || (!!s.stairs && p.x === s.stairs.x && p.y === s.stairs.y)
    || (!!s.arena && (p.x - s.arena.x) ** 2 + (p.y - s.arena.y) ** 2 <= (s.arena.r + 1) ** 2);

  // Decor only in room corners whose diagonal is floor, so blocking it never cuts a path.
  for (const p of cells) {
    if (reserved(p) || !chance(r, 0.35)) continue;
    for (const [ax, ay, bx, by] of [[-1, 0, 0, -1], [1, 0, 0, -1], [-1, 0, 0, 1], [1, 0, 0, 1]]) {
      if (!g(p.x + ax, p.y + ay) && !g(p.x + bx, p.y + by) && g(p.x - ax, p.y - ay) && g(p.x - bx, p.y - by) && g(p.x - ax - bx, p.y - ay - by)) {
        s.decor[p.y * MAP_W + p.x] = pick(r, SPRITES.decor);
        break;
      }
    }
  }
  const free = (p: Point) => manhattan(p, s.start) >= 7 && isFloor(s, p.x, p.y) && !occupied(s, p.x, p.y) && !reserved(p);

  if (n === FLOORS) {
    const boss = spawn(s, 'lich', s.arena!.x, s.arena!.y);
    boss.awake = false;
    say(s, 'A cold presence fills this floor. The Lich is here.', 'boss');
  }
  const count = 3 + n + int(r, 0, 2);
  const pool = Object.values(ENEMIES).filter((d) => d.weight > 0 && d.minFloor <= n && d.maxFloor >= n);
  for (let i = 0; i < count; i++) {
    for (let tries = 0; tries < 30; tries++) {
      const p = pick(r, cells);
      if (!free(p)) continue;
      const e = spawn(s, weighted(r, pool, (d) => d.weight).kind, p.x, p.y);
      if (n >= 3 && chance(r, ELITE_CHANCE)) makeElite(e);
      break;
    }
  }
  const itemPool = Object.values(ITEMS).filter((d) => d.minFloor <= n);
  const loot = 2 + int(r, 0, 2) + (n % 3 === 0 ? 1 : 0);
  for (let i = 0; i < loot; i++) {
    for (let tries = 0; tries < 30; tries++) {
      const p = pick(r, cells);
      if (!isFloor(s, p.x, p.y) || reserved(p) || s.items.some((it) => it.x === p.x && it.y === p.y)) continue;
      s.items.push({ id: s.nextId++, kind: weighted(r, itemPool, (d) => d.weight).kind, x: p.x, y: p.y });
      break;
    }
  }
  const chests = n < FLOORS ? int(r, 0, 1) + (n >= 4 ? int(r, 0, 1) : 0) : 0;
  for (let i = 0; i < chests; i++) {
    for (let tries = 0; tries < 30; tries++) {
      const p = pick(r, cells);
      if (!free(p) || s.items.some((it) => it.x === p.x && it.y === p.y)) continue;
      s.chests.push({ id: s.nextId++, x: p.x, y: p.y, mimic: n >= 3 && chance(r, 0.18) });
      break;
    }
  }
  updateFov(s);
}

function spawn(s: GameState, kind: EnemyKind, x: number, y: number): Actor {
  const d = ENEMIES[kind];
  const k = s.knobs;
  const f = s.floor - 1;
  const hp = Math.max(1, Math.round(d.hp * (1 + HP_GROWTH * k.floorScale * f) * k.hpMult));
  const e: Actor = {
    id: s.nextId++, kind, name: d.name, sprite: d.sprite, x, y, hp, maxHp: hp,
    atk: d.atk * (1 + ATK_GROWTH * k.floorScale * f) * k.dmgMult, def: d.def, speed: d.speed,
    energy: int(s.rng, 0, 99), ai: d.ai, awake: false, cooldown: 0, xp: Math.round(d.xp * (1 + 0.15 * f)),
    elite: false, aim: null, phase: 1,
  };
  s.enemies.push(e);
  return e;
}

function makeElite(e: Actor) {
  e.elite = true;
  e.name = `elite ${e.name}`;
  e.maxHp = e.hp = Math.round(e.hp * 1.7);
  e.atk *= 1.3;
  e.xp *= 2;
}

/**
 * FOV cache. Sight depends only on the player's cell and the floor's grid (decor never blocks
 * sight), so each cell's lit set is computed once per floor and replayed on revisits.
 */
interface FovCache { lit: Int32Array; count: number; x: number; y: number; grid: Uint8Array; memo: Map<number, Int32Array>; explored: Uint8Array }
const fovCache = new WeakMap<GameState, FovCache>();
const scratchExplored = new Uint8Array(MAP_W * MAP_H);

export function updateFov(s: GameState, force = false) {
  let c = fovCache.get(s);
  if (!c || c.grid !== s.grid) {
    c = { lit: new Int32Array(s.w * s.h), count: 0, x: -1, y: -1, grid: s.grid, memo: new Map(), explored: s.explored };
    fovCache.set(s, c);
    s.visible.fill(0);
  }
  if (!force && c.x === s.player.x && c.y === s.player.y) return;
  for (let i = 0; i < c.count; i++) s.visible[c.lit[i]] = 0;
  const key = s.player.y * s.w + s.player.x;
  let cells = c.memo.get(key);
  if (!cells) {
    scratchExplored.fill(1); // castGrid only needs to mark; exploration is applied below
    const r = castGrid(s.grid, s.w, s.h, s.player.x, s.player.y, VIEW_RADIUS, s.visible, c.lit, 0, scratchExplored);
    cells = c.lit.slice(0, r.count);
    c.memo.set(key, cells);
    for (let i = 0; i < cells.length; i++) s.visible[cells[i]] = 0;
  }
  let newFloor = 0;
  for (let i = 0; i < cells.length; i++) {
    const idx = cells[i];
    s.visible[idx] = 1;
    c.lit[i] = idx;
    if (!s.explored[idx]) { s.explored[idx] = 1; if (s.grid[idx] === FLOOR) newFloor++; }
  }
  c.count = cells.length; c.x = s.player.x; c.y = s.player.y;
  s.exploredFloor += newFloor;
}

/** Double BFS: farthest cell from any floor cell, then farthest from that (start, exit). */
function farthestPair(grid: Uint8Array, w: number, h: number): { a: Point; b: Point } {
  const far = (d: Int32Array) => { let bi = 0, bd = -1; for (let i = 0; i < d.length; i++) if (d[i] > bd) { bd = d[i]; bi = i; } return { x: bi % w, y: (bi / w) | 0 }; };
  const first = grid.indexOf(FLOOR);
  const a = far(bfs(grid, w, h, { x: first % w, y: (first / w) | 0 }));
  return { a, b: far(bfs(grid, w, h, a)) };
}

export const canSee = (s: GameState, x: number, y: number) => s.visible[y * s.w + x] === 1;

function damage(s: GameState, atk: number, def: number, crit: boolean): number {
  const roll = atk * (0.8 + 0.4 * next(s.rng)) * (crit ? 1.75 : 1);
  return Math.max(1, Math.round(roll - def));
}

function killEnemy(s: GameState, e: Actor, ev: GameEvent[], how: string) {
  s.kills++;
  if (e.elite) s.stats.elites++;
  ev.push({ t: 'die', id: e.id, kind: e.kind, x: e.x, y: e.y, elite: e.elite });
  say(s, `You slay the ${e.name}${how}.`, 'good');
  gainXp(s, e.xp, ev);
  if (e.kind === 'mimic' || e.elite || chance(s.rng, 0.35)) {
    const amount = int(s.rng, 1, 2 + s.floor) * (e.kind === 'mimic' ? 4 : e.elite ? 2 : 1);
    s.gold += amount;
    ev.push({ t: 'gold', amount, x: e.x, y: e.y });
  }
  if (e.elite && !s.items.some((it) => it.x === e.x && it.y === e.y)) {
    const pool = Object.values(ITEMS).filter((d) => d.minFloor <= s.floor + 1);
    s.items.push({ id: s.nextId++, kind: weighted(s.rng, pool, (d) => d.weight).kind, x: e.x, y: e.y });
    say(s, 'The elite drops something.', 'loot');
  }
  if (e.kind === 'lich') {
    s.status = 'won';
    say(s, 'The Lich crumbles to dust. The depths are quiet. You win!', 'boss');
    ev.push({ t: 'won' });
  }
}

function playerAttack(s: GameState, e: Actor, ev: GameEvent[]) {
  const p = s.player;
  const crit = chance(s.rng, p.crit);
  const dmg = damage(s, p.atk, e.def, crit);
  e.hp -= dmg;
  e.awake = true;
  s.stats.damageDealt += dmg;
  const dx = e.x - p.x, dy = e.y - p.y;
  ev.push({ t: 'bump', id: p.id, dx, dy });
  ev.push({ t: 'hit', src: p.id, dst: e.id, dmg, crit, x: e.x, y: e.y, dx, dy });
  if (p.lifesteal > 0 && p.hp < p.maxHp) {
    const heal = Math.min(p.maxHp - p.hp, Math.max(1, Math.round(dmg * p.lifesteal)));
    p.hp += heal;
    ev.push({ t: 'heal', id: p.id, amount: heal, x: p.x, y: p.y });
  }
  if (e.hp <= 0) killEnemy(s, e, ev, crit ? ' with a critical blow' : '');
  else say(s, `You hit the ${e.name} for ${dmg}${crit ? ' (critical)' : ''}.`);
}

function gainXp(s: GameState, xp: number, ev: GameEvent[]) {
  const p = s.player;
  p.xp += xp;
  p.xpTotal += xp;
  while (p.xp >= p.xpNext) {
    p.xp -= p.xpNext;
    p.level++;
    p.xpNext = 10 + (p.level - 1) * 8;
    p.maxHp += 6;
    p.baseAtk += 1;
    if (p.level % 3 === 0) p.baseDef += 1;
    p.hp = Math.min(p.maxHp, p.hp + 6 + Math.round(p.maxHp * 0.2));
    recalc(p);
    say(s, `You reach level ${p.level}. You feel stronger.`, 'level');
    ev.push({ t: 'levelup', level: p.level });
  }
}

function recalc(p: Player) {
  p.atk = p.baseAtk + (p.weapon ? ITEMS[p.weapon].power : 0);
  p.def = p.baseDef + (p.armor ? ITEMS[p.armor].power : 0);
}

function killPlayer(s: GameState, by: string, ev: GameEvent[]) {
  if (s.status !== 'playing') return;
  s.player.hp = 0;
  s.status = 'dead';
  s.killedBy = by;
  say(s, `You were killed by ${by} on floor ${s.floor}.`, 'bad');
  ev.push({ t: 'playerDied', by });
}

function hurtPlayer(s: GameState, e: Actor, raw: number, ev: GameEvent[], verb: string, melee: boolean) {
  const p = s.player;
  const crit = chance(s.rng, 0.05);
  const dmg = damage(s, raw, p.def, crit);
  p.hp -= dmg;
  s.stats.damageTaken += dmg;
  ev.push({ t: 'hit', src: e.id, dst: p.id, dmg, crit, x: p.x, y: p.y, dx: Math.sign(p.x - e.x), dy: Math.sign(p.y - e.y) });
  say(s, `The ${e.name} ${verb} you for ${dmg}.`, 'bad');
  if (p.hp <= 0) { killPlayer(s, `the ${e.name}`, ev); return; }
  if (melee && e.kind === 'spider') {
    p.poison = Math.max(p.poison, 4);
    say(s, 'You are poisoned!', 'bad');
  }
  if (melee && p.thorns > 0 && e.hp > 0) {
    e.hp -= p.thorns;
    ev.push({ t: 'hit', src: p.id, dst: e.id, dmg: p.thorns, crit: false, x: e.x, y: e.y, dx: Math.sign(e.x - p.x), dy: Math.sign(e.y - p.y) });
    if (e.hp <= 0) killEnemy(s, e, ev, ' with thorns');
  }
}

/** Applies one player intent and, if it took a turn, lets every enemy act. Returns what happened. */
export function act(s: GameState, intent: Intent): GameEvent[] {
  const ev: GameEvent[] = [];
  if (s.status !== 'playing') return ev;
  const p = s.player;

  if (s.pendingBoons) {
    if (intent.type !== 'boon') return ev;
    const kind = s.pendingBoons[Math.max(0, Math.min(s.pendingBoons.length - 1, intent.index))];
    applyBoon(s, kind, ev);
    s.pendingBoons = null;
    return ev;
  }

  let took = false;
  if (intent.type === 'move') {
    const nx = p.x + intent.dx, ny = p.y + intent.dy;
    const e = enemyAt(s, nx, ny);
    const chest = chestAt(s, nx, ny);
    if (e) { playerAttack(s, e, ev); took = true; }
    else if (chest) { openChest(s, chest, ev); took = true; }
    else if (isFloor(s, nx, ny)) {
      ev.push({ t: 'move', id: p.id, fromX: p.x, fromY: p.y, x: nx, y: ny });
      p.x = nx; p.y = ny;
      took = true;
      pickup(s, ev);
      if (s.stairs && nx === s.stairs.x && ny === s.stairs.y) {
        say(s, 'Stairs lead down. Press Space or > to descend.', 'info');
        ev.push({ t: 'onStairs' });
      }
    } else ev.push({ t: 'blocked' });
  } else if (intent.type === 'wait') {
    took = true;
  } else if (intent.type === 'use') {
    took = useItem(s, intent.slot, ev);
  } else if (intent.type === 'descend') {
    if (s.stairs && p.x === s.stairs.x && p.y === s.stairs.y) {
      enterFloor(s, s.floor + 1);
      say(s, `Floor ${s.floor}. ${s.floor === FLOORS ? 'The air is freezing.' : 'The dark goes deeper.'}`, s.floor === FLOORS ? 'boss' : 'info');
      ev.push({ t: 'descend', floor: s.floor });
      offerBoons(s, ev);
      s.turn++;
      return ev;
    }
    say(s, 'There are no stairs here.');
  }
  if (!took || s.status !== 'playing') { if (took) s.turn++; return ev; }

  s.turn++;
  s.floorTurn++;
  if (s.turn % p.regenEvery === 0 && p.hp < p.maxHp && p.poison === 0) p.hp++;
  if (p.poison > 0) {
    const dmg = 1 + (s.floor >= 6 ? 1 : 0);
    p.poison--;
    p.hp -= dmg;
    s.stats.damageTaken += dmg;
    ev.push({ t: 'poison', dmg, x: p.x, y: p.y });
    if (p.hp <= 0) { killPlayer(s, 'poison', ev); return ev; }
  }
  enemiesAct(s, ev);
  updateFov(s);
  return ev;
}

// ---------------- boons, chests, items ----------------

function offerBoons(s: GameState, ev: GameEvent[]) {
  const pool = (Object.keys(BOONS) as BoonKind[]).filter((k) => BOONS[k].stackable || !s.boons.includes(k));
  const options: BoonKind[] = [];
  while (options.length < 3 && options.length < pool.length) {
    const k = pick(s.rng, pool);
    if (!options.includes(k)) options.push(k);
  }
  s.pendingBoons = options;
  ev.push({ t: 'boons', options });
}

function applyBoon(s: GameState, kind: BoonKind, ev: GameEvent[]) {
  const p = s.player;
  s.boons.push(kind);
  switch (kind) {
    case 'vigor': p.maxHp += 10; p.hp = Math.min(p.maxHp, p.hp + 10); break;
    case 'might': p.baseAtk += 2; break;
    case 'guard': p.baseDef += 1; break;
    case 'lifesteal': p.lifesteal += 0.2; break;
    case 'keen': p.crit += 0.12; break;
    case 'flask': for (let i = 0; i < 2 && p.inventory.length < INVENTORY_SIZE; i++) p.inventory.push('potion'); break;
    case 'thorns': p.thorns += 3; break;
    case 'regen': p.regenEvery = 4; break;
  }
  recalc(p);
  say(s, `Boon: ${BOONS[kind].name}. ${BOONS[kind].desc}`, 'level');
  ev.push({ t: 'boon', kind });
}

function openChest(s: GameState, c: Chest, ev: GameEvent[]) {
  s.chests = s.chests.filter((x) => x !== c);
  s.stats.chests++;
  ev.push({ t: 'chest', x: c.x, y: c.y, mimic: c.mimic });
  if (c.mimic) {
    const m = spawn(s, 'mimic', c.x, c.y);
    m.awake = true;
    m.energy = 0;
    say(s, 'The chest snaps open. It has teeth!', 'bad');
    return;
  }
  const amount = int(s.rng, 5, 10) + s.floor * 3;
  s.gold += amount;
  ev.push({ t: 'gold', amount, x: c.x, y: c.y });
  const pool = Object.values(ITEMS).filter((d) => d.minFloor <= s.floor + 1);
  s.items.push({ id: s.nextId++, kind: weighted(s.rng, pool, (d) => d.weight).kind, x: c.x, y: c.y });
  say(s, `The chest holds ${amount} gold and something else.`, 'loot');
}

/** True if wearing this item would improve on the current slot. */
export function isUpgrade(p: Player, kind: ItemKind): boolean {
  const d = ITEMS[kind];
  if (d.type === 'weapon') return !p.weapon || ITEMS[p.weapon].power < d.power;
  if (d.type === 'armor') return !p.armor || ITEMS[p.armor].power < d.power;
  return false;
}

/** Would stepping on this item take it? (Upgrades always; consumables if the pack has room.) */
export function wouldTake(p: Player, kind: ItemKind): boolean {
  const t = ITEMS[kind].type;
  return t === 'weapon' || t === 'armor' ? isUpgrade(p, kind) : p.inventory.length < INVENTORY_SIZE;
}

function pickup(s: GameState, ev: GameEvent[]) {
  const p = s.player;
  const i = s.items.findIndex((it) => it.x === p.x && it.y === p.y);
  if (i < 0) return;
  const it = s.items[i];
  const d = ITEMS[it.kind];
  // Gear that beats what you wear is equipped on the spot; weaker gear stays on the floor.
  if (d.type === 'weapon' || d.type === 'armor') {
    if (!isUpgrade(p, it.kind)) { say(s, `You step over a ${d.name}; yours is better.`); return; }
    s.items.splice(i, 1);
    s.stats.itemsFound++;
    equip(s, it.kind, ev);
    return;
  }
  if (p.inventory.length >= INVENTORY_SIZE) { say(s, `Your pack is full; you leave the ${d.name}.`); return; }
  s.items.splice(i, 1);
  s.stats.itemsFound++;
  p.inventory.push(it.kind);
  say(s, `You pick up a ${d.name}.`, 'loot');
  ev.push({ t: 'pickup', kind: it.kind });
}

function equip(s: GameState, kind: ItemKind, ev: GameEvent[]) {
  const p = s.player;
  const d = ITEMS[kind];
  const old = d.type === 'weapon' ? p.weapon : p.armor;
  if (d.type === 'weapon') p.weapon = kind; else p.armor = kind;
  recalc(p);
  say(s, `You equip the ${d.name} (${d.desc})${old ? ` and toss aside the ${ITEMS[old].name}` : ''}.`, 'loot');
  ev.push({ t: 'equip', kind });
}

function useItem(s: GameState, slot: number, ev: GameEvent[]): boolean {
  const p = s.player;
  const kind = p.inventory[slot];
  if (!kind) return false;
  const d = ITEMS[kind];
  p.inventory.splice(slot, 1);
  if (d.type === 'potion') {
    const amount = Math.min(p.maxHp - p.hp, Math.ceil(p.maxHp * d.power));
    p.hp += amount;
    p.poison = 0;
    s.stats.potionsUsed++;
    say(s, `You drink the ${d.name} and recover ${amount} HP.`, 'good');
    ev.push({ t: 'heal', id: p.id, amount, x: p.x, y: p.y });
  } else if (kind === 'scroll-map') {
    for (let i = 0; i < s.grid.length; i++) if (s.grid[i] === FLOOR) {
      if (!s.explored[i]) { s.explored[i] = 1; s.exploredFloor++; }
      const x = i % s.w, y = (i / s.w) | 0;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < s.w && ny < s.h) s.explored[ny * s.w + nx] = 1;
      }
    }
    s.exploredFloor = 0;
    for (let i = 0; i < s.grid.length; i++) if (s.explored[i] && s.grid[i] === FLOOR) s.exploredFloor++;
    say(s, 'The scroll burns away. The floor plan glows in your mind.', 'good');
    ev.push({ t: 'reveal' });
  } else if (kind === 'scroll-tele') {
    let best: Point | null = null;
    for (let tries = 0; tries < 60; tries++) {
      const x = int(s.rng, 1, s.w - 2), y = int(s.rng, 1, s.h - 2);
      if (!isFloor(s, x, y) || occupied(s, x, y)) continue;
      if (!best || manhattan({ x, y }, p) > manhattan(best, p)) best = { x, y };
    }
    if (best) { p.x = best.x; p.y = best.y; }
    updateFov(s, true);
    say(s, 'Space folds. You are somewhere else.', 'good');
    ev.push({ t: 'blink', x: p.x, y: p.y });
  } else {
    equip(s, kind, ev);
  }
  return true;
}

// ---------------- enemy AI ----------------

let fieldBuf = new Int16Array(0);
let queueBuf = new Int32Array(0);

/** BFS distance from the player over walkable cells (enemies ignored), shared by every chaser this turn. */
function distanceField(s: GameState): Int16Array {
  const n = s.w * s.h;
  if (fieldBuf.length !== n) { fieldBuf = new Int16Array(n); queueBuf = new Int32Array(n); }
  const d = fieldBuf, q = queueBuf;
  d.fill(-1);
  let head = 0, tail = 0;
  const start = s.player.y * s.w + s.player.x;
  d[start] = 0; q[tail++] = start;
  while (head < tail) {
    const c = q[head++];
    const x = c % s.w, y = (c / s.w) | 0;
    const dc = d[c] + 1;
    if (dc > 24) continue;
    if (x > 0) visit(c - 1);
    if (x < s.w - 1) visit(c + 1);
    if (y > 0) visit(c - s.w);
    if (y < s.h - 1) visit(c + s.w);
    function visit(nb: number) {
      if (d[nb] >= 0 || s.grid[nb] !== FLOOR || s.decor[nb] >= 0) return;
      d[nb] = dc;
      q[tail++] = nb;
    }
  }
  return d;
}

function enemiesAct(s: GameState, ev: GameEvent[]) {
  let field: Int16Array | null = null;
  const dist = () => (field ??= distanceField(s));
  for (let i = 0; i < s.enemies.length; i++) {
    const e = s.enemies[i];
    if (e.hp <= 0) continue;
    e.energy += e.speed;
    while (e.energy >= 100 && s.status === 'playing' && e.hp > 0) {
      e.energy -= 100;
      enemyTurn(s, e, dist, ev);
    }
  }
  s.enemies = s.enemies.filter((e) => e.hp > 0);
}

function stepToward(s: GameState, e: Actor, dist: () => Int16Array, ev: GameEvent[], away = false): boolean {
  const d = dist();
  const here = d[e.y * s.w + e.x];
  let bx = 0, by = 0, found = false, bestD = here < 0 ? (away ? -1 : 1e9) : here;
  for (const [dx, dy] of DIRS) {
    const nx = e.x + dx, ny = e.y + dy;
    if (!isFloor(s, nx, ny) || occupied(s, nx, ny)) continue;
    const nd = d[ny * s.w + nx];
    if (nd < 0) continue;
    if (away ? nd > bestD : nd < bestD) { bestD = nd; bx = dx; by = dy; found = true; }
  }
  if (!found) {
    if (here >= 0 || away) return false;
    // Out of the field's range: greedy step toward the player.
    const sx = Math.sign(s.player.x - e.x), sy = Math.sign(s.player.y - e.y);
    for (const [mx, my] of sx && sy ? [[sx, 0], [0, sy]] : [[sx, sy]]) {
      if ((mx || my) && isFloor(s, e.x + mx, e.y + my) && !occupied(s, e.x + mx, e.y + my)) { bx = mx; by = my; found = true; break; }
    }
    if (!found) return false;
  }
  ev.push({ t: 'move', id: e.id, fromX: e.x, fromY: e.y, x: e.x + bx, y: e.y + by });
  e.x += bx; e.y += by;
  return true;
}

function randomStep(s: GameState, e: Actor, ev: GameEvent[]) {
  const [dx, dy] = pick(s.rng, DIRS);
  if (!isFloor(s, e.x + dx, e.y + dy) || occupied(s, e.x + dx, e.y + dy)) return;
  ev.push({ t: 'move', id: e.id, fromX: e.x, fromY: e.y, x: e.x + dx, y: e.y + dy });
  e.x += dx; e.y += dy;
}

function melee(s: GameState, e: Actor, ev: GameEvent[]) {
  ev.push({ t: 'bump', id: e.id, dx: s.player.x - e.x, dy: s.player.y - e.y });
  hurtPlayer(s, e, e.atk, ev, e.kind === 'spider' ? 'bites' : e.kind === 'brute' ? 'smashes' : e.kind === 'mimic' ? 'chomps' : 'hits', true);
}

const opaqueFn = (s: GameState) => (x: number, y: number) => isOpaque(s, x, y);

function enemyTurn(s: GameState, e: Actor, dist: () => Int16Array, ev: GameEvent[]) {
  const p = s.player;
  const d = manhattan(e, p);
  const def = ENEMIES[e.kind as EnemyKind];
  const sees = d <= def.sight && lineOfSight(e.x, e.y, p.x, p.y, opaqueFn(s));
  if (!e.awake) {
    if (e.ai === 'ambusher' ? d <= 2 : sees) {
      e.awake = true;
      ev.push({ t: 'notice', id: e.id, x: e.x, y: e.y });
      if (e.ai === 'ambusher') say(s, `A ${e.name} drops from the ceiling!`, 'bad');
      if (e.ai === 'boss') say(s, '"Another one for my collection," hisses the Lich.', 'boss');
      return; // noticing costs the turn: the player always gets to react
    }
    if (e.ai === 'erratic' && chance(s.rng, 0.3)) randomStep(s, e, ev);
    return;
  }
  if (d > 16 && !sees && e.ai !== 'boss') { e.awake = false; e.aim = null; return; } // lost track
  if (e.cooldown > 0) e.cooldown--;

  if (e.ai === 'erratic') {
    if (d === 1 && chance(s.rng, 0.7)) melee(s, e, ev);
    else if (chance(s.rng, 0.4)) randomStep(s, e, ev);
    else stepToward(s, e, dist, ev);
    return;
  }
  if (e.ai === 'ranged' || e.ai === 'boss') {
    const range = def.range ?? 5;
    if (e.ai === 'boss') {
      if (e.phase === 1 && e.hp <= e.maxHp / 2) {
        e.phase = 2;
        e.aim = null;
        ev.push({ t: 'phase', id: e.id, x: e.x, y: e.y });
        say(s, 'The Lich shrieks and tears at the dark. Phase two!', 'boss');
        bossBlink(s, e, ev);
        return;
      }
      if (e.cooldown === 0 && !e.aim && chance(s.rng, e.phase === 2 ? 0.4 : 0.22) && s.enemies.length < 14) {
        summon(s, e, ev);
        if (e.phase === 2) summon(s, e, ev);
        e.cooldown = e.phase === 2 ? 3 : 5;
        return;
      }
      if (e.phase === 2 && d <= 2 && e.cooldown === 0 && chance(s.rng, 0.35)) { bossBlink(s, e, ev); return; }
    }
    // Telegraph: aim this turn, fire next turn if the target is still in sight.
    if (e.aim) {
      e.aim = null;
      if (sees && d <= range + 1) {
        ev.push({ t: 'shot', src: e.id, fromX: e.x, fromY: e.y, x: p.x, y: p.y, bolt: e.ai === 'boss' });
        hurtPlayer(s, e, e.atk * (e.ai === 'boss' ? (e.phase === 2 ? 1.25 : 1) : 0.9), ev, e.ai === 'boss' ? 'blasts' : 'shoots', false);
      } else {
        say(s, `The ${e.name}'s shot goes wide as you slip out of sight.`);
      }
      return;
    }
    if (d === 1) { melee(s, e, ev); return; }
    if (sees && d <= range) {
      if (d <= 2 && e.ai === 'ranged' && chance(s.rng, 0.5) && stepToward(s, e, dist, ev, true)) return;
      e.aim = { x: p.x, y: p.y };
      ev.push({ t: 'aim', id: e.id, x: p.x, y: p.y });
      return;
    }
    if (e.ai === 'boss' && s.arena && manhattan(e, s.arena) > s.arena.r) { stepTo(s, e, s.arena, ev); return; }
    stepToward(s, e, dist, ev);
    return;
  }
  if (d === 1) melee(s, e, ev);
  else stepToward(s, e, dist, ev);
}

function stepTo(s: GameState, e: Actor, t: Point, ev: GameEvent[]) {
  const sx = Math.sign(t.x - e.x), sy = Math.sign(t.y - e.y);
  for (const [mx, my] of [[sx, 0], [0, sy]]) {
    if ((mx || my) && isFloor(s, e.x + mx, e.y + my) && !occupied(s, e.x + mx, e.y + my)) {
      ev.push({ t: 'move', id: e.id, fromX: e.x, fromY: e.y, x: e.x + mx, y: e.y + my });
      e.x += mx; e.y += my;
      return;
    }
  }
}

function bossBlink(s: GameState, e: Actor, ev: GameEvent[]) {
  const a = s.arena ?? { x: e.x, y: e.y, r: 5 };
  for (let tries = 0; tries < 40; tries++) {
    const x = a.x + int(s.rng, -a.r, a.r), y = a.y + int(s.rng, -a.r, a.r);
    if (!isFloor(s, x, y) || occupied(s, x, y) || manhattan({ x, y }, s.player) < 4) continue;
    ev.push({ t: 'teleport', id: e.id, fromX: e.x, fromY: e.y, x, y });
    e.x = x; e.y = y;
    e.cooldown = 4;
    return;
  }
}

function summon(s: GameState, boss: Actor, ev: GameEvent[]) {
  for (const [dx, dy] of DIRS) {
    const x = boss.x + dx, y = boss.y + dy;
    if (!isFloor(s, x, y) || occupied(s, x, y)) continue;
    const kind: EnemyKind = chance(s.rng, 0.5) ? 'rat' : 'bat';
    const e = spawn(s, kind, x, y);
    e.awake = true;
    e.energy = 0;
    ev.push({ t: 'summon', id: e.id, x, y });
    say(s, `The Lich raises a ${e.name}!`, 'boss');
    return;
  }
}

/** What an enemy is about to do, for tooltips (reads state only). */
export function enemyIntent(s: GameState, e: Actor): string {
  if (!e.awake) return e.ai === 'ambusher' ? 'lurking' : 'asleep';
  if (e.aim) return 'aiming at you: step out of sight!';
  const d = manhattan(e, s.player);
  if (e.ai === 'boss') return e.phase === 2 ? 'enraged: blinking and summoning' : 'casting bolts, raising the dead';
  if (e.ai === 'ranged') return d <= 5 ? 'taking aim soon' : 'closing to bow range';
  if (e.ai === 'erratic') return 'fluttering about';
  if (e.speed < 100) return 'oozing toward you (slow)';
  return d === 1 ? 'about to attack' : 'hunting you';
}

/** Compact fingerprint of the run for determinism tests. */
export function stateHash(s: GameState): string {
  let h = 0x811c9dc5;
  const mix = (v: number) => { h ^= v & 0xffff; h = Math.imul(h, 0x01000193); };
  mix(s.floor); mix(s.turn); mix(s.player.x); mix(s.player.y); mix(s.player.hp); mix(s.kills); mix(s.gold); mix(s.rng.s);
  for (const e of s.enemies) { mix(e.x); mix(e.y); mix(e.hp); }
  return (h >>> 0).toString(16);
}
