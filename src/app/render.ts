import { ITEMS, SPRITES, VIEW_RADIUS, type ItemKind } from '../game/content.ts';
import { canSee, isFloor, type GameEvent, type GameState } from '../game/engine.ts';
import type { Point } from '../analysis/metrics.ts';

/**
 * Canvas renderer. It only reads GameState and animates the events the engine reports:
 * tile tweens, attack lunges, hit flashes, damage numbers, particles, projectiles, shake.
 */
const T = 16; // source tile size
const SHEET_COLS = 12;

interface Disp {
  x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; t0: number; dur: number;
  bumpX: number; bumpY: number; bumpT0: number; flashT0: number; noticeT0: number; spawnT0: number;
}
interface Floater { x: number; y: number; text: string; color: string; t0: number; big: boolean }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
interface Shot { fx: number; fy: number; x: number; y: number; t0: number; bolt: boolean }
interface Ghost { sprite: number; x: number; y: number; t0: number }

const ease = (t: number) => 1 - (1 - t) * (1 - t);

export class GameView {
  ctx: CanvasRenderingContext2D;
  state: GameState | null = null;
  zoom = 3;
  shakeEnabled = true;
  dim = 0;
  overlay = false;
  overlayPath: Point[] = [];
  private disp = new Map<number, Disp>();
  private floaters: Floater[] = [];
  private particles: Particle[] = [];
  private shots: Shot[] = [];
  private ghosts: Ghost[] = [];
  private cam = { x: 0, y: 0, init: false };
  private shake = 0;
  private hurtFlash = 0;
  private white: HTMLCanvasElement;
  private floorFlash = 0;

  canvas: HTMLCanvasElement;
  private sheet: HTMLImageElement;

  constructor(canvas: HTMLCanvasElement, sheet: HTMLImageElement) {
    this.canvas = canvas;
    this.sheet = sheet;
    this.ctx = canvas.getContext('2d')!;
    // White silhouette of the sheet for hit flashes.
    this.white = document.createElement('canvas');
    this.white.width = sheet.width; this.white.height = sheet.height;
    const w = this.white.getContext('2d')!;
    w.drawImage(sheet, 0, 0);
    w.globalCompositeOperation = 'source-in';
    w.fillStyle = '#fff';
    w.fillRect(0, 0, sheet.width, sheet.height);
  }

  setState(s: GameState, now: number) {
    this.state = s;
    this.disp.clear();
    this.floaters = []; this.particles = []; this.shots = []; this.ghosts = [];
    this.cam.init = false;
    this.floorFlash = now;
    void now;
  }

  private d(id: number, x: number, y: number): Disp {
    let d = this.disp.get(id);
    if (!d) {
      d = { x, y, fromX: x, fromY: y, toX: x, toY: y, t0: 0, dur: 1, bumpX: 0, bumpY: 0, bumpT0: -1e9, flashT0: -1e9, noticeT0: -1e9, spawnT0: -1e9 };
      this.disp.set(id, d);
    }
    return d;
  }

