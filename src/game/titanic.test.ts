// What the biggest units can do: stepping over units, crushing buildings, and
// being too big to hide. On square maps, where Knights cover 2x2 tiles.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import terrainData from '../../data/terrain/terrain.json';
import unitData from '../../data/units/space_marines.json';
import { gameEngine } from './engine';
import { canEndMoveOn, getMovementCost, getPathCost, getReachableTiles } from './movement';
import { terrainRegistry, unitRegistry, validateUnitDefinition } from './registry';
import { MapData, PlayerId, Position, TerrainType, Unit, UnitDefinition } from './types';
import { isUnitVisible } from './vision';

for (const t of terrainData) terrainRegistry.register(t as unknown as TerrainType);
for (const u of unitData) unitRegistry.register(u as unknown as UnitDefinition);

const TERRAIN: Record<string, string> = { '.': 'plains', F: 'forest', '#': 'impassable' };

type Placement = [definitionId: string, owner: PlayerId, x: number, y: number];
type BuildingPlacement = [buildingType: string, owner: PlayerId | null, x: number, y: number];

const p = (x: number, y: number): Position => ({ x, y });

function setup(rows: string[], units: Placement[], buildings: BuildingPlacement[] = [], fogOfWar = false) {
  gameEngine.initialize({
    id: 'test',
    name: 'test',
    width: rows[0].length,
    height: rows.length,
    fogOfWar,
    terrain: rows.map(row => [...row].map(c => TERRAIN[c])),
    buildings: buildings.map(([buildingType, owner, x, y]) => ({ buildingType, owner, position: p(x, y) })),
    units: units.map(([definitionId, owner, x, y]) => ({ definitionId, owner, position: p(x, y) })),
  } as unknown as MapData);
  const state = gameEngine.getState()!;
  return { state, units: [...state.units.values()], buildings: [...state.buildings.values()] };
}

function move(unit: Unit, path: Position[]) {
  gameEngine.selectUnit(unit.instanceId);
  gameEngine.showMovePreview();
  gameEngine.executeMove(path);
}

const OPEN = ['........', '........', '........', '........'];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('Knights', () => {
  it('step over units of either side, hurting only enemy ground units', () => {
    const { units: [knight, enemy, friend, flyer] } = setup(OPEN, [
      ['knight_questoris', 1, 0, 0], ['predator_tank', 2, 2, 0], ['predator_tank', 1, 2, 1],
      ['stormtalon_gunship', 2, 3, 0],
    ]);
    move(knight, [p(1, 0), p(2, 0), p(3, 0), p(4, 0)]);
    expect(knight.position).toEqual(p(4, 0));
    expect(knight.hasActed).toBe(false);
    expect(enemy.currentHp).toBe(enemy.maxHp - Math.round(enemy.maxHp * 0.1));
    expect(friend.currentHp).toBe(friend.maxHp);
    expect(flyer.currentHp).toBe(flyer.maxHp);
  });

  it('cross and stop on buildings, crushing each once', () => {
    const { state, units: [knight], buildings: [city] } = setup(OPEN,
      [['knight_questoris', 1, 0, 0], ['scout_squad', 2, 7, 3]], [['city', 2, 2, 0]]);
    const full = city.hp;
    expect(getReachableTiles(knight, state)).toContainEqual(p(2, 0));
    move(knight, [p(1, 0), p(2, 0)]);
    expect(knight.position).toEqual(p(2, 0));
    expect(city.hp).toBe(full - 2);
    expect(city.disrupted).toBe(true);
    expect(gameEngine.isCaptureBlocked(city.id, 2)).toBe(true);
    expect(gameEngine.isCaptureBlocked(city.id, 1)).toBe(false);
  });

  it('let infantry and jump units through, but not vehicles, on either side', () => {
    for (const owner of [1, 2] as const) {
      // The Knight fills a two-tile-high corridor
      const cross = (id: string) => {
        const { state, units: [mover] } = setup(['......', '......'],
          [[id, 1, 0, 0], ['knight_questoris', owner, 1, 0]]);
        return getPathCost(mover, [p(1, 0), p(2, 0), p(3, 0)], state) !== null;
      };
      expect(cross('scout_squad')).toBe(true);
      expect(cross('assault_jump_squad')).toBe(true);
      expect(cross('stormtalon_gunship')).toBe(true);
      expect(cross('predator_tank')).toBe(false);
    }
  });

  it("can't hide in forest, and are revealed whole", () => {
    // The Scout sees 3 tiles: the near column of the Knight, but not the far one
    const { state, units: [, knight, infantry] } = setup(['...FF...', '...FF...', '...F....'],
      [['scout_squad', 1, 0, 0], ['knight_questoris', 2, 3, 0], ['intercessor_squad', 2, 3, 2]], [], true);
    state.visibleTiles.add('3,2'); // in view, but too far away to be spotted in cover
    expect(isUnitVisible(knight, state)).toBe(true);
    expect(state.visibleTiles.has('4,1')).toBe(true);
    expect(isUnitVisible(infantry, state)).toBe(false);
  });

  it("can't be built in a factory", () => {
    const { buildings: [factory] } = setup(OPEN, [['scout_squad', 1, 0, 0], ['scout_squad', 2, 7, 3]], [['factory', 1, 3, 2]]);
    const options = gameEngine.getBuildOptions(factory.id);
    const tooLarge = options.filter(o => o.reason === 'Too large for a factory').map(o => o.definition.id).sort();
    expect(tooLarge).toEqual(['knight_gallant', 'knight_questoris']);
  });

  it('keep their terrain costs', () => {
    const type = unitRegistry.get('knight_questoris')!.movement.type;
    const costs = Object.fromEntries(terrainRegistry.getAll().map(t => [t.id, getMovementCost(t.id, type)]));
    expect(costs).toMatchInlineSnapshot(`
      {
        "abyssal": null,
        "barrens": 1,
        "bridge": 1,
        "forest": 1,
        "impassable": null,
        "lake": 2,
        "mountain": 1,
        "plains": 1,
        "river": 1,
        "road": 1,
        "ruins": 1,
        "shallows": 1,
        "stronghold": 1,
        "wasteland": 1,
      }
    `);
    expect(terrainRegistry.getAll().filter(t => costs[t.id] !== null).every(t => canEndMoveOn(t.id, type))).toBe(true);
  });
});

