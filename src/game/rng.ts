/**
 * Serializable seeded RNG for the rules engine (mulberry32 with its state in a plain object,
 * so a whole GameState can be cloned, saved or hashed).
 */
export interface Rng { s: number }

export const makeRng = (seed: number): Rng => ({ s: seed >>> 0 });

export function next(r: Rng): number {
  r.s = (r.s + 0x6d2b79f5) >>> 0;
  let t = r.s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const int = (r: Rng, lo: number, hi: number): number => lo + Math.floor(next(r) * (hi - lo + 1));
export const chance = (r: Rng, p: number): boolean => next(r) < p;
export const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(next(r) * xs.length)];

export function weighted<T>(r: Rng, xs: readonly T[], weight: (x: T) => number): T {
  const total = xs.reduce((a, x) => a + weight(x), 0);
  let v = next(r) * total;
  for (const x of xs) { v -= weight(x); if (v <= 0) return x; }
  return xs[xs.length - 1];
}

/** Stable 32-bit hash of a string (custom and daily seeds). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
