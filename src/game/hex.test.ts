// The game rules on a hex map. The grid itself is tested in grid.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import hexRange from '../../data/maps/hex_range.json';
import crucible from '../../data/maps/skirmish_1.json';
import weighingGround from '../../data/maps/weighing_ground.json';
import terrainData from '../../data/terrain/terrain.json';
import ballast from '../../data/units/ballast.json';
import unmoored from '../../data/units/unmoored.json';
import { getValidTargets } from './combat';
import { gameEngine } from './engine';
import { distance, hexesAround, inBounds, positionKey } from './grid';
import { loadAllData } from './loader';
import { getUnitTiles } from './footprint';
import { extendPath, findPath, getPathCost, getReachableTiles, isLegalPath, planMoveEffects } from './movement';
import { mapRegistry, terrainRegistry, unitRegistry } from './registry';
import { isUnitVisible, updateVision } from './vision';
import { HexCorner, MapData, PlayerId, Position, TerrainType, UnitDefinition } from './types';

const unitData = [...ballast, ...unmoored];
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

const move = (unit: { instanceId: string }, path: Position[]) => {
  gameEngine.selectUnit(unit.instanceId);
  gameEngine.showMovePreview();
  gameEngine.executeMove(path);
};

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

// The six tiles around (4,4) (an even row) and around (4,3) (an odd one)
const AROUND_EVEN = ['3,3', '3,4', '3,5', '4,3', '4,5', '5,4'];
const AROUND_ODD = ['3,3', '4,2', '4,4', '5,2', '5,3', '5,4'];

describe('playing on a hex map', () => {
  it('reaches a hexagon of tiles, each by a legal path', () => {
    const { state, units: [scout] } = start([['featherweight_squad', 1, 4, 4]]);
    const reachable = getReachableTiles(scout, state);
    const n = unitRegistry.get('featherweight_squad')!.movement.points;
    expect(n).toBe(4);
    expect(reachable).toHaveLength(3 * n * n + 3 * n); // everything but its own tile
    for (const to of reachable) {
      expect(isLegalPath(scout, findPath(scout, to, state)!, state), positionKey(to)).toBe(true);
    }
  });

  it('walks a drawn path across odd and even rows', () => {
    const { units: [scout] } = start([['featherweight_squad', 1, 4, 4]]);
    gameEngine.selectUnit(scout.instanceId);
    gameEngine.showMovePreview();
    gameEngine.executeMove([p(4, 5), p(5, 6), p(5, 7)]);
    expect(scout.position).toEqual(p(5, 7));
    expect(scout.supply).toBe(unitRegistry.get('featherweight_squad')!.supply - 3);
  });

  it('refuses a step that would only be next door on the other kind of row', () => {
    const { state, units: [scout] } = start([['featherweight_squad', 1, 4, 4]]);
    expect(isLegalPath(scout, [p(3, 5)], state)).toBe(true);
    expect(isLegalPath(scout, [p(5, 5)], state)).toBe(false);
  });

  it('sees a hexagon of tiles in the fog', () => {
    const { state } = start([['plumbliner_squad', 1, 4, 4]], { fogOfWar: true });
    const n = Math.min(unitRegistry.get('plumbliner_squad')!.vision, 4);
    expect(state.visibleTiles.size).toBe(3 * n * n + 3 * n + 1);
  });

  it('reaches all six neighbours with a melee weapon, and nothing further', () => {
    for (const [y, around] of [[4, AROUND_EVEN], [3, AROUND_ODD]] as const) {
      const foes: Placement[] = [];
      for (let fy = 1; fy <= 7; fy++) {
        for (let fx = 1; fx <= 7; fx++) if (fx !== 4 || fy !== y) foes.push(['featherweight_squad', 2, fx, fy]);
      }
      const { state, units: [attacker] } = start([['plumbliner_squad', 1, 4, y], ...foes]);
      const melee = { ...unitRegistry.get('plumbliner_squad')!.weapons.auxiliary, min_range: 1, max_range: 1 };
      const targets = getValidTargets(attacker, melee, attacker.position, state);
      expect(keys(targets.map(t => t.position))).toEqual(around);
    }
  });

  it('spawns on, repairs and resupplies all six tiles around a building', () => {
    const factory = { buildings: [{ buildingType: 'factory' as const, position: p(4, 4), owner: 1 as const }] };
    const empty = start([['featherweight_squad', 1, 0, 0]], factory);
    const [building] = empty.state.buildings.values();
    expect(keys(gameEngine.getSpawnTiles(building.id, 'featherweight_squad'))).toEqual(AROUND_EVEN);

    const ring = AROUND_EVEN.map(k => k.split(',').map(Number));
    const { state, units } = start([
      ...ring.map(([x, y]): Placement => ['featherweight_squad', 1, x, y]),
      ['featherweight_squad', 1, 5, 5], // next door only if this were an odd row
      ['featherweight_squad', 2, 0, 0],
    ], factory);
    for (const unit of units) unit.supply = 1;
    state.players[1].resources = 100000;
    gameEngine.endTurn();
    gameEngine.endTurn();
    const full = unitRegistry.get('featherweight_squad')!.supply;
    expect(units.slice(0, 7).map(u => u.supply)).toEqual([full, full, full, full, full, full, 1]);
  });
});

