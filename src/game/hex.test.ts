// The game rules on a hex map. The grid itself is tested in grid.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import hexRange from '../../data/maps/hex_range.json';
import terrainData from '../../data/terrain/terrain.json';
import unitData from '../../data/units/space_marines.json';
import { getValidTargets } from './combat';
import { gameEngine } from './engine';
import { positionKey } from './grid';
import { loadAllData } from './loader';
import { getUnitTiles } from './footprint';
import { extendPath, findPath, getPathCost, getReachableTiles, isLegalPath } from './movement';
import { mapRegistry, terrainRegistry, unitRegistry } from './registry';
import { HexCorner, MapData, PlayerId, Position, TerrainType, UnitDefinition } from './types';

for (const t of terrainData) terrainRegistry.register(t as unknown as TerrainType);
for (const u of unitData) unitRegistry.register(u as unknown as UnitDefinition);

const p = (x: number, y: number): Position => ({ x, y });
const v = (x: number, y: number, corner: HexCorner): Position => ({ x, y, corner });
const keys = (positions: Position[]) => positions.map(positionKey).sort();

type Placement = [definitionId: string, owner: PlayerId, x: number, y: number, corner?: HexCorner];

/** An open 9x9 map of plains */
function hexMap(units: Placement[], extra: Partial<MapData> = {}): MapData {
  return {
    id: 'hex',
    name: 'hex',
    width: 9,
    height: 9,
    gridType: 'hex',
    terrain: Array.from({ length: 9 }, () => Array(9).fill('plains')),
    buildings: [],
    units: units.map(([definitionId, owner, x, y, corner]) => ({
      definitionId, owner, position: corner ? v(x, y, corner) : p(x, y),
    })),
    ...extra,
  };
}

function start(units: Placement[], extra: Partial<MapData> = {}) {
  gameEngine.initialize(hexMap(units, extra));
  const state = gameEngine.getState()!;
  return { state, units: [...state.units.values()], buildings: [...state.buildings.values()] };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

// The six tiles around (4,4) (an even row) and around (4,3) (an odd one)
const AROUND_EVEN = ['3,3', '3,4', '3,5', '4,3', '4,5', '5,4'];
const AROUND_ODD = ['3,3', '4,2', '4,4', '5,2', '5,3', '5,4'];

describe('playing on a hex map', () => {
  it('reaches a hexagon of tiles, each by a legal path', () => {
    const { state, units: [scout] } = start([['scout_squad', 1, 4, 4]]);
    const reachable = getReachableTiles(scout, state);
    const n = unitRegistry.get('scout_squad')!.movement.points;
    expect(n).toBe(4);
    expect(reachable).toHaveLength(3 * n * n + 3 * n); // everything but its own tile
    for (const to of reachable) {
      expect(isLegalPath(scout, findPath(scout, to, state)!, state), positionKey(to)).toBe(true);
    }
  });

  it('walks a drawn path across odd and even rows', () => {
    const { units: [scout] } = start([['scout_squad', 1, 4, 4]]);
    gameEngine.selectUnit(scout.instanceId);
    gameEngine.showMovePreview();
    gameEngine.executeMove([p(4, 5), p(5, 6), p(5, 7)]);
    expect(scout.position).toEqual(p(5, 7));
    expect(scout.supply).toBe(unitRegistry.get('scout_squad')!.supply - 3);
  });

  it('refuses a step that would only be next door on the other kind of row', () => {
    const { state, units: [scout] } = start([['scout_squad', 1, 4, 4]]);
    expect(isLegalPath(scout, [p(3, 5)], state)).toBe(true);
    expect(isLegalPath(scout, [p(5, 5)], state)).toBe(false);
  });

  it('sees a hexagon of tiles in the fog', () => {
    const { state } = start([['intercessor_squad', 1, 4, 4]], { fogOfWar: true });
    const n = Math.min(unitRegistry.get('intercessor_squad')!.vision, 4);
    expect(state.visibleTiles.size).toBe(3 * n * n + 3 * n + 1);
  });

  it('reaches all six neighbours with a melee weapon, and nothing further', () => {
    for (const [y, around] of [[4, AROUND_EVEN], [3, AROUND_ODD]] as const) {
      const foes: Placement[] = [];
      for (let fy = 1; fy <= 7; fy++) {
        for (let fx = 1; fx <= 7; fx++) if (fx !== 4 || fy !== y) foes.push(['scout_squad', 2, fx, fy]);
      }
      const { state, units: [attacker] } = start([['intercessor_squad', 1, 4, y], ...foes]);
      const melee = { ...unitRegistry.get('intercessor_squad')!.weapons.auxiliary, min_range: 1, max_range: 1 };
      const targets = getValidTargets(attacker, melee, attacker.position, state);
      expect(keys(targets.map(t => t.position))).toEqual(around);
    }
  });

  it('spawns on, repairs and resupplies all six tiles around a building', () => {
    const factory = { buildings: [{ buildingType: 'factory' as const, position: p(4, 4), owner: 1 as const }] };
    const empty = start([['scout_squad', 1, 0, 0]], factory);
    const [building] = empty.state.buildings.values();
    expect(keys(gameEngine.getSpawnTiles(building.id, 'scout_squad'))).toEqual(AROUND_EVEN);

    const ring = AROUND_EVEN.map(k => k.split(',').map(Number));
    const { state, units } = start([
      ...ring.map(([x, y]): Placement => ['scout_squad', 1, x, y]),
      ['scout_squad', 1, 5, 5], // next door only if this were an odd row
      ['scout_squad', 2, 0, 0],
    ], factory);
    for (const unit of units) unit.supply = 1;
    state.players[1].resources = 100000;
    gameEngine.endTurn();
    gameEngine.endTurn();
    const full = unitRegistry.get('scout_squad')!.supply;
    expect(units.slice(0, 7).map(u => u.supply)).toEqual([full, full, full, full, full, full, 1]);
  });
});

describe('loading maps', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Load the game data with these as the only maps */
  async function load(...maps: unknown[]) {
    const files: Record<string, unknown> = {
      '/data/terrain/terrain.json': terrainData,
      '/data/units/space_marines.json': unitData,
      '/data/maps/index.json': maps.map((_, i) => `${i}.json`),
    };
    maps.forEach((map, i) => (files[`/data/maps/${i}.json`] = map));
    vi.stubGlobal('fetch', async (url: string) => ({ ok: true, json: async () => files[url] }));
    return loadAllData();
  }

  it('accepts hex maps and maps without a gridType', async () => {
    const hex = hexMap([['scout_squad', 1, 0, 0]]);
    const { gridType: _, ...plain } = { ...hex, id: 'plain' };
    expect(await load(hex, plain)).toEqual({ success: true, errors: [], warnings: [] });
    expect(mapRegistry.get('hex')?.gridType).toBe('hex');
  });

  it('rejects unknown grid types, and corners missing or out of place', async () => {
    const good = hexMap([]);
    const { warnings } = await load(
      good,
      { ...good, id: 'typo', gridType: 'hexagon' },
      { ...hexMap([['knight_questoris', 1, 2, 2]]), id: 'knights' },
      { ...hexMap([['scout_squad', 1, 2, 2, 'top']]), id: 'scouts' },
      { ...hexMap([['knight_questoris', 1, 2, 0, 'top']]), id: 'edge' },
      { ...hexMap([['knight_questoris', 1, 2, 2, 'top']]), id: 'fine' }
    );
    expect(warnings).toEqual([
      'typo: unknown gridType "hexagon"',
      'knights: knight_questoris at (2,2) needs a corner, "top" or "bottom"',
      "scouts: scout_squad at (2,2,top) can't have a corner",
      'edge: unit knight_questoris at (2,0,top) goes off the map',
      'edge: unit knight_questoris at (2,0,top) goes off the map',
    ]);
  });
});

