// ============================================================================
// GRID - everything that depends on the shape of the board
// ============================================================================
// Nothing outside this file should hard-code x ± 1 steps, Manhattan distance or
// tile-to-pixel math, so the board can switch from squares to hexes here
// (see DESIGN.md → "Planned Direction").

import { Position } from './types';

/** Width and height of a tile on screen, in pixels */
export const TILE_SIZE = 64;

/** Board dimensions in tiles */
export interface GridSize {
  width: number;
  height: number;
}

/** A point on the board in pixels, measured from the board's top-left corner */
export interface PixelPoint {
  x: number;
  y: number;
}

/** Dimensions of a map stored as rows of tiles (map[y][x]) */
export function gridSizeOf(map: readonly (readonly unknown[])[]): GridSize {
  return { width: map[0]?.length ?? 0, height: map.length };
}

/** Key for storing positions in Sets and Maps ("x,y") */
export function positionKey(pos: Position): string {
  return `${pos.x},${pos.y}`;
}

export function inBounds(pos: Position, grid: GridSize): boolean {
  return pos.x >= 0 && pos.y >= 0 && pos.x < grid.width && pos.y < grid.height;
}

/**
 * The positions one step away that are on the board.
 * The order decides which of several equally cheap paths is picked.
 */
export function neighbors(pos: Position, grid: GridSize): Position[] {
  return [
    { x: pos.x + 1, y: pos.y },
    { x: pos.x - 1, y: pos.y },
    { x: pos.x, y: pos.y + 1 },
    { x: pos.x, y: pos.y - 1 },
  ].filter(p => inBounds(p, grid));
}

/** Number of steps between two positions, ignoring terrain */
export function distance(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Every position on the board within `range` steps of `center`, including it */
export function positionsInRange(center: Position, range: number, grid: GridSize): Position[] {
  const positions: Position[] = [];
  for (let y = center.y - range; y <= center.y + range; y++) {
    for (let x = center.x - range; x <= center.x + range; x++) {
      const pos = { x, y };
      if (inBounds(pos, grid) && distance(center, pos) <= range) positions.push(pos);
    }
  }
  return positions;
}

/**
 * A* estimate of the cost from `pos` to `to`. The small extra term prefers
 * tiles near the straight line from `from`, so equally cheap paths look direct.
 */
export function pathHeuristic(pos: Position, from: Position, to: Position): number {
  const crossProduct = Math.abs(
    (pos.x - to.x) * (from.y - to.y) - (from.x - to.x) * (pos.y - to.y)
  );
  return distance(pos, to) + crossProduct * 0.001;
}

// ----------------------------------------------------------------------------
// Pixels
// ----------------------------------------------------------------------------

/** Size of the whole board in pixels */
export function boardPixelSize(grid: GridSize): GridSize {
  return { width: grid.width * TILE_SIZE, height: grid.height * TILE_SIZE };
}

/** Centre of a tile in pixels */
export function toPixel(pos: Position): PixelPoint {
  return { x: (pos.x + 0.5) * TILE_SIZE, y: (pos.y + 0.5) * TILE_SIZE };
}

/** The tile containing a pixel (may be off the board) */
export function fromPixel(point: PixelPoint): Position {
  return { x: Math.floor(point.x / TILE_SIZE), y: Math.floor(point.y / TILE_SIZE) };
}

/**
 * The tile corner (vertex) nearest to a pixel, named by the tile up and to the
 * left of it. That tile is also the anchor of the 2x2 footprint centred on the
 * vertex. May be off the board.
 */
export function nearestVertex(point: PixelPoint): Position {
  return {
    x: Math.round(point.x / TILE_SIZE) - 1,
    y: Math.round(point.y / TILE_SIZE) - 1,
  };
}
