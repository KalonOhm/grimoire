// ============================================================================
// FOOTPRINTS - units that cover more than one tile
// ============================================================================
// A footprint is a list of tile offsets from the unit's position (its anchor).
// A trihex unit's position is a hex vertex, and it covers the three hexes there.
// On square maps it covers a 2x2 block (size 2) instead, with the anchor at its
// top-left. Its "centre vertex" is the corner shared by those four tiles.
// A flower unit's position is a hex, and it covers that and the 6 around it.
// This file is only about shape: rules for big units hang off their keywords.

import { Footprint, GameState, Position, Unit, Building } from './types';
import { unitHasKeyword, unitRegistry } from './registry';
import { Grid, PixelPoint, distance, fromPixel, hexVertexTiles, hexesAround, inBounds, isHexVertex, nearestVertex, positionKey, toPixel } from './grid';

/** The size of a flower footprint (7 hexes) */
export const FLOWER_SIZE = 3;

const FOOTPRINT_SIZES: Record<Footprint, number> = { single: 1, trihex: 2, flower: FLOWER_SIZE };

/** A footprint's size: how many tiles it is across at its widest */
export function footprintSize(footprint: Footprint = 'single'): number {
  return FOOTPRINT_SIZES[footprint];
}

/** Footprint size of a unit: 1 for single-tile units, 2 for 3 hexes (or 2x2), 3 for a flower */
export function getUnitSize(unit: Unit): number {
  return footprintSize(unitRegistry.get(unit.definitionId)?.footprint);
}

/** Tile offsets from the anchor for a footprint: a size x size block */
function footprintOffsets(size: number): Position[] {
  const offsets: Position[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) offsets.push({ x, y });
  }
  return offsets;
}

/** Every tile covered by a footprint anchored at pos */
export function getFootprintTiles(pos: Position, size: number): Position[] {
  if (isHexVertex(pos)) return hexVertexTiles(pos);
  if (size === FLOWER_SIZE) return [{ x: pos.x, y: pos.y }, ...hexesAround(pos)];
  return footprintOffsets(size).map(o => ({ x: pos.x + o.x, y: pos.y + o.y }));
}

export function getUnitTiles(unit: Unit): Position[] {
  return getFootprintTiles(unit.position, getUnitSize(unit));
}

export function unitCovers(unit: Unit, x: number, y: number): boolean {
  return getUnitTiles(unit).some(t => t.x === x && t.y === y);
}

/** Where a unit of this size would stand if centred as near as possible to a pixel (may be off the board) */
export function nearestStand(point: PixelPoint, size: number, grid: Grid): Position {
  // Only 3 hexes and 2x2 blocks have a corner at their centre
  return size === 2 ? nearestVertex(point, grid) : fromPixel(point, grid);
}

/** The tiles a footprint newly covers when it moves one step */
export function getEnteredTiles(from: Position, to: Position, size: number): Position[] {
  const before = new Set(getFootprintTiles(from, size).map(positionKey));
  return getFootprintTiles(to, size).filter(t => !before.has(positionKey(t)));
}

/** Centre of a footprint in pixels (the centre vertex for bigger units) */
export function footprintCenter(pos: Position, size: number, grid: Grid): PixelPoint {
  const centers = getFootprintTiles(pos, size).map(t => toPixel(t, grid));
  return {
    x: centers.reduce((sum, c) => sum + c.x, 0) / centers.length,
    y: centers.reduce((sum, c) => sum + c.y, 0) / centers.length,
  };
}

/**
 * Grid distance between two footprints: the distance between their nearest
 * tiles (0 if they overlap).
 */
export function footprintDistance(aPos: Position, aSize: number, bPos: Position, bSize: number, grid: Grid): number {
  const bTiles = getFootprintTiles(bPos, bSize);
  let nearest = Infinity;
  for (const a of getFootprintTiles(aPos, aSize)) {
    for (const b of bTiles) nearest = Math.min(nearest, distance(a, b, grid));
  }
  return nearest;
}

/** Distance between two units */
export function unitDistance(a: Unit, b: Unit, grid: Grid): number {
  return footprintDistance(a.position, getUnitSize(a), b.position, getUnitSize(b), grid);
}

/** True if a unit is next to a (1-tile) building */
export function isUnitAdjacentToBuilding(unit: Unit, building: Building, grid: Grid): boolean {
  return footprintDistance(unit.position, getUnitSize(unit), building.position, 1, grid) === 1;
}

/** Whether a footprint at pos fits inside the map */
export function footprintInBounds(pos: Position, size: number, state: GameState): boolean {
  return getFootprintTiles(pos, size).every(t => inBounds(t, state.grid));
}

/** Mark every tile the unit covers as holding it */
export function placeUnitOnMap(state: GameState, unit: Unit): void {
  for (const t of getUnitTiles(unit)) {
    const tile = state.map[t.y]?.[t.x];
    if (tile) tile.content = { type: 'unit', unitId: unit.instanceId };
  }
}

/** The building at a tile, if any (titanic units can stand on buildings) */
export function buildingAtTile(state: GameState, x: number, y: number): Building | null {
  for (const building of state.buildings.values()) {
    if (building.position.x === x && building.position.y === y) return building;
  }
  return null;
}

/** The titanic unit standing on a building, if any */
export function titanOnBuilding(state: GameState, building: Building): Unit | null {
  const content = state.map[building.position.y]?.[building.position.x]?.content;
  if (content?.type !== 'unit') return null;
  const unit = state.units.get(content.unitId);
  return unit && unitHasKeyword(unit, 'titanic') ? unit : null;
}

/**
 * Clear every tile the unit covers (only where it is the occupant).
 * A tile with a building under the unit goes back to showing the building.
 */
export function clearUnitFromMap(state: GameState, unit: Unit): void {
  for (const t of getUnitTiles(unit)) {
    const tile = state.map[t.y]?.[t.x];
    if (tile && tile.content.type === 'unit' && tile.content.unitId === unit.instanceId) {
      const building = buildingAtTile(state, t.x, t.y);
      tile.content = building ? { type: 'building', buildingId: building.id } : { type: 'empty' };
    }
  }
}