describe('three-hex units', () => {
  const move = (unit: { instanceId: string }, path: Position[]) => {
    gameEngine.selectUnit(unit.instanceId);
    gameEngine.showMovePreview();
    gameEngine.executeMove(path);
  };

  it('flip from pointing down to pointing up, keeping two hexes', () => {
    const { state, units: [knight] } = start([['knight_questoris', 1, 4, 4, 'top'], ['scout_squad', 2, 8, 8]]);
    expect(keys(getUnitTiles(knight))).toEqual(['3,3', '4,3', '4,4']);
    // One step down-right: out of the top-left hex, into the one right of the lowest
    move(knight, [v(4, 3, 'bottom')]);
    expect(knight.position).toEqual(v(4, 3, 'bottom'));
    expect(keys(getUnitTiles(knight))).toEqual(['4,3', '4,4', '5,4']);
    const held = state.map.flat().filter(t => t.content.type === 'unit' && t.content.unitId === knight.instanceId);
    expect(keys(held)).toEqual(['4,3', '4,4', '5,4']);
  });

  it('move one corner per point, each by a legal path', () => {
    const { state, units: [knight] } = start([['knight_questoris', 1, 4, 4, 'top']]);
    const reachable = getReachableTiles(knight, state);
    expect(reachable.every(r => r.corner)).toBe(true);
    expect(new Set(reachable.map(positionKey)).size).toBe(reachable.length);
    // Corners 1, 2, 3 and 4 steps away on an open board: 3 + 6 + 9 + 12
    expect(reachable).toHaveLength(30);
    for (const to of reachable) {
      expect(isLegalPath(knight, findPath(knight, to, state)!, state), positionKey(to)).toBe(true);
    }
    expect(findPath(knight, v(6, 4, 'top'), state)).toHaveLength(4); // 2 hexes to the side
    expect(isLegalPath(knight, [v(5, 4, 'top')], state)).toBe(false); // not an edge away
  });

  it('follow the cursor from corner to corner', () => {
    const { state, units: [knight] } = start([['knight_questoris', 1, 4, 4, 'top']]);
    const path = [v(4, 3, 'bottom'), v(5, 4, 'top')];
    expect(extendPath(knight, [path[0]], path[1], state)).toEqual(path);
    expect(extendPath(knight, path, path[0], state)).toEqual([path[0]]);
    // The same tile's other corner is a different place
    expect(extendPath(knight, path, v(4, 4, 'bottom'), state)).not.toEqual([]);
    expect(extendPath(knight, path, knight.position, state)).toEqual([]);
  });

  it('pay only for the hex they enter', () => {
    const terrain = Array.from({ length: 9 }, () => Array(9).fill('plains'));
    terrain[4][5] = 'lake'; // costs 2
    const { state, units: [knight] } = start([['knight_questoris', 1, 4, 4, 'top']], { terrain });
    expect(getPathCost(knight, [v(4, 3, 'bottom')], state)).toBe(2);
    expect(getPathCost(knight, [v(4, 3, 'bottom'), v(5, 4, 'top')], state)).toBe(3); // keeps the lake
    expect(getPathCost(knight, [v(3, 3, 'bottom')], state)).toBe(1);
  });

  it('trample enemies they step over, and crush buildings they step on', () => {
    const { state, units: [knight, enemy], buildings: [city] } = start(
      [['knight_questoris', 1, 4, 4, 'top'], ['predator_tank', 2, 5, 4], ['scout_squad', 2, 8, 8]],
      { buildings: [{ buildingType: 'city', position: p(5, 2), owner: 2 }] });
    // Over the enemy at (5,4), then off it again onto the city at (5,2)
    const path = [v(4, 3, 'bottom'), v(5, 4, 'top'), v(5, 2, 'bottom')];
    expect(isLegalPath(knight, path.slice(0, 2), state)).toBe(false); // can't stop on the enemy
    move(knight, path);
    expect(knight.position).toEqual(path[2]);
    expect(enemy.currentHp).toBe(enemy.maxHp - Math.round(enemy.maxHp * 0.1));
    expect(city.hp).toBe(city.maxHp - 2);
    expect(knight.supply).toBe(60 - 3);
  });

  it('measure range from the nearest of their hexes', () => {
    const { state, units: [knight] } = start([
      ['knight_gallant', 1, 4, 4, 'top'], ['scout_squad', 2, 5, 4], ['scout_squad', 2, 2, 3], ['scout_squad', 2, 6, 4],
    ]);
    const sword = unitRegistry.get('knight_gallant')!.weapons.special!;
    expect(keys(getValidTargets(knight, sword, knight.position, state).map(u => u.position))).toEqual(['2,3', '5,4']);
  });
});

