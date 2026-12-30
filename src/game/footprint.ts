// ============================================================================
// FOOTPRINTS - units that cover more than one tile
// ============================================================================
// A footprint is a list of tile offsets from the unit's position (its anchor).
// A footprint-2 (titanic) unit covers a 2x2 block with the anchor at its
// top-left. Its "centre vertex" is the corner shared by those four tiles.

import { GameState, Position, Unit, Building } from './types';
import { unitRegistry } from './registry';
import { PixelPoint, distance, gridSizeOf, inBounds, toPixel } from './grid';

/** Footprint size of a unit (1 for normal units, 2 for titanic) */
export function getUnitSize(unit: Unit): number {
  return unitRegistry.get(unit.definitionId)?.footprint ?? 1;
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
  return footprintOffsets(size).map(o => ({ x: pos.x + o.x, y: pos.y + o.y }));
}

export function getUnitTiles(unit: Unit): Position[] {
  return getFootprintTiles(unit.position, getUnitSize(unit));
}

export function unitCovers(unit: Unit, x: number, y: number): boolean {
  return getUnitTiles(unit).some(t => t.x === x && t.y === y);
}

/** Centre of a footprint in pixels (the centre vertex for a 2x2 unit) */
export function footprintCenter(pos: Position, size: number): PixelPoint {
  const centers = getFootprintTiles(pos, size).map(toPixel);
  return {
    x: centers.reduce((sum, c) => sum + c.x, 0) / centers.length,
    y: centers.reduce((sum, c) => sum + c.y, 0) / centers.length,
  };
}

/**
 * Grid distance between two footprints: the distance between their nearest
 * tiles (0 if they overlap).
 */
export function footprintDistance(aPos: Position, aSize: number, bPos: Position, bSize: number): number {
  const bTiles = getFootprintTiles(bPos, bSize);
  let nearest = Infinity;
  for (const a of getFootprintTiles(aPos, aSize)) {
    for (const b of bTiles) nearest = Math.min(nearest, distance(a, b));
  }
  return nearest;
}

/** Distance between two units, optionally with the first unit at another position */
export function unitDistance(a: Unit, b: Unit, aPos: Position = a.position): number {
  return footprintDistance(aPos, getUnitSize(a), b.position, getUnitSize(b));
}

/** True if a unit is next to a (1-tile) building */
export function isUnitAdjacentToBuilding(unit: Unit, building: Building): boolean {
  return footprintDistance(unit.position, getUnitSize(unit), building.position, 1) === 1;
}

/** Whether a footprint at pos fits inside the map */
export function footprintInBounds(pos: Position, size: number, state: GameState): boolean {
  const grid = gridSizeOf(state.map);
  return getFootprintTiles(pos, size).every(t => inBounds(t, grid));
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
  return unit && getUnitSize(unit) > 1 ? unit : null;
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
