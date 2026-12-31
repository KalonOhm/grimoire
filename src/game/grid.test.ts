import { describe, expect, it } from 'vitest';
import { Position } from './types';
import {
  Grid,
  HexVertex,
  TILE_SIZE,
  boardPixelSize,
  distance,
  fromPixel,
  hexVertexTiles,
  inBounds,
  nearestVertex,
  neighbors,
  pathHeuristic,
  positionKey,
  positionsInRange,
  samePosition,
  tileCorners,
  tilesOutline,
  toPixel,
} from './grid';

// Different width and height, with odd and even rows and columns, so mixed-up
// axes and odd/even row mistakes show up
const SIZE = { width: 7, height: 6 };
const GRID: Grid = SIZE;

const ALL: Position[] = [];
for (let y = 0; y < SIZE.height; y++) {
  for (let x = 0; x < SIZE.width; x++) ALL.push({ x, y });
}

/** Position keys in a fixed order, for comparing lists as sets */
const keys = (positions: Position[]) => positions.map(positionKey).sort();

/** Steps from `start` to every tile, counted by walking neighbors() */
function walkDistances(start: Position, grid: Grid): Map<string, number> {
  const steps = new Map([[positionKey(start), 0]]);
  const queue = [start];
  for (const current of queue) {
    for (const next of neighbors(current, grid)) {
      if (steps.has(positionKey(next))) continue;
      steps.set(positionKey(next), steps.get(positionKey(current))! + 1);
      queue.push(next);
    }
  }
  return steps;
}

// ============================================================================
// Rules that don't depend on hexes
// ============================================================================

