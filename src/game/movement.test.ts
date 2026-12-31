import { beforeEach, describe, expect, it, vi } from 'vitest';
import terrainData from '../../data/terrain/terrain.json';
import unitData from '../../data/units/ballast.json';
import { gameEngine } from './engine';
import { eventBus } from './events';
import { extendPath, findPath, getBlockedTiles, getPathCost, getReachableTiles, isLegalPath, walkPath } from './movement';
import { positionKey } from './grid';
import { terrainRegistry, unitRegistry } from './registry';
import { GameState, HexCorner, MapData, PlayerId, Position, TerrainType, Unit, UnitDefinition } from './types';

for (const t of terrainData) terrainRegistry.register(t as unknown as TerrainType);
for (const u of unitData) unitRegistry.register(u as unknown as UnitDefinition);

const TERRAIN: Record<string, string> = { '.': 'plains', F: 'forest', M: 'mountain', '#': 'impassable' };

type Placement = [definitionId: string, owner: PlayerId, x: number, y: number, corner?: HexCorner];

const p = (x: number, y: number): Position => ({ x, y });
const v = (x: number, y: number, corner: HexCorner): Position => ({ x, y, corner });
const keys = (positions: Position[]) => positions.map(positionKey).sort();

/** Start a game on a small map; the first unit listed is returned as the mover */
function setup(rows: string[], placements: Placement[], fogOfWar = true): { state: GameState; unit: Unit; units: Unit[] } {
  gameEngine.initialize({
    id: 'test',
    name: 'test',
    width: rows[0].length,
    height: rows.length,
    fogOfWar,
    terrain: rows.map(row => [...row].map(c => TERRAIN[c])),
    buildings: [],
    units: placements.map(([definitionId, owner, x, y, corner]) => ({
      definitionId, owner, position: corner ? v(x, y, corner) : p(x, y),
    })),
  } as unknown as MapData);
  const state = gameEngine.getState()!;
  const units = [...state.units.values()];
  return { state, unit: units[0], units };
}

/** Select a unit and send it along a path, as the UI does */
function move(unit: Unit, path: Position[]) {
  gameEngine.selectUnit(unit.instanceId);
  gameEngine.showMovePreview();
  gameEngine.executeMove(path);
}

// The Featherweight sees 3 tiles and moves 4; the Plumbliner hides in the forest at (3,1)
const HIDDEN_AHEAD = ['......', '...F..', '......'];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('planning', () => {
  it('has a path for every highlighted tile', () => {
    const { state, units } = setup(
      ['.......', '..F.M..', '.......', '..#....', '.......', '.......'],
      [['iron_sow', 1, 0, 0], ['featherweight_squad', 1, 1, 0], ['thrown_anvil', 1, 0, 2],
        ['tollman', 1, 1, 4, 'top'], ['plumbliner_squad', 2, 3, 0], ['old_cough', 2, 3, 2]],
      false
    );
    for (const unit of units.filter(u => u.owner === 1)) {
      const reachable = getReachableTiles(unit, state);
      expect(reachable.length).toBeGreaterThan(0);
      for (const to of reachable) {
        const path = findPath(unit, to, state);
        expect(path && isLegalPath(unit, path, state), `${unit.definitionId} to ${positionKey(to)}`).toBe(true);
      }
    }
  });

  it('goes around costly terrain when that is cheaper', () => {
    // Three plain hexes beat a forest (3 for tanks) and one plain, and a mountain can't be crossed
    for (const row of ['.F.', '.M.']) {
      const { state, unit } = setup([row, '...'], [['iron_sow', 1, 0, 0]], false);
      expect(findPath(unit, p(2, 0), state)).toEqual([p(0, 1), p(1, 1), p(2, 0)]);
    }
    const clear = setup(['...', '...'], [['iron_sow', 1, 0, 0]], false);
    expect(findPath(clear.unit, p(2, 0), clear.state)).toEqual([p(1, 0), p(2, 0)]);
  });

  it('blocks tanks with visible enemy infantry', () => {
    const { state, unit } = setup(['.......'], [['iron_sow', 1, 0, 0], ['plumbliner_squad', 2, 2, 0]], false);
    expect(keys(getReachableTiles(unit, state))).toEqual(['1,0']);
    expect(keys(getBlockedTiles(unit, state))).toEqual(['2,0']);
  });

  it('gives nothing away about hidden enemies', () => {
    const empty = setup(HIDDEN_AHEAD, [['featherweight_squad', 1, 0, 1]]);
    const without = {
      reachable: keys(getReachableTiles(empty.unit, empty.state)),
      blocked: keys(getBlockedTiles(empty.unit, empty.state)),
      path: findPath(empty.unit, p(3, 1), empty.state),
    };
    const { state, unit } = setup(HIDDEN_AHEAD, [['featherweight_squad', 1, 0, 1], ['plumbliner_squad', 2, 3, 1]]);
    expect(keys(getReachableTiles(unit, state))).toEqual(without.reachable);
    expect(keys(getBlockedTiles(unit, state))).toEqual(without.blocked);
    expect(findPath(unit, p(3, 1), state)).toEqual(without.path);
    expect(without.reachable).toContain('3,1');
  });
});

