import { describe, expect, it } from 'vitest';
import { GridType, Position } from './types';
import {
  Grid,
  HexVertex,
  TILE_SIZE,
  boardPixelSize,
  distance,
  fromPixel,
  gridOf,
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

// Not square, with odd and even rows and columns, so mixed-up axes and
// (on hexes) odd/even row mistakes show up
const SIZE = { width: 7, height: 6 };
const SQUARE: Grid = { type: 'square', ...SIZE };
const HEX: Grid = { type: 'hex', ...SIZE };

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
// Rules for any grid shape
// ============================================================================

describe.each([SQUARE, HEX])('any grid shape: $type', GRID => {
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
        expect(distance(p, n, GRID), `${positionKey(p)} to ${positionKey(n)}`).toBe(1);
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
        expect(distance(a, b, GRID), label).toBe(steps.get(positionKey(b)));
        expect(distance(b, a, GRID), label).toBe(distance(a, b, GRID));
      }
    }
  });

  it('finds exactly the on-board positions within range', () => {
    for (const center of ALL) {
      for (let range = 0; range <= 4; range++) {
        const expected = ALL.filter(p => distance(center, p, GRID) <= range);
        expect(keys(positionsInRange(center, range, GRID))).toEqual(keys(expected));
      }
    }
  });

  it('converts a tile to pixels and back', () => {
    for (const p of ALL) expect(fromPixel(toPixel(p, GRID), GRID)).toEqual(p);
  });

  it('keeps points near a tile centre in that tile', () => {
    const offset = TILE_SIZE * 0.3;
    for (const p of ALL) {
      const { x, y } = toPixel(p, GRID);
      for (const [dx, dy] of [[offset, 0], [-offset, 0], [0, offset], [0, -offset]]) {
        expect(fromPixel({ x: x + dx, y: y + dy }, GRID)).toEqual(p);
      }
    }
  });

  it('puts every tile centre inside the board', () => {
    const size = boardPixelSize(GRID);
    for (const p of ALL) {
      const { x, y } = toPixel(p, GRID);
      expect(x > 0 && x < size.width && y > 0 && y < size.height, positionKey(p)).toBe(true);
    }
  });

  it('outlines each tile around its centre, sharing corners with every neighbour', () => {
    const corner = (p: { x: number; y: number }) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
    const sides = GRID.type === 'hex' ? 6 : 4;
    for (const p of ALL) {
      const corners = tileCorners(p, GRID);
      expect(corners).toHaveLength(sides);
      const c = toPixel(p, GRID);
      const mean = corners.reduce((s, q) => ({ x: s.x + q.x / sides, y: s.y + q.y / sides }), { x: 0, y: 0 });
      expect(mean.x).toBeCloseTo(c.x);
      expect(mean.y).toBeCloseTo(c.y);
      const own = new Set(corners.map(corner));
      for (const n of neighbors(p, GRID)) {
        const shared = tileCorners(n, GRID).filter(q => own.has(corner(q)));
        expect(shared, `${positionKey(p)} and ${positionKey(n)}`).toHaveLength(2); // one whole edge
      }
    }
  });

  it('estimates zero cost at the destination, and otherwise at least the distance', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 5, y: 4 };
    expect(pathHeuristic(to, from, to, GRID)).toBe(0);
    for (const p of ALL) {
      const extra = pathHeuristic(p, from, to, GRID) - distance(p, to, GRID);
      expect(extra).toBeGreaterThanOrEqual(0);
      expect(extra).toBeLessThan(1); // only a tie-break: never worth a whole step
    }
  });
});

// ============================================================================
// Square grid only
// ============================================================================

describe('square grid', () => {
  const GRID = SQUARE;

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
    expect(distance({ x: 2, y: 2 }, { x: 3, y: 3 }, GRID)).toBe(2);
    expect(distance({ x: 1, y: 5 }, { x: 4, y: 3 }, GRID)).toBe(5);
  });

  it('covers a diamond of 2N² + 2N + 1 tiles', () => {
    const big: Grid = { type: 'square', width: 21, height: 21 };
    for (let n = 0; n <= 5; n++) {
      expect(positionsInRange({ x: 10, y: 10 }, n, big)).toHaveLength(2 * n * n + 2 * n + 1);
    }
  });

  it('prefers tiles on the straight line when the distance is equal', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 4, y: 4 };
    expect(pathHeuristic({ x: 2, y: 2 }, from, to, GRID)).toBeLessThan(pathHeuristic({ x: 4, y: 0 }, from, to, GRID));
  });

  it('places tiles and board edges in pixels', () => {
    expect(toPixel({ x: 0, y: 0 }, GRID)).toEqual({ x: TILE_SIZE / 2, y: TILE_SIZE / 2 });
    expect(toPixel({ x: 2, y: 1 }, GRID)).toEqual({ x: TILE_SIZE * 2.5, y: TILE_SIZE * 1.5 });
    expect(boardPixelSize(GRID)).toEqual({ width: 7 * TILE_SIZE, height: 6 * TILE_SIZE });
  });

  it('puts the pixel on a shared edge in the right-hand or lower tile', () => {
    expect(fromPixel({ x: TILE_SIZE - 1, y: 0 }, GRID)).toEqual({ x: 0, y: 0 });
    expect(fromPixel({ x: TILE_SIZE, y: TILE_SIZE }, GRID)).toEqual({ x: 1, y: 1 });
    expect(fromPixel({ x: -1, y: -1 }, GRID)).toEqual({ x: -1, y: -1 });
  });

  it('snaps to the nearest corner, named by the tile up and to the left', () => {
    for (const p of ALL) {
      const corner = { x: (p.x + 1) * TILE_SIZE, y: (p.y + 1) * TILE_SIZE };
      const near = TILE_SIZE * 0.4;
      for (const [dx, dy] of [[0, 0], [near, near], [-near, near], [near, -near], [-near, -near]]) {
        expect(nearestVertex({ x: corner.x + dx, y: corner.y + dy }, SQUARE)).toEqual(p);
      }
    }
  });
});

