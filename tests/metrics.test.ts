import { describe, expect, it } from 'vitest';
import { analyzeMap, bfs, countDeadEnds, labelComponents, shortestPath } from '../src/analysis/metrics.ts';

/** '#' = wall, '.' = floor. */
function parse(rows: string[]) {
  const h = rows.length, w = rows[0].length;
  const grid = new Uint8Array(w * h);
  rows.forEach((r, y) => [...r].forEach((c, x) => { grid[y * w + x] = c === '.' ? 1 : 0; }));
  return { grid, w, h };
}

describe('metrics on hand-made grids', () => {
  it('a straight corridor: 1 component, 2 dead ends, path = length - 1', () => {
    const { grid, w, h } = parse(['#######', '#.....#', '#######']);
    const m = analyzeMap(grid, w, h);
    expect(m.components).toBe(1);
    expect(m.connectivity).toBe(1);
    expect(m.deadEnds).toBe(2);
    expect(m.pathLength).toBe(4);
    expect(m.floorCells).toBe(5);
  });

  it('two rooms with no link: connectivity = larger share, naive corners unreachable', () => {
    const { grid, w, h } = parse([
      '##########',
      '#...##..##',
      '#...##..##',
      '#...######',
      '######..##',
      '######...#',
      '##########',
    ]);
    const m = analyzeMap(grid, w, h);
    expect(m.components).toBe(3);
    // components: 9 (left room), 4 (top right), 5 (bottom right) -> 9 / 18
    expect(m.connectivity).toBeCloseTo(9 / 18);
    expect(m.naiveReachable).toBe(false);
  });

  it('a plus shape has 4 dead ends and diameter 4', () => {
    const { grid, w, h } = parse([
      '#######',
      '###.###',
      '###.###',
      '#.....#',
      '###.###',
      '###.###',
      '#######',
    ]);
    expect(countDeadEnds(grid, w, h)).toBe(4);
    const m = analyzeMap(grid, w, h);
    expect(m.pathLength).toBe(4);
    expect(m.naiveReachable).toBe(true);
  });

  it('a loop has no dead ends; BFS takes the short way round', () => {
    const { grid, w, h } = parse(['#####', '#...#', '#.#.#', '#...#', '#####']);
    expect(countDeadEnds(grid, w, h)).toBe(0);
    const d = bfs(grid, w, h, { x: 1, y: 1 });
    expect(d[3 * w + 3]).toBe(4);
    expect(shortestPath(grid, w, h, { x: 1, y: 1 }, { x: 3, y: 3 })).toHaveLength(5);
  });

  it('an all-wall grid is handled', () => {
    const grid = new Uint8Array(20);
    const m = analyzeMap(grid, 5, 4);
    expect(m.connectivity).toBe(0);
    expect(m.components).toBe(0);
    expect(m.start).toBeNull();
    expect(labelComponents(grid, 5, 4).sizes).toEqual([]);
  });
});
