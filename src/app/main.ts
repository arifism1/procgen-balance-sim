import { act, enemyIntent, isFloor, newRun, type GameEvent, type GameState, type Intent } from '../game/engine.ts';
import { botIntent } from '../game/bot.ts';
import { BOONS, ENEMIES, ITEMS, FLOORS, type EnemyKind } from '../game/content.ts';
import { hashString } from '../game/rng.ts';
import { analyzeMap, shortestPath, type MapMetrics, type Point } from '../analysis/metrics.ts';
import { GameView } from './render.ts';
import { Audio, Music, type Mood, type Sfx } from './audio.ts';
import { loadFame, loadHistory, loadSettings, pushFame, pushHistory, saveSettings, type RunRecord, type Settings } from './store.ts';
import { ACHIEVEMENTS, checkAchievements, unlocked, type Achievement } from './achievements.ts';
import { runScore, SCORE_RULE } from '../game/score.ts';
import { LORE, loadCodex, meet, slay } from './codex.ts';
import { tutorialState, TUTORIAL_STEPS } from './tutorial.ts';

/**
 * App shell: screens, input, HUD and audio around the engine. The engine never sees the DOM;
 * this file turns key presses, clicks and taps into intents and engine events into sound and animation.
 */
type Screen = 'loading' | 'title' | 'game' | 'boons' | 'pause' | 'recap' | 'settings' | 'history' | 'howto' | 'credits' | 'fame' | 'achievements' | 'codex' | 'intro' | 'tutdone' | 'records';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('world');
const audio = new Audio();
const music = new Music(audio);
const params = new URLSearchParams(location.search);
const ATTRACT = params.get('attract') === '1';
let settings: Settings = loadSettings();
let view: GameView;
let screen: Screen = 'loading';
let overlayReturn: Screen = 'title';
let game: GameState | null = null;
let mode: RunRecord['mode'] | 'tutorial' = 'new';
let tutStep = 0;
let backdropGame: GameState | null = null;
let backdropTimer = 0;
let lastInput = 0;
let metrics: { floor: number; m: MapMetrics; ms: number } | null = null;
let frame = 0;
let last = performance.now();
let walk: { path: Point[]; seen: number; hp: number } | null = null;
const BASE = new URL('.', document.baseURI).href;

// ---------------- boot ----------------
async function boot() {
  const sheetUrl = `${BASE}img/tinydungeon.png`;
  document.documentElement.style.setProperty('--sheet', `url("${sheetUrl}")`);
  let imgDone = 0, sfxDone = 0, sfxTotal = 1;
  const progress = () => { $('load-fill').style.width = `${Math.round(((imgDone + sfxDone / sfxTotal) / 2) * 100)}%`; };
  const img = new Image();
  const imgP = new Promise<void>((res, rej) => { img.onload = () => { imgDone = 1; progress(); res(); }; img.onerror = rej; });
  img.src = sheetUrl;
  await Promise.all([imgP, audio.preload(BASE, (d, t) => { sfxDone = d; sfxTotal = t; progress(); })]);
  view = new GameView(canvas, img);
  applySettings();
  $('daily-label').textContent = todayKey();
  renderBest();
  requestAnimationFrame(loop);
  await wait(250);
  if (ATTRACT) {
    document.body.classList.add('attract');
    startAttractRun();
    setInterval(attractTick, 170);
    return;
  }
  startBackdrop();
  const hashSeed = new URLSearchParams(location.hash.slice(1)).get('seed');
  if (hashSeed) { ($('custom-seed') as HTMLInputElement).value = hashSeed; $('seed-row').classList.remove('hidden'); }
  show('title');
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** localStorage can throw in sandboxed iframes; treat that as "already seen". */
const lsGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return '1'; } };

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------------- screens ----------------
const OVERLAYS: Screen[] = ['pause', 'recap', 'settings', 'history', 'howto', 'credits', 'boons', 'fame', 'achievements', 'codex', 'intro', 'tutdone', 'records'];
const SECTIONS = ['loading', 'title', 'boons', 'pause', 'recap', 'settings', 'history', 'howto', 'credits', 'fame', 'achievements', 'codex', 'intro', 'tutdone', 'records'];

/** Music by depth: floors 1-3, 4-6, 7-9 each have their own mood; floor 10 is the boss theme. */
function moodFor(): Mood {
  if (screen === 'game' || screen === 'boons' || overlayReturn === 'game') {
    const f = game?.floor ?? 1;
    return f >= FLOORS ? 'boss' : f >= 7 ? 'abyss' : f >= 4 ? 'deep' : 'dungeon';
  }
  return 'title';
}

function show(next: Screen) {
  const prev = screen;
  if (OVERLAYS.includes(next) && !OVERLAYS.includes(prev)) overlayReturn = prev;
  screen = next;
  const titleUnder = OVERLAYS.includes(next) && overlayReturn === 'title' && !['pause', 'recap', 'boons', 'tutdone'].includes(next);
  for (const id of SECTIONS) $(id).classList.toggle('active', id === next || (id === 'title' && titleUnder));
  const inGame = next === 'game' || next === 'pause' || next === 'recap' || next === 'boons' || (OVERLAYS.includes(next) && overlayReturn === 'game');
  $('hud').classList.toggle('hidden', !inGame);
  canvas.classList.toggle('backdrop', !inGame);
  if (next !== 'loading') music.play(moodFor());
  if (next === 'settings') buildSettings();
  if (next === 'history') buildHistory();
  if (next === 'fame') buildFame();
  if (next === 'achievements') buildAchievements();
  if (next === 'codex') buildCodex();
  hideTooltip();
  const first = document.querySelector<HTMLButtonElement>(`#${next} .menu button.primary`) ?? document.querySelector<HTMLButtonElement>(`#${next} .menu button, #${next} .boon-card`);
  if (first && next !== 'game') first.focus({ preventScroll: true });
}

let subReturn: Screen | null = null;
function back() {
  audio.play('uiBack');
  if (subReturn) { const r = subReturn; subReturn = null; show(r); return; }
  show(overlayReturn === 'game' ? 'pause' : overlayReturn);
}

async function transition(fn: () => void) {
  const f = $('fade');
  f.classList.add('on');
  await wait(280);
  fn();
  await wait(60);
  f.classList.remove('on');
}

// ---------------- runs ----------------
function startRun(seed: number, m: RunRecord['mode']) {
  void transition(() => {
    mode = m;
    $('hint').classList.remove('on', 'coach');
    stopBackdrop();
    game = newRun(seed);
    metrics = null;
    walk = null;
    view.backdrop = false;
    view.setState(game);
    view.dim = 0;
    view.zoom = settings.zoom;
    show('game');
    refreshHud();
    banner('FLOOR 1', m === 'daily' ? `daily seed ${todayKey()}` : `seed ${seed}`);
    if (!ATTRACT) hint('start', 'Arrow keys or WASD to move, or click a tile. Walk into enemies to attack. Find the stairs.');
  });
}

