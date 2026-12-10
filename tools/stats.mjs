// Zero-dependency statistics used by every benchmark summary.
// Percentile bootstrap of the mean with a seeded RNG, so CIs are reproducible.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const sum = (xs) => xs.reduce((a, b) => a + b, 0);
export const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);

export function quantile(xs, q) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export const median = (xs) => quantile(xs, 0.5);

export function stddev(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
}

/**
 * Percentile bootstrap CI for a statistic (default: mean).
 * @returns {{mean:number, lo:number, hi:number, n:number}}
 */
export function bootstrapCI(xs, { resamples = 10000, alpha = 0.05, seed = 12345, stat = mean } = {}) {
  const n = xs.length;
  const point = stat(xs);
  if (n < 2) return { mean: point, lo: point, hi: point, n };
  const rng = mulberry32(seed);
  const stats = new Float64Array(resamples);
  const buf = new Array(n);
  for (let r = 0; r < resamples; r++) {
    for (let i = 0; i < n; i++) buf[i] = xs[(rng() * n) | 0];
    stats[r] = stat(buf);
  }
  stats.sort();
  const lo = stats[Math.floor((alpha / 2) * (resamples - 1))];
  const hi = stats[Math.ceil((1 - alpha / 2) * (resamples - 1))];
  return { mean: point, lo, hi, n };
}

/** Full summary of per-seed values. */
export function summarize(xs, opts) {
  const ci = bootstrapCI(xs, opts);
  return { ...ci, median: median(xs), min: Math.min(...xs), max: Math.max(...xs), sd: stddev(xs) };
}

/** "1.23 [1.10, 1.40]" */
export function fmtCI(s, digits = 2) {
  const f = (v) => (Number.isFinite(v) ? v.toFixed(digits) : 'n/a');
  return s.n < 2 ? f(s.mean) : `${f(s.mean)} [${f(s.lo)}, ${f(s.hi)}]`;
}

/** Markdown table from rows of objects. */
export function mdTable(rows, columns) {
  const cols = columns ?? Object.keys(rows[0] ?? {});
  const head = `| ${cols.join(' | ')} |\n|${cols.map(() => '---').join('|')}|`;
  const body = rows.map((r) => `| ${cols.map((c) => r[c] ?? '').join(' | ')} |`).join('\n');
  return `${head}\n${body}`;
}