describe('grid', () => {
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
      const steps = walkDistances(a, GRID);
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

  it('outlines each tile around its centre, sharing corners with every neighbour', () => {
    const corner = (p: { x: number; y: number }) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
    const sides = 6;
    for (const p of ALL) {
      const corners = tileCorners(p);
      expect(corners).toHaveLength(sides);
      const c = toPixel(p);
      const mean = corners.reduce((s, q) => ({ x: s.x + q.x / sides, y: s.y + q.y / sides }), { x: 0, y: 0 });
      expect(mean.x).toBeCloseTo(c.x);
      expect(mean.y).toBeCloseTo(c.y);
      const own = new Set(corners.map(corner));
      for (const n of neighbors(p, GRID)) {
        const shared = tileCorners(n).filter(q => own.has(corner(q)));
        expect(shared, `${positionKey(p)} and ${positionKey(n)}`).toHaveLength(2); // one whole edge
      }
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
// Hexes: pointy-top, odd rows shifted half a tile right
// ============================================================================

describe('hex grid', () => {
  const big: Grid = { width: 21, height: 21 };
  const rowHeight = toPixel({ x: 0, y: 1 }).y - toPixel({ x: 0, y: 0 }).y;

  it('has 6 neighbours, in columns that depend on whether the row is odd', () => {
    // Order matters: it decides between equally cheap paths, and repairs run it backwards
    expect(neighbors({ x: 3, y: 2 }, GRID)).toEqual([
      { x: 4, y: 2 }, { x: 2, y: 2 },
      { x: 3, y: 3 }, { x: 2, y: 3 },
      { x: 3, y: 1 }, { x: 2, y: 1 },
    ]);
    expect(neighbors({ x: 3, y: 3 }, GRID)).toEqual([
      { x: 4, y: 3 }, { x: 2, y: 3 },
      { x: 4, y: 4 }, { x: 3, y: 4 },
      { x: 4, y: 2 }, { x: 3, y: 2 },
    ]);
  });

  it('has fewer neighbours at the edges, depending on the row at the sides', () => {
    expect(keys(neighbors({ x: 0, y: 0 }, GRID))).toEqual(['0,1', '1,0']);
    expect(keys(neighbors({ x: 6, y: 0 }, GRID))).toEqual(['5,0', '5,1', '6,1']);
    expect(neighbors({ x: 3, y: 0 }, GRID)).toHaveLength(4);
    expect(neighbors({ x: 0, y: 2 }, GRID)).toHaveLength(3);
    expect(neighbors({ x: 0, y: 1 }, GRID)).toHaveLength(5);
  });

  it('counts two rows straight down as two steps, with half a column free per row', () => {
    expect(distance({ x: 2, y: 0 }, { x: 2, y: 2 })).toBe(2);
    expect(distance({ x: 0, y: 0 }, { x: 2, y: 4 })).toBe(4);
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(distance({ x: 0, y: 1 }, { x: 2, y: 4 })).toBe(3);
    expect(distance({ x: 1, y: 1 }, { x: 5, y: 1 })).toBe(4);
  });

  it('covers a hexagon of 3N² + 3N + 1 tiles, around odd and even rows', () => {
    for (const y of [10, 11]) {
      for (let n = 0; n <= 5; n++) {
        expect(positionsInRange({ x: 10, y }, n, big)).toHaveLength(3 * n * n + 3 * n + 1);
      }
    }
  });

  it('prefers tiles on the straight line as drawn on screen when the distance is equal', () => {
    // Straight down from (3,0) the line runs between the odd rows' tiles, through (3,2)
    const from = { x: 3, y: 0 };
    const to = { x: 3, y: 4 };
    const onLine = pathHeuristic({ x: 3, y: 2 }, from, to);
    expect(onLine).toBe(2);
    expect(onLine).toBeLessThan(pathHeuristic({ x: 2, y: 2 }, from, to));
    expect(pathHeuristic({ x: 2, y: 1 }, from, to)).toBe(pathHeuristic({ x: 3, y: 1 }, from, to));
  });

  it('puts every neighbour exactly one tile width away on screen', () => {
    for (const p of ALL) {
      const a = toPixel(p);
      for (const n of neighbors(p, GRID)) {
        const b = toPixel(n);
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(TILE_SIZE);
      }
    }
  });

  it('shifts odd rows right and sizes the board to fit them', () => {
    expect(toPixel({ x: 0, y: 0 }).x).toBe(TILE_SIZE / 2);
    expect(toPixel({ x: 0, y: 1 }).x).toBe(TILE_SIZE);
    expect(toPixel({ x: 0, y: 2 }).x).toBe(TILE_SIZE / 2);
    expect(toPixel({ x: 0, y: -1 }).x).toBe(TILE_SIZE); // also for rows above the board
    const size = boardPixelSize(GRID);
    const top = toPixel({ x: 0, y: 0 });
    const last = toPixel({ x: 6, y: 5 });
    expect(size.width).toBe(last.x + TILE_SIZE / 2);
    expect(size.height).toBeCloseTo(last.y + top.y); // the same margin above and below
    expect(boardPixelSize({ width: 7, height: 1 }).width).toBe(7 * TILE_SIZE);
  });

  it('gives a pixel to the tile with the nearest centre, on and off the board', () => {
    const around: Position[] = [];
    for (let y = -3; y <= SIZE.height + 2; y++) {
      for (let x = -3; x <= SIZE.width + 2; x++) around.push({ x, y });
    }
    const size = boardPixelSize(GRID);
    for (let y = -rowHeight; y < size.height + rowHeight; y += 4.7) {
      for (let x = -TILE_SIZE; x < size.width + TILE_SIZE; x += 5.3) {
        const gap = (p: Position) => Math.hypot(toPixel(p).x - x, toPixel(p).y - y);
        const nearest = Math.min(...around.map(gap));
        expect(gap(fromPixel({ x, y })), `${x},${y}`).toBeCloseTo(nearest);
      }
    }
  });
});

// ============================================================================
// Hex vertices
// ============================================================================

describe('hex vertices', () => {
  const corner = (p: { x: number; y: number }) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;

  it('names every hex corner exactly once, as the top or bottom of one hex', () => {
    const names = new Map<string, string>();
    for (let y = -1; y <= SIZE.height; y++) {
      for (let x = -1; x <= SIZE.width; x++) {
        for (const c of ['top', 'bottom'] as const) {
          const v: HexVertex = { x, y, corner: c };
          const at = corner(toPixel(v));
          expect(names.get(at), positionKey(v)).toBeUndefined();
          names.set(at, positionKey(v));
        }
      }
    }
    // Every corner of an on-board hex has a name
    for (const p of ALL) {
      for (const q of tileCorners(p)) expect(names.has(corner(q)), positionKey(p)).toBe(true);
    }
  });

  it('lists the three hexes that meet at a vertex, each with that vertex as a corner', () => {
    for (const p of ALL) {
      for (const c of ['top', 'bottom'] as const) {
        const v: HexVertex = { ...p, corner: c };
        const tiles = hexVertexTiles(v);
        expect(tiles[0]).toEqual(p);
        expect(new Set(tiles.map(positionKey)).size).toBe(3);
        const at = corner(toPixel(v));
        for (const t of tiles) {
          expect(tileCorners(t).map(corner), `${positionKey(v)} in ${positionKey(t)}`).toContain(at);
        }
        // The three are all neighbours of each other
        expect(distance(tiles[1], tiles[2])).toBe(1);
        expect(distance(tiles[0], tiles[1])).toBe(1);
        expect(distance(tiles[0], tiles[2])).toBe(1);
      }
    }
  });

  it('snaps a pixel to the nearest vertex, on and off the board', () => {
    const all: HexVertex[] = [];
    for (let y = -3; y <= SIZE.height + 2; y++) {
      for (let x = -3; x <= SIZE.width + 2; x++) {
        all.push({ x, y, corner: 'top' }, { x, y, corner: 'bottom' });
      }
    }
    const size = boardPixelSize(GRID);
    for (let y = -TILE_SIZE / 2; y < size.height + TILE_SIZE / 2; y += 4.7) {
      for (let x = -TILE_SIZE / 2; x < size.width + TILE_SIZE / 2; x += 5.3) {
        const gap = (v: Position) => Math.hypot(toPixel(v).x - x, toPixel(v).y - y);
        const nearest = Math.min(...all.map(gap));
        expect(gap(nearestVertex({ x, y })), `${x},${y}`).toBeCloseTo(nearest);
      }
    }
  });

  it('snaps each vertex pixel to itself', () => {
    for (const p of ALL) {
      for (const c of ['top', 'bottom'] as const) {
        const v: HexVertex = { ...p, corner: c };
        expect(nearestVertex(toPixel(v))).toEqual(v);
      }
    }
  });

  it('steps along the three edges, swapping one hex and flipping the triangle', () => {
    for (const p of ALL) {
      for (const c of ['top', 'bottom'] as const) {
        const v: HexVertex = { ...p, corner: c };
        const tiles = hexVertexTiles(v);
        if (!tiles.every(t => inBounds(t, GRID))) continue;
        const next = neighbors(v, GRID);
        const here = toPixel(v);
        for (const n of next) {
          expect(n.corner).not.toBe(c);
          const there = toPixel(n);
          expect(Math.hypot(there.x - here.x, there.y - here.y)).toBeCloseTo(TILE_SIZE / Math.sqrt(3));
          const kept = hexVertexTiles(n as HexVertex).filter(t => tiles.some(u => samePosition(t, u)));
          expect(kept).toHaveLength(2);
          expect(neighbors(n, GRID)).toContainEqual(v); // and back again
        }
        // All three, except where the triangle would hang off the board
        const inside = p.x > 0 && p.y > 1 && p.x < SIZE.width - 1 && p.y < SIZE.height - 2;
        if (inside) expect(next).toHaveLength(3);
      }
    }
  });

  it('outlines a group of tiles without the sides they share', () => {
    const v: HexVertex = { x: 3, y: 3, corner: 'top' };
    const outline = tilesOutline(hexVertexTiles(v));
    expect(outline).toHaveLength(12); // 3 x 6 corners, less the 3 shared sides
    expect(outline.map(corner)).not.toContain(corner(toPixel(v)));
    expect(new Set(outline.map(corner)).size).toBe(12);
    expect(tilesOutline([{ x: 2, y: 1 }]).map(corner)).toEqual(tileCorners({ x: 2, y: 1 }).map(corner));
    expect(tilesOutline([{ x: 0, y: 0 }, { x: 1, y: 0 }])).toHaveLength(10);
  });
});
