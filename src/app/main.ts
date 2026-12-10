import { act, newRun, type GameEvent, type GameState, type Intent } from '../game/engine.ts';
import { botIntent } from '../game/bot.ts';
import { ENEMIES, ITEMS, FLOORS, type EnemyKind } from '../game/content.ts';
import { hashString } from '../game/rng.ts';
import { analyzeMap, shortestPath, type MapMetrics } from '../analysis/metrics.ts';
import { GameView } from './render.ts';
import { Audio, Music, type Mood, type Sfx } from './audio.ts';
import { loadHistory, loadSettings, pushHistory, saveSettings, type RunRecord, type Settings } from './store.ts';

/**
 * App shell: screens, input, HUD and audio around the engine. The engine never sees the DOM;
 * this file turns key presses into intents and engine events into sound and animation.
 */
type Screen = 'loading' | 'title' | 'game' | 'pause' | 'recap' | 'settings' | 'history' | 'howto' | 'credits';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('world');
const audio = new Audio();
const music = new Music(audio);
let settings: Settings = loadSettings();
let view: GameView;
let screen: Screen = 'loading';
let overlayReturn: Screen = 'title';
let game: GameState | null = null;
let mode: RunRecord['mode'] = 'new';
let attract: GameState | null = null;
let attractTimer = 0;
let lastInput = 0;
let metrics: { floor: number; m: MapMetrics; genMs: number } | null = null;
let frame = 0;
let last = performance.now();
const BASE = new URL('.', document.baseURI).href;

// ---------------- boot ----------------
async function boot() {
  const sheetUrl = `${BASE}img/tinydungeon.png`;
  document.documentElement.style.setProperty('--sheet', `url("${sheetUrl}")`);
  let imgDone = 0, sfxDone = 0, sfxTotal = 1;
  const progress = () => {
    const k = (imgDone + sfxDone / sfxTotal) / 2;
    $('load-fill').style.width = `${Math.round(k * 100)}%`;
  };
  const img = new Image();
  const imgP = new Promise<void>((res, rej) => { img.onload = () => { imgDone = 1; progress(); res(); }; img.onerror = rej; });
  img.src = sheetUrl;
  await Promise.all([imgP, audio.preload(BASE, (d, t) => { sfxDone = d; sfxTotal = t; progress(); })]);
  view = new GameView(canvas, img);
  applySettings();
  $('daily-label').textContent = todayKey();
  renderBest();
  startAttract();
  const hashSeed = new URLSearchParams(location.hash.slice(1)).get('seed');
  await wait(250);
  if (hashSeed) { show('title'); ($('custom-seed') as HTMLInputElement).value = hashSeed; }
  else show('title');
  requestAnimationFrame(loop);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------------- screens ----------------
const OVERLAYS: Screen[] = ['pause', 'recap', 'settings', 'history', 'howto', 'credits'];

function moodFor(): Mood {
  if (screen === 'game' || overlayReturn === 'game') return game && game.floor === FLOORS ? 'boss' : 'dungeon';
  return 'title';
}

function show(next: Screen) {
  const prev = screen;
  if (OVERLAYS.includes(next) && !OVERLAYS.includes(prev)) overlayReturn = prev;
  screen = next;
  for (const id of ['loading', 'title', 'pause', 'recap', 'settings', 'history', 'howto', 'credits']) {
    $(id).classList.toggle('active', id === next || (id === 'title' && OVERLAYS.includes(next) && overlayReturn === 'title' && next !== 'pause' && next !== 'recap'));
  }
  const inGame = next === 'game' || next === 'pause' || next === 'recap' || (OVERLAYS.includes(next) && overlayReturn === 'game');
  $('hud').classList.toggle('hidden', !inGame);
  if (next !== 'loading') music.play(moodFor());
  if (next === 'settings') buildSettings();
  if (next === 'history') buildHistory();
  const first = document.querySelector<HTMLButtonElement>(`#${next} .menu button`);
  if (first && next !== 'game') first.focus({ preventScroll: true });
}

function back() {
  audio.play('uiBack');
  show(overlayReturn === 'game' ? 'pause' : overlayReturn);
}

/** Fade to black, swap, fade back in. */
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
    stopAttract();
    game = newRun(seed);
    metrics = null;
    view.setState(game, performance.now());
    view.dim = 0;
    show('game');
    refreshHud();
    banner('FLOOR 1', m === 'daily' ? `daily seed ${todayKey()}` : `seed ${seed}`);
    hint('start', 'Move with the arrow keys or WASD. Walk into enemies to attack. Find the stairs.');
  });
}