interface Bests { floor: number; gold: number; fastestWin: number | null; wins: number }
function bests(h: RunRecord[]): Bests {
  const wins = h.filter((r) => r.won);
  return {
    floor: h.reduce((m, r) => Math.max(m, r.floor), 0),
    gold: h.reduce((m, r) => Math.max(m, r.gold ?? 0), 0),
    fastestWin: wins.length ? Math.min(...wins.map((r) => r.turns)) : null,
    wins: wins.length,
  };
}

function endRun() {
  const s = game!;
  walk = null;
  const before = bests(loadHistory());
  const rec: RunRecord = {
    date: new Date().toISOString(), seed: s.seed, mode: mode === 'tutorial' ? 'custom' : mode, won: s.status === 'won', floor: s.floor, turns: s.turn,
    kills: s.kills, level: s.player.level, killedBy: s.killedBy, gold: s.gold, boons: s.boons.length, damage: s.stats.damageDealt,
    score: runScore(s),
  };
  const recording = !ATTRACT && mode !== 'tutorial';
  const rank = recording ? pushFame(rec) : 0;
  if (recording) { pushHistory(rec); announce(checkAchievements(s, [], { daily: mode === 'daily', ended: true })); }
  renderBest();
  setTimeout(() => {
    $('recap-title').textContent = rec.won ? 'VICTORY' : 'You died';
    $('recap-title').className = rec.won ? 'won' : 'dead';
    $('recap-score').innerHTML = `Score ${rec.score}${rank ? ` · #${rank} in the hall of fame` : ''}<small>${SCORE_RULE}</small>`;
    $('recap-sub').textContent = rec.won ? `The Lich is dust after ${s.turn} turns. The depths are yours.` : `Killed by ${s.killedBy ?? 'the dark'} on floor ${s.floor}.`;
    const rows: [string, string][] = [
      ['Floor reached', `${s.floor} / ${FLOORS}`], ['Turns', String(s.turn)], ['Kills', `${s.kills} (${s.stats.elites} elite)`], ['Level', String(s.player.level)],
      ['Gold', String(s.gold)], ['Chests opened', String(s.stats.chests)], ['Damage dealt / taken', `${s.stats.damageDealt} / ${s.stats.damageTaken}`],
      ['Potions drunk', String(s.stats.potionsUsed)], ['Boons', s.boons.map((b) => BOONS[b].name).join(', ') || 'none'],
    ];
    $('recap-stats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    const badges: string[] = [];
    if (rec.floor > before.floor) badges.push('<span class="badge new">New deepest floor!</span>');
    if (s.gold > before.gold && s.gold > 0) badges.push('<span class="badge new">New gold record!</span>');
    if (rec.won && (before.fastestWin === null || rec.turns < before.fastestWin)) badges.push('<span class="badge new">Fastest win!</span>');
    const after = bests([rec, ...loadHistory()]);
    badges.push(`<span class="badge">best floor ${after.floor}</span>`, `<span class="badge">best gold ${after.gold}</span>`);
    if (after.fastestWin !== null) badges.push(`<span class="badge">fastest win ${after.fastestWin} turns</span>`);
    $('recap-bests').innerHTML = badges.join('');
    $('recap-seed').textContent = String(s.seed);
    $('copy-seed').textContent = 'Copy seed';
    show('recap');
    if (rec.won) { audio.play('win'); confetti(); }
  }, rec.won ? 1100 : 1200);
}

function confetti() {
  const s = game;
  if (!s) return;
  let n = 0;
  const id = setInterval(() => {
    view.onEvents([{ t: 'won' }]);
    if (++n > 6) clearInterval(id);
  }, 260);
}

function renderBest() {
  const ach = `${Object.keys(unlocked()).length}/${ACHIEVEMENTS.length}`;
  $('ach-count').textContent = ach;
  $('ach-count2').textContent = ach;
  const h = loadHistory();
  // First visit: the tutorial is a primary action; afterwards it moves to the secondary row.
  const fresh = !h.length && !lsGet('depths.tutorial.v1');
  $('tut-primary').classList.toggle('hidden', !fresh);
  $('tut-secondary').classList.toggle('hidden', fresh);
  if (!h.length) { $('best-line').textContent = 'No runs yet. The stairs are waiting.'; return; }
  const b = bests(h);
  $('best-line').textContent = `${h.length} runs · deepest floor ${b.floor} · ${b.wins} ${b.wins === 1 ? 'win' : 'wins'} · best gold ${b.gold}`;
}

// ---------------- title backdrop (bot playing, whole map shown, slow pan) ----------------
function startBackdrop() {
  backdropGame = newRun(Math.floor(Math.random() * 1e9));
  view.setState(backdropGame);
  view.backdrop = true;
  view.dim = 0.25;
  view.zoom = 2;
  clearInterval(backdropTimer);
  backdropTimer = window.setInterval(() => {
    if (!backdropGame || screen === 'game') return;
    if (backdropGame.status !== 'playing' || backdropGame.turn > 1500) { startBackdrop(); return; }
    const ev = act(backdropGame, botIntent(backdropGame));
    if (ev.some((e) => e.t === 'descend')) { view.setState(backdropGame); return; }
    view.onEvents(ev);
  }, 240);
}
function stopBackdrop() {
  clearInterval(backdropTimer);
  backdropGame = null;
  view.backdrop = false;
  view.zoom = settings.zoom;
}

/**
 * Trailer mode (?attract=1): the bot plays full screen. Each run is fast-forwarded headlessly
 * until a fight is about to start in view, so footage opens on action. ?floor=10 fast-forwards a
 * run the bot wins (seed from ?seed=, default 7) to the boss floor.
 */
function startAttractRun() {
  const wantFloor = Number(params.get('floor') ?? 0);
  const seedParam = params.get('seed');
  void transition(() => {
    let s: GameState;
    let seed = seedParam ? Number(seedParam) : wantFloor ? 7 : Math.floor(Math.random() * 1e9);
    for (let tries = 0; ; tries++) {
      s = newRun(seed);
      const ff = (stop: (g: GameState) => boolean, limit: number) => {
        for (let i = 0; i < limit && s.status === 'playing' && !stop(s); i++) act(s, botIntent(s));
      };
      if (wantFloor > 1) ff((g) => g.floor >= wantFloor && !g.pendingBoons, 8000);
      // On the boss floor, open on the Lich itself.
      if (wantFloor >= FLOORS) ff((g) => g.enemies.some((e) => e.kind === 'lich' && e.awake && g.visible[e.y * g.w + e.x]), 3000);
      ff((g) => g.enemies.some((e) => e.hp > 0 && g.visible[e.y * g.w + e.x] && (e.awake || e.ai !== 'ambusher') && Math.abs(e.x - g.player.x) + Math.abs(e.y - g.player.y) <= 5), wantFloor ? 600 : 300);
      if (s.status === 'playing' || tries > 5) break;
      seed++;
    }
    mode = 'new';
    stopBackdrop();
    game = s;
    metrics = null;
    walk = null;
    view.backdrop = false;
    view.setState(game);
    view.zoom = settings.zoom;
    show('game');
    refreshHud();
    floorBanner();
  });
}

function attractTick() {
  if (!game) return;
  if (game.status !== 'playing') {
    if (screen === 'recap' && performance.now() - lastInput > 4000) { lastInput = performance.now(); startAttractRun(); }
    return;
  }
  if (screen !== 'game') return;
  if (game.pendingBoons) { const it = botIntent(game); chooseBoon(it.type === 'boon' ? it.index : 0); return; }
  lastInput = 0;
  doIntent(botIntent(game));
}

// ---------------- input ----------------
const MOVES: Record<string, [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], k: [0, -1], j: [0, 1], h: [-1, 0], l: [1, 0],
};

