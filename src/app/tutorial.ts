import { ENEMIES, MAP_H, MAP_W, type EnemyKind } from '../game/content.ts';
import { newRun, updateFov, type Actor, type GameState } from '../game/engine.ts';
import { FLOOR } from '../gen/types.ts';

/**
 * Tutorial floor ("floor 0"): a hand-built corridor of small rooms that teaches one idea each,
 * played on the normal engine. It is a separate mode built in the app layer; it never touches
 * newRun's generation or the bot's playRun, so the measured balance is unaffected.
 */
export const TUTORIAL_SEED = 424242;

export function tutorialState(): GameState {
  const s = newRun(TUTORIAL_SEED);
  const w = MAP_W, h = MAP_H;
  const grid = new Uint8Array(w * h);
  const carve = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid[y * w + x] = FLOOR;
  };
  carve(3, 10, 8, 14);    // A: start
  carve(9, 12, 12, 12);   // corridor
  carve(13, 10, 19, 14);  // B: rat + potion
  carve(20, 12, 23, 12);  // corridor
  carve(24, 8, 34, 16);   // C: archer hall with a pillar
  for (let y = 11; y <= 13; y++) grid[y * w + 28] = 0;
  carve(35, 12, 37, 12);  // corridor
  carve(38, 10, 44, 14);  // D: chest + stairs
  s.floor = 0;
  s.grid = grid;
  s.decor = new Int16Array(w * h).fill(-1);
  s.decor[10 * w + 3] = 82; s.decor[14 * w + 44] = 82; s.decor[8 * w + 24] = 63;
  s.explored = new Uint8Array(w * h);
  s.visible = new Uint8Array(w * h);
  s.exploredFloor = 0;
  s.floorCells = grid.reduce((a, v) => a + v, 0);
  s.start = { x: 4, y: 12 };
  s.stairs = { x: 43, y: 12 };
  s.arena = null;
  s.player.x = 4; s.player.y = 12;
  s.player.hp = 18;
  s.player.inventory = [];
  s.log = [];
  const mk = (kind: EnemyKind, x: number, y: number, hp: number, atk: number): Actor => {
    const d = ENEMIES[kind];
    return { id: s.nextId++, kind, name: d.name, sprite: d.sprite, x, y, hp, maxHp: hp, atk, def: 0, speed: d.speed, energy: 0, ai: d.ai, awake: false, cooldown: 0, xp: d.xp, elite: false, aim: null, phase: 1 };
  };
  s.enemies = [mk('rat', 18, 12, 4, 1.5), mk('archer', 33, 12, 5, 2.5)];
  s.items = [{ id: s.nextId++, kind: 'potion', x: 15, y: 11 }];
  s.chests = [{ id: s.nextId++, x: 41, y: 11, mimic: false }];
  updateFov(s, true);
  return s;
}

export interface TutorialStep { text: string; done: (s: GameState) => boolean }

export const TUTORIAL_STEPS: TutorialStep[] = [
  { text: 'Move with the arrow keys or WASD, or tap/click where you want to go. Head east.', done: (s) => s.player.x >= 11 },
  { text: 'A giant rat. Walk into it to attack. Every step and swing is one turn.', done: (s) => !s.enemies.some((e) => e.kind === 'rat') },
  { text: 'You are hurt. Step on the potion to pick it up, then press 1 (or tap the slot) to drink it.', done: (s) => s.stats.potionsUsed > 0 },
  { text: 'An archer! When it aims, a dashed red line appears: step behind the pillar so the shot misses, then close in and attack.', done: (s) => !s.enemies.some((e) => e.kind === 'archer') },
  { text: 'Walk into the chest to open it. Gold adds to your score.', done: (s) => s.chests.length === 0 },
  { text: 'The stairs. Walk onto them and press Space (or tap yourself) to descend.', done: (s) => s.floor >= 1 },
];
