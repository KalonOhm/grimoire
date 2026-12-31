// What the biggest units can do: stepping over units, crushing buildings, and
// being too big to hide. How three hexes and flowers move is in hex.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import terrainData from '../../data/terrain/terrain.json';
import unitData from '../../data/units/ballast.json';
import { gameEngine } from './engine';
import { distance } from './grid';
import { canEndMoveOn, getMovementCost, getPathCost, getReachableTiles } from './movement';
import { terrainRegistry, unitRegistry, validateUnitDefinition } from './registry';
import { HexCorner, MapData, PlayerId, Position, TerrainType, Unit, UnitDefinition } from './types';
import { isUnitVisible } from './vision';

for (const t of terrainData) terrainRegistry.register(t as unknown as TerrainType);
for (const u of unitData) unitRegistry.register(u as unknown as UnitDefinition);

const TERRAIN: Record<string, string> = { '.': 'plains', F: 'forest', S: 'stronghold' };

type Placement = [definitionId: string, owner: PlayerId, x: number, y: number, corner?: HexCorner];
type BuildingPlacement = [buildingType: string, owner: PlayerId | null, x: number, y: number];

const p = (x: number, y: number): Position => ({ x, y });
const v = (x: number, y: number, corner: HexCorner): Position => ({ x, y, corner });