describe('loading maps', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Load the game data with these as the only maps */
  async function load(...maps: unknown[]) {
    const files: Record<string, unknown> = {
      '/data/terrain/terrain.json': terrainData,
      '/data/units/index.json': ['ballast.json', 'unmoored.json'],
      '/data/units/ballast.json': ballast,
      '/data/units/unmoored.json': unmoored,
      '/data/maps/index.json': maps.map((_, i) => `${i}.json`),
    };
    maps.forEach((map, i) => (files[`/data/maps/${i}.json`] = map));
    vi.stubGlobal('fetch', async (url: string) => ({ ok: true, json: async () => files[url] }));
    return loadAllData();
  }

  it('accepts hex maps and maps without a gridType', async () => {
    const hex = hexMap([['featherweight_squad', 1, 0, 0]]);
    const { gridType: _, ...plain } = { ...hex, id: 'plain' };
    expect(await load(hex, plain)).toEqual({ success: true, errors: [], warnings: [] });
    expect(mapRegistry.get('hex')?.gridType).toBe('hex');
  });

  it('accepts the hex maps in the game', async () => {
    expect((await load(hexRange, weighingGround, crucible)).warnings).toEqual([]);
  });

  it('keeps the Colossus off square maps', async () => {
    const square = { ...hexMap([['colossus', 1, 4, 4]]), id: 'square', gridType: 'square' };
    expect((await load(square, hexMap([]))).warnings).toEqual(['square: colossus can only be used on hex maps']);
  });

  it('rejects unknown grid types, and corners missing or out of place', async () => {
    const good = hexMap([]);
    const { warnings } = await load(
      good,
      { ...good, id: 'typo', gridType: 'hexagon' },
      { ...hexMap([['tollman', 1, 2, 2]]), id: 'giants' },
      { ...hexMap([['featherweight_squad', 1, 2, 2, 'top']]), id: 'scouts' },
      { ...hexMap([['tollman', 1, 2, 0, 'top']]), id: 'edge' },
      { ...hexMap([['tollman', 1, 2, 2, 'top']]), id: 'fine' }
    );
    expect(warnings).toEqual([
      'typo: unknown gridType "hexagon"',
      'giants: tollman at (2,2) needs a corner, "top" or "bottom"',
      "scouts: featherweight_squad at (2,2,top) can't have a corner",
      'edge: unit tollman at (2,0,top) goes off the map',
      'edge: unit tollman at (2,0,top) goes off the map',
    ]);
  });
});