// ============================================================================
// Hex grid only: pointy-top, odd rows shifted half a tile right
// ============================================================================

describe('hex grid', () => {
  const big: Grid = { type: 'hex', width: 21, height: 21 };
  const rowHeight = toPixel({ x: 0, y: 1 }, HEX).y - toPixel({ x: 0, y: 0 }, HEX).y;

  it('has 6 neighbours, in columns that depend on whether the row is odd', () => {
    // Order matters: it decides between equally cheap paths, and repairs run it backwards
    expect(neighbors({ x: 3, y: 2 }, HEX)).toEqual([
      { x: 4, y: 2 }, { x: 2, y: 2 },
      { x: 3, y: 3 }, { x: 2, y: 3 },
      { x: 3, y: 1 }, { x: 2, y: 1 },
    ]);
    expect(neighbors({ x: 3, y: 3 }, HEX)).toEqual([
      { x: 4, y: 3 }, { x: 2, y: 3 },
      { x: 4, y: 4 }, { x: 3, y: 4 },
      { x: 4, y: 2 }, { x: 3, y: 2 },
    ]);
  });

  it('has fewer neighbours at the edges, depending on the row at the sides', () => {
    expect(keys(neighbors({ x: 0, y: 0 }, HEX))).toEqual(['0,1', '1,0']);
    expect(keys(neighbors({ x: 6, y: 0 }, HEX))).toEqual(['5,0', '5,1', '6,1']);
    expect(neighbors({ x: 3, y: 0 }, HEX)).toHaveLength(4);
    expect(neighbors({ x: 0, y: 2 }, HEX)).toHaveLength(3);
    expect(neighbors({ x: 0, y: 1 }, HEX)).toHaveLength(5);
  });

  it('counts two rows straight down as two steps, with half a column free per row', () => {
    expect(distance({ x: 2, y: 0 }, { x: 2, y: 2 }, HEX)).toBe(2);
    expect(distance({ x: 0, y: 0 }, { x: 2, y: 4 }, HEX)).toBe(4);
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 }, HEX)).toBe(5);
    expect(distance({ x: 0, y: 1 }, { x: 2, y: 4 }, HEX)).toBe(3);
    expect(distance({ x: 1, y: 1 }, { x: 5, y: 1 }, HEX)).toBe(4);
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
    const onLine = pathHeuristic({ x: 3, y: 2 }, from, to, HEX);
    expect(onLine).toBe(2);
    expect(onLine).toBeLessThan(pathHeuristic({ x: 2, y: 2 }, from, to, HEX));
    expect(pathHeuristic({ x: 2, y: 1 }, from, to, HEX)).toBe(pathHeuristic({ x: 3, y: 1 }, from, to, HEX));
  });

  it('puts every neighbour exactly one tile width away on screen', () => {
    for (const p of ALL) {
      const a = toPixel(p, HEX);
      for (const n of neighbors(p, HEX)) {
        const b = toPixel(n, HEX);
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(TILE_SIZE);
      }
    }
  });

  it('shifts odd rows right and sizes the board to fit them', () => {
    expect(toPixel({ x: 0, y: 0 }, HEX).x).toBe(TILE_SIZE / 2);
    expect(toPixel({ x: 0, y: 1 }, HEX).x).toBe(TILE_SIZE);
    expect(toPixel({ x: 0, y: 2 }, HEX).x).toBe(TILE_SIZE / 2);
    expect(toPixel({ x: 0, y: -1 }, HEX).x).toBe(TILE_SIZE); // also for rows above the board
    const size = boardPixelSize(HEX);
    const top = toPixel({ x: 0, y: 0 }, HEX);
    const last = toPixel({ x: 6, y: 5 }, HEX);
    expect(size.width).toBe(last.x + TILE_SIZE / 2);
    expect(size.height).toBeCloseTo(last.y + top.y); // the same margin above and below
    expect(boardPixelSize({ type: 'hex', width: 7, height: 1 }).width).toBe(7 * TILE_SIZE);
  });

  it('gives a pixel to the tile with the nearest centre, on and off the board', () => {
    const around: Position[] = [];
    for (let y = -3; y <= SIZE.height + 2; y++) {
      for (let x = -3; x <= SIZE.width + 2; x++) around.push({ x, y });
    }
    const size = boardPixelSize(HEX);
    for (let y = -rowHeight; y < size.height + rowHeight; y += 4.7) {
      for (let x = -TILE_SIZE; x < size.width + TILE_SIZE; x += 5.3) {
        const gap = (p: Position) => Math.hypot(toPixel(p, HEX).x - x, toPixel(p, HEX).y - y);
        const nearest = Math.min(...around.map(gap));
        expect(gap(fromPixel({ x, y }, HEX)), `${x},${y}`).toBeCloseTo(nearest);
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
          const at = corner(toPixel(v, HEX));
          expect(names.get(at), positionKey(v)).toBeUndefined();
          names.set(at, positionKey(v));
        }
      }
    }
    // Every corner of an on-board hex has a name
    for (const p of ALL) {
      for (const q of tileCorners(p, HEX)) expect(names.has(corner(q)), positionKey(p)).toBe(true);
    }
  });

  it('lists the three hexes that meet at a vertex, each with that vertex as a corner', () => {
    for (const p of ALL) {
      for (const c of ['top', 'bottom'] as const) {
        const v: HexVertex = { ...p, corner: c };
        const tiles = hexVertexTiles(v);
        expect(tiles[0]).toEqual(p);
        expect(new Set(tiles.map(positionKey)).size).toBe(3);
        const at = corner(toPixel(v, HEX));
        for (const t of tiles) {
          expect(tileCorners(t, HEX).map(corner), `${positionKey(v)} in ${positionKey(t)}`).toContain(at);
        }
        // The three are all neighbours of each other
        expect(distance(tiles[1], tiles[2], HEX)).toBe(1);
        expect(distance(tiles[0], tiles[1], HEX)).toBe(1);
        expect(distance(tiles[0], tiles[2], HEX)).toBe(1);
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
    const size = boardPixelSize(HEX);
    for (let y = -TILE_SIZE / 2; y < size.height + TILE_SIZE / 2; y += 4.7) {
      for (let x = -TILE_SIZE / 2; x < size.width + TILE_SIZE / 2; x += 5.3) {
        const gap = (v: Position) => Math.hypot(toPixel(v, HEX).x - x, toPixel(v, HEX).y - y);
        const nearest = Math.min(...all.map(gap));
        expect(gap(nearestVertex({ x, y }, HEX)), `${x},${y}`).toBeCloseTo(nearest);
      }
    }
  });

  it('snaps each vertex pixel to itself', () => {
    for (const p of ALL) {
      for (const c of ['top', 'bottom'] as const) {
        const v: HexVertex = { ...p, corner: c };
        expect(nearestVertex(toPixel(v, HEX), HEX)).toEqual(v);
      }
    }
  });

  it('steps along the three edges, swapping one hex and flipping the triangle', () => {
    for (const p of ALL) {
      for (const c of ['top', 'bottom'] as const) {
        const v: HexVertex = { ...p, corner: c };
        const tiles = hexVertexTiles(v);
        if (!tiles.every(t => inBounds(t, HEX))) continue;
        const next = neighbors(v, HEX);
        const here = toPixel(v, HEX);
        for (const n of next) {
          expect(n.corner).not.toBe(c);
          const there = toPixel(n, HEX);
          expect(Math.hypot(there.x - here.x, there.y - here.y)).toBeCloseTo(TILE_SIZE / Math.sqrt(3));
          const kept = hexVertexTiles(n as HexVertex).filter(t => tiles.some(u => samePosition(t, u)));
          expect(kept).toHaveLength(2);
          expect(neighbors(n, HEX)).toContainEqual(v); // and back again
        }
        // All three, except where the triangle would hang off the board
        const inside = p.x > 0 && p.y > 1 && p.x < SIZE.width - 1 && p.y < SIZE.height - 2;
        if (inside) expect(next).toHaveLength(3);
      }
    }
  });

  it('outlines a group of tiles without the sides they share', () => {
    const v: HexVertex = { x: 3, y: 3, corner: 'top' };
    const outline = tilesOutline(hexVertexTiles(v), HEX);
    expect(outline).toHaveLength(12); // 3 x 6 corners, less the 3 shared sides
    expect(outline.map(corner)).not.toContain(corner(toPixel(v, HEX)));
    expect(new Set(outline.map(corner)).size).toBe(12);
    expect(tilesOutline([{ x: 2, y: 1 }], HEX).map(corner)).toEqual(tileCorners({ x: 2, y: 1 }, HEX).map(corner));
    expect(tilesOutline([{ x: 0, y: 0 }, { x: 1, y: 0 }], SQUARE)).toHaveLength(6);
  });
});

describe('gridOf', () => {
  it('takes the shape and size from the map, and defaults to squares', () => {
    const size = { width: 3, height: 2 };
    expect(gridOf(size)).toEqual({ type: 'square', ...size });
    for (const gridType of ['square', 'hex'] satisfies GridType[]) {
      expect(gridOf({ ...size, gridType })).toEqual({ type: gridType, ...size });
    }
  });
});
