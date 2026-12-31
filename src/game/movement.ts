import { Position, Unit, UnitDefinition, MovementType, GameState } from './types';
import { terrainRegistry, unitHasKeyword, unitRegistry } from './registry';
import { getUnitSize, getUnitTiles, getFootprintTiles, getEnteredTiles, footprintInBounds, buildingAtTile } from './footprint';
import { isUnitVisible } from './vision';
import { neighbors, pathHeuristic, positionKey, samePosition } from './grid';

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

function canPassThrough(mover: UnitDefinition, target: UnitDefinition, isFriendly: boolean): boolean {
  // Striding units step over anything
  if (mover.keywords?.includes('strides')) return true;

  const { category: moverCategory, movement: { type: moverMoveType } } = mover;
  const targetCategory = target.category;

  // Aircraft only block enemies; anything can pass under/through a friendly aircraft
  if (targetCategory === 'aircraft') {
    return isFriendly;
  }
  
  if (moverCategory === 'aircraft') {
    return true;
  }

  // Titanic units: smaller, nimbler units slip past them (either side);
  // vehicles and monsters can't
  if (target.keywords?.includes('titanic')) {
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
// MOVE RULES
// ============================================================================
// Moves are planned on what the player knows and carried out on the real board.
// Planning treats enemies hidden in the fog as empty ground, so previews never
// give them away. The same rules serve both; only the board differs.
//
// A step moves the whole footprint to a neighbouring position. Only the tiles it
// newly enters count: the unit must be able to cross them all, and the step
// costs the most expensive of them.

type Board = 'known' | 'real';

/** Cost of one step between neighbouring positions, or null if it isn't allowed */
function getStepCost(
  unit: Unit,
  definition: UnitDefinition,
  from: Position,
  to: Position,
  gameState: GameState,
  board: Board
): number | null {
  const moveType = definition.movement.type;
  const size = getUnitSize(unit);
  if (!footprintInBounds(to, size, gameState)) return null;

  // Only aerial and titanic units cross buildings, including one with a titanic unit standing on it
  const crossesBuildings = isAerialMoveType(moveType) || unitHasKeyword(unit, 'titanic');

  let cost = 0;
  for (const t of getEnteredTiles(from, to, size)) {
    const { content, terrainId } = gameState.map[t.y][t.x];
    if (content.type === 'unit' && content.unitId !== unit.instanceId) {
      const other = gameState.units.get(content.unitId);
      const otherDefinition = other && unitRegistry.get(other.definitionId);
      if (other && otherDefinition && (board === 'real' || isUnitVisible(other, gameState)) &&
          !canPassThrough(definition, otherDefinition, other.owner === unit.owner)) {
        return null;
      }
    }

    if (!crossesBuildings && buildingAtTile(gameState, t.x, t.y)) return null;

    const tileCost = getMovementCost(terrainId, moveType);
    if (tileCost === null) return null;
    cost = Math.max(cost, tileCost);
  }
  return cost;
}

/**
 * Whether a unit could finish its move at pos: every tile it would cover is
 * free of other units and terrain it can stop on. Only titanic units can stop
 * on buildings, and units that shove don't mind single-tile units in the way.
 */
function canLand(unit: Unit, definition: UnitDefinition, pos: Position, gameState: GameState, board: Board): boolean {
  const size = getUnitSize(unit);
  if (!footprintInBounds(pos, size, gameState)) return false;
  return getFootprintTiles(pos, size).every(t => {
    const { content, terrainId } = gameState.map[t.y][t.x];
    if (content.type === 'unit' && content.unitId !== unit.instanceId) {
      const other = gameState.units.get(content.unitId);
      const inTheWay = other && !(unitHasKeyword(unit, 'shoves') && getUnitSize(other) === 1);
      if (inTheWay && (board === 'real' || isUnitVisible(other, gameState))) return false;
    }
    if (!unitHasKeyword(unit, 'titanic') && buildingAtTile(gameState, t.x, t.y)) return false;
    return canEndMoveOn(terrainId, definition.movement.type);
  });
}

// ============================================================================
// PLANNING
// ============================================================================
// For units on several tiles, every position below is where the unit stands: a
// hex vertex, or the top-left tile of its block on squares (see footprint.ts).

type MoveSearch = Map<string, { pos: Position; cost: number }>;

/**
 * Cheapest cost to every position the unit can enter from `start` within
 * `budget`, on the known board. The highlight, the default path and path
 * extensions all come from this one search. Positions in `avoid` are skipped.
 */
function searchMoves(
  unit: Unit,
  definition: UnitDefinition,
  gameState: GameState,
  start: Position = unit.position,
  budget: number = getEffectiveMovePoints(unit, definition),
  avoid: Set<string> = new Set()
): MoveSearch {
  const { grid } = gameState;
  const first = { pos: start, cost: 0 };
  const found: MoveSearch = new Map([[positionKey(start), first]]);
  const open = [first];
  const done = new Set<string>();

  // Dijkstra: always continue from the cheapest position found so far
  while (open.length > 0) {
    let cheapest = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].cost < open[cheapest].cost) cheapest = i;
    }
    const [current] = open.splice(cheapest, 1);
    const currentKey = positionKey(current.pos);
    if (done.has(currentKey)) continue;
    done.add(currentKey);

    for (const next of neighbors(current.pos, grid)) {
      const key = positionKey(next);
      if (done.has(key) || avoid.has(key)) continue;
      const step = getStepCost(unit, definition, current.pos, next, gameState, 'known');
      if (step === null) continue;
      const cost = current.cost + step;
      if (cost > budget) continue;
      const existing = found.get(key);
      if (!existing || cost < existing.cost) {
        const entry = { pos: next, cost };
        found.set(key, entry);
        open.push(entry);
      }
    }
  }
  return found;
}

