import { describe, expect, it } from 'vitest';
import { Position } from './types';
import {
  TILE_SIZE,
  boardPixelSize,
  distance,
  fromPixel,
  gridSizeOf,
  inBounds,
  nearestVertex,
  neighbors,
  pathHeuristic,
  positionKey,
  positionsInRange,
  toPixel,
} from './grid';

// Not square, with odd and even rows and columns, so mixed-up axes and
// (on hexes) odd/even row mistakes show up
const GRID = { width: 7, height: 6 };

const ALL: Position[] = [];
for (let y = 0; y < GRID.height; y++) {
  for (let x = 0; x < GRID.width; x++) ALL.push({ x, y });
}

/** Position keys in a fixed order, for comparing lists as sets */
const keys = (positions: Position[]) => positions.map(positionKey).sort();

/** Steps from `start` to every tile, counted by walking neighbors() */
function walkDistances(start: Position): Map<string, number> {
  const steps = new Map([[positionKey(start), 0]]);
  const queue = [start];
  for (const current of queue) {
    for (const next of neighbors(current, GRID)) {
      if (steps.has(positionKey(next))) continue;
      steps.set(positionKey(next), steps.get(positionKey(current))! + 1);
      queue.push(next);
    }
  }
  return steps;
}

// ============================================================================
// Rules for any grid shape: these must keep passing after the switch to hexes
// ============================================================================

describe('any grid shape', () => {
  it('reads the size of a map stored as rows', () => {
    expect(gridSizeOf([[0, 0, 0], [0, 0, 0]])).toEqual({ width: 3, height: 2 });
    expect(gridSizeOf([])).toEqual({ width: 0, height: 0 });
  });

  it('gives every position its own key', () => {
    expect(new Set(keys(ALL)).size).toBe(ALL.length);
    expect(positionKey({ x: 3, y: 5 })).toBe('3,5');
  });

  it('knows which positions are on the board', () => {
    expect(ALL.every(p => inBounds(p, GRID))).toBe(true);
    for (const p of [{ x: -1, y: 0 }, { x: 0, y: -1 }, { x: GRID.width, y: 0 }, { x: 0, y: GRID.height }]) {
      expect(inBounds(p, GRID), positionKey(p)).toBe(false);
    }
  });

  it('only returns distinct neighbours that are on the board and one step away', () => {
    for (const p of ALL) {
      const result = neighbors(p, GRID);
      expect(new Set(keys(result)).size).toBe(result.length);
      for (const n of result) {
        expect(inBounds(n, GRID)).toBe(true);
        expect(distance(p, n), `${positionKey(p)} to ${positionKey(n)}`).toBe(1);
      }
    }
  });

  it('makes neighbours mutual', () => {
    for (const p of ALL) {
      for (const n of neighbors(p, GRID)) {
        expect(keys(neighbors(n, GRID)), `${positionKey(n)} back to ${positionKey(p)}`).toContain(positionKey(p));
      }
    }
  });

  it('measures distance as the number of neighbour steps, the same both ways', () => {
    for (const a of ALL) {
      const steps = walkDistances(a);
      for (const b of ALL) {
        const label = `${positionKey(a)} to ${positionKey(b)}`;
        expect(distance(a, b), label).toBe(steps.get(positionKey(b)));
        expect(distance(b, a), label).toBe(distance(a, b));
      }
    }
  });

  it('finds exactly the on-board positions within range', () => {
    for (const center of ALL) {
      for (let range = 0; range <= 4; range++) {
        const expected = ALL.filter(p => distance(center, p) <= range);
        expect(keys(positionsInRange(center, range, GRID))).toEqual(keys(expected));
      }
    }
  });

  it('converts a tile to pixels and back', () => {
    for (const p of ALL) expect(fromPixel(toPixel(p))).toEqual(p);
  });

  it('keeps points near a tile centre in that tile', () => {
    const offset = TILE_SIZE * 0.3;
    for (const p of ALL) {
      const { x, y } = toPixel(p);
      for (const [dx, dy] of [[offset, 0], [-offset, 0], [0, offset], [0, -offset]]) {
        expect(fromPixel({ x: x + dx, y: y + dy })).toEqual(p);
      }
    }
  });

  it('puts every tile centre inside the board', () => {
    const size = boardPixelSize(GRID);
    for (const p of ALL) {
      const { x, y } = toPixel(p);
      expect(x > 0 && x < size.width && y > 0 && y < size.height, positionKey(p)).toBe(true);
    }
  });

  it('estimates zero cost at the destination, and otherwise at least the distance', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 5, y: 4 };
    expect(pathHeuristic(to, from, to)).toBe(0);
    for (const p of ALL) {
      const extra = pathHeuristic(p, from, to) - distance(p, to);
      expect(extra).toBeGreaterThanOrEqual(0);
      expect(extra).toBeLessThan(1); // only a tie-break: never worth a whole step
    }
  });
});