function setup(rows: string[], units: Placement[], buildings: BuildingPlacement[] = [], fogOfWar = false) {
  gameEngine.initialize({
    id: 'test',
    name: 'test',
    width: rows[0].length,
    height: rows.length,
    fogOfWar,
    terrain: rows.map(row => [...row].map(c => TERRAIN[c])),
    buildings: buildings.map(([buildingType, owner, x, y]) => ({ buildingType, owner, position: p(x, y) })),
    units: units.map(([definitionId, owner, x, y, corner]) => ({
      definitionId, owner, position: corner ? v(x, y, corner) : p(x, y),
    })),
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

// Four steps to the right for a unit standing on START. It covers (1,2), (0,1)
// and (1,1), then enters (2,2), (2,1), (3,2) and (3,1), and leaves (2,2) behind.
const START = [1, 2, 'top'] as const;
const RIGHT = [v(1, 1, 'bottom'), v(2, 2, 'top'), v(2, 1, 'bottom'), v(3, 2, 'top')];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('Giants', () => {
  it('step over units of either side, hurting only enemy ground units', () => {
    for (const [id, owner, pct] of [['iron_sow', 2, 0.1], ['iron_sow', 1, 0], ['thrown_anvil', 2, 0]] as const) {
      const { units: [giant, under] } = setup(OPEN, [['tollman', 1, ...START], [id, owner, 2, 2], ['iron_sow', 2, 7, 3]]);
      move(giant, RIGHT);
      expect(giant.position).toEqual(RIGHT[3]);
      expect(giant.hasActed).toBe(false);
      expect(under.currentHp, `${id} of player ${owner}`).toBe(under.maxHp - Math.round(under.maxHp * pct));
    }
  });

  it('cross and stop on buildings, crushing each once', () => {
    const { state, units: [giant], buildings: [city] } = setup(OPEN,
      [['tollman', 1, ...START], ['featherweight_squad', 2, 7, 3]], [['city', 2, 2, 2]]);
    expect(getReachableTiles(giant, state)).toContainEqual(RIGHT[1]);
    move(giant, RIGHT.slice(0, 2)); // onto it, and still on it after the second step
    expect(giant.position).toEqual(RIGHT[1]);
    expect(city.hp).toBe(city.maxHp - 2);
    expect(city.disrupted).toBe(true);
    expect(gameEngine.isCaptureBlocked(city.id, 2)).toBe(true);
    expect(gameEngine.isCaptureBlocked(city.id, 1)).toBe(false);
  });

  it('let infantry and jump units through, but not vehicles, on either side', () => {
    for (const owner of [1, 2] as const) {
      // The Giant fills a corridor two hexes high
      const cross = (id: string) => {
        const { state, units: [mover] } = setup(['......', '......'],
          [[id, 1, 0, 0], ['tollman', owner, 2, 1, 'top']]);
        return getPathCost(mover, [p(1, 0), p(2, 0), p(3, 0), p(4, 0)], state) !== null;
      };
      expect(cross('featherweight_squad')).toBe(true);
      expect(cross('hurled_squad')).toBe(true);
      expect(cross('thrown_anvil')).toBe(true);
      expect(cross('iron_sow')).toBe(false);
    }
  });

  it("can't hide in forest, and are revealed whole", () => {
    // The Featherweights see 3 tiles: the Giant's nearest hex, but not the one behind it
    const { state, units: [scout, giant, infantry] } = setup(['......', '...FF.', '...FF.'],
      [['featherweight_squad', 1, 0, 1], ['tollman', 2, 4, 2, 'top'], ['plumbliner_squad', 2, 3, 2]], [], true);
    expect(distance(scout.position, p(4, 1))).toBe(4);
    expect(isUnitVisible(giant, state)).toBe(true);
    expect(state.visibleTiles.has('4,1')).toBe(true);
    expect(state.visibleTiles.has('3,2')).toBe(true); // in view, but too far away to be spotted in cover
    expect(isUnitVisible(infantry, state)).toBe(false);
  });

  it("can't be built in a factory", () => {
    const { buildings: [factory] } = setup(OPEN, [['featherweight_squad', 1, 0, 0], ['featherweight_squad', 2, 7, 3]], [['factory', 1, 3, 2]]);
    const options = gameEngine.getBuildOptions(factory.id);
    const tooLarge = options.filter(o => o.reason === 'Too large for a factory').map(o => o.definition.id).sort();
    expect(tooLarge).toEqual(['bastion', 'colossus', 'sexton', 'tollman']);
  });

  it('keep their terrain costs', () => {
    const type = unitRegistry.get('tollman')!.movement.type;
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

describe('the Bastion, titanic but not striding', () => {
  const crossing = (id: string, owner: PlayerId, ...at: [number, number, HexCorner?]) => {
    const { state, units: [mover] } = setup(OPEN, [['bastion', 1, ...START], [id, owner, ...at]]);
    return getPathCost(mover, RIGHT, state) !== null;
  };

  it('passes friendly infantry, but no enemies or friendly vehicles', () => {
    expect(crossing('featherweight_squad', 1, 2, 2)).toBe(true);
    expect(crossing('featherweight_squad', 2, 2, 2)).toBe(false);
    expect(crossing('iron_sow', 1, 2, 2)).toBe(false);
    expect(crossing('tollman', 1, 3, 3, 'top')).toBe(false);
  });

  it('still crushes buildings', () => {
    const { units: [mover], buildings: [city] } = setup(OPEN,
      [['bastion', 1, ...START], ['featherweight_squad', 2, 7, 3]], [['city', 2, 2, 2]]);
    move(mover, RIGHT.slice(0, 2));
    expect(mover.position).toEqual(RIGHT[1]);
    expect(city.hp).toBe(city.maxHp - 2);
  });

  it('can be ambushed, and tramples nothing', () => {
    const { units: [mover, hidden] } = setup(['......', '......', '...S..', '......'],
      [['bastion', 1, ...START], ['plumbliner_squad', 2, 3, 2]], [], true);
    move(mover, RIGHT.slice(0, 3));
    expect(mover.position).toEqual(RIGHT[1]);
    expect(mover.hasActed).toBe(true);
    expect(hidden.currentHp).toBe(hidden.maxHp);
  });
});

describe('unit validation', () => {
  it('accepts every unit in the data, and rejects unknown or missing size rules', () => {
    for (const u of unitData) expect(validateUnitDefinition(u as unknown as UnitDefinition)).toEqual([]);
    const bad = (extra: object) =>
      validateUnitDefinition({ ...unitRegistry.get('tollman')!, ...extra } as UnitDefinition);
    expect(bad({ category: 'titanic' })).toEqual(['Unit tollman: unknown category "titanic"']);
    expect(bad({ footprint: 2 })).toEqual(['Unit tollman: unknown footprint "2"']);
    expect(bad({ keywords: ['titanic', 'stride'] })).toEqual(['Unit tollman: unknown keyword "stride"']);
    expect(bad({ keywords: ['strides'] })).toEqual(['Unit tollman: a trihex unit needs the titanic keyword']);
    const { auxiliary } = unitRegistry.get('tollman')!.weapons;
    const { mounted: _, ...rest } = auxiliary.damage_vs_armor;
    expect(bad({ weapons: { auxiliary: { ...auxiliary, damage_vs_armor: rest } } }))
      .toEqual(['Unit tollman: Great Feet has no damage for mounted']);
  });
});
