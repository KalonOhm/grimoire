// The game rules on a hex map. The grid itself is tested in grid.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import terrainData from '../../data/terrain/terrain.json';
import unitData from '../../data/units/space_marines.json';
import { getValidTargets } from './combat';
import { gameEngine } from './engine';
import { positionKey } from './grid';
import { loadAllData } from './loader';
import { findPath, getReachableTiles, isLegalPath } from './movement';
import { mapRegistry, terrainRegistry, unitRegistry } from './registry';
import { MapData, PlayerId, Position, TerrainType, UnitDefinition } from './types';

for (const t of terrainData) terrainRegistry.register(t as unknown as TerrainType);
for (const u of unitData) unitRegistry.register(u as unknown as UnitDefinition);

const p = (x: number, y: number): Position => ({ x, y });
const keys = (positions: Position[]) => positions.map(positionKey).sort();

type Placement = [definitionId: string, owner: PlayerId, x: number, y: number];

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
    units: units.map(([definitionId, owner, x, y]) => ({ definitionId, owner, position: p(x, y) })),
    ...extra,
  };
}

function start(units: Placement[], extra: Partial<MapData> = {}) {
  gameEngine.initialize(hexMap(units, extra));
  const state = gameEngine.getState()!;
  return { state, units: [...state.units.values()] };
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

  it('rejects unknown grid types, and Knights on hexes', async () => {
    const good = hexMap([]);
    const { warnings } = await load(
      good,
      { ...good, id: 'typo', gridType: 'hexagon' },
      { ...hexMap([['knight_questoris', 1, 2, 2]]), id: 'knights' }
    );
    expect(warnings).toEqual([
      'typo: unknown gridType "hexagon"',
      "knights: knight_questoris can't be used on a hex map yet",
    ]);
  });
});
