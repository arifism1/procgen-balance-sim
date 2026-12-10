// Zero-dependency SVG charts with one shared visual style (dark card, readable on light and dark READMEs).
// Every function returns an SVG string; write it to results/*.svg.

const BG = '#0d1117';
const PANEL = '#161b22';
const GRID = '#30363d';
const AXIS = '#8b949e';
const TEXT = '#e6edf3';
const MUTED = '#8b949e';
const LIMIT = '#f85149';
export const PALETTE = ['#58a6ff', '#f0883e', '#3fb950', '#f778ba', '#a371f7', '#39c5cf', '#d29922', '#ff7b72'];
const FONT = "ui-sans-serif,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function fmtNum(v, digits) {
  if (!Number.isFinite(v)) return 'n/a';
  if (digits !== undefined) return v.toFixed(digits);
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(1);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return '0';
  return v.toPrecision(2);
}

function niceStep(range, count) {
  const raw = range / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const norm = raw / mag;
  const step = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return step * mag;
}

export function niceTicks(min, max, count = 5) {
  if (min === max) max = min + 1;
  const step = niceStep(max - min, count);
  const start = Math.floor(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step * 0.5; v += step) ticks.push(+v.toPrecision(12));
  return ticks;
}

function card({ width, height, title, subtitle }, inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">
<rect width="${width}" height="${height}" rx="12" fill="${BG}"/>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="none" stroke="${GRID}"/>
<text x="24" y="34" fill="${TEXT}" font-size="17" font-weight="600">${esc(title ?? '')}</text>
${subtitle ? `<text x="24" y="55" fill="${MUTED}" font-size="12.5">${esc(subtitle)}</text>` : ''}
${inner}
</svg>
`;
}

function legend(items, x, y) {
  let out = '';
  let cx = x;
  for (const it of items) {
    out += `<rect x="${cx}" y="${y - 9}" width="11" height="11" rx="2" fill="${it.color}"/>`;
    out += `<text x="${cx + 16}" y="${y}" fill="${TEXT}" font-size="12">${esc(it.name)}</text>`;
    cx += 26 + it.name.length * 6.8;
  }
  return out;
}

/**
 * Horizontal bars with 95% CI whiskers.
 * bars: [{label, mean, lo?, hi?, color?}]; limit: {value, label} draws a red budget line.
 */
export function barChart({ title, subtitle, unit = '', bars, limit, width = 760, labelWidth = 210, digits }) {
  const top = subtitle ? 78 : 60;
  const rowH = 30;
  const plotW = width - labelWidth - 110;
  const height = top + bars.length * rowH + 48;
  const maxV = Math.max(...bars.map((b) => b.hi ?? b.mean), limit?.value ?? 0) * 1.08 || 1;
  const ticks = niceTicks(0, maxV, 5);
  const xMax = ticks[ticks.length - 1];
  const sx = (v) => labelWidth + (v / xMax) * plotW;
  let inner = `<rect x="${labelWidth}" y="${top - 8}" width="${plotW}" height="${bars.length * rowH + 8}" fill="${PANEL}" rx="4"/>`;
  for (const t of ticks) {
    inner += `<line x1="${sx(t)}" x2="${sx(t)}" y1="${top - 8}" y2="${top + bars.length * rowH}" stroke="${GRID}" stroke-width="1"/>`;
    inner += `<text x="${sx(t)}" y="${top + bars.length * rowH + 18}" fill="${AXIS}" font-size="11" text-anchor="middle" font-family="${MONO}">${fmtNum(t)}</text>`;
  }
  if (unit) inner += `<text x="${labelWidth + plotW}" y="${top + bars.length * rowH + 36}" fill="${MUTED}" font-size="11" text-anchor="end">${esc(unit)}</text>`;
  bars.forEach((b, i) => {
    const y = top + i * rowH;
    const color = b.color ?? PALETTE[i % PALETTE.length];
    inner += `<text x="${labelWidth - 12}" y="${y + 15}" fill="${TEXT}" font-size="12.5" text-anchor="end">${esc(b.label)}</text>`;
    inner += `<rect x="${labelWidth}" y="${y + 4}" width="${Math.max(1, sx(b.mean) - labelWidth)}" height="${rowH - 12}" rx="3" fill="${color}" fill-opacity="0.85"/>`;
    if (b.lo !== undefined && b.hi !== undefined && b.hi > b.lo) {
      const cy = y + 4 + (rowH - 12) / 2;
      inner += `<line x1="${sx(b.lo)}" x2="${sx(b.hi)}" y1="${cy}" y2="${cy}" stroke="${TEXT}" stroke-width="1.5"/>`;
      inner += `<line x1="${sx(b.lo)}" x2="${sx(b.lo)}" y1="${cy - 5}" y2="${cy + 5}" stroke="${TEXT}" stroke-width="1.5"/>`;
      inner += `<line x1="${sx(b.hi)}" x2="${sx(b.hi)}" y1="${cy - 5}" y2="${cy + 5}" stroke="${TEXT}" stroke-width="1.5"/>`;
    }
    const endX = sx(Math.max(b.hi ?? b.mean, b.mean)) + 8;
    inner += `<text x="${endX}" y="${y + 15}" fill="${TEXT}" font-size="11.5" font-family="${MONO}">${fmtNum(b.mean, digits)}${esc(unit ? ' ' + unit : '')}</text>`;
  });
  if (limit) {
    inner += `<line x1="${sx(limit.value)}" x2="${sx(limit.value)}" y1="${top - 12}" y2="${top + bars.length * rowH}" stroke="${LIMIT}" stroke-width="2" stroke-dasharray="5 4"/>`;
    inner += `<text x="${sx(limit.value) + 5}" y="${top - 14}" fill="${LIMIT}" font-size="11">${esc(limit.label ?? 'limit')}</text>`;
  }
  return card({ width, height, title, subtitle }, inner);
}

/**
 * Line chart with optional CI bands. series: [{name, points:[{x, y, lo?, hi?}], color?}]
 */
export function lineChart({ title, subtitle, xLabel = '', yLabel = '', series, limit, width = 760, height = 400, yMin, yMax, xTicks, digits }) {
  const top = subtitle ? 92 : 74;
  const left = 70, right = 24, bottom = 56;
  const pw = width - left - right, ph = height - top - bottom;
  const xs = series.flatMap((s) => s.points.map((p) => p.x));
  const ys = series.flatMap((s) => s.points.flatMap((p) => [p.y, p.lo ?? p.y, p.hi ?? p.y]));
  if (limit) ys.push(limit.value);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const yt = niceTicks(yMin ?? Math.min(0, ...ys), yMax ?? Math.max(...ys) * 1.05, 5);
  const y0 = yt[0], y1 = yt[yt.length - 1];
  const sx = (v) => left + ((v - x0) / (x1 - x0 || 1)) * pw;
  const sy = (v) => top + ph - ((v - y0) / (y1 - y0 || 1)) * ph;
  let inner = `<rect x="${left}" y="${top}" width="${pw}" height="${ph}" fill="${PANEL}" rx="4"/>`;
  for (const t of yt) {
    inner += `<line x1="${left}" x2="${left + pw}" y1="${sy(t)}" y2="${sy(t)}" stroke="${GRID}"/>`;
    inner += `<text x="${left - 8}" y="${sy(t) + 4}" fill="${AXIS}" font-size="11" text-anchor="end" font-family="${MONO}">${fmtNum(t)}</text>`;
  }
  const xtv = xTicks ?? [...new Set(xs)].sort((a, b) => a - b);
  for (const t of xtv) {
    inner += `<text x="${sx(t)}" y="${top + ph + 18}" fill="${AXIS}" font-size="11" text-anchor="middle" font-family="${MONO}">${fmtNum(t)}</text>`;
  }
  inner += `<text x="${left + pw / 2}" y="${height - 14}" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(xLabel)}</text>`;
  inner += `<text transform="translate(18 ${top + ph / 2}) rotate(-90)" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(yLabel)}</text>`;
  if (limit) {
    inner += `<line x1="${left}" x2="${left + pw}" y1="${sy(limit.value)}" y2="${sy(limit.value)}" stroke="${LIMIT}" stroke-width="2" stroke-dasharray="5 4"/>`;
    inner += `<text x="${left + pw - 4}" y="${sy(limit.value) - 6}" fill="${LIMIT}" font-size="11" text-anchor="end">${esc(limit.label ?? 'limit')}</text>`;
  }
  series.forEach((s, i) => {
    const color = s.color ?? PALETTE[i % PALETTE.length];
    const pts = [...s.points].sort((a, b) => a.x - b.x);
    if (pts.some((p) => p.lo !== undefined)) {
      const upper = pts.map((p) => `${sx(p.x)},${sy(p.hi ?? p.y)}`);
      const lower = pts.map((p) => `${sx(p.x)},${sy(p.lo ?? p.y)}`).reverse();
      inner += `<polygon points="${[...upper, ...lower].join(' ')}" fill="${color}" fill-opacity="0.16"/>`;
    }
    inner += `<polyline points="${pts.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.2"/>`;
    for (const p of pts) inner += `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="3.2" fill="${color}"/>`;
  });
  inner += legend(series.map((s, i) => ({ name: s.name, color: s.color ?? PALETTE[i % PALETTE.length] })), left, top - 14);
  void digits;
  return card({ width, height, title, subtitle }, inner);
}

/**
 * Vertical grouped bars, e.g. before/after histograms. categories: [...]; series: [{name, values:[...], color?}]
 */
export function groupedBars({ title, subtitle, categories, series, xLabel = '', yLabel = '', width = 760, height = 400, percent = false }) {
  const top = subtitle ? 92 : 74;
  const left = 64, right = 24, bottom = 58;
  const pw = width - left - right, ph = height - top - bottom;
  const maxV = Math.max(...series.flatMap((s) => s.values)) * 1.08 || 1;
  const yt = niceTicks(0, maxV, 5);
  const yMaxT = yt[yt.length - 1];
  const sy = (v) => top + ph - (v / yMaxT) * ph;
  const groupW = pw / categories.length;
  const barW = Math.min(28, (groupW - 8) / series.length);
  let inner = `<rect x="${left}" y="${top}" width="${pw}" height="${ph}" fill="${PANEL}" rx="4"/>`;
  for (const t of yt) {
    inner += `<line x1="${left}" x2="${left + pw}" y1="${sy(t)}" y2="${sy(t)}" stroke="${GRID}"/>`;
    inner += `<text x="${left - 8}" y="${sy(t) + 4}" fill="${AXIS}" font-size="11" text-anchor="end" font-family="${MONO}">${percent ? fmtNum(t * 100) + '%' : fmtNum(t)}</text>`;
  }
  categories.forEach((c, ci) => {
    const gx = left + ci * groupW + (groupW - barW * series.length) / 2;
    series.forEach((s, si) => {
      const v = s.values[ci] ?? 0;
      const color = s.color ?? PALETTE[si % PALETTE.length];
      inner += `<rect x="${gx + si * barW}" y="${sy(v)}" width="${barW - 2}" height="${Math.max(0, top + ph - sy(v))}" fill="${color}" fill-opacity="0.85" rx="2"/>`;
    });
    inner += `<text x="${left + ci * groupW + groupW / 2}" y="${top + ph + 18}" fill="${AXIS}" font-size="11" text-anchor="middle" font-family="${MONO}">${esc(c)}</text>`;
  });
  inner += `<text x="${left + pw / 2}" y="${height - 14}" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(xLabel)}</text>`;
  inner += `<text transform="translate(18 ${top + ph / 2}) rotate(-90)" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(yLabel)}</text>`;
  inner += legend(series.map((s, i) => ({ name: s.name, color: s.color ?? PALETTE[i % PALETTE.length] })), left, top - 14);
  return card({ width, height, title, subtitle }, inner);
}

const VIRIDIS = ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'];
function lerpColor(stops, t) {
  t = Math.min(1, Math.max(0, t));
  const p = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  const f = p - i;
  const a = parseInt(stops[i].slice(1), 16), b = parseInt(stops[i + 1].slice(1), 16);
  const ch = (s) => Math.round(((a >> s) & 255) * (1 - f) + ((b >> s) & 255) * f);
  return { hex: `rgb(${ch(16)},${ch(8)},${ch(0)})`, lum: (0.2126 * ch(16) + 0.7152 * ch(8) + 0.0722 * ch(0)) / 255 };
}

/**
 * Heatmap. values[yi][xi]; labels[yi][xi] (optional) overrides the cell text; highlight: {xi, yi} outlines the chosen cell.
 */
export function heatmap({ title, subtitle, xLabel = '', yLabel = '', xs, ys, values, labels, fmt = (v) => fmtNum(v), min, max, highlight, width = 640 }) {
  const top = subtitle ? 84 : 66;
  const left = 82, right = 24;
  const cell = Math.min(64, (width - left - right) / xs.length);
  const height = top + cell * ys.length + 62;
  const flat = values.flat().filter(Number.isFinite);
  const lo = min ?? Math.min(...flat), hi = max ?? Math.max(...flat);
  let inner = '';
  ys.forEach((yv, yi) => {
    xs.forEach((xv, xi) => {
      const v = values[yi][xi];
      const { hex, lum } = lerpColor(VIRIDIS, (v - lo) / (hi - lo || 1));
      const x = left + xi * cell, y = top + yi * cell;
      inner += `<rect x="${x}" y="${y}" width="${cell - 2}" height="${cell - 2}" rx="3" fill="${hex}"/>`;
      inner += `<text x="${x + (cell - 2) / 2}" y="${y + cell / 2 + 3}" fill="${lum > 0.55 ? '#0d1117' : '#ffffff'}" font-size="11" text-anchor="middle" font-family="${MONO}">${esc(labels?.[yi]?.[xi] ?? fmt(v))}</text>`;
    });
    inner += `<text x="${left - 8}" y="${top + yi * cell + cell / 2 + 3}" fill="${AXIS}" font-size="11" text-anchor="end" font-family="${MONO}">${esc(yv)}</text>`;
  });
  xs.forEach((xv, xi) => {
    inner += `<text x="${left + xi * cell + (cell - 2) / 2}" y="${top + ys.length * cell + 16}" fill="${AXIS}" font-size="11" text-anchor="middle" font-family="${MONO}">${esc(xv)}</text>`;
  });
  if (highlight) {
    inner += `<rect x="${left + highlight.xi * cell - 2}" y="${top + highlight.yi * cell - 2}" width="${cell + 2}" height="${cell + 2}" rx="4" fill="none" stroke="#ffffff" stroke-width="2.5"/>`;
  }
  inner += `<text x="${left + (xs.length * cell) / 2}" y="${top + ys.length * cell + 40}" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(xLabel)}</text>`;
  inner += `<text transform="translate(20 ${top + (ys.length * cell) / 2}) rotate(-90)" fill="${MUTED}" font-size="12" text-anchor="middle">${esc(yLabel)}</text>`;
  const w = Math.max(width, left + xs.length * cell + right);
  return card({ width: w, height, title, subtitle }, inner);
}
