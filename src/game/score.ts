import type { GameState } from './engine.ts';

/**
 * Run score. Gold only feeds the score (there is no shop), so it never changes the measured balance.
 *   score = 100 × floor reached + 10 × kills + 25 × elite kills + gold + 1,000 for killing the Lich
 */
export const SCORE_RULE = '100 × floor + 10 × kills + 25 × elites + gold + 1,000 for the Lich';

export function runScore(s: Pick<GameState, 'floor' | 'kills' | 'gold' | 'status'> & { stats: { elites: number } }): number {
  return 100 * s.floor + 10 * s.kills + 25 * s.stats.elites + s.gold + (s.status === 'won' ? 1000 : 0);
}
