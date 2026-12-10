import { describe, expect, it } from 'vitest';
import { act, enemyAt, newRun, stateHash, type GameState } from '../src/game/engine.ts';
import { botIntent, playRun } from '../src/game/bot.ts';
import { shadowcast } from '../src/game/fov.ts';
import { ENEMIES } from '../src/game/content.ts';

const playTurns = (s: GameState, n: number) => { for (let i = 0; i < n && s.status === 'playing'; i++) act(s, botIntent(s)); return s; };

describe('rules engine', () => {
  it('is deterministic: same seed + same intents -> same state hash', () => {
    for (const seed of [1, 7, 12345]) {
      expect(stateHash(playTurns(newRun(seed), 300))).toBe(stateHash(playTurns(newRun(seed), 300)));
    }
    expect(stateHash(playTurns(newRun(1), 50))).not.toBe(stateHash(playTurns(newRun(2), 50)));
  });

  it('starts on the start cell with stairs at the far end of a connected BSP floor', () => {
    const s = newRun(3);
    expect(s.player.x).toBe(s.start.x);
    expect(s.stairs).not.toBeNull();
    expect(s.visible[s.player.y * s.w + s.player.x]).toBe(1);
    expect(s.enemies.length).toBeGreaterThan(0);
    expect(s.enemies.every((e) => Math.abs(e.x - s.start.x) + Math.abs(e.y - s.start.y) >= 7)).toBe(true);
  });

  it('walking into an enemy attacks it instead of moving', () => {
    const s = newRun(5);
    const e = s.enemies[0];
    // Put the enemy right next to the player on a floor cell.
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const [dx, dy] = dirs.find(([x, y]) => s.grid[(s.player.y + y) * s.w + s.player.x + x])!;
    e.x = s.player.x + dx; e.y = s.player.y + dy; e.hp = 999; e.maxHp = 999;
    const before = { x: s.player.x, y: s.player.y };
    const ev = act(s, { type: 'move', dx, dy });
    expect(ev.some((x) => x.t === 'hit' && x.dst === e.id)).toBe(true);
    expect(s.player).toMatchObject(before);
    expect(enemyAt(s, e.x, e.y)!.hp).toBeLessThan(999);
  });

  it('descending only works on the stairs', () => {
    const s = newRun(9);
    act(s, { type: 'descend' });
    expect(s.floor).toBe(1);
    s.player.x = s.stairs!.x; s.player.y = s.stairs!.y;
    act(s, { type: 'descend' });
    expect(s.floor).toBe(2);
  });

  it('enemy scaling follows the knobs', () => {
    const easy = newRun(11, { hpMult: 1, dmgMult: 1, floorScale: 1 });
    const hard = newRun(11, { hpMult: 2, dmgMult: 2, floorScale: 1 });
    const e0 = easy.enemies[0], e1 = hard.enemies[0];
    expect(e0.kind).toBe(e1.kind);
    expect(e1.maxHp).toBeGreaterThanOrEqual(e0.maxHp * 2 - 1);
    expect(e1.atk).toBeCloseTo(e0.atk * 2);
    expect(ENEMIES[e0.kind as keyof typeof ENEMIES]).toBeDefined();
  });

  it('the bot finishes runs (win or death) well inside the turn cap', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = playRun(seed, { hpMult: 1.5, dmgMult: 1.5, floorScale: 1 });
      expect(r.turns).toBeLessThan(4000);
      expect(r.win || r.killedBy !== null).toBe(true);
    }
  });
});

describe('shadowcasting FOV', () => {
  it('sees an open room and is blocked by a wall', () => {
    const w = 9, h = 5;
    const rows = ['#########', '#...#...#', '#...#...#', '#.......#', '#########'];
    const opaque = (x: number, y: number) => rows[y][x] === '#';
    const seen = new Set<string>();
    shadowcast(w, h, 1, 1, 10, opaque, (x, y) => seen.add(`${x},${y}`));
    expect(seen.has('3,2')).toBe(true);
    expect(seen.has('4,1')).toBe(true); // the wall itself is lit
    expect(seen.has('6,1')).toBe(false); // behind the wall
  });
});

describe('M2 rules', () => {
  it('offers three boons after the stairs and blocks other intents until one is chosen', () => {
    const s = newRun(21);
    s.player.x = s.stairs!.x; s.player.y = s.stairs!.y;
    const ev = act(s, { type: 'descend' });
    expect(ev.some((e) => e.t === 'boons')).toBe(true);
    expect(s.pendingBoons).toHaveLength(3);
    const turn = s.turn;
    act(s, { type: 'wait' });
    expect(s.turn).toBe(turn);
    act(s, { type: 'boon', index: 0 });
    expect(s.pendingBoons).toBeNull();
    expect(s.boons).toHaveLength(1);
  });

  it('boons and chests are deterministic per seed', () => {
    const a = newRun(33), b = newRun(33);
    expect(a.chests).toEqual(b.chests);
    for (const s of [a, b]) { s.player.x = s.stairs!.x; s.player.y = s.stairs!.y; act(s, { type: 'descend' }); }
    expect(a.pendingBoons).toEqual(b.pendingBoons);
    expect(Array.from(a.decor)).toEqual(Array.from(b.decor));
  });

  it('decor never disconnects a floor', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const s = newRun(seed);
      const walk = new Uint8Array(s.grid.length);
      for (let i = 0; i < walk.length; i++) walk[i] = s.grid[i] && s.decor[i] < 0 ? 1 : 0;
      const seen = new Set<number>([s.start.y * s.w + s.start.x]);
      const q = [s.start.y * s.w + s.start.x];
      while (q.length) {
        const c = q.pop()!;
        for (const d of [-1, 1, -s.w, s.w]) if (walk[c + d] && !seen.has(c + d)) { seen.add(c + d); q.push(c + d); }
      }
      expect(seen.size, `seed ${seed}`).toBe(walk.reduce((a, v) => a + v, 0));
    }
  });
});
