import { GENERATORS, MAP_H, MAP_W, FLOOR, type GeneratorId, type GenResult } from '../gen/index.ts';
import { analyzeMap, labelComponents, shortestPath, type MapMetrics, type Point } from '../analysis/metrics.ts';
import { computeVisible } from './fov.ts';

/**
 * Demo: generate a map from (generator, seed), walk it under fog of war, and read the same
 * metrics the benchmark records. Rendering only reads the generated grid and the metrics.
 */
const CELL = 12;
const VIEW_RADIUS = 8;
const GEN_ORDER: GeneratorId[] = ['bsp', 'ca', 'wfc'];

const COLORS = {
  void: '#06080b',
  wallLit: '#1a212c', wallEdgeLit: '#323d4f', floorLit: '#7b8aa0', floorLit2: '#74839a',
  wallSeen: '#11161d', wallEdgeSeen: '#1b222c', floorSeen: '#2a3341',
  player: '#58a6ff', exit: '#3fb950', start: '#f0883e', path: '#f778ba', dead: '#d29922', island: '#f85149',
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const view = $<HTMLCanvasElement>('view');
const ctx = view.getContext('2d')!;
const spark = $<HTMLCanvasElement>('spark');
const sctx = spark.getContext('2d')!;
const seedInput = $<HTMLInputElement>('seed');
const genSelect = $<HTMLSelectElement>('gen');

interface State {
  gen: GeneratorId;
  seed: number;
  map: GenResult;
  metrics: MapMetrics;
  genMs: number;
  labels: Int32Array;
  mainLabel: number;
  deadMask: Uint8Array;
  player: Point;
  exit: Point;
  visible: Uint8Array;
  explored: Uint8Array;
  path: Point[];
  steps: number;
  depth: number;
}

const overlays = { fog: true, path: false, regions: false, dead: false };
let state!: State;
const frameTimes: number[] = [];
let frame = 0;
let lastT = performance.now();

function parseHash(): { gen: GeneratorId; seed: number } {
  const p = new URLSearchParams(location.hash.slice(1));
  const gen = (p.get('gen') ?? 'bsp') as GeneratorId;
  const seed = Number(p.get('seed') ?? 1);
  return { gen: GEN_ORDER.includes(gen) ? gen : 'bsp', seed: Number.isFinite(seed) ? Math.max(0, Math.floor(seed)) : 1 };
}

function load(gen: GeneratorId, seed: number, depth = 1) {
  const t0 = performance.now();
  const map = GENERATORS[gen].generate(seed, MAP_W, MAP_H);
  const genMs = performance.now() - t0;
  const metrics = analyzeMap(map.grid, map.w, map.h);
  const { labels, sizes } = labelComponents(map.grid, map.w, map.h);
  const mainLabel = sizes.length ? sizes.indexOf(Math.max(...sizes)) : -1;
  const deadMask = new Uint8Array(map.w * map.h);
  for (let y = 1; y < map.h - 1; y++) for (let x = 1; x < map.w - 1; x++) {
    const i = y * map.w + x;
    if (map.grid[i] !== FLOOR) continue;
    const nb = +(map.grid[i - 1] === FLOOR) + +(map.grid[i + 1] === FLOOR) + +(map.grid[i - map.w] === FLOOR) + +(map.grid[i + map.w] === FLOOR);
    if (nb === 1) deadMask[i] = 1;
  }
  const start = metrics.start ?? { x: 1, y: 1 };
  state = {
    gen, seed, map, metrics, genMs, labels, mainLabel, deadMask,
    player: { ...start }, exit: metrics.exit ?? start,
    visible: new Uint8Array(map.w * map.h), explored: new Uint8Array(map.w * map.h),
    path: [], steps: 0, depth,
  };
  seedInput.value = String(seed);
  genSelect.value = gen;
  history.replaceState(null, '', `#gen=${gen}&seed=${seed}`);
  onMoved();
  renderPanel();
}

function onMoved() {
  const { map, player, visible, explored } = state;
  computeVisible(map.grid, map.w, map.h, player.x, player.y, VIEW_RADIUS, visible);
  for (let i = 0; i < visible.length; i++) if (visible[i]) explored[i] = 1;
  state.path = overlays.path ? shortestPath(map.grid, map.w, map.h, player, state.exit) : [];
}

function tryMove(dx: number, dy: number) {
  const { map, player } = state;
  const nx = player.x + dx, ny = player.y + dy;
  if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h || map.grid[ny * map.w + nx] !== FLOOR) return;
  player.x = nx; player.y = ny; state.steps++;
  if (nx === state.exit.x && ny === state.exit.y) {
    toast(`floor ${state.depth} cleared in ${state.steps} steps (optimal ${state.metrics.pathLength})`);
    load(state.gen, state.seed + 1, state.depth + 1);
    return;
  }
  onMoved();
  renderPanel();
}

