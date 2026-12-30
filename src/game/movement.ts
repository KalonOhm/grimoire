import { Position, Unit, UnitDefinition, MovementType, UnitCategory, GameState } from './types';
import { terrainRegistry, unitRegistry } from './registry';
import { getUnitSize, getUnitTiles, getFootprintTiles, footprintInBounds } from './footprint';
import { isUnitVisible } from './vision';
import { gridSizeOf, neighbors, pathHeuristic, positionKey } from './grid';

/** Positions of every building ("x,y"), including ones a titanic unit is standing on */
function buildingTileKeys(gameState: GameState): Set<string> {
  const keys = new Set<string>();
  for (const b of gameState.buildings.values()) keys.add(positionKey(b.position));
  return keys;
}

interface PathNode {
  position: Position;
  g: number;
  h: number;
  f: number;
  parent: PathNode | null;
}

/** Fly, hover and jump units move over buildings, and over (or through) enemy ground units */
export function isAerialMoveType(moveType: MovementType): boolean {
  return moveType === 'fly' || moveType === 'hover' || moveType === 'jump';
}

/**
 * How many movement points a unit can actually spend this move:
 * its base points, reduced if it's a damaged 'stepped' unit (vehicles),
 * and never more than its remaining supply.
 */
export function getEffectiveMovePoints(unit: Unit, definition: UnitDefinition): number {
  let points = definition.movement.points;

  if (
    definition.combat_model === 'stepped' &&
    definition.damaged_threshold &&
    definition.damaged_effects
  ) {
    // Same "damaged" test the combat code uses (getUnitEffectiveness)
    const hpFraction = unit.currentHp / unit.maxHp;
    if (hpFraction <= definition.damaged_threshold / 100) {
      points += definition.damaged_effects.movement_modifier;
    }
  }

  return Math.max(0, Math.min(points, unit.supply));
}

function canPassThrough(moverCategory: UnitCategory, moverMoveType: MovementType, targetCategory: UnitCategory, isFriendly: boolean): boolean {
  // Aircraft only block enemies; anything can pass under/through a friendly aircraft
  if (targetCategory === 'aircraft') {
    return isFriendly;
  }
  
  if (moverCategory === 'aircraft') {
    return true;
  }

  // Titanic walkers: smaller, nimbler units slip between their legs (either side);
  // vehicles and monsters can't get past
  if (targetCategory === 'titanic') {
    return moverCategory === 'infantry' || moverCategory === 'mounted' ||
      moverMoveType === 'hover' || moverMoveType === 'jump';
  }
  
  if (isFriendly) {
    if (moverCategory === 'infantry' || moverCategory === 'mounted') {
      return true;
    }
    if (moverCategory === 'vehicle' || moverCategory === 'monster') {
      return targetCategory !== 'vehicle' && targetCategory !== 'monster';
    }
    return true;
  }
  
  // Jump packs and hovercraft pass over enemy ground units
  if (moverMoveType === 'hover' || moverMoveType === 'jump') {
    return true;
  }

  // Every other ground unit, tanks included, is blocked by enemy ground units
  return false;
}

export function getMovementCost(terrainId: string, moveType: MovementType): number | null {
  const terrain = terrainRegistry.get(terrainId);
  if (!terrain) return null;
  if (terrain.blocks_movement) return null;

  const cost = terrain.movement_cost[moveType];
  if (cost === undefined) return null;
  if (cost < 0) return null;

  return cost;
}

/**
 * Whether a unit with this movement type may finish its move on this terrain.
 * Some terrain can be crossed but not stopped on (see TerrainType.pass_only).
 */
export function canEndMoveOn(terrainId: string, moveType: MovementType): boolean {
  if (getMovementCost(terrainId, moveType) === null) return false;
  const terrain = terrainRegistry.get(terrainId);
  return !terrain?.pass_only?.includes(moveType);
}

// ============================================================================
// FOOTPRINT (TITANIC) MOVEMENT
// ============================================================================
// Positions are the unit's top-left tile; moving one step shifts the whole 2x2
// (and its centre vertex) by one tile. Each step enters two new tiles: both must
// be terrain the unit can cross, and the step costs the more expensive of the two.
// Titanic units step over other units and crash through buildings. They can
// stop on buildings, but not where any covered tile holds another unit.

/** Cost of moving a footprint one step, or null if the step is impossible */
export function getFootprintStepCost(
  from: Position,
  to: Position,
  size: number,
  moveType: MovementType,
  gameState: GameState
): number | null {
  if (!footprintInBounds(to, size, gameState)) return null;
  const before = new Set(getFootprintTiles(from, size).map(positionKey));
  let cost = 0;
  for (const t of getFootprintTiles(to, size)) {
    if (before.has(positionKey(t))) continue; // only newly entered tiles count
    // Buildings and units can be stepped over (cost = the terrain underneath);
    // canFootprintLand keeps the unit from stopping on other units
    const tile = gameState.map[t.y][t.x];
    const c = getMovementCost(tile.terrainId, moveType);
    if (c === null) return null;
    cost = Math.max(cost, c);
  }
  return cost;
}