function doIntent(intent: Intent, fromWalk = false) {
  if (!game || game.status !== 'playing' || screen !== 'game') return;
  if (intent.type === 'boon' || game.pendingBoons) {
    // Boons always go through the picker path (it ends the tutorial and shows the floor banner).
    if (intent.type === 'boon') chooseBoon(intent.index);
    return;
  }
  if (!fromWalk) walk = null;
  const now = performance.now();
  if (!fromWalk && !ATTRACT && now - lastInput < 75) return;
  lastInput = now;
  const ev = act(game, intent);
  handleEvents(ev);
  refreshHud();
  if (game.status !== 'playing') endRun();
}

function handleEvents(ev: GameEvent[]) {
  const s = game!;
  if (ev.some((e) => e.t === 'descend')) {
    view.setState(s);
    metrics = null;
    walk = null;
    audio.play('descend');
    audio.play('stinger', { vol: 0.8 });
    music.play(moodFor());
    refreshHud();
    if (mode === 'tutorial') { coach('Every staircase offers a boon: a permanent gift for this run. Pick one with 1, 2 or 3.'); }
    if (s.pendingBoons && !ATTRACT) setTimeout(() => openBoons(), 380);
    else floorBanner();
    return;
  }
  view.onEvents(ev);
  const play = (n: Sfx, o?: { vol?: number; rate?: number }) => audio.play(n, o);
  for (const e of ev) {
    switch (e.t) {
      case 'move': if (e.id === s.player.id) play('step', { rate: 0.8 + Math.random() * 0.4 }); break;
      case 'hit': play(e.dst === s.player.id ? 'hurt' : e.crit ? 'crit' : 'hit'); break;
      case 'die': play('kill'); break;
      case 'pickup': play(ITEMS[e.kind].type === 'scroll' ? 'scroll' : 'pickup'); break;
      case 'equip': play('equip'); break;
      case 'heal': play('potion'); break;
      case 'levelup': play('levelup'); break;
      case 'notice': play('notice'); break;
      case 'aim': play('blocked', { vol: 0.5, rate: 1.6 }); break;
      case 'shot': play(e.bolt ? 'bolt' : 'shot'); break;
      case 'summon': play('summon'); break;
      case 'phase': play('death', { vol: 0.6 }); banner('ENRAGED', 'the Lich tears at the dark'); break;
      case 'teleport': play('scroll'); break;
      case 'gold': play('coins'); break;
      case 'chest': play('chest'); if (e.mimic) play('mimic'); break;
      case 'poison': play('hurt', { vol: 0.4 }); break;
      case 'reveal': case 'blink': play('scroll'); break;
      case 'blocked': play('blocked'); break;
      case 'playerDied': play('death'); break;
      case 'won': break;
    }
  }
  if (!ATTRACT) {
    meet(s.enemies.filter((e) => e.hp > 0 && s.visible[e.y * s.w + e.x] && (e.awake || e.ai !== 'ambusher')).map((e) => e.kind as EnemyKind));
    for (const e of ev) if (e.t === 'die') slay(e.kind as EnemyKind);
    if (mode === 'tutorial') advanceTutorial();
    else { contextualHints(ev); announce(checkAchievements(s, ev, { daily: mode === 'daily', ended: false })); }
  }
  const p = s.player;
  const onStairs = !!s.stairs && p.x === s.stairs.x && p.y === s.stairs.y;
  $('prompt').textContent = onStairs ? 'Space · descend the stairs' : '';
  $('prompt').classList.toggle('on', onStairs);
}

// Boon choice.
function openBoons() {
  const s = game;
  if (!s || !s.pendingBoons) return;
  $('boon-cards').innerHTML = s.pendingBoons.map((b, i) => {
    const d = BOONS[b];
    return `<button class="boon-card" data-boon="${i}">${spriteDiv(d.sprite)}<b>${d.name}</b><span>${d.desc}</span><kbd>${i + 1}</kbd></button>`;
  }).join('');
  audio.play('levelup', { vol: 0.6 });
  show('boons');
}
function chooseBoon(i: number) {
  if (!game || !game.pendingBoons) return;
  const ev = act(game, { type: 'boon', index: i });
  audio.play('equip');
  show('game');
  view.onEvents(ev);
  refreshHud();
  if (mode === 'tutorial') {
    $('hint').classList.remove('on', 'coach');
    try { localStorage.setItem('depths.tutorial.v1', '1'); } catch { /* ignore */ }
    show('tutdone');
    return;
  }
  floorBanner();
}

function floorBanner() {
  const s = game!;
  banner(`FLOOR ${s.floor}`, s.floor === FLOORS ? 'the Lich awaits' : ['the air grows colder', 'something stirs below', 'deeper still', 'no way back up'][s.floor % 4]);
}
$('boon-cards').addEventListener('click', (e) => {
  const c = (e.target as HTMLElement).closest<HTMLElement>('.boon-card');
  if (c) chooseBoon(Number(c.dataset.boon));
});

function unlockAudio() {
  const fresh = !audio.ctx;
  audio.unlock();
  if (fresh) { music.pending = music.pending ?? moodFor(); music.resume(); }
}