  /** Turn engine events into animations. */
  onEvents(events: GameEvent[], now: number) {
    const s = this.state!;
    const byId = (id: number) => (id === s.player.id ? s.player : s.enemies.find((e) => e.id === id));
    for (const e of events) {
      switch (e.t) {
        case 'move': {
          const d = this.d(e.id, e.fromX, e.fromY);
          d.fromX = d.x; d.fromY = d.y; d.toX = e.x; d.toY = e.y; d.t0 = now; d.dur = e.id === s.player.id ? 110 : 140;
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
          const toPlayer = e.dst === s.player.id;
          this.floaters.push({ x: e.x + 0.5, y: e.y, text: `${e.dmg}${e.crit ? '!' : ''}`, color: toPlayer ? '#ff6b5b' : e.crit ? '#ffd34e' : '#ffffff', t0: now + 40, big: e.crit });
          this.burst(e.x + 0.5, e.y + 0.5, toPlayer ? '#d94a4a' : '#e8e0d0', e.crit ? 14 : 7, now);
          if (toPlayer) { this.addShake(e.dmg >= 5 ? 7 : 4); this.hurtFlash = now; }
          else if (e.crit) this.addShake(3);
          break;
        }
        case 'shot':
          this.shots.push({ fx: e.fromX + 0.5, fy: e.fromY + 0.5, x: e.x + 0.5, y: e.y + 0.5, t0: now, bolt: e.bolt });
          break;
        case 'die': {
          const spr = e.kind === 'player' ? SPRITES.player : this.spriteOf(e.id);
          if (spr >= 0) this.ghosts.push({ sprite: spr, x: e.x, y: e.y, t0: now + 60 });
          this.burst(e.x + 0.5, e.y + 0.5, '#9b2f2f', 18, now + 40);
          this.disp.delete(e.id);
          break;
        }
        case 'heal':
          this.floaters.push({ x: e.x + 0.5, y: e.y, text: `+${e.amount}`, color: '#6fd3a0', t0: now, big: false });
          this.burst(e.x + 0.5, e.y + 0.5, '#6fd3a0', 12, now);
          break;
        case 'levelup': {
          const p = s.player;
          this.floaters.push({ x: p.x + 0.5, y: p.y - 0.3, text: 'LEVEL UP', color: '#7fb7ff', t0: now, big: true });
          this.burst(p.x + 0.5, p.y + 0.5, '#7fb7ff', 24, now);
          break;
        }
        case 'pickup': case 'equip': {
          const p = s.player;
          this.burst(p.x + 0.5, p.y + 0.5, '#f2c14e', 10, now);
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
          this.burst(e.x + 0.5, e.y + 0.5, '#b07cff', 16, now);
          break;
        }
        case 'blink': {
          const d = this.d(s.player.id, e.x, e.y);
          d.x = d.fromX = d.toX = e.x; d.y = d.fromY = d.toY = e.y;
          this.burst(e.x + 0.5, e.y + 0.5, '#b07cff', 20, now);
          this.cam.init = false;
          break;
        }
        case 'playerDied':
          this.addShake(10);
          break;
      }
    }
  }

  private spriteOf(id: number): number {
    const e = this.state?.enemies.find((a) => a.id === id);
    return e ? e.sprite : -1;
  }

  addShake(px: number) { if (this.shakeEnabled) this.shake = Math.min(14, this.shake + px); }

