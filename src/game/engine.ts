import { generateBsp } from '../gen/bsp.ts';
import { deriveSeed } from '../gen/rng.ts';
import { FLOOR } from '../gen/types.ts';
import { analyzeMap, type Point } from '../analysis/metrics.ts';
import { ENEMIES, FLOORS, INVENTORY_SIZE, ITEMS, MAP_H, MAP_W, VIEW_RADIUS, type AiKind, type EnemyKind, type ItemKind } from './content.ts';
import { chance, int, makeRng, next, pick, weighted, type Rng } from './rng.ts';
import { lineOfSight, shadowcast } from './fov.ts';

/**
 * The rules engine. It is the game AND the headless balance sim: the renderer and the bot
 * both drive it with the same intents, and it reports what happened as events.
 * No DOM, no timers, no Math.random: (seed, intents) -> identical state.
 */
export interface Knobs { hpMult: number; dmgMult: number; floorScale: number }
export const DEFAULT_KNOBS: Knobs = { hpMult: 1, dmgMult: 1, floorScale: 1 };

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
}

export interface FloorItem { id: number; kind: ItemKind; x: number; y: number }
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
  explored: Uint8Array;
  visible: Uint8Array;
  start: Point;
  stairs: Point | null;
  player: Player;
  enemies: Actor[];
  items: FloorItem[];
  status: 'playing' | 'dead' | 'won';
  killedBy: string | null;
  kills: number;
  nextId: number;
  log: LogLine[];
  floorTurn: number;
  /** Per-floor generation time is measured by the caller; the engine stays clock-free. */
  stats: { damageDealt: number; damageTaken: number; potionsUsed: number; itemsFound: number; deepest: number };
}

export type Intent =
  | { type: 'move'; dx: number; dy: number }
  | { type: 'wait' }
  | { type: 'use'; slot: number }
  | { type: 'descend' };

export type GameEvent =
  | { t: 'move'; id: number; fromX: number; fromY: number; x: number; y: number }
  | { t: 'bump'; id: number; dx: number; dy: number }
  | { t: 'hit'; src: number; dst: number; dmg: number; crit: boolean; x: number; y: number }
  | { t: 'shot'; src: number; fromX: number; fromY: number; x: number; y: number; bolt: boolean }
  | { t: 'die'; id: number; kind: string; x: number; y: number }
  | { t: 'heal'; id: number; amount: number; x: number; y: number }
  | { t: 'pickup'; kind: ItemKind }
  | { t: 'equip'; kind: ItemKind }
  | { t: 'levelup'; level: number }
  | { t: 'notice'; id: number; x: number; y: number }
  | { t: 'summon'; id: number; x: number; y: number }
  | { t: 'descend'; floor: number }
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

export const manhattan = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export function newRun(seed: number, knobs: Knobs = DEFAULT_KNOBS): GameState {
  const player: Player = {
    id: 1, kind: 'player', name: 'you', sprite: 97, x: 0, y: 0, hp: 30, maxHp: 30, atk: 3, def: 0, speed: 100, energy: 0,
    ai: 'player', awake: true, cooldown: 0, xp: 0, level: 1, xpTotal: 0, xpNext: 10, baseAtk: 3, baseDef: 0,
    inventory: ['potion'], weapon: null, armor: null,
  };
  const s: GameState = {
    seed: seed >>> 0, knobs, floor: 0, turn: 0, rng: makeRng(deriveSeed(seed, 101)), w: MAP_W, h: MAP_H,
    grid: new Uint8Array(0), explored: new Uint8Array(0), visible: new Uint8Array(0),
    start: { x: 0, y: 0 }, stairs: null, player, enemies: [], items: [], status: 'playing', killedBy: null,
    kills: 0, nextId: 2, log: [], floorTurn: 0,
    stats: { damageDealt: 0, damageTaken: 0, potionsUsed: 0, itemsFound: 0, deepest: 1 },
  };
  enterFloor(s, 1);
  say(s, 'You descend into the depths. Find the stairs; ten floors below waits the Lich.', 'info');
  return s;
}

export const isFloor = (s: GameState, x: number, y: number) => x >= 0 && y >= 0 && x < s.w && y < s.h && s.grid[y * s.w + x] === FLOOR;
const opaque = (s: GameState) => (x: number, y: number) => !isFloor(s, x, y);
export const enemyAt = (s: GameState, x: number, y: number) => s.enemies.find((e) => e.x === x && e.y === y && e.hp > 0);
const occupied = (s: GameState, x: number, y: number) => (s.player.x === x && s.player.y === y) || !!enemyAt(s, x, y);