describe('three-hex units', () => {
  it('flip from pointing down to pointing up, keeping two hexes', () => {
    const { state, units: [giant] } = start([['tollman', 1, 4, 4, 'top'], ['featherweight_squad', 2, 8, 8]]);
    expect(keys(getUnitTiles(giant))).toEqual(['3,3', '4,3', '4,4']);
    // One step down-right: out of the top-left hex, into the one right of the lowest
    move(giant, [v(4, 3, 'bottom')]);
    expect(giant.position).toEqual(v(4, 3, 'bottom'));
    expect(keys(getUnitTiles(giant))).toEqual(['4,3', '4,4', '5,4']);
    const held = state.map.flat().filter(t => t.content.type === 'unit' && t.content.unitId === giant.instanceId);
    expect(keys(held)).toEqual(['4,3', '4,4', '5,4']);
  });

  it('move one corner per point, each by a legal path', () => {
    const { state, units: [giant] } = start([['tollman', 1, 4, 4, 'top']]);
    const reachable = getReachableTiles(giant, state);
    expect(reachable.every(r => r.corner)).toBe(true);
    expect(new Set(reachable.map(positionKey)).size).toBe(reachable.length);
    // Corners 1, 2, 3 and 4 steps away on an open board: 3 + 6 + 9 + 12
    expect(reachable).toHaveLength(30);
    for (const to of reachable) {
      expect(isLegalPath(giant, findPath(giant, to, state)!, state), positionKey(to)).toBe(true);
    }
    expect(findPath(giant, v(6, 4, 'top'), state)).toHaveLength(4); // 2 hexes to the side
    expect(isLegalPath(giant, [v(5, 4, 'top')], state)).toBe(false); // not an edge away
  });

  it('follow the cursor from corner to corner', () => {
    const { state, units: [giant] } = start([['tollman', 1, 4, 4, 'top']]);
    const path = [v(4, 3, 'bottom'), v(5, 4, 'top')];
    expect(extendPath(giant, [path[0]], path[1], state)).toEqual(path);
    expect(extendPath(giant, path, path[0], state)).toEqual([path[0]]);
    // The same tile's other corner is a different place
    expect(extendPath(giant, path, v(4, 4, 'bottom'), state)).not.toEqual([]);
    expect(extendPath(giant, path, giant.position, state)).toEqual([]);
  });

  it('pay only for the hex they enter', () => {
    const terrain = Array.from({ length: 9 }, () => Array(9).fill('plains'));
    terrain[4][5] = 'lake'; // costs 2
    const { state, units: [giant] } = start([['tollman', 1, 4, 4, 'top']], { terrain });
    expect(getPathCost(giant, [v(4, 3, 'bottom')], state)).toBe(2);
    expect(getPathCost(giant, [v(4, 3, 'bottom'), v(5, 4, 'top')], state)).toBe(3); // keeps the lake
    expect(getPathCost(giant, [v(3, 3, 'bottom')], state)).toBe(1);
  });

  it('trample enemies they step over, and crush buildings they step on', () => {
    const { state, units: [giant, enemy], buildings: [city] } = start(
      [['tollman', 1, 4, 4, 'top'], ['iron_sow', 2, 5, 4], ['featherweight_squad', 2, 8, 8]],
      { buildings: [{ buildingType: 'city', position: p(5, 2), owner: 2 }] });
    // Over the enemy at (5,4), then off it again onto the city at (5,2)
    const path = [v(4, 3, 'bottom'), v(5, 4, 'top'), v(5, 2, 'bottom')];
    expect(isLegalPath(giant, path.slice(0, 2), state)).toBe(false); // can't stop on the enemy
    move(giant, path);
    expect(giant.position).toEqual(path[2]);
    expect(enemy.currentHp).toBe(enemy.maxHp - Math.round(enemy.maxHp * 0.1));
    expect(city.hp).toBe(city.maxHp - 2);
    expect(giant.supply).toBe(60 - 3);
  });

  it('measure range from the nearest of their hexes', () => {
    const { state, units: [giant] } = start([
      ['sexton', 1, 4, 4, 'top'], ['featherweight_squad', 2, 5, 4], ['featherweight_squad', 2, 2, 3], ['featherweight_squad', 2, 6, 4],
    ]);
    const sword = unitRegistry.get('sexton')!.weapons.special!;
    expect(keys(getValidTargets(giant, sword, giant.position, state).map(u => u.position))).toEqual(['2,3', '5,4']);
  });
});