/** Whether a footprint unit could finish its move with its top-left at pos */
export function canFootprintLand(unit: Unit, pos: Position, gameState: GameState): boolean {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return false;
  const size = getUnitSize(unit);
  if (!footprintInBounds(pos, size, gameState)) return false;
  return getFootprintTiles(pos, size).every(t => {
    const tile = gameState.map[t.y][t.x];
    // Empty, a building (titanic units can stand on them), or itself
    const free = tile.content.type === 'empty' || tile.content.type === 'building' ||
      (tile.content.type === 'unit' && tile.content.unitId === unit.instanceId);
    return free && canEndMoveOn(tile.terrainId, definition.movement.type);
  });
}

/** Cheapest cost (and route) to every footprint position within the unit's move */
function searchFootprint(
  unit: Unit,
  gameState: GameState
): Map<string, { pos: Position; cost: number; parent: string | null }> {
  const result = new Map<string, { pos: Position; cost: number; parent: string | null }>();
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return result;

  const size = getUnitSize(unit);
  const moveType = definition.movement.type;
  const maxCost = getEffectiveMovePoints(unit, definition);
  const grid = gridSizeOf(gameState.map);

  result.set(positionKey(unit.position), { pos: unit.position, cost: 0, parent: null });
  const queue: Position[] = [unit.position];

  // Small maps: a simple label-correcting search is plenty
  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentEntry = result.get(positionKey(current))!;
    for (const next of neighbors(current, grid)) {
      const step = getFootprintStepCost(current, next, size, moveType, gameState);
      if (step === null) continue;
      const total = currentEntry.cost + step;
      if (total > maxCost) continue;
      const key = positionKey(next);
      const existing = result.get(key);
      if (!existing || total < existing.cost) {
        result.set(key, { pos: next, cost: total, parent: positionKey(current) });
        queue.push(next);
      }
    }
  }
  return result;
}

function footprintReachable(unit: Unit, gameState: GameState): Position[] {
  const reachable: Position[] = [];
  for (const entry of searchFootprint(unit, gameState).values()) {
    if (entry.cost === 0) continue;
    if (canFootprintLand(unit, entry.pos, gameState)) reachable.push(entry.pos);
  }
  return reachable;
}

function footprintPath(unit: Unit, to: Position, gameState: GameState): Position[] | null {
  const search = searchFootprint(unit, gameState);
  let key: string | null = positionKey(to);
  if (!search.has(key)) return null;
  const path: Position[] = [];
  while (key) {
    const entry: { pos: Position; parent: string | null } = search.get(key)!;
    path.unshift(entry.pos);
    key = entry.parent;
  }
  return path.slice(1); // exclude the start, like findPath
}

/**
 * Cost for a single-tile unit to step onto a tile, or null if it can't.
 * The move highlight and the pathfinder both use this, so they always agree.
 * Being able to enter a tile doesn't mean the unit can stop there.
 */
function getStepCost(
  unit: Unit,
  definition: UnitDefinition,
  pos: Position,
  gameState: GameState,
  buildings: Set<string>
): number | null {
  const moveType = definition.movement.type;
  const tile = gameState.map[pos.y][pos.x];

  if (tile.content.type === 'unit' && tile.content.unitId !== unit.instanceId) {
    const blockingUnit = gameState.units.get(tile.content.unitId);
    if (blockingUnit) {
      const targetCategory = unitRegistry.get(blockingUnit.definitionId)?.category || 'infantry';
      const isFriendly = blockingUnit.owner === unit.owner;
      if (!canPassThrough(definition.category, moveType, targetCategory, isFriendly)) return null;
    }
  }

  // Only aerial units cross buildings, including one with a titanic unit standing on it
  if (!isAerialMoveType(moveType) && buildings.has(positionKey(pos))) return null;

  return getMovementCost(tile.terrainId, moveType);
}

/** Cheapest cost to every tile a single-tile unit can enter this move, including its own */
function searchMoves(
  unit: Unit,
  definition: UnitDefinition,
  gameState: GameState
): Map<string, { pos: Position; cost: number }> {
  const maxCost = getEffectiveMovePoints(unit, definition);
  const buildings = buildingTileKeys(gameState);
  const grid = gridSizeOf(gameState.map);

  const start = { pos: unit.position, cost: 0 };
  const visited = new Map([[positionKey(unit.position), start]]);
  const queue = [start];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const neighbor of neighbors(current.pos, grid)) {
      const step = getStepCost(unit, definition, neighbor, gameState, buildings);
      if (step === null) continue;

      const cost = current.cost + step;
      if (cost > maxCost) continue;

      const key = positionKey(neighbor);
      const existing = visited.get(key);
      if (!existing || cost < existing.cost) {
        const entry = { pos: neighbor, cost };
        visited.set(key, entry);
        queue.push(entry);
      }
    }
  }

  return visited;
}

