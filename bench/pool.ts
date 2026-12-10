import { Worker } from 'node:worker_threads';
import os from 'node:os';
import type { Knobs } from '../src/game/engine.ts';

export interface RunsResult { floors: Uint8Array; wins: Uint8Array; turns: Uint16Array; ms: number }

/**
 * A fixed pool of worker threads playing bot runs. Work is split into small seed chunks
 * so all cores stay busy; results are reassembled in seed order, so output is identical
 * whatever the worker count.
 */
export class RunPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: { task: { id: number; knobs: Knobs; from: number; count: number }; resolve: (r: RunsResult) => void }[] = [];
  private pending = new Map<number, (r: RunsResult) => void>();
  private nextId = 0;
  busyMs = 0;
  readonly size: number;

  constructor(size = Math.max(1, Math.min(6, os.cpus().length - 2))) {
    this.size = size;
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url));
      w.on('message', (m: RunsResult & { id: number }) => {
        this.busyMs += m.ms;
        this.pending.get(m.id)!(m);
        this.pending.delete(m.id);
        this.idle.push(w);
        this.pump();
      });
      w.on('error', (e) => { throw e; });
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  private pump() {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop()!;
      const job = this.queue.shift()!;
      this.pending.set(job.task.id, job.resolve);
      w.postMessage(job.task);
    }
  }

  private chunk(knobs: Knobs, from: number, count: number): Promise<RunsResult> {
    return new Promise((resolve) => { this.queue.push({ task: { id: this.nextId++, knobs, from, count }, resolve }); this.pump(); });
  }

  /** Plays seeds from..from+count-1 with these knobs. */
  async runs(knobs: Knobs, from: number, count: number, chunk = 125): Promise<RunsResult> {
    const parts: Promise<RunsResult>[] = [];
    for (let s = 0; s < count; s += chunk) parts.push(this.chunk(knobs, from + s, Math.min(chunk, count - s)));
    const res = await Promise.all(parts);
    const floors = new Uint8Array(count), wins = new Uint8Array(count), turns = new Uint16Array(count);
    let off = 0, ms = 0;
    for (const r of res) { floors.set(r.floors, off); wins.set(r.wins, off); turns.set(r.turns, off); off += r.floors.length; ms += r.ms; }
    return { floors, wins, turns, ms };
  }

  async close() { await Promise.all(this.workers.map((w) => w.terminate())); }
}