  private burst(x: number, y: number, color: string, n: number, now: number) {
    void now;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 2.2;
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.8, life: 0, max: 0.35 + Math.random() * 0.35, color, size: Math.random() < 0.3 ? 3 : 2 });
    }
  }

  private sprite(i: number, dx: number, dy: number, size: number, white = false) {
    const sx = (i % SHEET_COLS) * T, sy = Math.floor(i / SHEET_COLS) * T;
    this.ctx.drawImage(white ? this.white : this.sheet, sx, sy, T, T, Math.round(dx), Math.round(dy), size, size);
  }

  draw(now: number, dt: number) {
    const s = this.state;
    const ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.floor(this.canvas.clientWidth * dpr), H = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#07060b';
    ctx.fillRect(0, 0, W, H);
    if (!s) return;
    const ts = T * this.zoom * dpr;

    // Tween actor display positions.
    const pos = (id: number, x: number, y: number) => {
      const d = this.d(id, x, y);
      if (d.toX !== x || d.toY !== y) { d.fromX = d.x; d.fromY = d.y; d.toX = x; d.toY = y; d.t0 = now; d.dur = 120; }
      const k = Math.min(1, (now - d.t0) / d.dur);
      d.x = d.fromX + (d.toX - d.fromX) * ease(k);
      d.y = d.fromY + (d.toY - d.fromY) * ease(k);
      const b = (now - d.bumpT0) / 140;
      const lunge = b >= 0 && b < 1 ? Math.sin(b * Math.PI) * 0.35 : 0;
      const hop = k < 1 ? Math.sin(k * Math.PI) * 0.12 : 0;
      return { x: d.x + d.bumpX * lunge, y: d.y + d.bumpY * lunge - hop, d };
    };
    const pp = pos(s.player.id, s.player.x, s.player.y);

    // Camera: smooth follow plus shake.
    const tx = pp.x + 0.5, ty = pp.y + 0.5;
    if (!this.cam.init) { this.cam.x = tx; this.cam.y = ty; this.cam.init = true; }
    const follow = 1 - Math.exp(-dt * 10);
    this.cam.x += (tx - this.cam.x) * follow;
    this.cam.y += (ty - this.cam.y) * follow;
    this.shake *= Math.exp(-dt * 12);
    const shx = (Math.random() - 0.5) * this.shake * dpr, shy = (Math.random() - 0.5) * this.shake * dpr;
    const ox = W / 2 - this.cam.x * ts + shx, oy = H / 2 - this.cam.y * ts + shy;
    const toScreen = (x: number, y: number) => [ox + x * ts, oy + y * ts] as const;

    const x0 = Math.max(0, Math.floor(-ox / ts) - 1), x1 = Math.min(s.w - 1, Math.ceil((W - ox) / ts) + 1);
    const y0 = Math.max(0, Math.floor(-oy / ts) - 1), y1 = Math.min(s.h - 1, Math.ceil((H - oy) / ts) + 1);
    const flicker = 0.04 * Math.sin(now / 130) + 0.03 * Math.sin(now / 47);

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * s.w + x;
        if (!s.explored[i]) continue;
        const [sx, sy] = toScreen(x, y);
        if (s.grid[i]) {
          const h = (x * 73856093) ^ (y * 19349663);
          this.sprite(SPRITES.floor[Math.abs(h) % SPRITES.floor.length], sx, sy, ts);
        } else {
          const below = isFloor(s, x, y + 1);
          this.sprite(below ? SPRITES.wallFace : SPRITES.wallTop, sx, sy, ts);
        }
        if (s.stairs && s.stairs.x === x && s.stairs.y === y) this.sprite(SPRITES.stairs, sx, sy, ts);
        // Light: visible tiles fade with distance, remembered tiles are dark.
        let dark: number;
        if (s.visible[i]) {
          const dist = Math.hypot(x - pp.x, y - pp.y) / (VIEW_RADIUS + 0.5);
          dark = Math.max(0, Math.min(0.75, dist * dist * 0.75 - flicker));
        } else dark = 0.72;
        if (dark > 0.01) { ctx.fillStyle = `rgba(7,6,11,${dark})`; ctx.fillRect(Math.round(sx), Math.round(sy), Math.ceil(ts), Math.ceil(ts)); }
      }
    }

    // Items (visible, or remembered dimly).
    for (const it of s.items) {
      const i = it.y * s.w + it.x;
      if (!s.explored[i]) continue;
      const [sx, sy] = toScreen(it.x, it.y);
      const bob = s.visible[i] ? Math.sin(now / 300 + it.id) * ts * 0.04 : 0;
      ctx.globalAlpha = s.visible[i] ? 1 : 0.35;
      this.sprite(ITEM_SPRITE(it.kind), sx, sy + bob, ts);
      ctx.globalAlpha = 1;
    }

    // Death ghosts.
    this.ghosts = this.ghosts.filter((g) => now - g.t0 < 420);
    for (const g of this.ghosts) {
      const k = Math.max(0, (now - g.t0) / 420);
      const [sx, sy] = toScreen(g.x, g.y);
      ctx.globalAlpha = 1 - k;
      this.sprite(g.sprite, sx, sy - k * ts * 0.3, ts, k < 0.25);
      ctx.globalAlpha = 1;
    }

    // Enemies in view.
    for (const e of s.enemies) {
      if (e.hp <= 0 || !canSee(s, e.x, e.y)) continue;
      if (e.ai === 'ambusher' && !e.awake && !this.overlay) continue;
      const ep = pos(e.id, e.x, e.y);
      const [sx, sy] = toScreen(ep.x, ep.y);
      const spawnK = Math.min(1, (now - ep.d.spawnT0) / 300);
      const scale = spawnK < 1 ? ease(spawnK) : 1;
      const sz = ts * scale;
      this.shadow(sx, sy, ts);
      this.sprite(e.sprite, sx + (ts - sz) / 2, sy + (ts - sz), sz);
      if (now - ep.d.flashT0 < 90 && now >= ep.d.flashT0) this.sprite(e.sprite, sx, sy, ts, true);
      // HP pip when hurt.
      if (e.hp < e.maxHp) {
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(sx + ts * 0.15, sy - ts * 0.08, ts * 0.7, Math.max(2, ts * 0.07));
        ctx.fillStyle = e.ai === 'boss' ? '#b07cff' : '#e0524a';
        ctx.fillRect(sx + ts * 0.15, sy - ts * 0.08, ts * 0.7 * Math.max(0, e.hp / e.maxHp), Math.max(2, ts * 0.07));
      }
      const nk = (now - ep.d.noticeT0) / 700;
      if (nk >= 0 && nk < 1) {
        ctx.font = `900 ${Math.round(ts * 0.45)}px ui-monospace, Menlo, monospace`;
        ctx.textAlign = 'center';
        ctx.fillStyle = `rgba(255,211,78,${1 - nk})`;
        ctx.fillText('!', sx + ts / 2, sy - ts * 0.15 - nk * ts * 0.3);
      }
      if (this.overlay) {
        ctx.font = `700 ${Math.max(9, Math.round(ts * 0.18))}px ui-monospace, Menlo, monospace`;
        ctx.textAlign = 'center';
        ctx.fillStyle = e.awake ? '#ffb86b' : '#7fb7ff';
        ctx.fillText(`${e.ai}${e.awake ? '' : ' zz'}`, sx + ts / 2, sy + ts * 1.15);
      }
    }

    // Player.
    if (s.status !== 'dead') {
      const [px, py] = toScreen(pp.x, pp.y);
      this.shadow(px, py, ts);
      this.sprite(s.player.sprite, px, py, ts);
      if (now - pp.d.flashT0 < 90 && now >= pp.d.flashT0) this.sprite(s.player.sprite, px, py, ts, true);
    }

    // Projectiles.
    this.shots = this.shots.filter((sh) => now - sh.t0 < 160);
    for (const sh of this.shots) {
      const k = (now - sh.t0) / 160;
      const [ax, ay] = toScreen(sh.fx + (sh.x - sh.fx) * k, sh.fy + (sh.y - sh.fy) * k);
      const [bx, by] = toScreen(sh.fx + (sh.x - sh.fx) * Math.max(0, k - 0.25), sh.fy + (sh.y - sh.fy) * Math.max(0, k - 0.25));
      ctx.strokeStyle = sh.bolt ? '#c08cff' : '#f2e2b6';
      ctx.lineWidth = Math.max(2, ts * (sh.bolt ? 0.12 : 0.06));
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ax, ay); ctx.stroke();
    }

    // Particles.
    for (const p of this.particles) {
      p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 4 * dt;
      const [sx, sy] = toScreen(p.x, p.y);
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      const sz = p.size * dpr * (this.zoom / 3) * 1.4;
      ctx.fillRect(Math.round(sx), Math.round(sy), sz, sz);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((p) => p.life < p.max);

    // Engineering overlay: double-BFS start -> stairs path.
    if (this.overlay && this.overlayPath.length) {
      ctx.fillStyle = 'rgba(127,183,255,0.7)';
      for (const q of this.overlayPath) {
        const [sx, sy] = toScreen(q.x + 0.5, q.y + 0.5);
        ctx.fillRect(sx - ts * 0.06, sy - ts * 0.06, ts * 0.12, ts * 0.12);
      }
      const r = VIEW_RADIUS * ts;
      const [cx, cy] = toScreen(pp.x + 0.5, pp.y + 0.5);
      ctx.strokeStyle = 'rgba(127,183,255,0.35)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    }

    // Floating numbers.
    this.floaters = this.floaters.filter((f) => now - f.t0 < 900);
    ctx.textAlign = 'center';
    for (const f of this.floaters) {
      const k = (now - f.t0) / 900;
      if (k < 0) continue;
      const [sx, sy] = toScreen(f.x, f.y - ease(Math.min(1, k * 1.6)) * 0.7);
      const pop = k < 0.12 ? 1 + (0.12 - k) * 4 : 1;
      ctx.font = `900 ${Math.round(ts * (f.big ? 0.42 : 0.34) * pop)}px ui-monospace, Menlo, monospace`;
      ctx.globalAlpha = Math.min(1, (1 - k) * 2);
      ctx.lineWidth = Math.max(2, ts * 0.06);
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(f.text, sx, sy);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, sx, sy);
    }
    ctx.globalAlpha = 1;

    // Vignette, hurt flash, floor-entry fade, title dimming.
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const hk = (now - this.hurtFlash) / 260;
    if (hk >= 0 && hk < 1) { ctx.fillStyle = `rgba(200,30,30,${0.22 * (1 - hk)})`; ctx.fillRect(0, 0, W, H); }
    const fk = (now - this.floorFlash) / 600;
    if (fk >= 0 && fk < 1) { ctx.fillStyle = `rgba(0,0,0,${1 - ease(fk)})`; ctx.fillRect(0, 0, W, H); }
    if (this.dim > 0) { ctx.fillStyle = `rgba(7,6,11,${this.dim})`; ctx.fillRect(0, 0, W, H); }
  }

  private shadow(sx: number, sy: number, ts: number) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(sx + ts / 2, sy + ts * 0.9, ts * 0.3, ts * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

const ITEM_SPRITE = (k: ItemKind) => ITEMS[k].sprite;