function endRun() {
  const s = game!;
  const rec: RunRecord = {
    date: new Date().toISOString(), seed: s.seed, mode, won: s.status === 'won', floor: s.floor, turns: s.turn,
    kills: s.kills, level: s.player.level, killedBy: s.killedBy,
  };
  pushHistory(rec);
  renderBest();
  setTimeout(() => {
    $('recap-title').textContent = rec.won ? 'Victory' : 'You died';
    $('recap-title').className = rec.won ? 'won' : 'dead';
    $('recap-sub').textContent = rec.won ? 'The Lich is dust. The depths are yours.' : `Killed by ${s.killedBy ?? 'the dark'} on floor ${s.floor}.`;
    const rows: [string, string][] = [
      ['Floor reached', `${s.floor} / ${FLOORS}`], ['Turns', String(s.turn)], ['Kills', String(s.kills)], ['Level', String(s.player.level)],
      ['Damage dealt', String(s.stats.damageDealt)], ['Damage taken', String(s.stats.damageTaken)], ['Potions drunk', String(s.stats.potionsUsed)],
      ['Mode', mode === 'daily' ? `daily ${todayKey()}` : mode],
    ];
    $('recap-stats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    $('recap-seed').textContent = String(s.seed);
    $('copy-seed').textContent = 'Copy seed';
    show('recap');
  }, rec.won ? 900 : 1100);
}

function renderBest() {
  const h = loadHistory();
  if (!h.length) { $('best-line').textContent = 'No runs yet. The stairs are waiting.'; return; }
  const deepest = Math.max(...h.map((r) => r.floor));
  const wins = h.filter((r) => r.won).length;
  $('best-line').textContent = `${h.length} runs · deepest floor ${deepest} · ${wins} ${wins === 1 ? 'win' : 'wins'}`;
}

// ---------------- attract mode (title backdrop) ----------------
function startAttract() {
  attract = newRun(Math.floor(Math.random() * 1e9));
  view.setState(attract, performance.now());
  view.dim = 0.35;
  view.zoom = 2.5;
  attractTimer = window.setInterval(() => {
    if (!attract || screen === 'game') return;
    if (attract.status !== 'playing' || attract.turn > 1500) { startAttract(); return; }
    const ev = act(attract, botIntent(attract));
    view.onEvents(ev, performance.now());
  }, 230);
}
function stopAttract() {
  clearInterval(attractTimer);
  attract = null;
  view.zoom = settings.zoom;
}

// ---------------- input ----------------
const MOVES: Record<string, [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], k: [0, -1], j: [0, 1], h: [-1, 0], l: [1, 0],
};

function doIntent(intent: Intent) {
  if (!game || game.status !== 'playing' || screen !== 'game') return;
  const now = performance.now();
  if (now - lastInput < 75) return;
  lastInput = now;
  const ev = act(game, intent);
  handleEvents(ev);
  refreshHud();
  if (game.status !== 'playing') endRun();
}