/**
 * Cheapest path from the start of a search to `to`, excluding the start, or
 * null if the search didn't get there. Walks back from the destination; where
 * several routes cost the same, it stays near the straight line.
 */
function pathFromSearch(
  unit: Unit,
  definition: UnitDefinition,
  gameState: GameState,
  search: MoveSearch,
  start: Position,
  to: Position
): Position[] | null {
  let current = search.get(positionKey(to));
  if (!current) return null;
  const { grid } = gameState;
  const path: Position[] = [];

  while (current.cost > 0) {
    path.unshift(current.pos);
    let best: { pos: Position; cost: number } | undefined;
    let bestScore = Infinity;
    for (const pos of neighbors(current.pos, grid)) {
      const previous = search.get(positionKey(pos));
      if (!previous || previous.cost >= current.cost) continue;
      const step = getStepCost(unit, definition, pos, current.pos, gameState, 'known');
      if (step === null || previous.cost + step !== current.cost) continue;
      const score = pathHeuristic(pos, to, start, grid);
      if (score < bestScore) {
        best = previous;
        bestScore = score;
      }
    }
    if (!best) return null;
    current = best;
  }
  return path;
}

/** Cheapest path for a unit to a position, excluding its own, or null if out of reach */
export function findPath(unit: Unit, to: Position, gameState: GameState): Position[] | null {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return null;
  const search = searchMoves(unit, definition, gameState);
  return pathFromSearch(unit, definition, gameState, search, unit.position, to);
}

/** Every position the unit could finish its move on, as far as the player knows */
export function getReachableTiles(unit: Unit, gameState: GameState): Position[] {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return [];
  return [...searchMoves(unit, definition, gameState).values()]
    .filter(({ pos, cost }) => cost > 0 && canLand(unit, definition, pos, gameState, 'known'))
    .map(({ pos }) => pos);
}

/**
 * Movement cost of a path on the known board, or null if the unit isn't
 * allowed to take it (a jump between tiles, a blocked step, too expensive).
 */
export function getPathCost(unit: Unit, path: Position[], gameState: GameState): number | null {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return null;
  const { grid } = gameState;
  let cost = 0;
  let previous = unit.position;
  for (const pos of path) {
    if (!neighbors(previous, grid).some(n => samePosition(n, pos))) return null;
    const step = getStepCost(unit, definition, previous, pos, gameState, 'known');
    if (step === null) return null;
    cost += step;
    previous = pos;
  }
  return cost <= getEffectiveMovePoints(unit, definition) ? cost : null;
}