window.addEventListener('keydown', (e) => {
  unlockAudio();
  if (e.target instanceof HTMLInputElement && e.key !== 'Escape' && e.key !== 'Enter') return;
  if (e.key === 'F1' || e.key === '`') { e.preventDefault(); toggleOverlay(); return; }
  if (e.key === 'm' || e.key === 'M') { toast(audio.toggleMute() ? 'Muted' : 'Sound on'); return; }
  if (screen === 'boons') {
    if (/^[1-3]$/.test(e.key)) chooseBoon(Number(e.key) - 1);
    return;
  }
  if (screen === 'game') {
    const mv = MOVES[e.key] ?? MOVES[e.key.toLowerCase()];
    if (mv) { e.preventDefault(); doIntent({ type: 'move', dx: mv[0], dy: mv[1] }); return; }
    if (e.key === ' ' || e.key === '>' || e.key === 'Enter') { e.preventDefault(); doIntent({ type: 'descend' }); return; }
    if (e.key === '.' || e.key === 'z' || e.key === 'Z') { doIntent({ type: 'wait' }); return; }
    if (e.key === 'o' || e.key === 'O' || e.key === 'x' || e.key === 'X') { autoExplore(); return; }
    if (/^[1-9]$/.test(e.key)) { doIntent({ type: 'use', slot: Number(e.key) - 1 }); return; }
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') { audio.play('ui'); show('pause'); return; }
    return;
  }
  if (e.key === 'Escape') {
    if (screen === 'pause') { audio.play('uiBack'); show('game'); }
    else if (['settings', 'history', 'howto', 'credits', 'fame', 'achievements', 'codex', 'records', 'intro'].includes(screen)) back();
    return;
  }
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.id === 'custom-seed') { menuAction('custom'); return; }
  menuKeys(e);
});

/** Keyboard menus: arrows move focus between the visible buttons of the active screen; Enter/Space press. */
function menuKeys(e: KeyboardEvent) {
  const section = document.querySelector<HTMLElement>(`#${screen}`);
  if (!section) return;
  const buttons = Array.from(section.querySelectorAll<HTMLButtonElement>('button')).filter((b) => b.offsetParent !== null);
  if (!buttons.length) return;
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
    e.preventDefault();
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    buttons[(i < 0 ? 0 : i + step + buttons.length) % buttons.length].focus();
    audio.play('ui', { vol: 0.4 });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    (i >= 0 ? buttons[i] : buttons[0]).click();
  } else if (e.key === ' ' && i < 0) {
    e.preventDefault();
    buttons[0].click();
  }
}

// Click / tap to move: walk a path over explored tiles, one step every 95 ms.
function clickTile(cx: number, cy: number) {
  const s = game;
  if (!s || screen !== 'game' || s.status !== 'playing') return;
  const t = view.screenToTile(cx, cy);
  const p = s.player;
  const dist = Math.abs(t.x - p.x) + Math.abs(t.y - p.y);
  if (dist === 0) { doIntent(s.stairs && p.x === s.stairs.x && p.y === s.stairs.y ? { type: 'descend' } : { type: 'wait' }); return; }
  if (dist === 1) { doIntent({ type: 'move', dx: t.x - p.x, dy: t.y - p.y }); return; }
  if (t.x < 0 || t.y < 0 || t.x >= s.w || t.y >= s.h || !s.explored[t.y * s.w + t.x]) return;
  const path = walkPath(s, t);
  if (path.length < 2) return;
  walk = { path: path.slice(1), seen: visibleThreats(s), hp: p.hp };
}

function walkPath(s: GameState, to: Point): Point[] {
  const w = s.w, n = w * s.h;
  const prev = new Int32Array(n).fill(-1);
  const q = new Int32Array(n);
  const start = s.player.y * w + s.player.x, goal = to.y * w + to.x;
  let head = 0, tail = 0;
  prev[start] = start; q[tail++] = start;
  while (head < tail) {
    const c = q[head++];
    if (c === goal) break;
    const x = c % w, y = (c / w) | 0;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = x + dx, ny = y + dy, nb = ny * w + nx;
      if (nx < 0 || ny < 0 || nx >= w || ny >= s.h || prev[nb] >= 0 || !s.explored[nb]) continue;
      if (!isFloor(s, nx, ny) && nb !== goal) continue;
      prev[nb] = c; q[tail++] = nb;
    }
  }
  if (prev[goal] < 0) return [];
  const out: Point[] = [];
  for (let c = goal; c !== start; c = prev[c]) out.push({ x: c % w, y: (c / w) | 0 });
  out.push({ x: s.player.x, y: s.player.y });
  return out.reverse();
}

function visibleThreats(s: GameState) {
  return s.enemies.filter((e) => e.hp > 0 && s.visible[e.y * s.w + e.x] && (e.awake || e.ai !== 'ambusher')).length;
}

let walkTimer = 0;
function stepWalk(now: number) {
  const s = game;
  if (!walk || !s || screen !== 'game' || now < walkTimer) return;
  walkTimer = now + 95;
  const next = walk.path.shift();
  // Stop when something new shows up, when hurt, or when the route is used up.
  if (!next || visibleThreats(s) > walk.seen || s.player.hp < walk.hp) { walk = null; return; }
  const dx = next.x - s.player.x, dy = next.y - s.player.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) { walk = null; return; }
  doIntent({ type: 'move', dx, dy }, true);
  if (walk) { walk.seen = Math.max(walk.seen, 0); if (visibleThreats(s) > walk.seen) walk = null; }
}

let pointer0: { x: number; y: number; t: number } | null = null;
let longPress = 0;
canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  pointer0 = { x: e.clientX, y: e.clientY, t: performance.now() };
  if (e.pointerType !== 'mouse') {
    clearTimeout(longPress);
    longPress = window.setTimeout(() => { if (pointer0) { showTooltipAt(e.clientX, e.clientY); pointer0 = null; } }, 450);
  }
});
canvas.addEventListener('pointerup', (e) => {
  clearTimeout(longPress);
  if (!pointer0 || screen !== 'game') { pointer0 = null; return; }
  const dx = e.clientX - pointer0.x, dy = e.clientY - pointer0.y;
  pointer0 = null;
  if (Math.hypot(dx, dy) < 20) { clickTile(e.clientX, e.clientY); return; }
  // Swipe: one step in the swipe direction.
  if (Math.abs(dx) > Math.abs(dy)) doIntent({ type: 'move', dx: Math.sign(dx), dy: 0 });
  else doIntent({ type: 'move', dx: 0, dy: Math.sign(dy) });
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') showTooltipAt(e.clientX, e.clientY);
});
canvas.addEventListener('pointerleave', hideTooltip);