function handleEvents(ev: GameEvent[]) {
  const now = performance.now();
  if (ev.some((e) => e.t === 'descend')) {
    view.setState(game!, now);
    metrics = null;
    audio.play('descend');
    const boss = game!.floor === FLOORS;
    banner(`FLOOR ${game!.floor}`, boss ? 'the Lich awaits' : ['the air grows colder', 'something stirs below', 'deeper still', 'no way back up'][game!.floor % 4]);
    music.play(moodFor());
    refreshHud();
    return;
  }
  view.onEvents(ev, now);
  const play = (n: Sfx, o?: { vol?: number; rate?: number }) => audio.play(n, o);
  for (const e of ev) {
    switch (e.t) {
      case 'move': if (e.id === game!.player.id) play('step'); break;
      case 'hit': play(e.dst === game!.player.id ? 'hurt' : e.crit ? 'crit' : 'hit'); break;
      case 'die': play('kill'); break;
      case 'pickup': play(ITEMS[e.kind].type === 'scroll' ? 'scroll' : 'pickup'); break;
      case 'equip': play('equip'); break;
      case 'heal': play('potion'); break;
      case 'levelup': play('levelup'); break;
      case 'notice': play('notice'); break;
      case 'shot': play(e.bolt ? 'bolt' : 'shot'); break;
      case 'summon': play('summon'); break;
      case 'reveal': case 'blink': play('scroll'); break;
      case 'blocked': play('blocked'); break;
      case 'playerDied': play('death'); break;
      case 'won': play('win'); break;
    }
  }
  contextualHints(ev);
  const p = game!.player;
  const onStairs = !!game!.stairs && p.x === game!.stairs.x && p.y === game!.stairs.y;
  $('prompt').textContent = onStairs ? 'Space · descend the stairs' : '';
  $('prompt').classList.toggle('on', onStairs);
}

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
  if (screen === 'game') {
    const mv = MOVES[e.key] ?? MOVES[e.key.toLowerCase()];
    if (mv) { e.preventDefault(); doIntent({ type: 'move', dx: mv[0], dy: mv[1] }); return; }
    if (e.key === ' ' || e.key === '>' || e.key === 'Enter') { e.preventDefault(); doIntent({ type: 'descend' }); return; }
    if (e.key === '.' || e.key === 'z' || e.key === 'Z') { doIntent({ type: 'wait' }); return; }
    if (/^[1-9]$/.test(e.key)) { doIntent({ type: 'use', slot: Number(e.key) - 1 }); return; }
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') { audio.play('ui'); show('pause'); return; }
    return;
  }
  if (e.key === 'Escape') {
    if (screen === 'pause') { audio.play('uiBack'); show('game'); }
    else if (['settings', 'history', 'howto', 'credits'].includes(screen)) back();
    return;
  }
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.id === 'custom-seed') {
    menuAction('custom');
  }
});

// Touch: swipe to move, tap to wait.
let touch0: { x: number; y: number } | null = null;
canvas.addEventListener('pointerdown', (e) => { unlockAudio(); touch0 = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointerup', (e) => {
  if (!touch0 || screen !== 'game') return;
  const dx = e.clientX - touch0.x, dy = e.clientY - touch0.y;
  touch0 = null;
  if (Math.hypot(dx, dy) < 24) {
    // Tap: step toward the tapped side of the player.
    const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
    const tx = e.clientX - cx, ty = e.clientY - cy;
    if (Math.hypot(tx, ty) < 30) doIntent({ type: 'descend' });
    else if (Math.abs(tx) > Math.abs(ty)) doIntent({ type: 'move', dx: Math.sign(tx), dy: 0 });
    else doIntent({ type: 'move', dx: 0, dy: Math.sign(ty) });
    return;
  }
  if (Math.abs(dx) > Math.abs(dy)) doIntent({ type: 'move', dx: Math.sign(dx), dy: 0 });
  else doIntent({ type: 'move', dx: 0, dy: Math.sign(dy) });
});

window.addEventListener('blur', () => { if (screen === 'game') show('pause'); });
document.addEventListener('visibilitychange', () => { if (document.hidden && screen === 'game') show('pause'); });

document.addEventListener('click', (e) => {
  unlockAudio();
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
  if (btn) menuAction(btn.dataset.action!);
});