describe('drawn paths', () => {
  const OPEN = ['.....', '.....', '.....', '.....'];
  const draw = (unit: Unit, state: GameState, ...cursor: Position[]) =>
    cursor.reduce<Position[]>((path, to) => extendPath(unit, path, to, state) ?? [], []);

  it('follows the cursor instead of the shortest route', () => {
    const { state, unit } = setup(OPEN, [['featherweight_squad', 1, 0, 0]], false);
    const trail = [p(0, 1), p(0, 2), p(1, 2), p(2, 2)];
    expect(draw(unit, state, ...trail)).toEqual(trail);
    const other = [p(1, 0), p(2, 0), p(2, 1), p(2, 2)];
    expect(draw(unit, state, ...other)).toEqual(other);
  });

  it('trims when the cursor goes back, and clears on the unit itself', () => {
    const { state, unit } = setup(OPEN, [['featherweight_squad', 1, 0, 0]], false);
    expect(draw(unit, state, p(1, 0), p(2, 0), p(3, 0), p(1, 0))).toEqual([p(1, 0)]);
    expect(draw(unit, state, p(1, 0), p(2, 0), p(0, 0))).toEqual([]);
  });

  it('keeps the drawn part when the cursor skips tiles', () => {
    const { state, unit } = setup(OPEN, [['featherweight_squad', 1, 0, 0]], false);
    const path = draw(unit, state, p(0, 1), p(0, 2), p(2, 2));
    expect(path).toEqual([p(0, 1), p(0, 2), p(1, 2), p(2, 2)]);
  });

  it('falls back to the cheapest path when the trail runs out of movement', () => {
    const { state, unit } = setup(OPEN, [['featherweight_squad', 1, 0, 0]], false);
    const path = draw(unit, state, p(0, 1), p(1, 1), p(1, 0), p(2, 0), p(3, 0));
    expect(path).toEqual([p(1, 0), p(2, 0), p(3, 0)]);
  });

  it('works for Giants', () => {
    const { state, unit } = setup(['......', '......', '......', '......', '......'], [['tollman', 1, 1, 2, 'top']], false);
    const trail = [v(1, 1, 'bottom'), v(2, 2, 'top'), v(2, 1, 'bottom')];
    expect(draw(unit, state, ...trail)).toEqual(trail);
    expect(draw(unit, state, ...trail, trail[0])).toEqual([trail[0]]);
  });

  it('is what the unit walks, and survives the cursor leaving the highlight', () => {
    const { unit } = setup(OPEN, [['featherweight_squad', 1, 0, 0]], false);
    const supply = unit.supply;
    gameEngine.selectUnit(unit.instanceId);
    gameEngine.showMovePreview();
    for (const to of [p(0, 1), p(1, 1), p(1, 0), p(4, 3)]) gameEngine.updateHoverPath(to); // (4,3) is out of reach
    expect(gameEngine.getState()!.movePreview!.hoverPath).toEqual([p(0, 1), p(1, 1), p(1, 0)]);
    gameEngine.selectMoveDestination(p(1, 0));
    gameEngine.executeMove();
    expect(unit.position).toEqual(p(1, 0));
    expect(supply - unit.supply).toBe(3); // the drawn route, not the 1-step one
  });

  it('uses the cheapest path when nothing was drawn', () => {
    const { unit } = setup(OPEN, [['featherweight_squad', 1, 0, 0]], false);
    const supply = unit.supply;
    gameEngine.selectUnit(unit.instanceId);
    gameEngine.showMovePreview();
    gameEngine.selectMoveDestination(p(2, 1));
    gameEngine.executeMove();
    expect(unit.position).toEqual(p(2, 1));
    expect(supply - unit.supply).toBe(3);
  });
});

