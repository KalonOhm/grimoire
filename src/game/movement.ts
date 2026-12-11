import { Position, Unit, UnitDefinition, MovementType, UnitCategory, GameState } from './types';
import { terrainRegistry, unitRegistry } from './registry';
import { getUnitSize, getFootprintTiles, footprintInBounds } from './footprint';

/** Positions of every building ("x,y"), including ones a titanic unit is standing on */
function buildingTileKeys(gameState: GameState): Set<string> {
  const keys = new Set<string>();
  for (const b of gameState.buildings.values()) keys.add(`${b.position.x},${b.position.y}`);
  return keys;
}

interface PathNode {
  position: Position;
  g: number;
  h: number;
  f: number;
  parent: PathNode | null;
}

function manhattanDistance(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function getAdjacentTiles(position: Position, mapHeight: number, mapWidth: number): Position[] {
  const { x, y } = position;
  const adjacent: Position[] = [];
  const cardinalDirections = [
    { x: x, y: y - 1 },
    { x: x, y: y + 1 },
    { x: x - 1, y: y },
    { x: x + 1, y: y },
  ];
  for (const pos of cardinalDirections) {
    if (pos.x >= 0 && pos.x < mapWidth && pos.y >= 0 && pos.y < mapHeight) {
      adjacent.push(pos);
    }
  }
  return adjacent;
}

function positionKey(pos: Position): string {
  return `${pos.x},${pos.y}`;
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
  
  if (moverCategory === 'vehicle' || moverCategory === 'monster') {
    return targetCategory !== 'vehicle' && targetCategory !== 'monster';
  }
  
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

function footprintNeighbors(pos: Position): Position[] {
  return [
    { x: pos.x + 1, y: pos.y },
    { x: pos.x - 1, y: pos.y },
    { x: pos.x, y: pos.y + 1 },
    { x: pos.x, y: pos.y - 1 },
  ];
}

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

  result.set(positionKey(unit.position), { pos: unit.position, cost: 0, parent: null });
  const queue: Position[] = [unit.position];

  // Small maps: a simple label-correcting search is plenty
  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentEntry = result.get(positionKey(current))!;
    for (const next of footprintNeighbors(current)) {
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
  const isAerial = isAerialMoveType(moveType);
  const moverCategory = definition.category;
  const buildings = buildingTileKeys(gameState);

  console.log('findPath:', { from, to, moveType, maxCost, isAerial });

  const openSet: PathNode[] = [];
  const closedSet = new Set<string>();

  const startNode: PathNode = {
    position: from,
    g: 0,
    h: manhattanDistance(from, to),
    f: manhattanDistance(from, to),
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

    const neighbors: Position[] = [
      { x: current.position.x + 1, y: current.position.y },
      { x: current.position.x - 1, y: current.position.y },
      { x: current.position.x, y: current.position.y + 1 },
      { x: current.position.x, y: current.position.y - 1 },
    ];

    for (const neighbor of neighbors) {
      const key = positionKey(neighbor);

      if (closedSet.has(key)) continue;

      if (
        neighbor.x < 0 ||
        neighbor.y < 0 ||
        neighbor.x >= gameState.map[0].length ||
        neighbor.y >= gameState.map.length
      ) {
        continue;
      }

      const tile = gameState.map[neighbor.y][neighbor.x];

      // Unit blocking applies to every mover (aircraft still block enemy fliers);
      // canPassThrough holds the per-category rules
      if (tile.content.type === 'unit' && tile.content.unitId !== movingUnit.instanceId) {
        const blockingUnit = gameState.units.get(tile.content.unitId);
        if (blockingUnit) {
          const targetDef = unitRegistry.get(blockingUnit.definitionId);
          const targetCategory = targetDef?.category || 'infantry';
          const isFriendly = blockingUnit.owner === movingUnit.owner;
          
          if (!canPassThrough(moverCategory, moveType, targetCategory, isFriendly)) {
            console.log('findPath blocking: canPassThrough false', { neighbor, targetCategory, isFriendly });
            continue;
          }
          
          // Ground units can't path through enemies (only onto a target tile);
          // fly/hover units pass over/through enemies canPassThrough allows,
          // and anything allowed past a titanic unit may pass an enemy one
          if (!isFriendly && !isAerial && targetCategory !== 'titanic') {
            if (neighbor.x !== to.x || neighbor.y !== to.y) {
              console.log('findPath blocking: enemy not target', { neighbor, to });
              continue;
            }
          }
        }
      }

      // Don't pass through buildings (fly/hover units can fly over), including
      // a building with a titanic unit standing on it
      if (!isAerial && (tile.content.type === 'building' || buildings.has(positionKey(neighbor)))) {
        continue;
      }

      const cost = getMovementCost(tile.terrainId, moveType);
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
        const dx1 = neighbor.x - to.x;
        const dy1 = neighbor.y - to.y;
        const dx2 = from.x - to.x;
        const dy2 = from.y - to.y;
        const crossProduct = Math.abs(dx1 * dy2 - dx2 * dy1);
        const h = manhattanDistance(neighbor, to) + crossProduct * 0.001;
        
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

  const moveType = definition.movement.type;
  const maxCost = getEffectiveMovePoints(unit, definition);
  const isAerial = isAerialMoveType(moveType);
  const moverCategory = definition.category;
  const buildings = buildingTileKeys(gameState);

  console.log('getReachableTiles:', { unitPos: unit.position, moveType, maxCost, isAerial });

  const reachable: Position[] = [];
  const visited = new Map<string, number>();

  const startKey = positionKey(unit.position);
  visited.set(startKey, 0);

  const queue: Array<{ pos: Position; cost: number }> = [
    { pos: unit.position, cost: 0 },
  ];

  while (queue.length > 0) {
    const current = queue.shift()!;

    if (current.cost > 0) {
      // Only empty tiles the unit can stop on are valid destinations
      // (buildings, units and pass-only terrain can be crossed but not landed on)
      const currentTile = gameState.map[current.pos.y][current.pos.x];
      if (currentTile.content.type === 'empty' && canEndMoveOn(currentTile.terrainId, moveType)) {
        reachable.push(current.pos);
      }
    }

    const neighbors: Position[] = [
      { x: current.pos.x + 1, y: current.pos.y },
      { x: current.pos.x - 1, y: current.pos.y },
      { x: current.pos.x, y: current.pos.y + 1 },
      { x: current.pos.x, y: current.pos.y - 1 },
    ];

    for (const neighbor of neighbors) {
      if (
        neighbor.x < 0 ||
        neighbor.y < 0 ||
        neighbor.x >= gameState.map[0].length ||
        neighbor.y >= gameState.map.length
      ) {
        continue;
      }

      const tile = gameState.map[neighbor.y][neighbor.x];

      if (tile.content.type === 'unit' && tile.content.unitId !== unit.instanceId) {
        const blockingUnit = gameState.units.get(tile.content.unitId);
        if (blockingUnit) {
          const targetDef = unitRegistry.get(blockingUnit.definitionId);
          const targetCategory = targetDef?.category || 'infantry';
          const isFriendly = blockingUnit.owner === unit.owner;
          if (!canPassThrough(moverCategory, moveType, targetCategory, isFriendly)) {
            console.log('getReachableTile blocking:', { neighbor, targetCategory, isFriendly });
            continue;
          }
        }
      }

      // Don't pass through buildings (fly/hover units can fly over), including
      // a building with a titanic unit standing on it
      if (!isAerial && (tile.content.type === 'building' || buildings.has(positionKey(neighbor)))) {
        continue;
      }

      const cost = getMovementCost(tile.terrainId, moveType);
      if (cost === null) continue;

      const totalCost = current.cost + cost;
      if (totalCost > maxCost) continue;

      const neighborKey = positionKey(neighbor);
      const existingCost = visited.get(neighborKey);

      if (existingCost === undefined || totalCost < existingCost) {
        visited.set(neighborKey, totalCost);
        queue.push({ pos: neighbor, cost: totalCost });
      }
    }
  }

  return reachable;
}

export function getAdjacentBlockedTiles(
  unit: Unit,
  gameState: GameState,
  reachableTiles: Position[]
): Position[] {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return [];

  // Blocked-tile hints are for single-tile movers only
  if (getUnitSize(unit) > 1) return [];

  const moveType = definition.movement.type;
  const maxCost = getEffectiveMovePoints(unit, definition);

  const reachableSet = new Set(reachableTiles.map(positionKey));
  const reachableCosts = new Map<string, number>();

  for (const tile of reachableTiles) {
    const cost = getMovementCostTo(unit, tile, gameState);
    if (cost !== null) {
      reachableCosts.set(positionKey(tile), cost);
    }
  }

  const blocked: Position[] = [];
  const blockedSet = new Set<string>();

  const startPositions = [unit.position, ...reachableTiles];

  for (const tile of startPositions) {
    const neighbors = [
      { x: tile.x + 1, y: tile.y },
      { x: tile.x - 1, y: tile.y },
      { x: tile.x, y: tile.y + 1 },
      { x: tile.x, y: tile.y - 1 },
    ];

    for (const neighbor of neighbors) {
      const key = positionKey(neighbor);
      if (blockedSet.has(key) || reachableSet.has(key)) continue;
      if (neighbor.x < 0 || neighbor.y < 0 ||
        neighbor.x >= gameState.map[0].length ||
        neighbor.y >= gameState.map.length) continue;

      const content = gameState.map[neighbor.y][neighbor.x].content;

      if (content.type === 'unit' || content.type === 'building') {
        const neighborTerrain = gameState.map[neighbor.y][neighbor.x].terrainId;
        const neighborCost = getMovementCost(neighborTerrain, moveType);
        if (neighborCost === null) continue;

        let totalCost: number;
        if (tile === unit.position) {
          totalCost = neighborCost;
        } else {
          const tileCost = reachableCosts.get(positionKey(tile)) ?? maxCost + 1;
          totalCost = tileCost + neighborCost;
        }

        if (totalCost <= maxCost) {
          blocked.push(neighbor);
          blockedSet.add(key);
        }
      }
    }
  }

  return blocked;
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