function showTooltipAt(cx: number, cy: number) {
  const s = game;
  if (!s || screen !== 'game') { hideTooltip(); return; }
  const t = view.screenToTile(cx, cy);
  const e = s.enemies.find((a) => a.hp > 0 && a.x === t.x && a.y === t.y && s.visible[a.y * s.w + a.x] && (a.awake || a.ai !== 'ambusher'));
  const tip = $('tooltip');
  if (!e) { hideTooltip(); return; }
  const d = ENEMIES[e.kind as EnemyKind];
  tip.innerHTML = `<b>${e.name}</b> <span class="muted">· ${d.ai}</span><div class="mini"><div style="width:${(100 * e.hp) / e.maxHp}%"></div></div>HP ${e.hp}/${e.maxHp} · ATK ${Math.round(e.atk)}<br><i>${enemyIntent(s, e)}</i>`;
  tip.style.left = `${Math.min(window.innerWidth - 250, cx + 14)}px`;
  tip.style.top = `${Math.max(8, cy - 70)}px`;
  tip.classList.remove('hidden');
}
function hideTooltip() { $('tooltip').classList.add('hidden'); }

window.addEventListener('blur', () => { if (screen === 'game' && !ATTRACT) show('pause'); });
document.addEventListener('visibilitychange', () => { if (document.hidden && screen === 'game' && !ATTRACT) show('pause'); });

document.addEventListener('click', (e) => {
  unlockAudio();
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
  if (btn) menuAction(btn.dataset.action!);
});

function menuAction(a: string) {
  if (a !== 'back') audio.play('ui');
  switch (a) {
    case 'new':
      if (!lsGet('depths.intro.v1')) { try { localStorage.setItem('depths.intro.v1', '1'); } catch { /* ignore */ } show('intro'); break; }
      startRun(Math.floor(Math.random() * 1_000_000_000), 'new');
      break;
    case 'descend-now': startRun(Math.floor(Math.random() * 1_000_000_000), 'new'); break;
    case 'tutorial': startTutorial(); break;
    case 'seed': {
      const row = $('seed-row');
      row.classList.toggle('hidden');
      if (!row.classList.contains('hidden')) ($('custom-seed') as HTMLInputElement).focus();
      break;
    }
    case 'fame': case 'achievements': case 'history': case 'codex':
      if (screen === 'records') subReturn = 'records';
      show(a as Screen);
      break;
    case 'daily': startRun(hashString(`depths-daily-${todayKey()}`) % 1_000_000_000, 'daily'); break;
    case 'custom': {
      const v = ($('custom-seed') as HTMLInputElement).value.trim();
      if (!v) { toast('Type a seed first'); return; }
      startRun(/^\d+$/.test(v) ? Number(v) % 4294967296 : hashString(v) % 1_000_000_000, 'custom');
      break;
    }
    case 'retry': if (mode === 'tutorial') startTutorial(); else if (game) startRun(game.seed, mode); break;
    case 'title': void transition(() => { game = null; $('hint').classList.remove('on', 'coach'); startBackdrop(); show('title'); }); break;
    case 'resume': show('game'); break;
    case 'pause': if (screen === 'game') show('pause'); break;
    case 'abandon':
      if (game && game.status === 'playing') { game.status = 'dead'; game.killedBy = 'giving up'; endRun(); }
      break;
    case 'copy-seed': {
      const seed = $('recap-seed').textContent ?? '';
      const url = `${location.href.split('#')[0].split('?')[0]}#seed=${seed}`;
      navigator.clipboard?.writeText(`Depths seed ${seed} · ${url}`).then(() => { $('copy-seed').textContent = 'Copied!'; }, () => { $('copy-seed').textContent = 'Copy failed'; });
      break;
    }
    case 'back': back(); break;
    default: show(a as Screen);
  }
}

// ---------------- HUD ----------------
function spriteDiv(sprite: number, cls = 'sprite') {
  return `<div class="${cls}" style="--sx:${sprite % 12};--sy:${Math.floor(sprite / 12)}"></div>`;
}

function refreshHud() {
  const s = game;
  if (!s) return;
  const p = s.player;
  $('hp-fill').style.width = `${(100 * p.hp) / p.maxHp}%`;
  $('hp-text').textContent = `HP ${p.hp}/${p.maxHp}`;
  $('hp-fill').parentElement!.classList.toggle('low', p.hp <= p.maxHp * 0.3);
  $('xp-fill').style.width = `${(100 * p.xp) / p.xpNext}%`;
  $('xp-text').textContent = `LV ${p.level} · XP ${p.xp}/${p.xpNext}`;
  $('floor-text').textContent = mode === 'tutorial' && s.floor === 0 ? 'Tutorial' : `Floor ${s.floor}/${FLOORS}`;
  $('seed-text').textContent = `turn ${s.turn} · seed ${s.seed}`;
  $('gear').innerHTML = `<span class="slot">${p.weapon ? spriteDiv(ITEMS[p.weapon].sprite, 'sprite sm') : '<span class="muted">fists</span>'} ATK ${p.atk}</span>`
    + `<span class="slot">${p.armor ? spriteDiv(ITEMS[p.armor].sprite, 'sprite sm') : ''} DEF ${p.def}</span>`;
  $('status').innerHTML = `<span class="chip gold">${s.gold} gold</span>`
    + (p.poison > 0 ? `<span class="chip poison">poisoned ${p.poison}</span>` : '')
    + (s.boons.length ? `<span class="chip boon" title="${s.boons.map((b) => BOONS[b].name).join(', ')}">${s.boons.length} boon${s.boons.length > 1 ? 's' : ''}</span>` : '');
  const cells: string[] = [];
  for (let i = 0; i < 9; i++) {
    const k = p.inventory[i];
    cells.push(`<div class="cell" data-slot="${i}" title="${k ? `${ITEMS[k].name}: ${ITEMS[k].desc}` : ''}"><b>${i + 1}</b>${k ? spriteDiv(ITEMS[k].sprite) : ''}</div>`);
  }
  $('hotbar').innerHTML = cells.join('');
  $('log').innerHTML = s.log.slice(-6).map((l) => `<li class="${l.kind}">${l.text}</li>`).join('');
  const boss = s.enemies.find((e) => e.kind === 'lich' && e.awake && e.hp > 0);
  $('bossbar').classList.toggle('hidden', !boss);
  if (boss) $('boss-fill').style.width = `${(100 * boss.hp) / boss.maxHp}%`;
  if (view.overlay) refreshOverlay();
}

$('hotbar').addEventListener('click', (e) => {
  const cell = (e.target as HTMLElement).closest<HTMLElement>('.cell');
  if (cell) doIntent({ type: 'use', slot: Number(cell.dataset.slot) });
});

function toggleOverlay() {
  settings.overlay = !settings.overlay;
  saveSettings(settings);
  applySettings();
  toast(settings.overlay ? 'Engineering overlay on' : 'Engineering overlay off');
}

