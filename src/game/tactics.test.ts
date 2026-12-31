// Rules that reward position: zone of control and flanking
import { beforeEach, describe, expect, it, vi } from 'vitest';
import terrainData from '../../data/terrain/terrain.json';
import ballast from '../../data/units/ballast.json';
import unmoored from '../../data/units/unmoored.json';
import { calculateDamage, getFlankingBonus } from './combat';
import { gameEngine } from './engine';
import { findPath, getPathCost, getReachableTiles, isLegalPath } from './movement';
import { terrainRegistry, unitRegistry } from './registry';
import { HexCorner, MapData, PlayerId, Position, TerrainType, UnitDefinition } from './types';

for (const t of terrainData) terrainRegistry.register(t as unknown as TerrainType);
for (const u of [...ballast, ...unmoored]) unitRegistry.register(u as unknown as UnitDefinition);

type Placement = [definitionId: string, owner: PlayerId, x: number, y: number, corner?: HexCorner];

const p = (x: number, y: number): Position => ({ x, y });

function start(units: Placement[], extra: Partial<MapData> = {}) {
  gameEngine.initialize({
    id: 'tactics', name: 'tactics', width: 11, height: 9, buildings: [],
    terrain: Array.from({ length: 9 }, () => Array(11).fill('plains')),
    units: units.map(([definitionId, owner, x, y, corner]) => ({ definitionId, owner, position: corner ? { x, y, corner } : p(x, y) })),
    ...extra,
  });
  const state = gameEngine.getState()!;
  return { state, units: [...state.units.values()] };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('zone of control', () => {
  // Along row 4, under an enemy at (4,3) that touches (4,4) and (5,4)
  const PAST = [p(4, 4), p(5, 4), p(6, 4)];
  const cost = (id: string, enemy: string, owner: PlayerId = 2) => {
    const { state, units: [unit] } = start([[id, 1, 3, 4], [enemy, owner, 4, 3]]);
    return getPathCost(unit, PAST, state);
  };

  it('makes slipping past an enemy cost one more', () => {
    expect(cost('featherweight_squad', 'plumbliner_squad')).toBe(4);
    expect(cost('iron_sow', 'plumbliner_squad')).toBe(4);
    expect(cost('featherweight_squad', 'plumbliner_squad', 1)).toBe(3); // a friend
    expect(cost('plumbliner_squad', 'plumbliner_squad')).toBeNull(); // 3 movement isn't enough any more
  });

  it('lets units walk up to an enemy and back off for free', () => {
    const { state, units: [unit] } = start([['featherweight_squad', 1, 3, 5], ['plumbliner_squad', 2, 4, 3]]);
    expect(getPathCost(unit, [p(4, 4)], state)).toBe(1);
    expect(getPathCost(unit, [p(4, 4), p(4, 5)], state)).toBe(2);
  });

  it('is ignored by jump, hover, flying and titanic units, and not held by aircraft or giants', () => {
    for (const id of ['hurled_squad', 'skimmer', 'thrown_anvil']) expect(cost(id, 'plumbliner_squad'), id).toBe(3);
    expect(cost('featherweight_squad', 'thrown_anvil')).toBe(3);
    const { state, units: [giant] } = start([['tollman', 1, 4, 5, 'top'], ['plumbliner_squad', 2, 4, 3]]);
    expect(getPathCost(giant, [{ x: 4, y: 4, corner: 'bottom' }], state)).toBe(1);
    const small = start([['featherweight_squad', 1, 2, 4], ['tollman', 2, 4, 4, 'top']]);
    expect(getPathCost(small.units[0], [p(3, 4), p(4, 4), p(5, 4), p(6, 4)], small.state)).toBe(4); // right under it
  });

  it('agrees between the highlight, the default path and what is charged', () => {
    const { state, units: [unit] } = start([['featherweight_squad', 1, 3, 4], ['plumbliner_squad', 2, 4, 3], ['iron_sow', 2, 6, 5]]);
    for (const to of getReachableTiles(unit, state)) expect(isLegalPath(unit, findPath(unit, to, state)!, state)).toBe(true);
    const supply = unit.supply;
    gameEngine.selectUnit(unit.instanceId);
    gameEngine.showMovePreview();
    gameEngine.executeMove(PAST.slice(0, 2));
    expect(unit.position).toEqual(p(5, 4));
    expect(supply - unit.supply).toBe(3);
  });

  it('gives nothing away about hidden enemies, and never charges for them', () => {
    const terrain = Array.from({ length: 9 }, () => Array(11).fill('plains'));
    terrain[3][5] = 'forest'; // hides an enemy touching (5,4) and (6,4)
    const { state, units: [unit] } = start([['featherweight_squad', 1, 3, 4], ['plumbliner_squad', 2, 5, 3]], { terrain, fogOfWar: true });
    expect(getPathCost(unit, PAST, state)).toBe(3);
    const supply = unit.supply;
    gameEngine.selectUnit(unit.instanceId);
    gameEngine.showMovePreview();
    gameEngine.executeMove(PAST);
    expect(unit.position).toEqual(p(6, 4));
    expect(supply - unit.supply).toBe(3);
  });
});

describe('flanking', () => {
  const TARGET: Placement = ['iron_sow', 2, 5, 4];
  const AROUND: [number, number][] = [[6, 4], [4, 3], [5, 3], [4, 5], [5, 5]];
  const ring = (n: number, id = 'plumbliner_squad', owner: PlayerId = 1) =>
    AROUND.slice(0, n).map(([x, y]): Placement => [id, owner, x, y]);

  it('adds 10% for each other friendly unit touching the target, up to 30%', () => {
    const cannon = unitRegistry.get('iron_sow')!.weapons.special!;
    [0, 1, 2, 3, 4, 5].forEach(n => {
      const { state, units: [attacker, target] } = start([['iron_sow', 1, 4, 4], TARGET, ...ring(n)]);
      const bonus = Math.min(30, n * 10);
      expect(getFlankingBonus(attacker, target, state)).toBe(bonus);
      // 40 against heavy vehicles, less 10% for plains
      expect(calculateDamage(attacker, target, cannon, attacker.position, state)).toBe(Math.floor(36 * (100 + bonus) / 100));
      expect(calculateDamage(attacker, target, cannon, attacker.position, state, true)).toBe(36); // not when hitting back
    });
  });

  it('helps artillery from a distance, but ignores aircraft and enemies', () => {
    const bonus = (target: Placement, ...others: Placement[]) => {
      const { state, units: [attacker, defender] } = start([['old_cough', 1, 1, 4], target, ...others]);
      return getFlankingBonus(attacker, defender, state);
    };
    expect(bonus(TARGET, ...ring(2))).toBe(20);
    expect(bonus(TARGET, ...ring(2, 'thrown_anvil'))).toBe(0);
    expect(bonus(TARGET, ...ring(2, 'plumbliner_squad', 2))).toBe(0);
    expect(bonus(['thrown_anvil', 2, 5, 4], ...ring(2))).toBe(0);
  });

  it('counts each unit once, however many hexes touch', () => {
    const { state, units: [attacker, target] } = start(
      [['iron_sow', 1, 1, 1], ['colossus', 2, 5, 4], ['tollman', 1, 7, 4, 'top'], ['plumbliner_squad', 1, 3, 4]]);
    expect(getFlankingBonus(attacker, target, state)).toBe(20);
  });

  it('does in battle what the preview says', () => {
    const { state, units: [attacker, target] } = start([['iron_sow', 1, 4, 4], TARGET, ...ring(2)]);
    const preview = gameEngine.previewCombat(attacker.instanceId, target.instanceId)!;
    expect(preview.flankingBonus).toBe(20);
    gameEngine.selectUnit(attacker.instanceId);
    gameEngine.showAttackPreviewFromCurrent();
    gameEngine.executeAttack(target.instanceId);
    expect(target.maxHp - target.currentHp).toBe(preview.attackerDamage);
    expect(attacker.maxHp - attacker.currentHp).toBe(preview.defenderRetaliation);
    expect(state.units.size).toBe(4);
  });
});