function say(s: GameState, text: string, kind: LogKind = 'info') {
  s.log.push({ text, kind, turn: s.turn });
  if (s.log.length > MAX_LOG) s.log.shift();
}

/** Builds floor `n`: BSP map, start/stairs as the double-BFS farthest pair, then enemies and loot. */
export function enterFloor(s: GameState, n: number) {
  s.floor = n;
  s.stats.deepest = Math.max(s.stats.deepest, n);
  s.floorTurn = 0;
  const map = generateBsp(deriveSeed(s.seed, n), MAP_W, MAP_H);
  s.grid = map.grid;
  s.explored = new Uint8Array(MAP_W * MAP_H);
  s.visible = new Uint8Array(MAP_W * MAP_H);
  const m = analyzeMap(map.grid, MAP_W, MAP_H);
  s.start = m.start!;
  s.stairs = n < FLOORS ? m.exit! : null;
  s.player.x = s.start.x; s.player.y = s.start.y; s.player.energy = 0;
  s.enemies = [];
  s.items = [];
  const r = s.rng;
  const cells: Point[] = [];
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) if (map.grid[y * MAP_W + x] === FLOOR) cells.push({ x, y });
  const free = (p: Point) => manhattan(p, s.start) >= 7 && !occupied(s, p.x, p.y) && !(s.stairs && p.x === s.stairs.x && p.y === s.stairs.y);

  if (n === FLOORS) {
    spawn(s, 'lich', m.exit!.x, m.exit!.y);
    say(s, 'A cold presence fills this floor. The Lich is here.', 'boss');
  }
  const count = 3 + n + int(r, 0, 2);
  const pool = Object.values(ENEMIES).filter((d) => d.weight > 0 && d.minFloor <= n && d.maxFloor >= n);
  for (let i = 0; i < count; i++) {
    for (let tries = 0; tries < 30; tries++) {
      const p = pick(r, cells);
      if (!free(p)) continue;
      spawn(s, weighted(r, pool, (d) => d.weight).kind, p.x, p.y);
      break;
    }
  }
  const itemPool = Object.values(ITEMS).filter((d) => d.minFloor <= n);
  const loot = 2 + int(r, 0, 2) + (n % 3 === 0 ? 1 : 0);
  for (let i = 0; i < loot; i++) {
    for (let tries = 0; tries < 30; tries++) {
      const p = pick(r, cells);
      if (s.items.some((it) => it.x === p.x && it.y === p.y) || (s.stairs && p.x === s.stairs.x && p.y === s.stairs.y)) continue;
      s.items.push({ id: s.nextId++, kind: weighted(r, itemPool, (d) => d.weight).kind, x: p.x, y: p.y });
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
  };
  s.enemies.push(e);
  return e;
}

export function updateFov(s: GameState) {
  s.visible.fill(0);
  shadowcast(s.w, s.h, s.player.x, s.player.y, VIEW_RADIUS, opaque(s), (x, y) => {
    s.visible[y * s.w + x] = 1;
    s.explored[y * s.w + x] = 1;
  });
}

export const canSee = (s: GameState, x: number, y: number) => s.visible[y * s.w + x] === 1;

function damage(s: GameState, atk: number, def: number, crit: boolean): number {
  const roll = atk * (0.8 + 0.4 * next(s.rng)) * (crit ? 1.75 : 1);
  return Math.max(1, Math.round(roll - def));
}

