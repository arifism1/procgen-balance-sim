import os from 'node:os';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Machine and code fingerprint stored with every raw result. */
export function runMeta(extra: Record<string, unknown> = {}) {
  let gitSha = 'unknown';
  try { gitSha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no commit yet */ }
  return {
    date: new Date().toISOString(),
    cpu: os.cpus()[0]?.model ?? 'unknown',
    cores: os.cpus().length,
    loadavg: os.loadavg(),
    node: process.version,
    gitSha,
    ...extra,
  };
}

export function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? 'true' : v;
}

export const flag = (name: string) => process.argv.includes(`--${name}`);

export function writeJson(dir: string, file: string, data: unknown) {
  mkdirSync(dir, { recursive: true });
  const p = path.join(dir, file);
  writeFileSync(p, JSON.stringify(data) + '\n');
  console.log(`wrote ${p}`);
}

/** "1-1000" -> [1..1000]; "5" -> [5]. */
export function parseRange(spec: string): number[] {
  const [a, b] = spec.split('-').map(Number);
  const hi = b ?? a;
  return Array.from({ length: hi - a + 1 }, (_, i) => a + i);
}