let toastTimer = 0;
function toast(msg: string) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2200);
}

function dl(el: HTMLElement, rows: [string, string, string?][]) {
  el.innerHTML = rows.map(([k, v, cls]) => `<dt>${k}</dt><dd class="${cls ?? ''}">${v}</dd>`).join('');
}

function renderPanel() {
  const m = state.metrics;
  const s = state.map.stats;
  dl($('metrics'), [
    ['generator', GENERATORS[state.gen].name],
    ['seed', String(state.seed)],
    ['connectivity', `${(m.connectivity * 100).toFixed(1)}%`, m.connectivity >= 0.999 ? 'good' : m.connectivity >= 0.9 ? 'warn' : 'bad'],
    ['regions', String(m.components), m.components === 1 ? 'good' : 'warn'],
    ['corner reach', m.naiveReachable ? 'reachable' : 'blocked', m.naiveReachable ? 'good' : 'bad'],
    ['dead ends', String(m.deadEnds)],
    ['path length', `${m.pathLength} steps`],
    ['floor share', `${(m.floorShare * 100).toFixed(1)}%`],
    ['gen time', `${state.genMs.toFixed(2)} ms`],
    ...(state.gen === 'wfc' ? [['wfc retries', String(s.retries ?? 0), s.failed ? 'bad' : undefined] as [string, string, string?]] : []),
  ]);
  const d = state.exit;
  const remaining = shortestPath(state.map.grid, state.map.w, state.map.h, state.player, d).length - 1;
  dl($('run'), [
    ['depth', String(state.depth)],
    ['position', `${state.player.x},${state.player.y}`],
    ['steps', String(state.steps)],
    ['to exit', remaining >= 0 ? `${remaining} steps` : 'unreachable', remaining >= 0 ? undefined : 'bad'],
    ['explored', `${((state.explored.reduce((a, b) => a + b, 0) / state.explored.length) * 100).toFixed(0)}% of map`],
  ]);
}

function draw(t: number) {
  const { map, visible, explored, player, labels, mainLabel } = state;
  const { w, h, grid } = map;
  ctx.fillStyle = COLORS.void;
  ctx.fillRect(0, 0, view.width, view.height);
  const isFloor = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && grid[y * w + x] === FLOOR;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const lit = !overlays.fog || visible[i];
      const seen = lit || explored[i];
      if (!seen) continue;
      const px = x * CELL, py = y * CELL;
      if (grid[i] === FLOOR) {
        if (lit) {
          const d = Math.hypot(x - player.x, y - player.y);
          const k = overlays.fog ? Math.max(0.45, 1 - d / (VIEW_RADIUS * 1.6)) : 0.85;
          ctx.globalAlpha = k;
          ctx.fillStyle = (x + y) & 1 ? COLORS.floorLit : COLORS.floorLit2;
          ctx.fillRect(px, py, CELL, CELL);
          ctx.globalAlpha = 1;
        } else {
          ctx.fillStyle = COLORS.floorSeen;
          ctx.fillRect(px, py, CELL, CELL);
        }
        if (overlays.regions && labels[i] !== mainLabel) {
          ctx.fillStyle = 'rgba(248,81,73,0.45)';
          ctx.fillRect(px, py, CELL, CELL);
        }
        if (overlays.dead && state.deadMask[i]) {
          ctx.fillStyle = COLORS.dead;
          ctx.fillRect(px + 3, py + 3, CELL - 6, CELL - 6);
        }
      } else {
        // Walls that touch floor get a lighter face so room outlines read clearly.
        const edge = isFloor(x, y + 1) || isFloor(x, y - 1) || isFloor(x + 1, y) || isFloor(x - 1, y);
        if (!edge && !lit) continue;
        ctx.fillStyle = lit ? (edge ? COLORS.wallEdgeLit : COLORS.wallLit) : edge ? COLORS.wallEdgeSeen : COLORS.wallSeen;
        ctx.fillRect(px, py, CELL, CELL);
        if (edge && isFloor(x, y + 1)) {
          ctx.fillStyle = lit ? 'rgba(170,190,220,0.35)' : 'rgba(170,190,220,0.10)';
          ctx.fillRect(px, py + CELL - 3, CELL, 3);
        }
      }
    }
  }
  // Start, exit, path, player.
  const s = state.metrics.start;
  const known = (p: Point) => !overlays.fog || explored[p.y * w + p.x];
  if (s && known(s)) {
    ctx.strokeStyle = COLORS.start; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(s.x * CELL + CELL / 2, s.y * CELL + CELL / 2, CELL / 2 - 1, 0, Math.PI * 2); ctx.stroke();
  }
  const e = state.exit;
  if (known(e) || overlays.path) {
    const pulse = 0.6 + 0.4 * Math.sin(t / 250);
    ctx.fillStyle = COLORS.exit;
    ctx.shadowColor = COLORS.exit; ctx.shadowBlur = 10 * pulse;
    ctx.fillRect(e.x * CELL + 2, e.y * CELL + 2, CELL - 4, CELL - 4);
    ctx.shadowBlur = 0;
  }
  if (overlays.path) {
    ctx.fillStyle = COLORS.path;
    for (const p of state.path.slice(1, -1)) ctx.fillRect(p.x * CELL + CELL / 2 - 1.5, p.y * CELL + CELL / 2 - 1.5, 3, 3);
  }
  ctx.fillStyle = COLORS.player;
  ctx.shadowColor = COLORS.player; ctx.shadowBlur = 12;
  ctx.beginPath(); ctx.arc(player.x * CELL + CELL / 2, player.y * CELL + CELL / 2, CELL / 2 - 1.5, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
}