/** Whether a submitted path is a legal move, judged by what the player knows */
export function isLegalPath(unit: Unit, path: Position[], gameState: GameState): boolean {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition || path.length === 0) return false;
  return getPathCost(unit, path, gameState) !== null &&
    canLand(unit, definition, path[path.length - 1], gameState, 'known');
}

/**
 * Update a drawn path when the cursor reaches `to`:
 * - back on the path (or on the unit itself): trim the path to there
 * - otherwise: continue from the end of the path by the cheapest route
 * - if there isn't enough movement left for that: cheapest path from the unit
 */
export function extendPath(unit: Unit, path: Position[], to: Position, gameState: GameState): Position[] | null {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return null;
  if (samePosition(to, unit.position)) return [];

  const index = path.findIndex(p => samePosition(p, to));
  if (index >= 0) return path.slice(0, index + 1);

  const spent = getPathCost(unit, path, gameState);
  if (path.length > 0 && spent !== null) {
    // A step straight onto the next tile is always taken as drawn
    const direct = [...path, to];
    if (getPathCost(unit, direct, gameState) !== null) return direct;

    const end = path[path.length - 1];
    const avoid = new Set([unit.position, ...path].map(positionKey)); // never cross the drawn path
    const budget = getEffectiveMovePoints(unit, definition) - spent;
    const search = searchMoves(unit, definition, gameState, end, budget, avoid);
    const rest = pathFromSearch(unit, definition, gameState, search, end, to);
    if (rest) return [...path, ...rest];
  }
  return findPath(unit, to, gameState);
}

/**
 * Tiles to mark with an X in the move preview: the unit has the movement to
 * get there, but can't stop because another unit or a building is in the way.
 * If any tile of a titanic unit qualifies, its whole footprint is marked.
 * Enemies the player can't see are never marked.
 */
export function getBlockedTiles(unit: Unit, gameState: GameState): Position[] {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return [];

  // Blocked-tile hints are for single-tile movers only
  if (getUnitSize(unit) > 1) return [];

  const maxCost = getEffectiveMovePoints(unit, definition);
  const { grid } = gameState;
  const blocked = new Map<string, Position>();

  for (const from of searchMoves(unit, definition, gameState).values()) {
    for (const pos of neighbors(from.pos, grid)) {
      const { content, terrainId } = gameState.map[pos.y][pos.x];

      // Terrain cost only: what's standing there is the reason for the X
      const step = getMovementCost(terrainId, definition.movement.type);
      if (step === null || from.cost + step > maxCost) continue;

      const other = content.type === 'unit' ? gameState.units.get(content.unitId) : undefined;
      if (other && other !== unit && isUnitVisible(other, gameState)) {
        for (const t of getUnitTiles(other)) blocked.set(positionKey(t), t);
      } else if (buildingAtTile(gameState, pos.x, pos.y)) {
        blocked.set(positionKey(pos), pos);
      }
    }
  }

  return [...blocked.values()];
}

// ============================================================================
// EXECUTION
// ============================================================================

export interface WalkResult {
  /** The part of the path actually travelled; empty if the unit never got anywhere */
  steps: Position[];
  /** Movement cost of those steps */
  cost: number;
  /** Where a hidden enemy stopped the unit, if one did */
  ambushedAt: Position | null;
}

/**
 * Walk a legal path on the real board. An ambush is a step the unit's own
 * movement rules forbid once hidden enemies count, so flyers are only ambushed
 * by enemy aircraft and units that stride never are. A unit that can't stop where its
 * walk ended goes back to the last position on the path where it can.
 */
export function walkPath(unit: Unit, path: Position[], gameState: GameState): WalkResult {
  const result: WalkResult = { steps: [], cost: 0, ambushedAt: null };
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return result;

  let cost = 0;
  let previous = unit.position;
  for (let i = 0; i < path.length; i++) {
    const step = getStepCost(unit, definition, previous, path[i], gameState, 'real');
    if (step === null) {
      result.ambushedAt = path[i];
      break;
    }
    cost += step;
    if (canLand(unit, definition, path[i], gameState, 'real')) {
      result.steps = path.slice(0, i + 1);
      result.cost = cost;
    }
    previous = path[i];
  }
  return result;
}
