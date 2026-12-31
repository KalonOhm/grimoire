// ============================================================================
// GRID - everything that depends on the shape of the board
// ============================================================================
// Nothing outside this file should hard-code x ± 1 steps, Manhattan distance or
// tile-to-pixel math. Every function that depends on the shape takes the Grid
// it works on, which is either:
// - square: 4 neighbours, Manhattan distance
// - hex:    pointy-top hexes, 6 neighbours, odd rows shifted half a tile right
//
// Positions are (column, row) on both, so map[y][x] and the map files work the
// same way. Hex math that needs other coordinates converts inside this file.

import { GridType, HexCorner, MapData, Position } from './types';

/** Width of a tile on screen in pixels (also the height of a square tile) */
export const TILE_SIZE = 64;

/** Height of a pointy-top hex whose width is TILE_SIZE */
const HEX_HEIGHT = (TILE_SIZE * 2) / Math.sqrt(3);

/** Length of a hex's sides: how far apart neighbouring vertices are */
const HEX_SIDE = HEX_HEIGHT / 2;

/** Vertical distance between hex rows, which overlap by a quarter of a hex */
const HEX_ROW_HEIGHT = HEX_HEIGHT * 0.75;

/** Board dimensions in tiles */
export interface GridSize {
  width: number;
  height: number;
}

/** The board's shape and dimensions */
export interface Grid extends GridSize {
  type: GridType;
}

/** A point on the board in pixels, measured from the board's top-left corner */
export interface PixelPoint {
  x: number;
  y: number;
}

/** The grid a map is played on: squares unless the map says otherwise */
export function gridOf(mapData: Pick<MapData, 'gridType' | 'width' | 'height'>): Grid {
  return { type: mapData.gridType ?? 'square', width: mapData.width, height: mapData.height };
}

/** Key for storing positions in Sets and Maps ("x,y", or "x,y,top" for a hex vertex) */
export function positionKey(pos: Position): string {
  return pos.corner ? `${pos.x},${pos.y},${pos.corner}` : `${pos.x},${pos.y}`;
}

export function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && a.corner === b.corner;
}

export function inBounds(pos: Position, grid: GridSize): boolean {
  return pos.x >= 0 && pos.y >= 0 && pos.x < grid.width && pos.y < grid.height;
}

/** 1 for odd rows, which hex grids shift half a tile right; 0 for even ones */
function rowParity(y: number): number {
  return y & 1; // unlike y % 2, also right for negative rows
}

/**
 * The positions one step away that are on the board, as: right, left, below, above.
 * The order decides which of several equally cheap paths is picked.
 * From a hex vertex: the vertices at the other end of its three edges.
 */
export function neighbors(pos: Position, grid: Grid): Position[] {
  if (isHexVertex(pos)) return hexVertexNeighbors(pos, grid);
  const { x, y } = pos;
  const around = grid.type === 'hex'
    ? hexesAround(pos)
    : [{ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }];
  return around.filter(p => inBounds(p, grid));
}

/** The six hexes touching a hex (may be off the board), in the order of `neighbors` */
export function hexesAround({ x, y }: Position): Position[] {
  // Columns of the two hexes touching this one in the rows above and below
  const right = x + rowParity(y);
  const left = right - 1;
  return [
    { x: x + 1, y }, { x: x - 1, y },
    { x: right, y: y + 1 }, { x: left, y: y + 1 }, { x: right, y: y - 1 }, { x: left, y: y - 1 },
  ];
}

/** Number of steps between two tiles, ignoring terrain */
export function distance(a: Position, b: Position, grid: Grid): number {
  const rows = Math.abs(a.y - b.y);
  if (grid.type === 'hex') {
    // Axial coordinates: rows stay, columns run along the slanted axis
    const q = (p: Position) => p.x - (p.y - rowParity(p.y)) / 2;
    const dq = q(a) - q(b);
    return (Math.abs(dq) + rows + Math.abs(dq + a.y - b.y)) / 2;
  }
  return Math.abs(a.x - b.x) + rows;
}

/** Every tile on the board within `range` steps of the tile `center`, including it */
export function positionsInRange(center: Position, range: number, grid: Grid): Position[] {
  const positions: Position[] = [];
  // A step changes the row and the column by at most 1 on either shape
  for (let y = center.y - range; y <= center.y + range; y++) {
    for (let x = center.x - range; x <= center.x + range; x++) {
      const pos = { x, y };
      if (inBounds(pos, grid) && distance(center, pos, grid) <= range) positions.push(pos);
    }
  }
  return positions;
}