function drawSpark() {
  const W = spark.width, H = spark.height;
  sctx.clearRect(0, 0, W, H);
  sctx.strokeStyle = '#222a35';
  sctx.beginPath(); sctx.moveTo(0, H - (16.7 / 40) * H); sctx.lineTo(W, H - (16.7 / 40) * H); sctx.stroke();
  sctx.strokeStyle = '#58a6ff'; sctx.lineWidth = 1.5;
  sctx.beginPath();
  frameTimes.forEach((ft, i) => {
    const x = (i / 119) * W, y = H - Math.min(1, ft / 40) * H;
    if (i) sctx.lineTo(x, y); else sctx.moveTo(x, y);
  });
  sctx.stroke();
  if (frame % 15 === 0 && frameTimes.length) {
    const sorted = [...frameTimes].sort((a, b) => a - b);
    $('ft').textContent = `median ${sorted[sorted.length >> 1].toFixed(1)} ms · max ${sorted[sorted.length - 1].toFixed(1)} ms (line = 16.7 ms)`;
  }
}

function tick(t: number) {
  frameTimes.push(t - lastT);
  if (frameTimes.length > 120) frameTimes.shift();
  lastT = t;
  frame++;
  game.frame = frame;
  draw(t);
  drawSpark();
  requestAnimationFrame(tick);
}

function setOverlay(key: keyof typeof overlays, id: string) {
  overlays[key] = !overlays[key];
  $(id).classList.toggle('on', overlays[key]);
  onMoved();
}

const KEYS: Record<string, [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], W: [0, -1], S: [0, 1], A: [-1, 0], D: [1, 0],
};
window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
  const mv = KEYS[ev.key];
  if (mv) { ev.preventDefault(); tryMove(mv[0], mv[1]); return; }
  switch (ev.key.toLowerCase()) {
    case 'f': setOverlay('fog', 't-fog'); break;
    case 'p': setOverlay('path', 't-path'); break;
    case 'r': setOverlay('regions', 't-regions'); break;
    case 'e': setOverlay('dead', 't-dead'); break;
    case 'n': load(state.gen, randomSeed()); break;
    case 'g': load(GEN_ORDER[(GEN_ORDER.indexOf(state.gen) + 1) % GEN_ORDER.length], state.seed); break;
  }
});
const randomSeed = () => Math.floor(Math.random() * 1_000_000);
$('random').addEventListener('click', () => load(state.gen, randomSeed()));
seedInput.addEventListener('change', () => load(state.gen, Math.max(0, Math.floor(Number(seedInput.value) || 0))));
genSelect.addEventListener('change', () => { load(genSelect.value as GeneratorId, state.seed); genSelect.blur(); });
$('t-fog').addEventListener('click', () => setOverlay('fog', 't-fog'));
$('t-path').addEventListener('click', () => setOverlay('path', 't-path'));
$('t-regions').addEventListener('click', () => setOverlay('regions', 't-regions'));
$('t-dead').addEventListener('click', () => setOverlay('dead', 't-dead'));

const game = {
  frame: 0,
  get state() { return state; },
  get metrics() { return state.metrics; },
  overlays,
  load,
  move: tryMove,
};
(window as unknown as { __game: typeof game }).__game = game;

const init = parseHash();
load(init.gen, init.seed);
requestAnimationFrame(tick);
