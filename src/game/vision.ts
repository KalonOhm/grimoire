import { GameState, Unit } from './types';
import { unitHasKeyword, unitRegistry } from './registry';
import { getUnitTiles, unitDistance } from './footprint';
import { positionKey, positionsInRange } from './grid';

export function updateVision(state: GameState): void {
  if (!state.fogOfWar) {
    return;
  }

  state.visibleTiles.clear();
  const activePlayer = state.activePlayer;
  const { grid } = state;

  // Add vision from buildings
  for (const building of state.buildings.values()) {
    if (building.owner === activePlayer) {
      const radius = 2;
      for (const pos of positionsInRange(building.position, radius, grid)) {
        state.visibleTiles.add(positionKey(pos));
      }
    }
  }

  // Add vision from units
  for (const unit of state.units.values()) {
    if (unit.owner === activePlayer) {
      const def = unitRegistry.get(unit.definitionId);
      if (!def) continue;

      let vision = def.vision;
      
      // Bonus vision on mountains for foot and mech units
      if (def.movement.type === 'foot' || def.movement.type === 'mech') {
        const currentTile = state.map[unit.position.y]?.[unit.position.x];
        if (currentTile && currentTile.terrainId === 'mountain') {
          vision += 3;
        }
      }

      // Units see from every tile they cover
      for (const origin of getUnitTiles(unit)) {
        for (const pos of positionsInRange(origin, vision, grid)) {
          state.visibleTiles.add(positionKey(pos));
        }
      }
    }
  }

  // A titanic enemy can't be half-seen: if any of its tiles is in view,
  // reveal the whole footprint
  for (const unit of state.units.values()) {
    if (unit.owner === activePlayer || !unitHasKeyword(unit, 'titanic')) continue;
    const tiles = getUnitTiles(unit);
    if (tiles.some(t => state.visibleTiles.has(positionKey(t)))) {
      for (const t of tiles) state.visibleTiles.add(positionKey(t));
    }
  }
}

export function isUnitVisible(unit: Unit, state: GameState): boolean {
  if (!state.fogOfWar) return true;
  if (unit.owner === state.activePlayer) return true;

  // Titanic units: visible if any covered tile is visible, and too big to hide in cover
  if (unitHasKeyword(unit, 'titanic')) {
    return getUnitTiles(unit).some(t => state.visibleTiles.has(positionKey(t)));
  }

  const key = positionKey(unit.position);
  if (!state.visibleTiles.has(key)) return false;

  const currentTile = state.map[unit.position.y]?.[unit.position.x];
  if (currentTile) {
    if (currentTile.terrainId === 'forest' || currentTile.terrainId === 'ruins' || currentTile.terrainId === 'stronghold') {
      // Must be adjacent (distance 1) or on the same tile (distance 0) to be seen
      for (const friendlyUnit of state.units.values()) {
        if (friendlyUnit.owner === state.activePlayer) {
          if (unitDistance(friendlyUnit, unit, state.grid) <= 1) {
            return true;
          }
        }
      }
      return false; // Hidden in terrain, and no friendly unit is adjacent
    }
  }

  return true;
}