// ============================================================================
// Square grid only: replace these with hex versions in Roadmap Phase 3
// ============================================================================

describe('square grid', () => {
  it('has 4 neighbours in the middle, 3 on an edge and 2 in a corner', () => {
    // Order matters: it decides between equally cheap paths
    expect(neighbors({ x: 3, y: 3 }, GRID)).toEqual([
      { x: 4, y: 3 },
      { x: 2, y: 3 },
      { x: 3, y: 4 },
      { x: 3, y: 2 },
    ]);
    expect(neighbors({ x: 3, y: 0 }, GRID)).toHaveLength(3);
    expect(neighbors({ x: 0, y: 0 }, GRID)).toHaveLength(2);
  });

  it('counts a diagonal as two steps', () => {
    expect(distance({ x: 2, y: 2 }, { x: 3, y: 3 })).toBe(2);
    expect(distance({ x: 1, y: 5 }, { x: 4, y: 3 })).toBe(5);
  });

  it('covers a diamond of 2N² + 2N + 1 tiles', () => {
    const big = { width: 21, height: 21 };
    for (let n = 0; n <= 5; n++) {
      expect(positionsInRange({ x: 10, y: 10 }, n, big)).toHaveLength(2 * n * n + 2 * n + 1);
    }
  });

  it('prefers tiles on the straight line when the distance is equal', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 4, y: 4 };
    expect(pathHeuristic({ x: 2, y: 2 }, from, to)).toBeLessThan(pathHeuristic({ x: 4, y: 0 }, from, to));
  });

  it('places tiles and board edges in pixels', () => {
    expect(toPixel({ x: 0, y: 0 })).toEqual({ x: TILE_SIZE / 2, y: TILE_SIZE / 2 });
    expect(toPixel({ x: 2, y: 1 })).toEqual({ x: TILE_SIZE * 2.5, y: TILE_SIZE * 1.5 });
    expect(boardPixelSize(GRID)).toEqual({ width: 7 * TILE_SIZE, height: 6 * TILE_SIZE });
  });

  it('puts the pixel on a shared edge in the right-hand or lower tile', () => {
    expect(fromPixel({ x: TILE_SIZE - 1, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(fromPixel({ x: TILE_SIZE, y: TILE_SIZE })).toEqual({ x: 1, y: 1 });
    expect(fromPixel({ x: -1, y: -1 })).toEqual({ x: -1, y: -1 });
  });

  it('snaps to the nearest corner, named by the tile up and to the left', () => {
    for (const p of ALL) {
      const corner = { x: (p.x + 1) * TILE_SIZE, y: (p.y + 1) * TILE_SIZE };
      const near = TILE_SIZE * 0.4;
      for (const [dx, dy] of [[0, 0], [near, near], [-near, near], [near, -near], [-near, -near]]) {
        expect(nearestVertex({ x: corner.x + dx, y: corner.y + dy })).toEqual(p);
      }
    }
  });
});