/**
 * Estimate of the cost from `pos` to `to`. The small extra term prefers
 * tiles near the straight line from `from`, so equally cheap paths look direct.
 */
export function pathHeuristic(pos: Position, from: Position, to: Position, grid: Grid): number {
  if (isHexVertex(pos)) {
    // Vertex steps zigzag, so go by how far it is on screen, in steps
    const [p, a, b] = [pos, from, to].map(v => toPixel(v, grid));
    const offLine = Math.abs((p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y));
    return (Math.hypot(p.x - b.x, p.y - b.y) + offLine * 0.001) / HEX_SIDE;
  }
  // Where a position sits across the board, in tiles
  const across = (p: Position) => (grid.type === 'hex' ? p.x + rowParity(p.y) / 2 : p.x);
  const crossProduct = Math.abs(
    (across(pos) - across(to)) * (from.y - to.y) - (across(from) - across(to)) * (pos.y - to.y)
  );
  return distance(pos, to, grid) + crossProduct * 0.001;
}

// ----------------------------------------------------------------------------
// Pixels
// ----------------------------------------------------------------------------

/** Size of the whole board in pixels */
export function boardPixelSize(grid: Grid): GridSize {
  if (grid.type === 'hex') {
    return {
      width: (grid.width + (grid.height > 1 ? 0.5 : 0)) * TILE_SIZE,
      height: (grid.height - 1) * HEX_ROW_HEIGHT + HEX_HEIGHT,
    };
  }
  return { width: grid.width * TILE_SIZE, height: grid.height * TILE_SIZE };
}

/** Where a position is in pixels: the centre of a tile, or the hex vertex itself */
export function toPixel(pos: Position, grid: Grid): PixelPoint {
  if (grid.type === 'hex') {
    // A vertex is straight above or below the centre of the hex that names it
    const dy = pos.corner === 'top' ? -HEX_SIDE : pos.corner === 'bottom' ? HEX_SIDE : 0;
    return {
      x: (pos.x + 0.5 + rowParity(pos.y) / 2) * TILE_SIZE,
      y: pos.y * HEX_ROW_HEIGHT + HEX_HEIGHT / 2 + dy,
    };
  }
  return { x: (pos.x + 0.5) * TILE_SIZE, y: (pos.y + 0.5) * TILE_SIZE };
}

/** The tile containing a pixel (may be off the board) */
export function fromPixel(point: PixelPoint, grid: Grid): Position {
  if (grid.type === 'hex') {
    // Fractional cube coordinates (q + r + s = 0), rounded to the nearest hex:
    // round all three, then recompute the one that moved most from the others
    const r = (point.y - HEX_HEIGHT / 2) / HEX_ROW_HEIGHT;
    const q = point.x / TILE_SIZE - 0.5 - r / 2;
    const s = -q - r;
    let col = Math.round(q);
    let row = Math.round(r);
    const dq = Math.abs(col - q);
    const dr = Math.abs(row - r);
    const ds = Math.abs(Math.round(s) - s);
    if (dq > dr && dq > ds) col = -row - Math.round(s);
    else if (dr > ds) row = -col - Math.round(s);
    return { x: col + (row - rowParity(row)) / 2 + 0, y: row + 0 }; // + 0 turns -0 into 0
  }
  return { x: Math.floor(point.x / TILE_SIZE), y: Math.floor(point.y / TILE_SIZE) };
}

/**
 * The corners of a tile's outline in pixels, clockwise from the top
 * (top-left for squares). Neighbouring tiles share corners exactly.
 */
export function tileCorners(pos: Position, grid: Grid): PixelPoint[] {
  const c = toPixel(pos, grid);
  if (grid.type === 'hex') {
    const halfWidth = TILE_SIZE / 2;
    const half = HEX_HEIGHT / 2;
    const quarter = HEX_HEIGHT / 4;
    return [
      { x: c.x, y: c.y - half },
      { x: c.x + halfWidth, y: c.y - quarter },
      { x: c.x + halfWidth, y: c.y + quarter },
      { x: c.x, y: c.y + half },
      { x: c.x - halfWidth, y: c.y + quarter },
      { x: c.x - halfWidth, y: c.y - quarter },
    ];
  }
  const half = TILE_SIZE / 2;
  return [
    { x: c.x - half, y: c.y - half },
    { x: c.x + half, y: c.y - half },
    { x: c.x + half, y: c.y + half },
    { x: c.x - half, y: c.y + half },
  ];
}

