// ============================================================================
// FOOTPRINTS - units that cover more than one tile
// ============================================================================
// A unit's position is its top-left tile. A footprint-2 (titanic) unit covers
// position, +1 right, +1 down and the diagonal. Its "centre vertex" is the
// corner shared by those four tiles: (x + 1, y + 1) in tile-corner coordinates.

import { GameState, Position, Unit, Building } from './types';
import { unitRegistry } from './registry';

/** Footprint size of a unit (1 for normal units, 2 for titanic) */
export function getUnitSize(unit: Unit): number {
  return unitRegistry.get(unit.definitionId)?.footprint ?? 1;
}

/** Every tile covered by a footprint with its top-left tile at pos */
export function getFootprintTiles(pos: Position, size: number): Position[] {
  const tiles: Position[] = [];
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      tiles.push({ x: pos.x + dx, y: pos.y + dy });
    }
  }
  return tiles;
}

export function getUnitTiles(unit: Unit): Position[] {
  return getFootprintTiles(unit.position, getUnitSize(unit));
}

export function footprintContains(pos: Position, size: number, x: number, y: number): boolean {
  return x >= pos.x && x < pos.x + size && y >= pos.y && y < pos.y + size;
}

export function unitCovers(unit: Unit, x: number, y: number): boolean {
  return footprintContains(unit.position, getUnitSize(unit), x, y);
}

/**
 * Grid distance between two footprints: Manhattan distance between their
 * nearest tiles (0 if they overlap). For two 1-tile units this is plain
 * Manhattan distance, so range rules are unchanged for normal units.
 */
export function footprintDistance(aPos: Position, aSize: number, bPos: Position, bSize: number): number {
  const gapX = Math.max(0, bPos.x - (aPos.x + aSize - 1), aPos.x - (bPos.x + bSize - 1));
  const gapY = Math.max(0, bPos.y - (aPos.y + aSize - 1), aPos.y - (bPos.y + bSize - 1));
  return gapX + gapY;
}

/** Distance between two units, optionally with the first unit at another position */
export function unitDistance(a: Unit, b: Unit, aPos: Position = a.position): number {
  return footprintDistance(aPos, getUnitSize(a), b.position, getUnitSize(b));
}

/** True if a unit is orthogonally next to a (1-tile) building */
export function isUnitAdjacentToBuilding(unit: Unit, building: Building): boolean {
  return footprintDistance(unit.position, getUnitSize(unit), building.position, 1) === 1;
}

/** Whether a footprint at pos fits inside the map */
export function footprintInBounds(pos: Position, size: number, state: GameState): boolean {
  const height = state.map.length;
  const width = state.map[0]?.length || 0;
  return pos.x >= 0 && pos.y >= 0 && pos.x + size <= width && pos.y + size <= height;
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