function refreshOverlay() {
  const s = game;
  if (!s) return;
  if (!metrics || metrics.floor !== s.floor) {
    const t0 = performance.now();
    const m = analyzeMap(s.grid, s.w, s.h);
    metrics = { floor: s.floor, m, ms: performance.now() - t0 };
    view.overlayPath = s.stairs ? shortestPath(s.grid, s.w, s.h, s.start, s.stairs) : [];
  }
  const m = metrics.m;
  const awake = s.enemies.filter((e) => e.awake).length;
  $('eng').innerHTML = `<h3>ENGINEERING OVERLAY</h3>
  <dl><dt>seed</dt><dd>${s.seed}</dd><dt>floor seed</dt><dd>derive(seed, ${s.floor})</dd><dt>generator</dt><dd>BSP (benchmark pick)</dd>
  <dt>map</dt><dd>${s.w}×${s.h}</dd><dt>connectivity</dt><dd>${(m.connectivity * 100).toFixed(1)}%</dd><dt>regions</dt><dd>${m.components}</dd>
  <dt>dead ends</dt><dd>${m.deadEnds}</dd><dt>start→stairs (BFS)</dt><dd>${m.pathLength} steps</dd><dt>floor share</dt><dd>${(m.floorShare * 100).toFixed(1)}%</dd>
  <dt>explored</dt><dd>${((100 * s.exploredFloor) / s.floorCells).toFixed(0)}%</dd><dt>analysis time</dt><dd>${metrics.ms.toFixed(2)} ms</dd></dl>
  <dl><dt>turn</dt><dd>${s.turn}</dd><dt>enemies</dt><dd>${s.enemies.length} (${awake} awake)</dd><dt>knobs</dt><dd>hp×${s.knobs.hpMult} dmg×${s.knobs.dmgMult} fg×${s.knobs.floorScale}</dd></dl>
  <h3>BALANCE TARGET (BOT POLICY)</h3><dl><dt>median floor</dt><dd>5</dd><dt>win rate</dt><dd>15–25%</dd></dl>
  <div class="muted">blue dots: start→stairs shortest path · ring: FOV radius · labels: enemy AI</div>`;
}

// ---------------- settings & history ----------------
function applySettings() {
  audio.setVolumes(settings);
  if (!view.backdrop) view.zoom = settings.zoom;
  view.shakeEnabled = settings.shake;
  view.overlay = settings.overlay;
  $('eng').classList.toggle('hidden', !settings.overlay);
  if (settings.overlay) refreshOverlay();
}

function buildSettings() {
  const f = $('settings-form');
  const slider = (key: 'master' | 'music' | 'sfx', label: string) =>
    `<label for="s-${key}">${label}</label><input id="s-${key}" type="range" min="0" max="1" step="0.05" value="${settings[key]}"><span id="v-${key}">${Math.round(settings[key] * 100)}%</span>`;
  f.innerHTML = slider('master', 'Master') + slider('sfx', 'Effects') + slider('music', 'Music')
    + `<label for="s-shake">Screen shake</label><input id="s-shake" type="checkbox" ${settings.shake ? 'checked' : ''}><span></span>`
    + `<label for="s-zoom">Tile size</label><select id="s-zoom">${[2, 3, 4].map((z) => `<option value="${z}" ${settings.zoom === z ? 'selected' : ''}>${z * 16}px</option>`).join('')}</select><span></span>`
    + `<label for="s-overlay">Engineering overlay</label><input id="s-overlay" type="checkbox" ${settings.overlay ? 'checked' : ''}><span>F1</span>`;
  f.oninput = () => {
    for (const k of ['master', 'sfx', 'music'] as const) {
      settings[k] = Number(($(`s-${k}`) as HTMLInputElement).value);
      $(`v-${k}`).textContent = `${Math.round(settings[k] * 100)}%`;
    }
    settings.shake = ($('s-shake') as HTMLInputElement).checked;
    settings.zoom = Number(($('s-zoom') as unknown as HTMLSelectElement).value);
    settings.overlay = ($('s-overlay') as HTMLInputElement).checked;
    saveSettings(settings);
    applySettings();
  };
  f.onchange = () => audio.play('ui', { vol: 0.6 });
}

function buildHistory() {
  const h = loadHistory();
  const b = bests(h);
  $('history-list').innerHTML = h.length
    ? `<div class="bests"><span class="badge">best floor ${b.floor}</span><span class="badge">wins ${b.wins}</span><span class="badge">best gold ${b.gold}</span>${b.fastestWin !== null ? `<span class="badge">fastest win ${b.fastestWin} turns</span>` : ''}</div>`
      + `<table class="hist"><tr><th>date</th><th>seed</th><th>mode</th><th>result</th><th>floor</th><th>lvl</th><th>turns</th><th>kills</th><th>gold</th><th>score</th></tr>${h.map((r) =>
        `<tr><td>${r.date.slice(0, 10)}</td><td>${r.seed}</td><td>${r.mode}</td><td class="${r.won ? 'win' : 'loss'}">${r.won ? 'won' : `died: ${r.killedBy ?? '?'}`}</td><td>${r.floor}</td><td>${r.level}</td><td>${r.turns}</td><td>${r.kills}</td><td>${r.gold ?? 0}</td><td>${r.score ?? ''}</td></tr>`).join('')}</table>`
    : '<p class="muted">No runs yet.</p>';
}

function buildFame() {
  const f = loadFame();
  $('score-rule').textContent = `score = ${SCORE_RULE}`;
  $('fame-list').innerHTML = f.length
    ? `<table class="hist"><tr><th>#</th><th>score</th><th>result</th><th>floor</th><th>kills</th><th>gold</th><th>seed</th><th>date</th></tr>${f.map((r, i) =>
      `<tr><td>${i + 1}</td><td><b>${r.score ?? 0}</b></td><td class="${r.won ? 'win' : 'loss'}">${r.won ? 'won' : `died: ${r.killedBy ?? '?'}`}</td><td>${r.floor}</td><td>${r.kills}</td><td>${r.gold ?? 0}</td><td>${r.seed}</td><td>${r.date.slice(0, 10)}</td></tr>`).join('')}</table>`
    : '<p class="muted">No scores yet. Go down there.</p>';
}

function buildAchievements() {
  const have = unlocked();
  $('ach-list').innerHTML = ACHIEVEMENTS.map((a) => `<div class="ach ${have[a.id] ? '' : 'locked'}">${spriteDiv(a.sprite)}<div><b>${a.name}</b><span>${a.desc}${have[a.id] ? ` · ${have[a.id].slice(0, 10)}` : ''}</span></div></div>`).join('');
}

