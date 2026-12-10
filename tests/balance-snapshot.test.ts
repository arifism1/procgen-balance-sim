import { describe, expect, it } from 'vitest';
import { playRun } from '../src/game/bot.ts';
import { SHIPPED_KNOBS } from '../src/game/engine.ts';

/**
 * Balance lock. The shipped knobs were measured on the rules as of commit c3cc331. This plays
 * 200 full bot games on fixed seeds and compares a hash of every run's (floor reached, win, turns)
 * with the golden value recorded then. Any change to rules, content, generation, the bot or the
 * knobs that would shift a single run fails here, which means the balance benchmark must be re-run
 * (and these golden values updated) before shipping.
 */
const SEEDS_FROM = 500_000;
const RUNS = 200;
const GOLDEN = { hash: '8aece8a7', wins: 35, floorSum: 1051 };

describe('balance snapshot', () => {
  it('200 bot runs at the shipped knobs match the measured rules exactly', () => {
    let h = 0x811c9dc5;
    const mix = (v: number) => { h ^= v & 0xffff; h = Math.imul(h, 0x01000193); h ^= v >>> 16; h = Math.imul(h, 0x01000193); };
    let wins = 0, floorSum = 0;
    for (let i = 0; i < RUNS; i++) {
      const r = playRun(SEEDS_FROM + i, SHIPPED_KNOBS);
      mix(r.floorReached); mix(r.win ? 1 : 0); mix(r.turns);
      wins += r.win ? 1 : 0;
      floorSum += r.floorReached;
    }
    expect({ wins, floorSum }).toEqual({ wins: GOLDEN.wins, floorSum: GOLDEN.floorSum });
    expect((h >>> 0).toString(16)).toBe(GOLDEN.hash);
  }, 60_000);

  it('the shipped knobs are the ones the balance was measured with', () => {
    expect(SHIPPED_KNOBS).toEqual({ hpMult: 2.15, dmgMult: 1.475, floorScale: 1 });
  });
});