function playerAttack(s: GameState, e: Actor, ev: GameEvent[]) {
  const p = s.player;
  const crit = chance(s.rng, 0.1);
  const dmg = damage(s, p.atk, e.def, crit);
  e.hp -= dmg;
  e.awake = true;
  s.stats.damageDealt += dmg;
  ev.push({ t: 'bump', id: p.id, dx: e.x - p.x, dy: e.y - p.y });
  ev.push({ t: 'hit', src: p.id, dst: e.id, dmg, crit, x: e.x, y: e.y });
  if (e.hp <= 0) {
    s.kills++;
    ev.push({ t: 'die', id: e.id, kind: e.kind, x: e.x, y: e.y });
    say(s, `You slay the ${e.name}${crit ? ' with a critical blow' : ''}.`, 'good');
    gainXp(s, e.xp, ev);
    if (e.kind === 'lich') {
      s.status = 'won';
      say(s, 'The Lich crumbles to dust. The depths are quiet. You win!', 'boss');
      ev.push({ t: 'won' });
    }
  } else {
    say(s, `You hit the ${e.name} for ${dmg}${crit ? ' (critical)' : ''}.`);
  }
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

function hurtPlayer(s: GameState, e: Actor, raw: number, ev: GameEvent[], verb: string) {
  const p = s.player;
  const crit = chance(s.rng, 0.05);
  const dmg = damage(s, raw, p.def, crit);
  p.hp -= dmg;
  s.stats.damageTaken += dmg;
  ev.push({ t: 'hit', src: e.id, dst: p.id, dmg, crit, x: p.x, y: p.y });
  say(s, `The ${e.name} ${verb} you for ${dmg}.`, 'bad');
  if (p.hp <= 0 && s.status === 'playing') {
    p.hp = 0;
    s.status = 'dead';
    s.killedBy = e.name;
    say(s, `You were killed by the ${e.name} on floor ${s.floor}.`, 'bad');
    ev.push({ t: 'playerDied', by: e.name });
  }
}

/** Applies one player intent and, if it took a turn, lets every enemy act. Returns what happened. */
export function act(s: GameState, intent: Intent): GameEvent[] {
  const ev: GameEvent[] = [];
  if (s.status !== 'playing') return ev;
  const p = s.player;
  let took = false;

  if (intent.type === 'move') {
    const nx = p.x + intent.dx, ny = p.y + intent.dy;
    const e = enemyAt(s, nx, ny);
    if (e) { playerAttack(s, e, ev); took = true; }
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
      s.turn++;
      return ev;
    }
    say(s, 'There are no stairs here.');
  }
  if (!took || s.status !== 'playing') { if (took) s.turn++; return ev; }

  s.turn++;
  s.floorTurn++;
  if (s.turn % 9 === 0 && p.hp < p.maxHp) p.hp++;
  enemiesAct(s, ev);
  updateFov(s);
  return ev;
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
    s.stats.potionsUsed++;
    say(s, `You drink the ${d.name} and recover ${amount} HP.`, 'good');
    ev.push({ t: 'heal', id: p.id, amount, x: p.x, y: p.y });
  } else if (kind === 'scroll-map') {
    for (let i = 0; i < s.grid.length; i++) if (s.grid[i] === FLOOR) {
      s.explored[i] = 1;
      const x = i % s.w, y = (i / s.w) | 0;
      for (const [dx, dy] of DIRS) if (!isFloor(s, x + dx, y + dy) && x + dx >= 0 && y + dy >= 0 && x + dx < s.w && y + dy < s.h) s.explored[(y + dy) * s.w + x + dx] = 1;
    }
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
    say(s, 'Space folds. You are somewhere else.', 'good');
    ev.push({ t: 'blink', x: p.x, y: p.y });
  } else {
    equip(s, kind, ev);
  }
  return true;
}

// ---------------- enemy AI ----------------

/** BFS distance from the player over floor (enemies ignored), shared by every chaser this turn. */
function distanceField(s: GameState): Int16Array {
  const d = new Int16Array(s.w * s.h).fill(-1);
  const q = new Int32Array(s.w * s.h);
  let head = 0, tail = 0;
  const start = s.player.y * s.w + s.player.x;
  d[start] = 0; q[tail++] = start;
  while (head < tail) {
    const c = q[head++];
    const x = c % s.w, y = (c / s.w) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!isFloor(s, nx, ny)) continue;
      const n = ny * s.w + nx;
      if (d[n] >= 0) continue;
      d[n] = d[c] + 1;
      if (d[n] < 40) q[tail++] = n;
    }
  }
  return d;
}

function enemiesAct(s: GameState, ev: GameEvent[]) {
  let field: Int16Array | null = null;
  const dist = () => (field ??= distanceField(s));
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    e.energy += e.speed;
    while (e.energy >= 100 && s.status === 'playing') {
      e.energy -= 100;
      enemyTurn(s, e, dist, ev);
    }
  }
  s.enemies = s.enemies.filter((e) => e.hp > 0);
}

