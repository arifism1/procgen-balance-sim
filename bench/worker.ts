/** Worker thread: plays batches of real game runs with the bot and returns per-run outcomes. */
import { parentPort } from 'node:worker_threads';
import { playRun } from '../src/game/bot.ts';
import type { Knobs } from '../src/game/engine.ts';

interface Task { id: number; knobs: Knobs; from: number; count: number }

parentPort!.on('message', (t: Task) => {
  const floors = new Uint8Array(t.count), wins = new Uint8Array(t.count), turns = new Uint16Array(t.count);
  const t0 = performance.now();
  for (let i = 0; i < t.count; i++) {
    const r = playRun(t.from + i, t.knobs);
    floors[i] = r.floorReached; wins[i] = r.win ? 1 : 0; turns[i] = Math.min(65535, r.turns);
  }
  parentPort!.postMessage({ id: t.id, floors, wins, turns, ms: performance.now() - t0 }, [floors.buffer, wins.buffer, turns.buffer]);
});
