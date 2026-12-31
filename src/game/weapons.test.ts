// Choosing a weapon (Tab) and the threat area shown while picking a move
import { beforeEach, describe, expect, it, vi } from 'vitest';
import terrainData from '../../data/terrain/terrain.json';
import unitData from '../../data/units/ballast.json';
import { getThreatTiles, getThreatenedTargets, weaponChoices } from './combat';
import { gameEngine } from './engine';
import { positionKey, positionsInRange } from './grid';
import { getReachableTiles } from './movement';
import { terrainRegistry, unitRegistry } from './registry';
import { GridType, MapData, PlayerId, Position, TerrainType, UnitDefinition } from './types';

for (const t of terrainData) terrainRegistry.register(t as unknown as TerrainType);
for (const u of unitData) unitRegistry.register(u as unknown as UnitDefinition);

const p = (x: number, y: number): Position => ({ x, y });
const keys = (positions: Position[]) => positions.map(positionKey).sort();

type Placement = [definitionId: string, owner: PlayerId, x: number, y: number];

/** An open 15x15 map of plains, big enough that nothing here reaches the edge */
function start(units: Placement[], gridType: GridType = 'hex') {
  const map: MapData = {
    id: 'weapons',
    name: 'weapons',
    width: 15,
    height: 15,
    gridType,
    terrain: Array.from({ length: 15 }, () => Array(15).fill('plains')),
    buildings: [],
    units: units.map(([definitionId, owner, x, y]) => ({ definitionId, owner, position: p(x, y) })),
  };
  gameEngine.initialize(map);
  const state = gameEngine.getState()!;
  return { state, units: [...state.units.values()] };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const CENTER = p(7, 7);

describe.each(['hex', 'square'] as const)('threat area on %s', gridType => {
  /** Tiles within `min`..`max` steps of the centre */
  const ring = (min: number, max: number, state: ReturnType<typeof start>['state']) => {
    const inner = new Set(keys(positionsInRange(CENTER, min - 1, state.grid)));
    return keys(positionsInRange(CENTER, max, state.grid).filter(t => !inner.has(positionKey(t))));
  };

  it('reaches move + range for weapons that fire after moving', () => {
    // Plumbliners: move 3, spike 1, rifle 1-2 (both fire after moving)
    const { state, units: [unit] } = start([['plumbliner_squad', 1, 7, 7]], gridType);
    const reach = getReachableTiles(unit, state);
    expect(keys(getThreatTiles(unit, reach, state))).toEqual(ring(0, 5, state));
    expect(keys(getThreatTiles(unit, reach, state, 'auxiliary'))).toEqual(ring(0, 4, state));
    expect(keys(getThreatTiles(unit, reach, state, 'special'))).toEqual(ring(0, 5, state));
  });

  it('reaches only from where artillery stands, outside its minimum range', () => {
    // Old Cough: missiles 3-5 can't fire after moving; crew gun 1 can
    const { state, units: [unit] } = start([['old_cough', 1, 7, 7]], gridType);
    const reach = getReachableTiles(unit, state);
    expect(keys(getThreatTiles(unit, reach, state, 'special'))).toEqual(ring(3, 5, state));
    const move = unitRegistry.get('old_cough')!.movement.points;
    expect(keys(getThreatTiles(unit, reach, state, 'auxiliary'))).toEqual(ring(0, move + 1, state));
  });

  it('drops weapons that are out of ammo', () => {
    const { state, units: [unit] } = start([['plumbliner_squad', 1, 7, 7]], gridType);
    unit.ammo = 0;
    const reach = getReachableTiles(unit, state);
    expect(keys(getThreatTiles(unit, reach, state, 'special'))).toEqual([]);
    expect(keys(getThreatTiles(unit, reach, state))).toEqual(ring(0, 4, state));
  });
});

describe('threatened targets', () => {
  it('lists visible enemies in the threat area that the weapon can damage', () => {
    // Plumbliner threat reaches 5 tiles; its weapons can't hurt aircraft
    const { state, units: [unit, near, far, flyer] } = start([
      ['plumbliner_squad', 1, 7, 7],
      ['featherweight_squad', 2, 12, 7], // 5 away
      ['featherweight_squad', 2, 13, 7], // 6 away
      ['thrown_anvil', 2, 11, 7],
    ]);
    const reach = getReachableTiles(unit, state);
    const ids = (choice?: 'auxiliary' | 'special') =>
      getThreatenedTargets(unit, reach, state, choice).map(u => u.instanceId);
    expect(ids()).toEqual([near.instanceId]);
    expect(ids('auxiliary')).toEqual([]); // the spike only reaches 4
    expect(ids()).not.toContain(far.instanceId);
    expect(ids()).not.toContain(flyer.instanceId);
  });

  it('counts artillery targets only from where it stands', () => {
    const { state, units: [unit, inRing, tooClose] } = start([
      ['old_cough', 1, 7, 7],
      ['featherweight_squad', 2, 11, 7], // 4 away: missile range
      ['featherweight_squad', 2, 8, 7], // next door: too close for missiles
    ]);
    const reach = getReachableTiles(unit, state);
    const ids = getThreatenedTargets(unit, reach, state, 'special').map(u => u.instanceId);
    expect(ids).toEqual([inRing.instanceId]);
    expect(ids).not.toContain(tooClose.instanceId);
  });
});

describe('choosing a weapon', () => {
  it('cycles auto, then each weapon, both ways, and starts on auto for each selection', () => {
    const { state, units: [unit] } = start([['plumbliner_squad', 1, 7, 7]]);
    gameEngine.selectUnit(unit.instanceId);
    expect(state.weaponChoice).toBe('auto');
    const seen = [];
    for (let i = 0; i < 4; i++) {
      gameEngine.cycleWeapon();
      seen.push(state.weaponChoice);
    }
    expect(seen).toEqual(['auxiliary', 'special', 'auto', 'auxiliary']);
    gameEngine.cycleWeapon(-1);
    expect(state.weaponChoice).toBe('auto');
    gameEngine.cycleWeapon(-1);
    expect(state.weaponChoice).toBe('special');

    gameEngine.deselectUnit();
    gameEngine.selectUnit(unit.instanceId);
    expect(state.weaponChoice).toBe('auto');
  });

  it('only offers weapons that can fire now', () => {
    const { units: [plumbliners, cough] } = start([
      ['plumbliner_squad', 1, 7, 7],
      ['old_cough', 1, 3, 3],
    ]);
    plumbliners.ammo = 0;
    expect(weaponChoices(plumbliners)).toEqual(['auto']); // only the spike left
    expect(weaponChoices(cough)).toEqual(['auto', 'auxiliary', 'special']);
    cough.hasMoved = true;
    expect(weaponChoices(cough)).toEqual(['auto']); // missiles can't fire after moving
  });

  it('attacks with the chosen weapon instead of the auto pick', () => {
    // Next to enemy infantry, auto saves ammo with the spike
    const auto = start([['plumbliner_squad', 1, 7, 7], ['plumbliner_squad', 2, 8, 7]]);
    const full = auto.units[0].ammo;
    gameEngine.selectUnit(auto.units[0].instanceId);
    gameEngine.showAttackPreviewFromCurrent();
    gameEngine.executeAttack(auto.units[1].instanceId);
    expect(auto.units[0].ammo).toBe(full);
    const knifeDamage = auto.units[1].maxHp - auto.units[1].currentHp;

    // Choosing the rifle spends ammo and hits harder
    const manual = start([['plumbliner_squad', 1, 7, 7], ['plumbliner_squad', 2, 8, 7]]);
    gameEngine.selectUnit(manual.units[0].instanceId);
    gameEngine.cycleWeapon();
    gameEngine.cycleWeapon();
    expect(manual.state.weaponChoice).toBe('special');
    gameEngine.showAttackPreviewFromCurrent();
    gameEngine.executeAttack(manual.units[1].instanceId);
    expect(manual.units[0].ammo).toBe(full - 1);
    expect(manual.units[1].maxHp - manual.units[1].currentHp).toBeGreaterThan(knifeDamage);
  });

  it('limits attack targets to the chosen weapon, and does nothing for a target it cannot reach', () => {
    // Enemy two tiles away: only the rifle reaches it
    const { state, units: [unit, enemy] } = start([['plumbliner_squad', 1, 7, 7], ['featherweight_squad', 2, 9, 7]]);
    gameEngine.selectUnit(unit.instanceId);
    gameEngine.showAttackPreviewFromCurrent();
    expect(state.attackPreview?.targets.map(t => t.unitId)).toEqual([enemy.instanceId]);

    gameEngine.cycleWeapon(); // spike
    expect(state.phase).toBe('ACTION_PREVIEW_ATTACK_FROM_CURRENT'); // stays open to Tab back
    expect(state.attackPreview?.targets).toEqual([]);
    gameEngine.executeAttack(enemy.instanceId);
    expect(enemy.currentHp).toBe(enemy.maxHp);
    expect(unit.hasActed).toBe(false);

    gameEngine.cycleWeapon(); // rifle
    expect(state.attackPreview?.targets.map(t => t.unitId)).toEqual([enemy.instanceId]);
  });
});
