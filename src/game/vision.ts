import { GameState, Position, Unit } from './types';
import { unitRegistry } from './registry';
import { getUnitSize, getUnitTiles, unitDistance } from './footprint';

function positionKey(x: number, y: number): string {
  return `${x},${y}`;
}

function manhattanDistance(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function updateVision(state: GameState): void {
  if (!state.fogOfWar) {
    return;
  }

  state.visibleTiles.clear();
  const activePlayer = state.activePlayer;
  const mapHeight = state.map.length;
  const mapWidth = state.map[0]?.length || 0;

  // Add vision from buildings
  for (const building of state.buildings.values()) {
    if (building.owner === activePlayer) {
      const radius = 2;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const checkPos = { x: building.position.x + dx, y: building.position.y + dy };
          if (
            checkPos.x >= 0 && checkPos.x < mapWidth &&
            checkPos.y >= 0 && checkPos.y < mapHeight &&
            manhattanDistance(building.position, checkPos) <= radius
          ) {
            state.visibleTiles.add(positionKey(checkPos.x, checkPos.y));
          }
        }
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

      // Titanic units see from every tile they cover
      for (const origin of getUnitTiles(unit)) {
        for (let dy = -vision; dy <= vision; dy++) {
          for (let dx = -vision; dx <= vision; dx++) {
            const checkPos = { x: origin.x + dx, y: origin.y + dy };
            if (
              checkPos.x >= 0 && checkPos.x < mapWidth &&
              checkPos.y >= 0 && checkPos.y < mapHeight &&
              manhattanDistance(origin, checkPos) <= vision
            ) {
              state.visibleTiles.add(positionKey(checkPos.x, checkPos.y));
            }
          }
        }
      }
    }
  }

  // A titanic enemy can't be half-seen: if any of its tiles is in view,
  // reveal the whole footprint
  for (const unit of state.units.values()) {
    if (unit.owner === activePlayer || getUnitSize(unit) === 1) continue;
    const tiles = getUnitTiles(unit);
    if (tiles.some(t => state.visibleTiles.has(positionKey(t.x, t.y)))) {
      for (const t of tiles) state.visibleTiles.add(positionKey(t.x, t.y));
    }
  }
}

export function isUnitVisible(unit: Unit, state: GameState): boolean {
  if (!state.fogOfWar) return true;
  if (unit.owner === state.activePlayer) return true;

  // Titanic units: visible if any covered tile is visible, and too big to hide in cover
  if (getUnitSize(unit) > 1) {
    return getUnitTiles(unit).some(t => state.visibleTiles.has(positionKey(t.x, t.y)));
  }

  const key = positionKey(unit.position.x, unit.position.y);
  if (!state.visibleTiles.has(key)) return false;

  const currentTile = state.map[unit.position.y]?.[unit.position.x];
  if (currentTile) {
    if (currentTile.terrainId === 'forest' || currentTile.terrainId === 'ruins' || currentTile.terrainId === 'stronghold') {
      // Must be adjacent (distance 1) or on the same tile (distance 0) to be seen
      for (const friendlyUnit of state.units.values()) {
        if (friendlyUnit.owner === state.activePlayer) {
          if (unitDistance(friendlyUnit, unit) <= 1) {
            return true;
          }
        }
      }
      return false; // Hidden in terrain, and no friendly unit is adjacent
    }
  }

  return true;
}