describe('Hex Proving Grounds', () => {
  /** Everywhere a unit could get to over many turns, with the board to itself */
  function roam(definitionId: string) {
    const map = hexRange as unknown as MapData;
    gameEngine.initialize({ ...map, units: map.units.filter(u => u.definitionId === definitionId && u.owner === 1) });
    const state = gameEngine.getState()!;
    const [unit] = state.units.values();
    const seen = new Map([[positionKey(unit.position), unit.position]]);
    for (const from of seen.values()) { // grows as it goes
      for (const to of getReachableTiles({ ...unit, position: from }, state)) seen.set(positionKey(to), to);
    }
    return [...seen.values()];
  }

  it('lets every unit cross the river', () => {
    for (const id of new Set(hexRange.units.map(u => u.definitionId))) {
      expect(roam(id).some(pos => pos.x >= 10), id).toBe(true);
    }
  });

  it('is the same for both sides', () => {
    const mirror = ({ x, y, ...rest }: Position) => positionKey({ x: hexRange.width - 1 - (y % 2) - x, y, ...rest });
    for (const row of hexRange.terrain.keys()) {
      const last = hexRange.width - 1 - (row % 2);
      for (let x = 0; x <= last; x++) expect(hexRange.terrain[row][x]).toBe(hexRange.terrain[row][last - x]);
    }
    const side = (owner: number, at: (pos: Position) => string) => (hexRange.units as MapData['units'])
      .filter(u => u.owner === owner).map(u => `${u.definitionId} ${at(u.position)}`).sort();
    expect(side(2, positionKey)).toEqual(side(1, mirror));
  });
});

describe('the Strider', () => {
  it('wades rivers and walks over mountains, where tanks are stuck', () => {
    const terrain = Array.from({ length: 9 }, () => Array(9).fill('plains'));
    terrain[4][5] = 'river';
    terrain[4][6] = 'mountain';
    const { state, units: [strider, tank] } = start([['strider', 1, 4, 4], ['predator_tank', 1, 4, 5]], { terrain });
    expect(getPathCost(strider, [p(5, 4), p(6, 4)], state)).toBe(3);
    expect(getPathCost(tank, [p(5, 4)], state)).toBeNull();
  });
});