function menuAction(a: string) {
  if (a !== 'back') audio.play('ui');
  switch (a) {
    case 'new': startRun(Math.floor(Math.random() * 1_000_000_000), 'new'); break;
    case 'daily': startRun(hashString(`depths-daily-${todayKey()}`) % 1_000_000_000, 'daily'); break;
    case 'custom': {
      const v = ($('custom-seed') as HTMLInputElement).value.trim();
      if (!v) { toast('Type a seed first'); return; }
      startRun(/^\d+$/.test(v) ? Number(v) % 4294967296 : hashString(v) % 1_000_000_000, 'custom');
      break;
    }
    case 'retry': if (game) startRun(game.seed, mode); break;
    case 'title': void transition(() => { game = null; startAttract(); show('title'); }); break;
    case 'resume': show('game'); break;
    case 'abandon':
      if (game && game.status === 'playing') { game.status = 'dead'; game.killedBy = 'giving up'; endRun(); }
      break;
    case 'copy-seed': {
      const seed = $('recap-seed').textContent ?? '';
      const url = `${location.href.split('#')[0]}#seed=${seed}`;
      navigator.clipboard?.writeText(`Depths seed ${seed} · ${url}`).then(() => { $('copy-seed').textContent = 'Copied!'; }, () => { $('copy-seed').textContent = 'Copy failed'; });
      break;
    }
    case 'back': back(); break;
    default: show(a as Screen);
  }
}

// ---------------- HUD ----------------
function spriteDiv(sprite: number, cls = 'sprite') {
  const scale = cls.includes('sm') ? 24 : 32;
  return `<div class="${cls}" style="background-position:-${(sprite % 12) * scale}px -${Math.floor(sprite / 12) * scale}px"></div>`;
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
  $('floor-text').textContent = `Floor ${s.floor}/${FLOORS}`;
  $('seed-text').textContent = `turn ${s.turn} · seed ${s.seed}`;
  $('gear').innerHTML = `<span class="slot">${p.weapon ? spriteDiv(ITEMS[p.weapon].sprite, 'sprite sm') : '<span class="muted">fists</span>'} ATK ${p.atk}</span>`
    + `<span class="slot">${p.armor ? spriteDiv(ITEMS[p.armor].sprite, 'sprite sm') : ''} DEF ${p.def}</span>`;
  const cells: string[] = [];
  for (let i = 0; i < 9; i++) {
    const k = p.inventory[i];
    cells.push(`<div class="cell" data-slot="${i}" title="${k ? `${ITEMS[k].name}: ${ITEMS[k].desc}` : ''}"><b>${i + 1}</b>${k ? spriteDiv(ITEMS[k].sprite) : ''}</div>`);
  }
  $('hotbar').innerHTML = cells.join('');
  $('log').innerHTML = s.log.slice(-6).map((l) => `<li class="${l.kind}">${l.text}</li>`).join('');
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
    metrics = { floor: s.floor, m, genMs: performance.now() - t0 };
    view.overlayPath = s.stairs ? shortestPath(s.grid, s.w, s.h, s.start, s.stairs) : [];
  }
  const m = metrics.m;
  const awake = s.enemies.filter((e) => e.awake).length;
  $('eng').innerHTML = `<h3>ENGINEERING OVERLAY</h3>
  <dl><dt>seed</dt><dd>${s.seed}</dd><dt>floor seed</dt><dd>derive(seed, ${s.floor})</dd><dt>generator</dt><dd>BSP (benchmark pick)</dd>
  <dt>map</dt><dd>${s.w}×${s.h}</dd><dt>connectivity</dt><dd>${(m.connectivity * 100).toFixed(1)}%</dd><dt>regions</dt><dd>${m.components}</dd>
  <dt>dead ends</dt><dd>${m.deadEnds}</dd><dt>start→stairs (BFS)</dt><dd>${m.pathLength} steps</dd><dt>floor share</dt><dd>${(m.floorShare * 100).toFixed(1)}%</dd>
  <dt>analysis time</dt><dd>${metrics.genMs.toFixed(2)} ms</dd></dl>
  <dl><dt>turn</dt><dd>${s.turn}</dd><dt>enemies</dt><dd>${s.enemies.length} (${awake} awake)</dd><dt>knobs</dt><dd>hp×${s.knobs.hpMult} dmg×${s.knobs.dmgMult} fg×${s.knobs.floorScale}</dd></dl>
  <h3>BALANCE TARGET (BOT POLICY)</h3><dl><dt>median floor</dt><dd>5</dd><dt>win rate</dt><dd>15–25%</dd></dl>
  <div class="muted">blue dots: start→stairs shortest path · ring: FOV radius · labels: enemy AI</div>`;
}