describe('a titanic unit that does not stride', () => {
  const tank: UnitDefinition = {
    ...unitRegistry.get('predator_tank')!,
    id: 'test_super_heavy',
    footprint: 'trihex',
    keywords: ['titanic'],
    trample_damage_pct: 10, // ignored without strides
    crush_damage: 2,
  };
  beforeEach(() => unitRegistry.register(tank));

  const crossing = (id: string, owner: PlayerId) => {
    const { state, units: [mover] } = setup(OPEN, [[tank.id, 1, 0, 0], [id, owner, 2, 0]]);
    return getPathCost(mover, [p(1, 0), p(2, 0), p(3, 0)], state) !== null;
  };

  it('passes friendly infantry, but no enemies or friendly vehicles', () => {
    expect(crossing('scout_squad', 1)).toBe(true);
    expect(crossing('scout_squad', 2)).toBe(false);
    expect(crossing('predator_tank', 1)).toBe(false);
    expect(crossing('knight_questoris', 1)).toBe(false);
  });

  it('still crushes buildings', () => {
    const { units: [mover], buildings: [city] } = setup(OPEN,
      [[tank.id, 1, 0, 0], ['scout_squad', 2, 7, 3]], [['city', 2, 2, 0]]);
    move(mover, [p(1, 0), p(2, 0)]);
    expect(mover.position).toEqual(p(2, 0));
    expect(city.hp).toBe(city.maxHp - 2);
  });

  it('can be ambushed, and tramples nothing', () => {
    const { units: [mover, hidden] } = setup(['........', '....F...'],
      [[tank.id, 1, 0, 0], ['intercessor_squad', 2, 4, 1]], [], true);
    move(mover, [p(1, 0), p(2, 0), p(3, 0)]);
    expect(mover.position).toEqual(p(2, 0));
    expect(mover.hasActed).toBe(true);
    expect(hidden.currentHp).toBe(hidden.maxHp);
  });
});

describe('unit validation', () => {
  it('accepts every unit in the data, and rejects unknown or missing size rules', () => {
    for (const u of unitData) expect(validateUnitDefinition(u as unknown as UnitDefinition)).toEqual([]);
    const bad = (extra: object) =>
      validateUnitDefinition({ ...unitRegistry.get('knight_questoris')!, ...extra } as UnitDefinition);
    expect(bad({ category: 'titanic' })).toEqual(['Unit knight_questoris: unknown category "titanic"']);
    expect(bad({ footprint: 2 })).toEqual(['Unit knight_questoris: unknown footprint "2"']);
    expect(bad({ keywords: ['titanic', 'stride'] })).toEqual(['Unit knight_questoris: unknown keyword "stride"']);
    expect(bad({ keywords: ['strides'] })).toEqual(['Unit knight_questoris: a trihex unit needs the titanic keyword']);
  });
});