// ----------------------------------------------------------------------------
// Hex vertices (where three hexes meet)
// ----------------------------------------------------------------------------
// Every hex vertex is the top corner of exactly one hex (the one below it, with
// two hexes above) or the bottom corner of exactly one hex (the one above it,
// with two hexes below). So a tile plus 'top' or 'bottom' names each vertex once.
//
// Three-hex units stand on vertices. On a 'top' vertex the unit's hexes form a
// triangle pointing down (two above, one below); on a 'bottom' vertex, up.

export type HexVertex = Position & { corner: HexCorner };

export function isHexVertex(pos: Position): pos is HexVertex {
  return pos.corner !== undefined;
}

/** The three hexes that meet at a vertex (may be off the board): the naming tile first */
export function hexVertexTiles({ x, y, corner }: HexVertex): Position[] {
  const dy = corner === 'top' ? -1 : 1;
  // Columns of the two hexes touching this one in the row above or below
  const right = x + rowParity(y);
  return [{ x, y }, { x: right - 1, y: y + dy }, { x: right, y: y + dy }];
}

/**
 * The vertices one edge away whose three hexes are all on the board. Each shares
 * two hexes with this one, so a step flips the triangle: one hex out, one in.
 */
function hexVertexNeighbors(vertex: HexVertex, grid: Grid): HexVertex[] {
  const [tile, left, right] = hexVertexTiles(vertex);
  const corner: HexCorner = vertex.corner === 'top' ? 'bottom' : 'top';
  // The third edge runs away from the naming tile, to the hex beyond the other two
  const beyond = { x: tile.x, y: tile.y + 2 * (left.y - tile.y) };
  return [right, left, beyond]
    .map(t => ({ ...t, corner }))
    .filter(v => hexVertexTiles(v).every(t => inBounds(t, grid)));
}

/** The hex vertex nearest to a pixel (may be off the board) */
function nearestHexVertex(point: PixelPoint, grid: Grid): HexVertex {
  // The nearest vertex is a corner of the hex under the point, and each of its
  // corners is named by that hex or one next to it
  const under = fromPixel(point, grid);
  let best: HexVertex = { ...under, corner: 'top' };
  let bestGap = Infinity;
  for (let y = under.y - 1; y <= under.y + 1; y++) {
    for (let x = under.x - 1; x <= under.x + 1; x++) {
      for (const corner of ['top', 'bottom'] as const) {
        const vertex: HexVertex = { x, y, corner };
        const p = toPixel(vertex, grid);
        const gap = Math.hypot(p.x - point.x, p.y - point.y);
        if (gap < bestGap) {
          best = vertex;
          bestGap = gap;
        }
      }
    }
  }
  return best;
}

/**
 * The tile corner (vertex) nearest to a pixel, as the position of a trihex unit
 * centred on it. On squares that is the tile up and to the left of the corner,
 * the anchor of the unit's 2x2 block. May be off the board.
 */
export function nearestVertex(point: PixelPoint, grid: Grid): Position {
  if (grid.type === 'hex') return nearestHexVertex(point, grid);
  return {
    x: Math.round(point.x / TILE_SIZE) - 1,
    y: Math.round(point.y / TILE_SIZE) - 1,
  };
}

/** The outline around a group of touching tiles in pixels, clockwise, without the sides they share */
export function tilesOutline(tiles: Position[], grid: Grid): PixelPoint[] {
  const key = (p: PixelPoint) => `${Math.round(p.x)},${Math.round(p.y)}`;
  // Every side as start -> end. Neighbours run along a shared side in opposite directions
  const sides = new Map<string, { from: PixelPoint; to: PixelPoint }>();
  for (const tile of tiles) {
    const corners = tileCorners(tile, grid);
    corners.forEach((from, i) => {
      const to = corners[(i + 1) % corners.length];
      if (!sides.delete(`${key(to)} ${key(from)}`)) sides.set(`${key(from)} ${key(to)}`, { from, to });
    });
  }
  const next = new Map([...sides.values()].map(side => [key(side.from), side]));
  const outline: PixelPoint[] = [];
  let side = [...sides.values()][0];
  while (side && outline.length < sides.size) {
    outline.push(side.from);
    side = next.get(key(side.to))!;
  }
  return outline;
}