// ---------------- settings & history ----------------
function applySettings() {
  audio.setVolumes(settings);
  view.zoom = attract && screen !== 'game' ? 2.5 : settings.zoom;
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
  $('history-list').innerHTML = h.length
    ? `<table class="hist"><tr><th>date</th><th>seed</th><th>mode</th><th>result</th><th>floor</th><th>turns</th><th>kills</th></tr>${h.map((r) =>
      `<tr><td>${r.date.slice(0, 10)}</td><td>${r.seed}</td><td>${r.mode}</td><td class="${r.won ? 'win' : 'loss'}">${r.won ? 'won' : `died: ${r.killedBy ?? '?'}`}</td><td>${r.floor}</td><td>${r.turns}</td><td>${r.kills}</td></tr>`).join('')}</table>`
    : '<p class="muted">No runs yet.</p>';
}

let toastTimer = 0;
function toast(msg: string) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('on'), 1600);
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
  hintTimer = window.setTimeout(() => $('hint').classList.remove('on'), 4200);
}

function contextualHints(ev: GameEvent[]) {
  const s = game!;
  for (const e of s.enemies) {
    if (e.hp > 0 && s.visible[e.y * s.w + e.x] && (e.awake || e.ai !== 'ambusher')) {
      const d = ENEMIES[e.kind as EnemyKind];
      hint(`enemy-${e.kind}`, `<b>${d.name[0].toUpperCase()}${d.name.slice(1)}</b>: ${d.blurb}`, d.sprite);
    }
  }
  for (const e of ev) {
    if (e.t === 'pickup' && ITEMS[e.kind].type === 'potion') hint('potion', 'Potions go in your pack. Press the number key (1–9) to drink one.', ITEMS[e.kind].sprite);
    if (e.t === 'pickup' && ITEMS[e.kind].type === 'scroll') hint('scroll', 'Scrolls are single-use magic. Press its number key to read it.', ITEMS[e.kind].sprite);
    if (e.t === 'equip') hint('equip', 'Better gear is equipped as soon as you step on it. Check ATK and DEF at the top.', ITEMS[e.kind].sprite);
    if (e.t === 'levelup') hint('level', 'Level up: more HP and attack. Kills give XP.');
    if (e.t === 'onStairs') hint('stairs', 'Stairs! Press Space (or tap yourself) to go down. There is no way back up.');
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
  g.fillStyle = '#e0524a';
  for (const e of s.enemies) if (e.hp > 0 && s.visible[e.y * s.w + e.x] && (e.awake || e.ai !== 'ambusher')) g.fillRect(ox + e.x * k, oy + e.y * k, k, k);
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
  view.draw(now, dt);
  if (screen === 'game' && frame % 4 === 0) drawMinimap();
  pollGamepad(now);
  requestAnimationFrame(loop);
}

const api = {
  frame: 0,
  get screen() { return screen; },
  get state() { return game; },
  start: (seed: number) => startRun(seed, 'custom'),
  act: (i: Intent) => doIntent(i),
  bot: () => game && doIntent(botIntent(game)),
  /** Lets the scripted bot play n turns at once (smoke tests, trailer capture). */
  autoplay: (n: number) => {
    for (let i = 0; i < n && game && game.status === 'playing' && screen === 'game'; i++) {
      handleEvents(act(game, botIntent(game)));
      if (game.status !== 'playing') endRun();
    }
    refreshHud();
  },
};
(window as unknown as { __game: typeof api }).__game = api;

void boot();