describe('submitted paths', () => {
  it('rejects illegal ones', () => {
    const { state, unit } = setup(
      ['......', '.#....'],
      [['featherweight_squad', 1, 0, 0], ['plumbliner_squad', 1, 2, 0], ['plumbliner_squad', 2, 2, 1]],
      false
    );
    const illegal: Record<string, Position[]> = {
      empty: [],
      jump: [p(1, 0), p(3, 0)],
      'not touching': [p(1, 0), p(2, 1)],
      'blocked terrain': [p(0, 1), p(1, 1)],
      'off the map': [p(-1, 0)],
      'too far': [p(1, 0), p(2, 0), p(3, 0), p(4, 0), p(5, 0)],
      'ends on a friend': [p(1, 0), p(2, 0)],
      'through an enemy': [p(1, 0), p(2, 0), p(2, 1), p(3, 1)],
    };
    for (const [name, path] of Object.entries(illegal)) {
      expect(isLegalPath(unit, path, state), name).toBe(false);
      move(unit, path);
      expect(unit.position, name).toEqual(p(0, 0));
      expect(unit.hasMoved, name).toBe(false);
      gameEngine.deselectUnit();
    }
    expect(isLegalPath(unit, [p(1, 0), p(2, 0), p(3, 0)], state)).toBe(true);
    expect(getPathCost(unit, [p(1, 0), p(2, 0), p(3, 0)], state)).toBe(4); // 1 extra for slipping past the enemy
  });

  it('does not move a unit twice', () => {
    const { unit } = setup(['.....'], [['featherweight_squad', 1, 0, 0]], false);
    move(unit, [p(1, 0)]);
    gameEngine.deselectUnit();
    gameEngine.selectUnit(unit.instanceId);
    gameEngine.executeMove([p(2, 0)]);
    expect(unit.position).toEqual(p(1, 0));
  });
});

describe('ambush', () => {
  it('stops the unit, ends its turn and only charges the steps taken', () => {
    const ambushes: Position[] = [];
    const off = eventBus.on('AMBUSHED', ({ position }) => ambushes.push(position));
    const { state, unit } = setup(HIDDEN_AHEAD, [['featherweight_squad', 1, 0, 1], ['plumbliner_squad', 2, 3, 1]]);
    const supply = unit.supply;
    move(unit, [p(1, 1), p(2, 1), p(3, 1)]);
    off();
    expect(ambushes).toEqual([p(3, 1)]);
    expect(unit.position).toEqual(p(2, 1));
    expect(supply - unit.supply).toBe(2); // not the 4 the whole path costs
    expect(unit.hasActed).toBe(true);
    expect(gameEngine.getState()!.phase).toBe('IDLE'); // not left selected with nothing to do
    expect(state.map[1][2].content).toEqual({ type: 'unit', unitId: unit.instanceId });
  });

  it('puts the unit on the last tile it can stop on', () => {
    // A friend stands right before the ambush, so the unit can't stop there
    const { state, unit } = setup(HIDDEN_AHEAD, [['featherweight_squad', 1, 0, 1], ['old_cough', 1, 2, 1], ['plumbliner_squad', 2, 3, 1]]);
    const walk = walkPath(unit, [p(1, 1), p(2, 1), p(3, 1)], state);
    expect(walk).toEqual({ steps: [p(1, 1)], cost: 1, ambushedAt: p(3, 1) });
  });

  it('lets aircraft fly over hidden ground units', () => {
    const { unit } = setup(['.....F.'], [['thrown_anvil', 1, 1, 0], ['plumbliner_squad', 2, 5, 0]]);
    move(unit, [p(2, 0), p(3, 0), p(4, 0), p(5, 0), p(6, 0)]);
    expect(unit.position).toEqual(p(6, 0));
    expect(unit.hasActed).toBe(false);
  });

  it('stops aircraft short, without an ambush, when a hidden ground unit is in the landing spot', () => {
    const { unit } = setup(['.....F.'], [['thrown_anvil', 1, 1, 0], ['plumbliner_squad', 2, 5, 0]]);
    move(unit, [p(2, 0), p(3, 0), p(4, 0), p(5, 0)]);
    expect(unit.position).toEqual(p(4, 0));
    expect(unit.hasActed).toBe(false);
    expect(gameEngine.getState()!.phase).toBe('UNIT_MOVED');
  });

  it('stops aircraft with hidden enemy aircraft', () => {
    const { unit } = setup(['.....F.'], [['thrown_anvil', 1, 1, 0], ['thrown_anvil', 2, 5, 0]]);
    move(unit, [p(2, 0), p(3, 0), p(4, 0), p(5, 0), p(6, 0)]);
    expect(unit.position).toEqual(p(4, 0));
    expect(unit.hasActed).toBe(true);
  });

  it('never stops Giants, which trample what they step on', () => {
    const { state, unit, units } = setup(
      ['......', '...F..', '......'],
      [['tollman', 1, 1, 2, 'top'], ['plumbliner_squad', 2, 3, 1]]
    );
    const enemy = units[1];
    const path = [v(1, 1, 'bottom'), v(2, 2, 'top'), v(2, 1, 'bottom'), v(3, 2, 'top')];
    expect(getReachableTiles(unit, state)).toContainEqual(path[3]); // hidden, so shown as free
    move(unit, path);
    expect(unit.position).toEqual(path[2]); // the last spot clear of the enemy
    expect(unit.hasActed).toBe(false);
    expect(enemy.currentHp).toBe(enemy.maxHp); // never stepped on, since the walk ended before it
  });
});
