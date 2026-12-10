import { describe, expect, it } from 'vitest';
import { GENERATORS, MAP_H, MAP_W, FLOOR, WALL } from '../src/gen/index.ts';
import { analyzeMap } from '../src/analysis/metrics.ts';
import { generateWfcTiles, STAMPS, TILE, TILES } from '../src/gen/wfc.ts';
import { hashGrid } from './hash.ts';

const ids = ['bsp', 'ca', 'wfc'] as const;

describe('generators', () => {
  for (const id of ids) {
    it(`${id} is deterministic per seed and differs across seeds`, () => {
      const g = GENERATORS[id];
      for (const seed of [1, 2, 42, 999]) {
        expect(hashGrid(g.generate(seed, MAP_W, MAP_H).grid)).toBe(hashGrid(g.generate(seed, MAP_W, MAP_H).grid));
      }
      const hashes = new Set([1, 2, 3, 4, 5].map((s) => hashGrid(g.generate(s, MAP_W, MAP_H).grid)));
      expect(hashes.size).toBe(5);
    });

    it(`${id} keeps the map border solid and only writes 0/1`, () => {
      const { grid, w, h } = GENERATORS[id].generate(7, MAP_W, MAP_H);
      expect(grid.length).toBe(w * h);
      for (let x = 0; x < w; x++) { expect(grid[x]).toBe(WALL); expect(grid[(h - 1) * w + x]).toBe(WALL); }
      for (let y = 0; y < h; y++) { expect(grid[y * w]).toBe(WALL); expect(grid[y * w + w - 1]).toBe(WALL); }
      expect(grid.every((c) => c === FLOOR || c === WALL)).toBe(true);
    });
  }

  it('BSP is always fully connected (seeds 1-300)', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { grid, w, h } = GENERATORS.bsp.generate(seed, MAP_W, MAP_H);
      const m = analyzeMap(grid, w, h);
      expect(m.components, `seed ${seed}`).toBe(1);
      expect(m.connectivity).toBe(1);
      expect(m.naiveReachable).toBe(true);
    }
  });

  it('raw cellular automata leaves disconnected islands on some seeds (no repair)', () => {
    const split = Array.from({ length: 50 }, (_, i) => analyzeMap(GENERATORS.ca.generate(i + 1, MAP_W, MAP_H).grid, MAP_W, MAP_H))
      .filter((m) => m.components > 1).length;
    expect(split).toBeGreaterThan(0);
  });
});

describe('WFC', () => {
  const OPP = [2, 3, 0, 1];
  const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];

  it('every adjacent tile pair matches sockets, and the border shows walls', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const res = generateWfcTiles(seed, 21, 16);
      if (res.failed) continue;
      for (let y = 0; y < res.th; y++) for (let x = 0; x < res.tw; x++) {
        const t = TILES[res.tiles[y * res.tw + x]];
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (nx < 0 || ny < 0 || nx >= res.tw || ny >= res.th) { expect(t.sockets[d]).toBe('W'); continue; }
          const u = TILES[res.tiles[ny * res.tw + nx]];
          expect(u.sockets[OPP[d]], `seed ${seed} (${x},${y}) dir ${d}`).toBe(t.sockets[d]);
        }
      }
    }
  });

  it('stamps open the edge middle exactly when the socket is open', () => {
    TILES.forEach((t, i) => {
      const s = STAMPS[i];
      const mids = [s[1], s[TILE + 2], s[2 * TILE + 1], s[TILE]];
      t.sockets.forEach((k, d) => expect(mids[d]).toBe(k === 'W' ? 0 : 1));
    });
  });

  it('counts retries deterministically', () => {
    const a = Array.from({ length: 60 }, (_, i) => generateWfcTiles(i, 21, 16).retries);
    const b = Array.from({ length: 60 }, (_, i) => generateWfcTiles(i, 21, 16).retries);
    expect(a).toEqual(b);
  });
});
