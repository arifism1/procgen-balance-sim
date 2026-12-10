import type { GameEvent, GameState } from '../game/engine.ts';
import { INVENTORY_SIZE } from '../game/content.ts';

/** Local achievements: checked after every turn and at the end of a run, stored in localStorage. */
export interface Achievement { id: string; name: string; desc: string; sprite: number }

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first-blood', name: 'First Blood', desc: 'Slay your first enemy.', sprite: 103 },
  { id: 'floor5', name: 'Halfway Down', desc: 'Reach floor 5.', sprite: 39 },
  { id: 'floor10', name: 'Rock Bottom', desc: 'Reach floor 10.', sprite: 39 },
  { id: 'lich', name: 'Lichbane', desc: 'Kill the Lich.', sprite: 84 },
  { id: 'dry', name: 'Teetotaller', desc: 'Win without drinking a potion.', sprite: 113 },
  { id: 'mimic', name: 'It Had Teeth', desc: 'Open a mimic.', sprite: 92 },
  { id: 'elites', name: 'Elite Hunter', desc: 'Kill 5 elites in one run.', sprite: 110 },
  { id: 'hoarder', name: 'Hoarder', desc: 'Carry 300 gold in one run.', sprite: 89 },
  { id: 'veteran', name: 'Veteran', desc: 'Reach level 10.', sprite: 96 },
  { id: 'packrat', name: 'Pack Rat', desc: 'Fill every pack slot.', sprite: 115 },
  { id: 'blessed', name: 'Blessed', desc: 'Hold 5 boons in one run.', sprite: 114 },
  { id: 'daily', name: 'Daily Delver', desc: 'Finish a daily-seed run.', sprite: 66 },
];

const KEY = 'depths.achievements.v1';

export function unlocked(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
}

/** Returns achievements newly unlocked by this state/events. */
export function checkAchievements(s: GameState, ev: GameEvent[], ctx: { daily: boolean; ended: boolean }): Achievement[] {
  const have = unlocked();
  const got: Achievement[] = [];
  const test = (id: string, ok: boolean) => {
    if (!ok || have[id]) return;
    have[id] = new Date().toISOString();
    got.push(ACHIEVEMENTS.find((a) => a.id === id)!);
  };
  test('first-blood', s.kills >= 1);
  test('floor5', s.floor >= 5);
  test('floor10', s.floor >= 10);
  test('lich', s.status === 'won');
  test('dry', s.status === 'won' && s.stats.potionsUsed === 0);
  test('mimic', ev.some((e) => e.t === 'chest' && e.mimic));
  test('elites', s.stats.elites >= 5);
  test('hoarder', s.gold >= 300);
  test('veteran', s.player.level >= 10);
  test('packrat', s.player.inventory.length >= INVENTORY_SIZE);
  test('blessed', s.boons.length >= 5);
  test('daily', ctx.daily && ctx.ended);
  if (got.length) { try { localStorage.setItem(KEY, JSON.stringify(have)); } catch { /* ignore */ } }
  return got;
}