const achQueue: Achievement[] = [];
let achShowing = false;
/** Queue unlock toasts so several unlocks in one turn show one after another. */
function announce(list: Achievement[]) {
  achQueue.push(...list);
  if (achShowing || !achQueue.length) return;
  achShowing = true;
  const a = achQueue.shift()!;
  const t = $('toast');
  t.classList.add('ach');
  t.innerHTML = `${spriteDiv(a.sprite)}<div>Achievement: ${a.name}<small>${a.desc}</small></div>`;
  t.classList.add('on');
  audio.play('achievement');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    t.classList.remove('on');
    setTimeout(() => { t.classList.remove('ach'); achShowing = false; announce([]); }, 300);
  }, 2600);
  renderBest();
}

let toastTimer = 0;
function toast(msg: string) {
  const t = $('toast');
  if (achShowing) return;
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('on'), 1600);
}

// ---------------- tutorial ----------------
function startTutorial() {
  void transition(() => {
    mode = 'tutorial';
    stopBackdrop();
    game = tutorialState();
    tutStep = 0;
    metrics = null;
    walk = null;
    view.backdrop = false;
    view.setState(game);
    view.dim = 0;
    view.zoom = settings.zoom;
    show('game');
    refreshHud();
    banner('TUTORIAL', 'six rooms, six lessons');
    coach(TUTORIAL_STEPS[0].text);
  });
}

function advanceTutorial() {
  const s = game!;
  let moved = false;
  while (tutStep < TUTORIAL_STEPS.length && TUTORIAL_STEPS[tutStep].done(s)) { tutStep++; moved = true; }
  if (moved && tutStep < TUTORIAL_STEPS.length) { coach(TUTORIAL_STEPS[tutStep].text); audio.play('achievement', { vol: 0.5 }); }
}

/** Persistent tutorial instruction (stays until the step is done). */
function coach(text: string) {
  clearTimeout(hintTimer);
  $('hint').innerHTML = `<span>${text}</span>`;
  $('hint').classList.add('on', 'coach');
}

// ---------------- bestiary ----------------
function buildCodex() {
  const c = loadCodex();
  $('codex-list').innerHTML = (Object.keys(ENEMIES) as EnemyKind[]).map((k) => {
    const d = ENEMIES[k];
    if (!c.seen[k]) return `<div class="codex-card locked">${spriteDiv(d.sprite)}<div><b>???</b><i>Not yet met.</i></div></div>`;
    const where = k === 'mimic' ? 'hides in chests' : d.minFloor === d.maxFloor ? `floor ${d.minFloor}` : `floors ${d.minFloor}–${d.maxFloor}`;
    return `<div class="codex-card">${spriteDiv(d.sprite)}<div><b>${d.name}</b><i>${LORE[k]}</i>`
      + `<span class="st">HP ${d.hp} · ATK ${d.atk} · DEF ${d.def} · speed ${d.speed} · sight ${d.sight}${d.range ? ` · range ${d.range}` : ''}<br>AI: ${d.ai} · ${where} · slain ${c.slain[k] ?? 0}</span></div></div>`;
  }).join('');
  $('codex-items').innerHTML = Object.values(ITEMS).map((d) => `<div class="codex-card">${spriteDiv(d.sprite)}<div><b>${d.name}</b><span class="st">${d.desc}</span></div></div>`).join('');
  $('codex-boons').innerHTML = Object.values(BOONS).map((d) => `<div class="codex-card">${spriteDiv(d.sprite)}<div><b>${d.name}</b><span class="st">${d.desc}</span></div></div>`).join('');
}

// ---------------- auto-explore (QoL) ----------------
/** Walks to the nearest unexplored edge (or the stairs once the floor is explored); same stop rules as click-to-move. */
function autoExplore() {
  const s = game;
  if (!s || screen !== 'game' || s.status !== 'playing') return;
  const w = s.w, n = w * s.h;
  const prev = new Int32Array(n).fill(-1);
  const q = new Int32Array(n);
  const start = s.player.y * w + s.player.x;
  let head = 0, tail = 0, goal = -1;
  prev[start] = start; q[tail++] = start;
  const frontier = (c: number) => {
    const x = c % w, y = (c / w) | 0;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < s.h && !s.explored[ny * w + nx]) return true;
    }
    return false;
  };
  while (head < tail) {
    const c = q[head++];
    if (c !== start && frontier(c)) { goal = c; break; }
    const x = c % w, y = (c / w) | 0;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const nx = x + dx, ny = y + dy, nb = ny * w + nx;
      if (nx < 0 || ny < 0 || nx >= w || ny >= s.h || prev[nb] >= 0 || !s.explored[nb] || !isFloor(s, nx, ny)) continue;
      prev[nb] = c; q[tail++] = nb;
    }
  }
  let target: Point | null = goal >= 0 ? { x: goal % w, y: (goal / w) | 0 } : null;
  if (!target && s.stairs && s.explored[s.stairs.y * w + s.stairs.x]) { target = s.stairs; toast('Floor explored: heading for the stairs'); }
  if (!target) { toast('Nothing left to explore'); return; }
  const path = walkPath(s, target);
  if (path.length >= 2) walk = { path: path.slice(1), seen: visibleThreats(s), hp: s.player.hp };
}

// ---------------- banner, hints ----------------
let bannerTimer = 0;
function banner(title: string, sub: string) {
  $('banner-title').textContent = title;
  $('banner-sub').textContent = sub;
  $('banner').classList.add('on');
  clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => $('banner').classList.remove('on'), 1800);
}

const HINT_KEY = 'depths.hints.v1';
let seenHints: Set<string>;
try { seenHints = new Set(JSON.parse(localStorage.getItem(HINT_KEY) ?? '[]')); } catch { seenHints = new Set(); }
let hintTimer = 0;
/** Shows a one-time contextual tip (remembered across runs). */
function hint(key: string, text: string, sprite?: number) {
  if (seenHints.has(key)) return;
  seenHints.add(key);
  try { localStorage.setItem(HINT_KEY, JSON.stringify([...seenHints])); } catch { /* ignore */ }
  $('hint').innerHTML = `${sprite !== undefined ? spriteDiv(sprite) : ''}<span>${text}</span>`;
  $('hint').classList.add('on');
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => $('hint').classList.remove('on'), 4500);
}