export function findPath(
  from: Position,
  to: Position,
  movingUnit: Unit,
  gameState: GameState
): Position[] | null {
  const definition = unitRegistry.get(movingUnit.definitionId);
  if (!definition) return null;

  if (getUnitSize(movingUnit) > 1) {
    if (from.x !== movingUnit.position.x || from.y !== movingUnit.position.y) return null;
    return footprintPath(movingUnit, to, gameState);
  }

  const moveType = definition.movement.type;
  const maxCost = getEffectiveMovePoints(movingUnit, definition);
  const buildings = buildingTileKeys(gameState);
  const grid = gridSizeOf(gameState.map);

  console.log('findPath:', { from, to, moveType, maxCost });

  const openSet: PathNode[] = [];
  const closedSet = new Set<string>();

  const startNode: PathNode = {
    position: from,
    g: 0,
    h: pathHeuristic(from, from, to),
    f: pathHeuristic(from, from, to),
    parent: null,
  };

  openSet.push(startNode);

  while (openSet.length > 0) {
    openSet.sort((a, b) => a.f - b.f);
    const current = openSet.shift()!;

    if (current.position.x === to.x && current.position.y === to.y) {
      const path: Position[] = [];
      let node: PathNode | null = current;
      while (node) {
        path.unshift(node.position);
        node = node.parent;
      }
      return path.slice(1);
    }

    closedSet.add(positionKey(current.position));

    for (const neighbor of neighbors(current.position, grid)) {
      const key = positionKey(neighbor);

      if (closedSet.has(key)) continue;

      const cost = getStepCost(movingUnit, definition, neighbor, gameState, buildings);
      if (cost === null) continue;

      const tentativeG = current.g + cost;

      if (tentativeG > maxCost) continue;

      const existingNode = openSet.find(
        (n) => n.position.x === neighbor.x && n.position.y === neighbor.y
      );

      if (existingNode) {
        if (tentativeG < existingNode.g) {
          existingNode.g = tentativeG;
          existingNode.f = tentativeG + existingNode.h;
          existingNode.parent = current;
        }
      } else {
        const h = pathHeuristic(neighbor, from, to);

        openSet.push({
          position: neighbor,
          g: tentativeG,
          h,
          f: tentativeG + h,
          parent: current,
        });
      }
    }
  }

  return null;
}

export function getReachableTiles(
  unit: Unit,
  gameState: GameState
): Position[] {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return [];

  // Titanic units: reachable top-left positions of the whole footprint
  if (getUnitSize(unit) > 1) return footprintReachable(unit, gameState);

  // Only empty tiles the unit can stop on are valid destinations
  // (buildings, units and pass-only terrain can be crossed but not landed on)
  const reachable: Position[] = [];
  for (const { pos, cost } of searchMoves(unit, definition, gameState).values()) {
    if (cost === 0) continue;
    const tile = gameState.map[pos.y][pos.x];
    if (tile.content.type === 'empty' && canEndMoveOn(tile.terrainId, definition.movement.type)) {
      reachable.push(pos);
    }
  }
  return reachable;
}

/**
 * Tiles to mark with an X in the move preview: the unit has the movement to
 * get there, but can't stop because another unit or a building is in the way.
 * If any tile of a titanic unit qualifies, its whole footprint is marked.
 * Enemies the player can't see are never marked.
 */
export function getBlockedTiles(
  unit: Unit,
  gameState: GameState
): Position[] {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return [];

  // Blocked-tile hints are for single-tile movers only
  if (getUnitSize(unit) > 1) return [];

  const maxCost = getEffectiveMovePoints(unit, definition);
  const grid = gridSizeOf(gameState.map);
  const blocked = new Map<string, Position>();

  for (const from of searchMoves(unit, definition, gameState).values()) {
    for (const pos of neighbors(from.pos, grid)) {
      const { content, terrainId } = gameState.map[pos.y][pos.x];
      if (content.type === 'empty') continue;

      // Terrain cost only: what's standing there is the reason for the X
      const step = getMovementCost(terrainId, definition.movement.type);
      if (step === null || from.cost + step > maxCost) continue;

      if (content.type === 'building') {
        blocked.set(positionKey(pos), pos);
        continue;
      }
      const blocker = gameState.units.get(content.unitId);
      if (!blocker || blocker === unit || !isUnitVisible(blocker, gameState)) continue;
      for (const t of getUnitTiles(blocker)) blocked.set(positionKey(t), t);
    }
  }

  return [...blocked.values()];
}

export function getMovementCostTo(
  unit: Unit,
  to: Position,
  gameState: GameState
): number | null {
  if (getUnitSize(unit) > 1) {
    const entry = searchFootprint(unit, gameState).get(positionKey(to));
    return entry ? entry.cost : null;
  }

  const path = findPath(unit.position, to, unit, gameState);
  if (!path) return null;

  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return null;

  let totalCost = 0;
  const moveType = definition.movement.type;

  for (const pos of path) {
    const tile = gameState.map[pos.y][pos.x];
    const cost = getMovementCost(tile.terrainId, moveType);
    if (cost === null) return null;
    totalCost += cost;
  }

  return totalCost;
}