describe.each([hexRange, weighingGround, crucible])('the map $name', mapFile => {
  /** Everywhere a unit could get to over many turns, with the board to itself */
  function roam(definitionId: string) {
    const map = mapFile as unknown as MapData;
    gameEngine.initialize({ ...map, units: map.units.filter(u => u.definitionId === definitionId && u.owner === 1) });
    const state = gameEngine.getState()!;
    const [unit] = state.units.values();
    const seen = new Map([[positionKey(unit.position), unit.position]]);
    for (const from of seen.values()) { // grows as it goes
      for (const to of getReachableTiles({ ...unit, position: from }, state)) seen.set(positionKey(to), to);
    }
    return [...seen.values()];
  }

  it('lets every unit get to the other side', () => {
    for (const id of new Set(mapFile.units.map(u => u.definitionId))) {
      expect(roam(id).some(pos => pos.x >= mapFile.width * 0.65), id).toBe(true);
    }
  });

  it('is the same for both sides', () => {
    const { width, height, terrain } = mapFile;
    // Armies facing each other across the map are mirrored; from opposite corners, turned half way round
    const turned = mapFile === crucible;
    const opposite = ({ x, y, ...rest }: Position): Position =>
      ({ x: width - 1 - (y % 2) - x, y: turned ? height - 1 - y : y, ...rest });
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width - (y % 2); x++) {
        const o = opposite(p(x, y));
        expect(terrain[o.y][o.x], `${x},${y}`).toBe(terrain[y][x]);
      }
    }
    const { units, buildings } = mapFile as unknown as MapData;
    const army = (owner: number, at: (pos: Position) => Position) =>
      units.filter(u => u.owner === owner).map(u => `${u.definitionId} ${positionKey(at(u.position))}`).sort();
    expect(army(2, pos => pos)).toEqual(army(1, opposite));
    const owned = (at: (pos: Position) => Position, swap: boolean) => buildings
      .map(b => `${b.buildingType} ${b.owner && swap ? 3 - b.owner : b.owner} ${positionKey(at(b.position))}`).sort();
    expect(owned(opposite, true)).toEqual(owned(pos => pos, false));
  });
});

describe('The Crucible', () => {
  it('starts with neither army in sight of the other', () => {
    gameEngine.initialize(crucible as unknown as MapData);
    const state = gameEngine.getState()!;
    for (const player of [1, 2] as const) {
      state.activePlayer = player;
      updateVision(state);
      expect([...state.units.values()].filter(u => u.owner !== player && isUnitVisible(u, state))).toEqual([]);
    }
  });
});

describe('the Strider', () => {
  it('wades rivers and walks over mountains, where tanks are stuck', () => {
    const terrain = Array.from({ length: 9 }, () => Array(9).fill('plains'));
    terrain[4][5] = 'river';
    terrain[4][6] = 'mountain';
    const { state, units: [strider, tank] } = start([['strider', 1, 4, 4], ['iron_sow', 1, 4, 5]], { terrain });
    expect(getPathCost(strider, [p(5, 4), p(6, 4)], state)).toBe(3);
    expect(getPathCost(tank, [p(5, 4)], state)).toBeNull();
  });
});