function contextualHints(ev: GameEvent[]) {
  const s = game!;
  for (const e of s.enemies) {
    if (e.hp > 0 && s.visible[e.y * s.w + e.x] && (e.awake || e.ai !== 'ambusher')) {
      const d = ENEMIES[e.kind as EnemyKind];
      hint(`enemy-${e.kind}`, `<b>${d.name[0].toUpperCase()}${d.name.slice(1)}</b>: ${d.blurb}`, d.sprite);
      if (e.elite) hint('elite', 'Golden glow = elite: tougher, and it always drops loot.', e.sprite);
    }
  }
  for (const e of ev) {
    if (e.t === 'aim') hint('aim', 'Dashed line: it fires next turn. Step out of its line of sight to make it miss.');
    if (e.t === 'pickup' && ITEMS[e.kind].type === 'potion') hint('potion', 'Potions go in your pack. Press the number key (1–9) to drink one. They also cure poison.', ITEMS[e.kind].sprite);
    if (e.t === 'pickup' && ITEMS[e.kind].type === 'scroll') hint('scroll', 'Scrolls are single-use magic. Press its number key to read it.', ITEMS[e.kind].sprite);
    if (e.t === 'equip') hint('equip', 'Better gear is equipped as soon as you step on it. Check ATK and DEF at the top.', ITEMS[e.kind].sprite);
    if (e.t === 'levelup') hint('level', 'Level up: more HP and attack. Kills give XP.');
    if (e.t === 'onStairs') hint('stairs', 'Stairs! Press Space (or tap yourself) to go down. There is no way back up.');
    if (e.t === 'chest' && !e.mimic) hint('chest', 'Chests hold gold and gear. Gold is your score.');
    if (e.t === 'poison') hint('poison', 'Poisoned: you lose HP each turn. A potion cures it.');
  }
  const p = s.player;
  if (p.hp > 0 && p.hp <= p.maxHp * 0.35 && p.inventory.some((k) => ITEMS[k].type === 'potion')) hint('lowhp', 'Low health! Drink a potion with its number key.', ITEMS.potion.sprite);
  if (s.stairs && s.visible[s.stairs.y * s.w + s.stairs.x]) hint('see-stairs', 'You spot the stairs down. Explore for loot first, or dive.');
}

// ---------------- minimap ----------------
function drawMinimap() {
  const s = game;
  const c = $<HTMLCanvasElement>('minimap');
  if (!s) return;
  const g = c.getContext('2d')!;
  const k = Math.floor(Math.min(c.width / s.w, c.height / s.h));
  const ox = Math.floor((c.width - s.w * k) / 2), oy = Math.floor((c.height - s.h * k) / 2);
  g.clearRect(0, 0, c.width, c.height);
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
    const i = y * s.w + x;
    if (!s.explored[i] || !s.grid[i]) continue;
    g.fillStyle = s.visible[i] ? '#c99a62' : '#5d4936';
    g.fillRect(ox + x * k, oy + y * k, k, k);
  }
  if (s.stairs && s.explored[s.stairs.y * s.w + s.stairs.x]) { g.fillStyle = '#6fd3a0'; g.fillRect(ox + s.stairs.x * k - 1, oy + s.stairs.y * k - 1, k + 2, k + 2); }
  g.fillStyle = '#f2c14e';
  for (const ch of s.chests) if (s.explored[ch.y * s.w + ch.x]) g.fillRect(ox + ch.x * k, oy + ch.y * k, k, k);
  for (const e of s.enemies) if (e.hp > 0 && s.visible[e.y * s.w + e.x] && (e.awake || e.ai !== 'ambusher')) {
    g.fillStyle = e.ai === 'boss' ? '#d59cff' : '#e0524a';
    g.fillRect(ox + e.x * k, oy + e.y * k, k, k);
  }
  g.fillStyle = (frame >> 4) & 1 ? '#ffffff' : '#7fb7ff';
  g.fillRect(ox + s.player.x * k - 1, oy + s.player.y * k - 1, k + 2, k + 2);
}

// ---------------- gamepad ----------------
const padPrev: Record<number, boolean> = {};
let padRepeat = 0;
function pollGamepad(now: number) {
  const pads = navigator.getGamepads?.() ?? [];
  const pad = pads.find((p) => p && p.connected);
  if (!pad) return;
  const pressed = (i: number) => !!pad.buttons[i]?.pressed;
  const edge = (i: number) => { const v = pressed(i); const was = padPrev[i]; padPrev[i] = v; return v && !was; };
  if (edge(9)) { unlockAudio(); if (screen === 'game') show('pause'); else if (screen === 'pause') show('game'); else if (screen === 'title') menuAction('new'); }
  if (screen === 'recap' && edge(0)) menuAction('retry');
  if (screen === 'boons') { if (edge(14)) chooseBoon(0); else if (edge(12) || edge(13)) chooseBoon(1); else if (edge(15)) chooseBoon(2); return; }
  if (screen !== 'game') return;
  const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
  let dx = 0, dy = 0;
  if (pressed(14) || ax < -0.5) dx = -1; else if (pressed(15) || ax > 0.5) dx = 1;
  else if (pressed(12) || ay < -0.5) dy = -1; else if (pressed(13) || ay > 0.5) dy = 1;
  if ((dx || dy) && now > padRepeat) { padRepeat = now + 150; doIntent({ type: 'move', dx, dy }); }
  if (!dx && !dy) padRepeat = 0;
  if (edge(0)) doIntent({ type: 'descend' });
  if (edge(2)) doIntent({ type: 'wait' });
  if (edge(3)) { const slot = game!.player.inventory.findIndex((k) => ITEMS[k].type === 'potion'); if (slot >= 0) doIntent({ type: 'use', slot }); }
}

// ---------------- main loop ----------------
function loop(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  frame++;
  api.frame = frame;
  stepWalk(now);
  view.draw(now, dt);
  if ((screen === 'game' || screen === 'boons') && frame % 4 === 0) drawMinimap();
  pollGamepad(now);
  requestAnimationFrame(loop);
}

const api = {
  frame: 0,
  get screen() { return screen; },
  get state() { return game; },
  get view() { return view; },
  start: (seed: number) => startRun(seed, 'custom'),
  act: (i: Intent) => doIntent(i),
  bot: () => {
    if (!game) return;
    if (screen === 'boons') { const it = botIntent(game); chooseBoon(it.type === 'boon' ? it.index : 0); return; }
    lastInput = 0;
    doIntent(botIntent(game));
  },
  /** Lets the scripted bot play n turns at once (smoke tests, screenshots). Boon screens are auto-picked. */
  autoplay: (n: number) => {
    for (let i = 0; i < n && game && game.status === 'playing'; i++) {
      if (game.pendingBoons) { const it = botIntent(game); const ev = act(game, it); view.onEvents(ev); if (screen === 'boons') show('game'); continue; }
      if (screen !== 'game') break;
      handleEvents(act(game, botIntent(game)));
      if (game.pendingBoons) { $('boons').classList.remove('active'); }
      if (game.status !== 'playing') endRun();
    }
    refreshHud();
  },
};
(window as unknown as { __game: typeof api }).__game = api;

void boot();
