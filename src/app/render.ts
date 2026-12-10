import { ITEMS, SPRITES, VIEW_RADIUS, type ItemKind } from '../game/content.ts';
import { canSee, type GameEvent, type GameState } from '../game/engine.ts';
import { FLOOR } from '../gen/types.ts';
import type { Point } from '../analysis/metrics.ts';

/**
 * Canvas renderer. It only reads GameState and animates the events the engine reports:
 * torch-lit field of view, remembered tiles in cool shadow, decor, tile tweens, lunges and
 * knockback, hit flashes, hit-stop, damage numbers, particles, projectiles, aim telegraphs, shake.
 */
const T = 16; // source tile size
const SHEET_COLS = 12;

interface Disp {
  x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; t0: number; dur: number;
  bumpX: number; bumpY: number; bumpT0: number; flashT0: number; noticeT0: number; spawnT0: number;
  knockX: number; knockY: number; knockT0: number;
}
interface Floater { x: number; y: number; text: string; color: string; t0: number; big: boolean }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; drag: number; grow: number }
interface Shot { fx: number; fy: number; x: number; y: number; t0: number; bolt: boolean }
interface Ghost { sprite: number; x: number; y: number; t0: number }
interface Mote { x: number; y: number; vx: number; vy: number; phase: number }

const ease = (t: number) => 1 - (1 - t) * (1 - t);
const hash = (x: number, y: number, salt = 0) => {
  let h = (x * 374761393 + y * 668265263 + salt * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

export class GameView {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  state: GameState | null = null;
  zoom = 3;
  shakeEnabled = true;
  dim = 0;
  overlay = false;
  overlayPath: Point[] = [];
  /** Title backdrop mode: whole map visible, camera pans slowly instead of following. */
  backdrop = false;
  private sheet: HTMLImageElement;
  private disp = new Map<number, Disp>();
  private floaters: Floater[] = [];
  private particles: Particle[] = [];
  private shots: Shot[] = [];
  private ghosts: Ghost[] = [];
  private motes: Mote[] = [];
  private cam = { x: 0, y: 0, init: false };
  private shake = 0;
  private hurtFlash = -1e9;
  private poisonFlash = -1e9;
  private levelFlash = -1e9;
  private white: HTMLCanvasElement;
  light: HTMLCanvasElement;
  private floorFlash = -1e9;
  /** Virtual clock for animations; it stops during hit-stop. */
  vnow = 0;
  private freezeUntil = 0;
  private screenOrigin = { ox: 0, oy: 0, ts: 48, dpr: 1 };

  constructor(canvas: HTMLCanvasElement, sheet: HTMLImageElement) {
    this.canvas = canvas;
    this.sheet = sheet;
    this.ctx = canvas.getContext('2d')!;
    this.white = document.createElement('canvas');
    this.white.width = sheet.width; this.white.height = sheet.height;
    const w = this.white.getContext('2d')!;
    w.drawImage(sheet, 0, 0);
    w.globalCompositeOperation = 'source-in';
    w.fillStyle = '#fff';
    w.fillRect(0, 0, sheet.width, sheet.height);
    this.light = document.createElement('canvas');
  }

  setState(s: GameState) {
    this.state = s;
    this.disp.clear();
    this.floaters = []; this.particles = []; this.shots = []; this.ghosts = [];
    this.cam.init = false;
    this.floorFlash = this.vnow;
  }

  /** Screen pixel (CSS px) to map tile. */
  screenToTile(cx: number, cy: number): Point {
    const { ox, oy, ts, dpr } = this.screenOrigin;
    return { x: Math.floor((cx * dpr - ox) / ts), y: Math.floor((cy * dpr - oy) / ts) };
  }
  /** Map tile to screen pixel (CSS px, tile centre top). */
  tileToScreen(x: number, y: number): Point {
    const { ox, oy, ts, dpr } = this.screenOrigin;
    return { x: (ox + (x + 0.5) * ts) / dpr, y: (oy + y * ts) / dpr };
  }

  private d(id: number, x: number, y: number): Disp {
    let d = this.disp.get(id);
    if (!d) {
      d = { x, y, fromX: x, fromY: y, toX: x, toY: y, t0: 0, dur: 1, bumpX: 0, bumpY: 0, bumpT0: -1e9, flashT0: -1e9, noticeT0: -1e9, spawnT0: -1e9, knockX: 0, knockY: 0, knockT0: -1e9 };
      this.disp.set(id, d);
    }
    return d;
  }

  hitStop(ms: number) { this.freezeUntil = Math.max(this.freezeUntil, performance.now() + ms); }

  /** Floating text, staggered and stacked so texts never sit on top of each other. */
  float(x: number, y: number, text: string, color: string, big = false) {
    const now = this.vnow;
    const near = this.floaters.filter((f) => Math.abs(f.x - x) < 1.2 && Math.abs(f.y - y) < 1.2 && f.t0 > now - 500);
    const t0 = near.length ? Math.max(now, ...near.map((f) => f.t0 + 170)) : now;
    this.floaters.push({ x, y, text, color, t0, big });
  }

  /** Turn engine events into animations. */
  onEvents(events: GameEvent[]) {
    const s = this.state!;
    const now = this.vnow;
    const byId = (id: number) => (id === s.player.id ? s.player : s.enemies.find((e) => e.id === id));
    for (const e of events) {
      switch (e.t) {
        case 'move': {
          const d = this.d(e.id, e.fromX, e.fromY);
          d.fromX = d.x; d.fromY = d.y; d.toX = e.x; d.toY = e.y; d.t0 = now; d.dur = e.id === s.player.id ? 110 : 140;
          if (e.id === s.player.id) this.dust(e.fromX + 0.5, e.fromY + 0.92);
          break;
        }
        case 'bump': {
          const a = byId(e.id);
          if (!a) break;
          const d = this.d(e.id, a.x, a.y);
          d.bumpX = e.dx; d.bumpY = e.dy; d.bumpT0 = now;
          break;
        }
        case 'hit': {
          const d = this.d(e.dst, e.x, e.y);
          d.flashT0 = now + 40;
          d.knockX = e.dx * 0.22; d.knockY = e.dy * 0.22; d.knockT0 = now + 40;
          const toPlayer = e.dst === s.player.id;
          this.float(e.x + 0.5, e.y, `${e.dmg}${e.crit ? '!' : ''}`, toPlayer ? '#ff6b5b' : e.crit ? '#ffd34e' : '#ffffff', e.crit);
          this.burst(e.x + 0.5, e.y + 0.5, toPlayer ? '#d94a4a' : '#e8e0d0', e.crit ? 14 : 7);
          if (toPlayer) { this.addShake(e.dmg >= 6 ? 8 : 4); this.hurtFlash = now; }
          else if (e.crit) { this.addShake(4); this.hitStop(55); }
          break;
        }
        case 'aim':
          break;
        case 'shot':
          this.shots.push({ fx: e.fromX + 0.5, fy: e.fromY + 0.5, x: e.x + 0.5, y: e.y + 0.5, t0: now, bolt: e.bolt });
          break;
        case 'die': {
          const spr = this.spriteOf(e.id);
          if (spr >= 0) this.ghosts.push({ sprite: spr, x: e.x, y: e.y, t0: now + 60 });
          this.burst(e.x + 0.5, e.y + 0.5, '#9b2f2f', 14);
          this.puff(e.x + 0.5, e.y + 0.6, e.elite ? 16 : 10);
          this.disp.delete(e.id);
          this.hitStop(e.elite || e.kind === 'lich' ? 110 : 45);
          if (e.elite || e.kind === 'lich') this.addShake(e.kind === 'lich' ? 14 : 6);
          break;
        }
        case 'heal':
          this.float(e.x + 0.5, e.y, `+${e.amount}`, '#6fd3a0');
          this.burst(e.x + 0.5, e.y + 0.5, '#6fd3a0', 10);
          break;
        case 'poison':
          this.float(e.x + 0.5, e.y, `${e.dmg}`, '#9be36b');
          this.poisonFlash = now;
          break;
        case 'gold':
          this.float(e.x + 0.5, e.y - 0.2, `+${e.amount}g`, '#f2c14e');
          this.burst(e.x + 0.5, e.y + 0.5, '#f2c14e', 10);
          break;
        case 'chest':
          this.puff(e.x + 0.5, e.y + 0.6, 8);
          this.burst(e.x + 0.5, e.y + 0.5, e.mimic ? '#d94a4a' : '#f2c14e', 16);
          if (e.mimic) this.addShake(6);
          break;
        case 'levelup': {
          const p = s.player;
          this.levelFlash = now;
          this.float(p.x + 0.5, p.y - 0.3, 'LEVEL UP', '#7fb7ff', true);
          this.burst(p.x + 0.5, p.y + 0.5, '#7fb7ff', 24);
          break;
        }
        case 'pickup': case 'equip': {
          const p = s.player;
          this.burst(p.x + 0.5, p.y + 0.5, '#f2c14e', 10);
          break;
        }
        case 'boon': {
          const p = s.player;
          this.burst(p.x + 0.5, p.y + 0.5, '#b07cff', 26);
          break;
        }
        case 'notice': {
          const d = this.d(e.id, e.x, e.y);
          d.noticeT0 = now;
          break;
        }
        case 'summon': {
          const d = this.d(e.id, e.x, e.y);
          d.spawnT0 = now;
          this.burst(e.x + 0.5, e.y + 0.5, '#b07cff', 16);
          break;
        }
        case 'phase':
          this.addShake(12);
          this.hitStop(160);
          this.burst(e.x + 0.5, e.y + 0.5, '#b07cff', 40);
          this.float(e.x + 0.5, e.y - 0.4, 'ENRAGED', '#d59cff', true);
          break;
        case 'teleport': {
          this.burst(e.fromX + 0.5, e.fromY + 0.5, '#b07cff', 18);
          this.burst(e.x + 0.5, e.y + 0.5, '#b07cff', 18);
          const d = this.d(e.id, e.x, e.y);
          d.x = d.fromX = d.toX = e.x; d.y = d.fromY = d.toY = e.y;
          break;
        }
        case 'blink': {
          const d = this.d(s.player.id, e.x, e.y);
          d.x = d.fromX = d.toX = e.x; d.y = d.fromY = d.toY = e.y;
          this.burst(e.x + 0.5, e.y + 0.5, '#b07cff', 20);
          this.cam.init = false;
          break;
        }
        case 'playerDied':
          this.addShake(12);
          this.hitStop(200);
          this.puff(s.player.x + 0.5, s.player.y + 0.6, 18);
          break;
        case 'won':
          for (let i = 0; i < 4; i++) this.burst(s.player.x + 0.5, s.player.y + 0.5, ['#f2c14e', '#6fd3a0', '#7fb7ff', '#d59cff'][i], 30);
          break;
      }
    }
  }

  private spriteOf(id: number): number {
    const e = this.state?.enemies.find((a) => a.id === id);
    return e ? e.sprite : -1;
  }

  addShake(px: number) { if (this.shakeEnabled) this.shake = Math.min(16, this.shake + px); }

  private burst(x: number, y: number, color: string, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 2.2;
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.8, life: 0, max: 0.35 + Math.random() * 0.35, color, size: Math.random() < 0.3 ? 3 : 2, drag: 0, grow: 0 });
    }
  }

  /** A few specks of floor dust kicked up behind a footstep. */
  private dust(x: number, y: number) {
    for (let i = 0; i < 4; i++) {
      this.particles.push({ x: x + (Math.random() - 0.5) * 0.4, y, vx: (Math.random() - 0.5) * 0.6, vy: -0.2 - Math.random() * 0.3, life: 0, max: 0.3 + Math.random() * 0.2, color: 'rgba(214,180,140,0.7)', size: 2, drag: 4, grow: 3 });
    }
  }

  /** Soft grey smoke puff (deaths, chests). */
  private puff(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.3 + Math.random() * 0.8;
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.5 - 0.5, life: 0, max: 0.6 + Math.random() * 0.4, color: 'rgba(190,185,200,0.55)', size: 5, drag: 2.5, grow: 9 });
    }
  }

  private sprite(i: number, dx: number, dy: number, size: number, white = false) {
    const sx = (i % SHEET_COLS) * T, sy = Math.floor(i / SHEET_COLS) * T;
    this.ctx.drawImage(white ? this.white : this.sheet, sx, sy, T, T, Math.round(dx), Math.round(dy), Math.ceil(size), Math.ceil(size));
  }

  draw(now: number, dt: number) {
    if (now >= this.freezeUntil) this.vnow += dt * 1000;
    const vt = this.vnow;
    const adt = now >= this.freezeUntil ? dt : 0;
    const s = this.state;
    const ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.floor(this.canvas.clientWidth * dpr), H = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    if (this.light.width !== W || this.light.height !== H) { this.light.width = W; this.light.height = H; }
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#06050a';
    ctx.fillRect(0, 0, W, H);
    if (!s) return;
    const ts = T * this.zoom * dpr;
    const all = this.backdrop;

    const pos = (id: number, x: number, y: number) => {
      const d = this.d(id, x, y);
      if (d.toX !== x || d.toY !== y) { d.fromX = d.x; d.fromY = d.y; d.toX = x; d.toY = y; d.t0 = vt; d.dur = 120; }
      const k = Math.min(1, (vt - d.t0) / d.dur);
      d.x = d.fromX + (d.toX - d.fromX) * ease(k);
      d.y = d.fromY + (d.toY - d.fromY) * ease(k);
      const b = (vt - d.bumpT0) / 140;
      const lunge = b >= 0 && b < 1 ? Math.sin(b * Math.PI) * 0.35 : 0;
      const kb = (vt - d.knockT0) / 160;
      const knock = kb >= 0 && kb < 1 ? (1 - ease(kb)) : 0;
      const hop = k < 1 ? Math.sin(k * Math.PI) * 0.12 : 0;
      return { x: d.x + d.bumpX * lunge + d.knockX * knock, y: d.y + d.bumpY * lunge + d.knockY * knock - hop, d, squash: k < 1 ? Math.sin(k * Math.PI) * 0.08 : 0 };
    };
    const pp = pos(s.player.id, s.player.x, s.player.y);

    // Camera: follow the player, or pan slowly over the whole map for the title backdrop.
    let tx: number, ty: number;
    if (all) {
      const t = vt / 1000;
      tx = s.w / 2 + Math.sin(t * 0.05) * s.w * 0.3;
      ty = s.h / 2 + Math.sin(t * 0.037 + 1) * s.h * 0.25;
    } else { tx = pp.x + 0.5; ty = pp.y + 0.5; }
    if (!this.cam.init) { this.cam.x = tx; this.cam.y = ty; this.cam.init = true; }
    const follow = 1 - Math.exp(-dt * (all ? 1 : 10));
    this.cam.x += (tx - this.cam.x) * follow;
    this.cam.y += (ty - this.cam.y) * follow;
    this.shake *= Math.exp(-dt * 12);
    const shx = (Math.random() - 0.5) * this.shake * dpr, shy = (Math.random() - 0.5) * this.shake * dpr;
    const ox = W / 2 - this.cam.x * ts + shx, oy = H / 2 - this.cam.y * ts + shy;
    this.screenOrigin = { ox, oy, ts, dpr };
    const toScreen = (x: number, y: number) => [ox + x * ts, oy + y * ts] as const;
    const seen = (i: number) => all || s.explored[i] === 1;
    const lit = (i: number) => all || s.visible[i] === 1;

    const x0 = Math.max(0, Math.floor(-ox / ts) - 1), x1 = Math.min(s.w - 1, Math.ceil((W - ox) / ts) + 1);
    const y0 = Math.max(0, Math.floor(-oy / ts) - 1), y1 = Math.min(s.h - 1, Math.ceil((H - oy) / ts) + 1);

    // ---- tiles: pre-rendered static layer (floors, walls, decor), then fog of war per tile ----
    const layer = this.staticLayer(s);
    ctx.drawImage(layer.canvas, Math.round(ox), Math.round(oy), Math.round(s.w * ts), Math.round(s.h * ts));
    const torches = layer.torches;
    if (!all) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * s.w + x;
          if (s.visible[i]) continue;
          const [sx, sy] = toScreen(x, y);
          // Unexplored: black. Remembered, not in sight: cool, dim memory.
          ctx.fillStyle = s.explored[i] ? 'rgba(14,18,40,0.62)' : '#06050a';
          ctx.fillRect(Math.floor(sx), Math.floor(sy), Math.ceil(ts) + 1, Math.ceil(ts) + 1);
        }
      }
    }

    // ---- chests and items ----
    for (const c of s.chests) {
      const i = c.y * s.w + c.x;
      if (!seen(i)) continue;
      const [sx, sy] = toScreen(c.x, c.y);
      ctx.globalAlpha = lit(i) ? 1 : 0.45;
      this.shadow(sx, sy, ts);
      this.sprite(SPRITES.chest, sx, sy, ts);
      ctx.globalAlpha = 1;
    }
    for (const it of s.items) {
      const i = it.y * s.w + it.x;
      if (!seen(i)) continue;
      const [sx, sy] = toScreen(it.x, it.y);
      const bob = lit(i) ? Math.sin(vt / 300 + it.id) * ts * 0.05 : 0;
      ctx.globalAlpha = lit(i) ? 1 : 0.35;
      if (lit(i)) {
        const g = ctx.createRadialGradient(sx + ts / 2, sy + ts / 2, 0, sx + ts / 2, sy + ts / 2, ts * 0.6);
        g.addColorStop(0, 'rgba(255,220,120,0.25)'); g.addColorStop(1, 'rgba(255,220,120,0)');
        ctx.fillStyle = g; ctx.fillRect(sx - ts * 0.1, sy - ts * 0.1, ts * 1.2, ts * 1.2);
      }
      this.sprite(ITEM_SPRITE(it.kind), sx, sy + bob, ts);
      ctx.globalAlpha = 1;
    }

    // ---- death ghosts ----
    this.ghosts = this.ghosts.filter((g) => vt - g.t0 < 420);
    for (const g of this.ghosts) {
      const k = Math.max(0, (vt - g.t0) / 420);
      const [sx, sy] = toScreen(g.x, g.y);
      ctx.globalAlpha = 1 - k;
      this.sprite(g.sprite, sx + ts * k * 0.15, sy - k * ts * 0.1, ts * (1 - k * 0.3), k < 0.25);
      ctx.globalAlpha = 1;
    }

    // ---- aim telegraphs (under actors) ----
    for (const e of s.enemies) {
      if (!e.aim || e.hp <= 0 || !lit(e.y * s.w + e.x)) continue;
      const ep = pos(e.id, e.x, e.y);
      const [ax, ay] = toScreen(ep.x + 0.5, ep.y + 0.5);
      const [bx, by] = toScreen(e.aim.x + 0.5, e.aim.y + 0.5);
      const pulse = 0.45 + 0.35 * Math.sin(vt / 90);
      ctx.strokeStyle = e.ai === 'boss' ? `rgba(200,120,255,${pulse})` : `rgba(255,80,60,${pulse})`;
      ctx.lineWidth = Math.max(2, ts * 0.05);
      ctx.setLineDash([ts * 0.18, ts * 0.12]);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(bx, by, ts * 0.32, 0, Math.PI * 2); ctx.stroke();
    }

    // ---- enemies ----
    for (const e of s.enemies) {
      if (e.hp <= 0 || !(all || canSee(s, e.x, e.y))) continue;
      if (e.ai === 'ambusher' && !e.awake && !this.overlay) continue;
      const ep = pos(e.id, e.x, e.y);
      const [sx, sy] = toScreen(ep.x, ep.y);
      const spawnK = Math.min(1, (vt - ep.d.spawnT0) / 300);
      const scale = spawnK < 1 ? ease(spawnK) : 1;
      const sz = ts * scale;
      this.shadow(sx, sy, ts);
      const idle = e.awake ? Math.sin(vt / 180 + e.id) * ts * 0.02 : 0;
      if (e.elite || e.ai === 'boss') {
        ctx.shadowColor = e.ai === 'boss' ? '#b07cff' : '#f2c14e';
        ctx.shadowBlur = ts * 0.35;
      }
      this.sprite(e.sprite, sx + (ts - sz) / 2, sy + (ts - sz) + idle, sz);
      ctx.shadowBlur = 0;
      if (vt - ep.d.flashT0 < 90 && vt >= ep.d.flashT0) this.sprite(e.sprite, sx, sy, ts, true);
      if (e.hp < e.maxHp && e.ai !== 'boss') {
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(sx + ts * 0.15, sy - ts * 0.08, ts * 0.7, Math.max(2, ts * 0.07));
        ctx.fillStyle = e.elite ? '#f2c14e' : '#e0524a';
        ctx.fillRect(sx + ts * 0.15, sy - ts * 0.08, ts * 0.7 * Math.max(0, e.hp / e.maxHp), Math.max(2, ts * 0.07));
      }
      const nk = (vt - ep.d.noticeT0) / 800;
      if (nk >= 0 && nk < 1) {
        const pop = nk < 0.15 ? 1 + (0.15 - nk) * 5 : 1;
        ctx.font = `900 ${Math.round(ts * 0.5 * pop)}px ui-monospace, Menlo, monospace`;
        ctx.textAlign = 'center';
        ctx.lineWidth = Math.max(2, ts * 0.07);
        ctx.strokeStyle = `rgba(0,0,0,${1 - nk})`;
        ctx.strokeText('!', sx + ts / 2, sy - ts * 0.12 - nk * ts * 0.25);
        ctx.fillStyle = `rgba(255,211,78,${1 - nk})`;
        ctx.fillText('!', sx + ts / 2, sy - ts * 0.12 - nk * ts * 0.25);
      }
      if (this.overlay) {
        ctx.font = `700 ${Math.max(9, Math.round(ts * 0.18))}px ui-monospace, Menlo, monospace`;
        ctx.textAlign = 'center';
        ctx.fillStyle = e.awake ? '#ffb86b' : '#7fb7ff';
        ctx.fillText(`${e.ai}${e.awake ? '' : ' zz'}`, sx + ts / 2, sy + ts * 1.15);
      }
    }

    // ---- player ----
    if (s.status !== 'dead') {
      const [px, py] = toScreen(pp.x, pp.y);
      this.shadow(px, py, ts);
      const sq = pp.squash;
      this.sprite(s.player.sprite, px - ts * sq / 2, py + ts * sq, ts * (1 + sq));
      if (vt - pp.d.flashT0 < 90 && vt >= pp.d.flashT0) this.sprite(s.player.sprite, px, py, ts, true);
      if (s.player.poison > 0) {
        ctx.fillStyle = `rgba(120,220,90,${0.25 + 0.15 * Math.sin(vt / 120)})`;
        ctx.beginPath(); ctx.arc(px + ts / 2, py + ts * 0.55, ts * 0.42, 0, Math.PI * 2); ctx.fill();
      }
    }

    // ---- projectiles ----
    this.shots = this.shots.filter((sh) => vt - sh.t0 < 170);
    for (const sh of this.shots) {
      const k = (vt - sh.t0) / 170;
      const [ax, ay] = toScreen(sh.fx + (sh.x - sh.fx) * k, sh.fy + (sh.y - sh.fy) * k);
      const [bx, by] = toScreen(sh.fx + (sh.x - sh.fx) * Math.max(0, k - 0.25), sh.fy + (sh.y - sh.fy) * Math.max(0, k - 0.25));
      ctx.strokeStyle = sh.bolt ? '#c08cff' : '#f2e2b6';
      ctx.lineWidth = Math.max(2, ts * (sh.bolt ? 0.12 : 0.06));
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ax, ay); ctx.stroke();
    }

    // ---- light: darkness mask with holes for the player's torch and wall torches ----
    if (!all) {
      const L = this.light.getContext('2d')!;
      L.globalCompositeOperation = 'source-over';
      L.clearRect(0, 0, W, H);
      L.fillStyle = 'rgba(6,4,12,0.9)';
      L.fillRect(0, 0, W, H);
      L.globalCompositeOperation = 'destination-out';
      const flick = 1 + 0.03 * Math.sin(now / 110) + 0.02 * Math.sin(now / 37);
      const [cx, cy] = toScreen(pp.x + 0.5, pp.y + 0.5);
      const R = (VIEW_RADIUS + 0.5) * ts * flick;
      const g = L.createRadialGradient(cx, cy, ts * 0.5, cx, cy, R);
      g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.1, 'rgba(0,0,0,0.95)'); g.addColorStop(0.3, 'rgba(0,0,0,0.6)');
      g.addColorStop(0.55, 'rgba(0,0,0,0.28)'); g.addColorStop(0.8, 'rgba(0,0,0,0.08)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      L.fillStyle = g;
      L.fillRect(cx - R, cy - R, R * 2, R * 2);
      for (const t of torches) {
        if (!lit(t.y * s.w + t.x)) continue;
        const [qx, qy] = toScreen(t.x + 0.5, t.y + 0.55);
        const r = ts * 2.6 * (1 + 0.08 * Math.sin(now / 90 + t.x));
        const tg = L.createRadialGradient(qx, qy, 0, qx, qy, r);
        tg.addColorStop(0, 'rgba(0,0,0,0.7)'); tg.addColorStop(1, 'rgba(0,0,0,0)');
        L.fillStyle = tg;
        L.fillRect(qx - r, qy - r, r * 2, r * 2);
      }
      ctx.drawImage(this.light, 0, 0);
      // Warm torch tint around the player.
      ctx.globalCompositeOperation = 'soft-light';
      const wg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.9);
      wg.addColorStop(0, 'rgba(255,150,60,0.3)'); wg.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = wg;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.globalCompositeOperation = 'source-over';
    }
    // Torch flames (drawn over the mask so they glow).
    for (const t of torches) {
      if (!seen(t.y * s.w + t.x)) continue;
      const [qx, qy] = toScreen(t.x + 0.5, t.y + 0.45);
      const f = 0.85 + 0.15 * Math.sin(now / 70 + t.x * 3) + 0.08 * Math.sin(now / 23 + t.y);
      const glow = ctx.createRadialGradient(qx, qy, 0, qx, qy, ts * 0.9);
      glow.addColorStop(0, `rgba(255,170,60,${0.45 * f})`); glow.addColorStop(1, 'rgba(255,170,60,0)');
      ctx.fillStyle = glow; ctx.fillRect(qx - ts, qy - ts, ts * 2, ts * 2);
      ctx.fillStyle = '#5a3a22'; ctx.fillRect(qx - ts * 0.05, qy, ts * 0.1, ts * 0.28);
      ctx.fillStyle = '#ffb347'; ctx.fillRect(qx - ts * 0.09, qy - ts * 0.2 * f, ts * 0.18, ts * 0.22 * f);
      ctx.fillStyle = '#fff1b8'; ctx.fillRect(qx - ts * 0.04, qy - ts * 0.1 * f, ts * 0.08, ts * 0.11 * f);
    }

    // ---- particles and dust motes ----
    for (const p of this.particles) {
      p.life += adt;
      p.x += p.vx * adt; p.y += p.vy * adt;
      if (p.drag) { p.vx *= Math.exp(-p.drag * adt); p.vy *= Math.exp(-p.drag * adt); } else p.vy += 4 * adt;
      const [sx, sy] = toScreen(p.x, p.y);
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      const sz = (p.size + p.grow * p.life) * dpr * (this.zoom / 3) * 1.4;
      ctx.fillRect(Math.round(sx - sz / 2), Math.round(sy - sz / 2), sz, sz);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((p) => p.life < p.max);
    this.drawMotes(dt, vt, pp, toScreen, ts, dpr);

    // ---- off-screen stairs indicator (once the stairs have been seen) ----
    if (!all && s.stairs && s.explored[s.stairs.y * s.w + s.stairs.x]) {
      const [qx, qy] = toScreen(s.stairs.x + 0.5, s.stairs.y + 0.5);
      const m = 36 * dpr;
      if (qx < m || qy < m || qx > W - m || qy > H - m) {
        const [cx, cy] = toScreen(pp.x + 0.5, pp.y + 0.5);
        const ang = Math.atan2(qy - cy, qx - cx);
        const ex = Math.min(W - m, Math.max(m, qx)), ey = Math.min(H - m, Math.max(m, qy));
        const pulse = 0.6 + 0.4 * Math.sin(vt / 260);
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(ang);
        ctx.fillStyle = `rgba(111,211,160,${pulse})`;
        ctx.beginPath();
        ctx.moveTo(12 * dpr, 0); ctx.lineTo(-8 * dpr, -8 * dpr); ctx.lineTo(-4 * dpr, 0); ctx.lineTo(-8 * dpr, 8 * dpr);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }

    // ---- engineering overlay: start->stairs path and FOV ring ----
    if (this.overlay && this.overlayPath.length) {
      ctx.fillStyle = 'rgba(127,183,255,0.7)';
      for (const q of this.overlayPath) {
        const [sx, sy] = toScreen(q.x + 0.5, q.y + 0.5);
        ctx.fillRect(sx - ts * 0.06, sy - ts * 0.06, ts * 0.12, ts * 0.12);
      }
      const [cx, cy] = toScreen(pp.x + 0.5, pp.y + 0.5);
      ctx.strokeStyle = 'rgba(127,183,255,0.35)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath(); ctx.arc(cx, cy, VIEW_RADIUS * ts, 0, Math.PI * 2); ctx.stroke();
    }

    // ---- floating numbers ----
    this.floaters = this.floaters.filter((f) => vt - f.t0 < 950);
    ctx.textAlign = 'center';
    for (const f of this.floaters) {
      const k = (vt - f.t0) / 950;
      if (k < 0) continue;
      const [sx, sy] = toScreen(f.x, f.y - ease(Math.min(1, k * 1.6)) * 0.75);
      const pop = k < 0.12 ? 1 + (0.12 - k) * 4 : 1;
      ctx.font = `900 ${Math.round(ts * (f.big ? 0.4 : 0.34) * pop)}px ui-monospace, Menlo, monospace`;
      ctx.globalAlpha = Math.min(1, (1 - k) * 2.2);
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, ts * 0.1);
      ctx.strokeStyle = 'rgba(8,5,12,0.92)';
      ctx.strokeText(f.text, sx, sy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, sx, sy);
    }
    ctx.globalAlpha = 1;

    // ---- screen effects ----
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.28, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, `rgba(0,0,0,${all ? 0.85 : 0.6})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    const hk = (vt - this.hurtFlash) / 260;
    if (hk >= 0 && hk < 1) { ctx.fillStyle = `rgba(200,30,30,${0.22 * (1 - hk)})`; ctx.fillRect(0, 0, W, H); }
    const lk = (vt - this.levelFlash) / 450;
    if (lk >= 0 && lk < 1) { ctx.fillStyle = `rgba(127,183,255,${0.22 * (1 - lk)})`; ctx.fillRect(0, 0, W, H); }
    const pk = (vt - this.poisonFlash) / 300;
    if (pk >= 0 && pk < 1) { ctx.fillStyle = `rgba(90,200,70,${0.12 * (1 - pk)})`; ctx.fillRect(0, 0, W, H); }
    const fk = (vt - this.floorFlash) / 650;
    if (fk >= 0 && fk < 1) { ctx.fillStyle = `rgba(0,0,0,${1 - ease(fk)})`; ctx.fillRect(0, 0, W, H); }
    if (this.dim > 0) { ctx.fillStyle = `rgba(6,5,10,${this.dim})`; ctx.fillRect(0, 0, W, H); }
  }


  private layerCache: { grid: Uint8Array; canvas: HTMLCanvasElement; torches: Point[] } | null = null;

  /**
   * Floors, walls and decor never change during a floor, so they are drawn once at sprite
   * resolution (16 px per tile) with procedural stone detail: per-tile tone, grit, cracks,
   * moss along walls, puddles, contact shadows. Each frame scales this one image.
   */
  private staticLayer(s: GameState) {
    if (this.layerCache && this.layerCache.grid === s.grid) return this.layerCache;
    const c = document.createElement('canvas');
    c.width = s.w * T; c.height = s.h * T;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    const isF = (x: number, y: number) => x >= 0 && y >= 0 && x < s.w && y < s.h && s.grid[y * s.w + x] === FLOOR;
    const salt = s.floor * 7919 + s.seed;
    const torches: Point[] = [];
    const spr = (i: number, x: number, y: number) => g.drawImage(this.sheet, (i % SHEET_COLS) * T, Math.floor(i / SHEET_COLS) * T, T, T, x * T, y * T, T, T);
    const px = (x: number, y: number, color: string) => { g.fillStyle = color; g.fillRect(x, y, 1, 1); };
    for (let y = 0; y < s.h; y++) {
      for (let x = 0; x < s.w; x++) {
        const i = y * s.w + x;
        const h = hash(x, y, salt);
        const X = x * T, Y = y * T;
        if (s.grid[i] === FLOOR) {
          spr(h % 100 < 4 ? SPRITES.floorRare[h % SPRITES.floorRare.length] : SPRITES.floor[h % SPRITES.floor.length], x, y);
          // Pull the sand toward cool stone, with a per-tile tone shift.
          g.fillStyle = 'rgba(36,22,40,0.36)'; g.fillRect(X, Y, T, T);
          g.fillStyle = `rgba(${h % 2 ? '0,0,0' : '60,50,70'},${0.03 + ((h >>> 3) % 6) * 0.022})`; g.fillRect(X, Y, T, T);
          // Grit.
          const n = 3 + ((h >>> 5) % 4);
          for (let k = 0; k < n; k++) {
            const r = hash(x, y, salt + 17 + k);
            px(X + (r % T), Y + ((r >>> 8) % T), r % 3 ? 'rgba(30,18,26,0.35)' : 'rgba(255,230,200,0.14)');
          }
          const roll = (h >>> 11) % 100;
          const wallN = !isF(x, y - 1), wallS = !isF(x, y + 1), wallW = !isF(x - 1, y), wallE = !isF(x + 1, y);
          const nearWall = wallN || wallS || wallW || wallE;
          if (roll < 9) {
            // Crack: a short wandering line.
            let cx = 3 + ((h >>> 2) % 10), cy = 3 + ((h >>> 6) % 10);
            for (let k = 0; k < 6; k++) {
              px(X + cx, Y + cy, 'rgba(22,12,18,0.6)');
              const r = hash(x, y, salt + 40 + k) % 3;
              cx = Math.max(1, Math.min(14, cx + (r - 1))); cy = Math.max(1, Math.min(14, cy + 1));
            }
          } else if (roll < 16 && nearWall) {
            // Moss creeping off the wall.
            for (let k = 0; k < 9; k++) {
              const r = hash(x, y, salt + 60 + k);
              const ax = wallW ? r % 5 : wallE ? 11 + (r % 5) : r % T;
              const ay = wallN ? (r >>> 8) % 5 : wallS ? 11 + ((r >>> 8) % 5) : (r >>> 8) % T;
              px(X + ax, Y + ay, k % 3 ? 'rgba(76,118,56,0.65)' : 'rgba(120,160,80,0.6)');
            }
          } else if (roll < 19 && !nearWall) {
            // Puddle with a glint.
            g.fillStyle = 'rgba(26,34,62,0.55)';
            g.beginPath(); g.ellipse(X + 8, Y + 9, 5, 2.4, 0, 0, Math.PI * 2); g.fill();
            px(X + 6, Y + 8, 'rgba(170,200,240,0.55)'); px(X + 7, Y + 8, 'rgba(170,200,240,0.35)');
          }
          // Contact shadow under a wall face.
          if (wallN) {
            const sg = g.createLinearGradient(0, Y, 0, Y + 7);
            sg.addColorStop(0, 'rgba(10,6,14,0.5)'); sg.addColorStop(1, 'rgba(10,6,14,0)');
            g.fillStyle = sg; g.fillRect(X, Y, T, 7);
          }
          if (s.stairs && s.stairs.x === x && s.stairs.y === y) spr(SPRITES.stairs, x, y);
          if (s.decor[i] >= 0) spr(s.decor[i], x, y);
        } else if (isF(x, y + 1)) {
          spr(h % 9 === 0 ? SPRITES.wallFaceAlt[h % 2] : SPRITES.wallFace, x, y);
          if (h % 13 === 5) spr(SPRITES.banner, x, y);
          else if (h % 7 === 2) torches.push({ x, y });
        } else {
          const near = isF(x - 1, y) || isF(x + 1, y) || isF(x, y - 1) || isF(x - 1, y + 1) || isF(x + 1, y + 1) || isF(x - 1, y - 1) || isF(x + 1, y - 1);
          if (!near) continue;
          g.fillStyle = '#211c2b'; g.fillRect(X, Y, T, T);
          for (let k = 0; k < 3; k++) { const r = hash(x, y, salt + 90 + k); px(X + (r % T), Y + ((r >>> 8) % T), 'rgba(70,60,90,0.5)'); }
          g.fillStyle = '#3b3349';
          if (isF(x - 1, y)) g.fillRect(X, Y, 1, T);
          if (isF(x + 1, y)) g.fillRect(X + T - 1, Y, 1, T);
          if (isF(x, y - 1)) g.fillRect(X, Y, T, 1);
        }
      }
    }
    this.layerCache = { grid: s.grid, canvas: c, torches };
    return this.layerCache;
  }

  private drawMotes(dt: number, vt: number, pp: { x: number; y: number }, toScreen: (x: number, y: number) => readonly [number, number], ts: number, dpr: number) {
    const ctx = this.ctx;
    while (this.motes.length < 36) {
      this.motes.push({ x: pp.x + (Math.random() - 0.5) * 16, y: pp.y + (Math.random() - 0.5) * 12, vx: (Math.random() - 0.5) * 0.25, vy: -0.05 - Math.random() * 0.15, phase: Math.random() * 6 });
    }
    for (const m of this.motes) {
      m.x += (m.vx + Math.sin(vt / 1400 + m.phase) * 0.08) * dt;
      m.y += m.vy * dt;
      const dx = m.x - pp.x, dy = m.y - pp.y;
      if (Math.abs(dx) > 9 || Math.abs(dy) > 7) { m.x = pp.x + (Math.random() - 0.5) * 16; m.y = pp.y + 6; }
      const dist = Math.hypot(dx, dy);
      const a = Math.max(0, 0.5 - dist / 16) * (0.6 + 0.4 * Math.sin(vt / 500 + m.phase));
      if (a <= 0.01) continue;
      const [sx, sy] = toScreen(m.x, m.y);
      ctx.fillStyle = `rgba(255,220,170,${a})`;
      const sz = Math.max(1, ts * 0.035) * (dpr > 1 ? 1.5 : 1);
      ctx.fillRect(Math.round(sx), Math.round(sy), sz, sz);
    }
  }

  private shadow(sx: number, sy: number, ts: number) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(sx + ts / 2, sy + ts * 0.9, ts * 0.3, ts * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

const ITEM_SPRITE = (k: ItemKind) => ITEMS[k].sprite;