function stepToward(s: GameState, e: Actor, dist: () => Int16Array, ev: GameEvent[], away = false): boolean {
  const d = dist();
  const here = d[e.y * s.w + e.x];
  let best: [number, number] | null = null, bestD = here < 0 ? (away ? -1 : 1e9) : here;
  for (const [dx, dy] of DIRS) {
    const nx = e.x + dx, ny = e.y + dy;
    if (!isFloor(s, nx, ny) || occupied(s, nx, ny)) continue;
    const nd = d[ny * s.w + nx];
    if (nd < 0) continue;
    if (away ? nd > bestD : nd < bestD) { bestD = nd; best = [dx, dy]; }
  }
  if (!best) {
    if (here >= 0 || away) return false;
    // Out of the field's range: greedy step toward the player.
    const dx = Math.sign(s.player.x - e.x), dy = Math.sign(s.player.y - e.y);
    for (const [mx, my] of dx && dy ? [[dx, 0], [0, dy]] : [[dx, dy]]) {
      if (isFloor(s, e.x + mx, e.y + my) && !occupied(s, e.x + mx, e.y + my)) { best = [mx, my]; break; }
    }
    if (!best) return false;
  }
  ev.push({ t: 'move', id: e.id, fromX: e.x, fromY: e.y, x: e.x + best[0], y: e.y + best[1] });
  e.x += best[0]; e.y += best[1];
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
  hurtPlayer(s, e, e.atk, ev, e.kind === 'spider' ? 'bites' : e.kind === 'brute' ? 'smashes' : 'hits');
}

function enemyTurn(s: GameState, e: Actor, dist: () => Int16Array, ev: GameEvent[]) {
  const p = s.player;
  const d = manhattan(e, p);
  const def = ENEMIES[e.kind as EnemyKind];
  const sees = d <= def.sight && lineOfSight(e.x, e.y, p.x, p.y, opaque(s));
  if (!e.awake) {
    if (e.ai === 'ambusher' ? d <= 2 : sees) {
      e.awake = true;
      ev.push({ t: 'notice', id: e.id, x: e.x, y: e.y });
      if (e.ai === 'ambusher') say(s, `A ${e.name} drops from the ceiling!`, 'bad');
      if (e.ai === 'boss') say(s, '"Another one for my collection," hisses the Lich.', 'boss');
    } else {
      if (e.ai === 'erratic' && chance(s.rng, 0.3)) randomStep(s, e, ev);
      return;
    }
  }
  if (d > 16 && !sees) { e.awake = e.ai === 'boss'; return; } // lost track
  if (e.cooldown > 0) e.cooldown--;

  switch (e.ai) {
    case 'erratic':
      if (d === 1 && chance(s.rng, 0.7)) melee(s, e, ev);
      else if (chance(s.rng, 0.4)) randomStep(s, e, ev);
      else stepToward(s, e, dist, ev);
      return;
    case 'ranged':
    case 'boss': {
      const range = def.range ?? 5;
      if (e.ai === 'boss' && e.cooldown === 0 && chance(s.rng, 0.25) && s.enemies.length < 14) {
        summon(s, e, ev);
        e.cooldown = 4;
        return;
      }
      if (d === 1) { melee(s, e, ev); return; }
      if (sees && d <= range) {
        if (d <= 2 && e.ai === 'ranged' && chance(s.rng, 0.5) && stepToward(s, e, dist, ev, true)) return;
        ev.push({ t: 'shot', src: e.id, fromX: e.x, fromY: e.y, x: p.x, y: p.y, bolt: e.ai === 'boss' });
        hurtPlayer(s, e, e.atk * (e.ai === 'boss' ? 1 : 0.9), ev, e.ai === 'boss' ? 'blasts' : 'shoots');
        return;
      }
      stepToward(s, e, dist, ev);
      return;
    }
    default:
      if (d === 1) melee(s, e, ev);
      else stepToward(s, e, dist, ev);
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

/** Compact fingerprint of the run for determinism tests. */
export function stateHash(s: GameState): string {
  let h = 0x811c9dc5;
  const mix = (v: number) => { h ^= v & 0xffff; h = Math.imul(h, 0x01000193); };
  mix(s.floor); mix(s.turn); mix(s.player.x); mix(s.player.y); mix(s.player.hp); mix(s.kills); mix(s.rng.s);
  for (const e of s.enemies) { mix(e.x); mix(e.y); mix(e.hp); }
  return (h >>> 0).toString(16);
}
