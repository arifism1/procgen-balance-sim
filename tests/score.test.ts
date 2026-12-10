import { describe, expect, it } from 'vitest';
import { runScore } from '../src/game/score.ts';
import { checkAchievements, ACHIEVEMENTS } from '../src/app/achievements.ts';
import { newRun } from '../src/game/engine.ts';

describe('run score', () => {
  it('follows the documented formula', () => {
    expect(runScore({ floor: 4, kills: 12, gold: 37, status: 'dead', stats: { elites: 2 } })).toBe(400 + 120 + 50 + 37);
    expect(runScore({ floor: 10, kills: 0, gold: 0, status: 'won', stats: { elites: 0 } })).toBe(2000);
  });
});

describe('achievements', () => {
  it('unlock from state and events (storage unavailable in tests is tolerated)', () => {
    const s = newRun(3);
    expect(checkAchievements(s, [], { daily: false, ended: false })).toEqual([]);
    s.kills = 1; s.floor = 5;
    const got = checkAchievements(s, [{ t: 'chest', x: 0, y: 0, mimic: true }], { daily: true, ended: true }).map((a) => a.id);
    expect(got).toEqual(expect.arrayContaining(['first-blood', 'floor5', 'mimic', 'daily']));
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
  });
});