describe('the Colossus', () => {
  const at = (x: number, y: number) => keys([p(x, y), ...hexesAround(p(x, y))]);

  it('covers a hex and the six around it, on odd and even rows', () => {
    for (const y of [3, 4]) {
      const { state, units: [colossus] } = start([['colossus', 1, 4, y]]);
      expect(keys(getUnitTiles(colossus))).toEqual(at(4, y));
      const held = state.map.flat().filter(t => t.content.type === 'unit');
      expect(keys(held)).toEqual(at(4, y));
    }
  });

  it('moves two hexes by its centre, staying on the board', () => {
    const { state, units: [colossus] } = start([['colossus', 1, 4, 4]]);
    expect(getReachableTiles(colossus, state)).toHaveLength(18); // rings of 6 and 12
    const corner = start([['colossus', 1, 1, 1]]);
    for (const pos of getReachableTiles(corner.units[0], corner.state)) {
      expect(hexesAround(pos).every(t => inBounds(t, corner.state.grid)), positionKey(pos)).toBe(true);
    }
  });

  it('pays for the worst of the three hexes it enters', () => {
    const terrain = Array.from({ length: 9 }, () => Array(9).fill('plains'));
    terrain[4][6] = 'lake'; // costs 2
    terrain[4][2] = 'impassable';
    const { state, units: [colossus] } = start([['colossus', 1, 4, 4]], { terrain });
    expect(getPathCost(colossus, [p(5, 4)], state)).toBe(2);
    expect(getPathCost(colossus, [p(4, 3)], state)).toBe(1);
    expect(getPathCost(colossus, [p(3, 4)], state)).toBeNull();
  });

  it('shoves small units out from under it, hurting only enemies', () => {
    const { state, units: [colossus, enemy, friend] } = start(
      [['colossus', 1, 2, 4], ['iron_sow', 2, 4, 4], ['plumbliner_squad', 1, 4, 5], ['featherweight_squad', 2, 8, 8]]);
    enemy.capturingBuildingId = 'somewhere';
    expect(getReachableTiles(colossus, state)).toContainEqual(p(4, 4));
    move(colossus, [p(3, 4), p(4, 4)]);
    expect(colossus.position).toEqual(p(4, 4));
    expect(enemy.currentHp).toBe(enemy.maxHp * 0.75);
    expect(enemy.capturingBuildingId).toBeNull();
    expect(friend.currentHp).toBe(friend.maxHp);
    // Everyone stands on their own tiles, and the map agrees
    const all = [...state.units.values()].flatMap(u => getUnitTiles(u).map(t => [positionKey(t), u.instanceId]));
    expect(new Set(all.map(([key]) => key)).size).toBe(all.length);
    for (const [key, id] of all) {
      const [x, y] = key.split(',').map(Number);
      expect(state.map[y][x].content).toEqual({ type: 'unit', unitId: id });
    }
    expect(distance(friend.position, p(4, 5), state.grid)).toBeLessThanOrEqual(2);
  });

  it('does exactly what the preview says, pushing units straight out', () => {
    const { state, units } = start([
      ['colossus', 1, 2, 4], ['iron_sow', 2, 4, 4], ['plumbliner_squad', 1, 5, 4], ['featherweight_squad', 2, 4, 3],
      ['thrown_anvil', 2, 3, 5], ['featherweight_squad', 2, 8, 8]]);
    const [colossus, under, right, weak, flyer] = units;
    // 75 HP, 25% of which rounds to 19
    weak.currentHp = 19;
    const path = [p(3, 4), p(4, 4)];
    const plan = planMoveEffects(colossus, path, state, 'known');
    expect(plan.trampled.map(t => [t.unit, t.damage, t.destroyed])).toEqual(
      expect.arrayContaining([[under, 30, false], [weak, 19, true]]));
    expect(plan.trampled).toHaveLength(2); // not the friend or the flyer
    expect(plan.shoved.map(s => s.unit)).toEqual(expect.arrayContaining([under, right, flyer]));
    expect(plan.shoved).toHaveLength(3); // the dead don't need moving
    expect(plan.shoved.find(s => s.unit === right)!.to).toEqual(p(6, 4));
    expect(under.currentHp).toBe(under.maxHp); // only a plan

    const hp = new Map(plan.trampled.map(t => [t.unit, t.unit.currentHp - t.damage]));
    move(colossus, path);
    for (const { unit, to } of plan.shoved) expect(unit.position).toEqual(to);
    expect(under.currentHp).toBe(hp.get(under));
    expect(state.units.has(weak.instanceId)).toBe(false);
  });

  it("doesn't give away hidden enemies in the preview", () => {
    const terrain = Array.from({ length: 9 }, () => Array(9).fill('plains'));
    terrain[4][6] = 'forest';
    const { state, units: [colossus, hidden] } = start(
      [['colossus', 1, 3, 4], ['plumbliner_squad', 2, 6, 4]], { terrain, fogOfWar: true });
    const path = [p(4, 4), p(5, 4)];
    expect(planMoveEffects(colossus, path, state, 'known')).toEqual({ trampled: [], shoved: [], crushedBuildingIds: [] });
    move(colossus, path);
    expect(colossus.position).toEqual(p(5, 4));
    expect(hidden.position).toEqual(p(7, 4));
    expect(hidden.currentHp).toBe(75);
  });

  it("can't stop on other big units", () => {
    const { state, units: [colossus] } = start([['colossus', 1, 2, 4], ['tollman', 1, 5, 4, 'top']]);
    expect(getReachableTiles(colossus, state)).not.toContainEqual(p(4, 4));
  });

  it('crushes every building it steps on, once', () => {
    const { units: [colossus], buildings: [city] } = start([['colossus', 1, 2, 4], ['featherweight_squad', 2, 8, 8]],
      { buildings: [{ buildingType: 'city', position: p(4, 4), owner: 2 }] });
    move(colossus, [p(3, 4), p(4, 4)]);
    expect(colossus.position).toEqual(p(4, 4));
    expect(city.hp).toBe(city.maxHp - 5);
  });

  it('measures range from its edge, leaving a gap its gun cannot cover', () => {
    const { state, units: [colossus] } = start(
      [['colossus', 1, 2, 4], ['iron_sow', 2, 4, 4], ['iron_sow', 2, 5, 4], ['iron_sow', 2, 6, 4]]);
    const { auxiliary, special } = unitRegistry.get('colossus')!.weapons;
    const hit = (w: typeof auxiliary) => keys(getValidTargets(colossus, w, colossus.position, state).map(u => u.position));
    expect(hit(auxiliary)).toEqual(['4,4']);
    expect(hit(special!)).toEqual(['6,4']);
  });
});

describe('the Skimmer', () => {
  it('glides over water, enemies and buildings, and can stop on deep water', () => {
    const terrain = Array.from({ length: 9 }, () => Array(9).fill('plains'));
    terrain[4][4] = 'abyssal';
    const { state, units: [skimmer] } = start([['skimmer', 1, 1, 4], ['iron_sow', 2, 2, 4]],
      { terrain, buildings: [{ buildingType: 'city', position: p(3, 4), owner: 2 }] });
    expect(getPathCost(skimmer, [p(2, 4), p(3, 4), p(4, 4)], state)).toBe(3);
    const reachable = getReachableTiles(skimmer, state);
    expect(reachable).toContainEqual(p(4, 4));
    expect(reachable).not.toContainEqual(p(2, 4));
    expect(reachable).not.toContainEqual(p(3, 4));
  });

  it('can be hurt by every unit in the game', () => {
    for (const def of unitData) {
      const weapons = Object.values(def.weapons) as { damage_vs_armor: Record<string, number> }[];
      expect(Math.max(...weapons.map(w => w.damage_vs_armor.mounted)), def.name).toBeGreaterThan(0);
    }
  });
});
