import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Building, GameState, Position, Unit, WeaponChoice } from '../game/types';
import { unitRegistry } from '../game/registry';
import { gameEngine } from '../game/engine';
import { eventBus } from '../game/events';
import { getAllValidTargetsInRange, getThreatTiles, getThreatenedTargets, weaponChoices } from '../game/combat';
import { isUnitVisible } from '../game/vision';
import { getReachableTiles, planMoveEffects } from '../game/movement';
import { FLOWER_SIZE, getUnitSize, getFootprintTiles, nearestStand, getUnitTiles, footprintCenter, unitCovers, isUnitAdjacentToBuilding } from '../game/footprint';
import { Grid, PixelPoint, TILE_SIZE, boardPixelSize, isHexVertex, positionKey, samePosition, tileCorners, tilesOutline, toPixel } from '../game/grid';
import './GameBoard.css';

const PANEL_WIDTH = 120;
const PANEL_OFFSET = 40;
/** How far out the action panel starts for units covering several hexes */
const largePanelOffset = (size: number) => (size * TILE_SIZE) / 2 + 12;
/** Gap between a several-hex token and the edges of its hexes */
const TOKEN_INSET = 3.5;

const TERRAIN_COLORS: Record<string, string> = {
  plains: '#4a7c3f',
  forest: '#2d5a27',
  road: '#8b7355',
  shallows: '#3f86a8',
  lake: '#1a4d7c',
  abyssal: '#0b1f3a',
  impassable: '#3a3a3a',
  hq: '#8b0000',
  factory: '#555555',
  city: '#6b6b6b',
  ruins: '#5a4a4a',
  mountain: '#5a5a5a',
  river: '#1a4d7c',
  bridge: '#6b5335',
};

// Building terrain types that render as buildings
// Building types now come from state.buildings Map, not terrain
const getBuildingAtPosition = (buildings: Map<string, any>, x: number, y: number) => {
  for (const building of buildings.values()) {
    if (building.position.x === x && building.position.y === y) {
      return building;
    }
  }
  return null;
};



const PLAYER_COLORS = {
  1: { bg: '#4488ff', border: '#2266cc', text: '#ffffff', spent: '#88aacc', terrain: '#2a4a99' },
  2: { bg: '#ff4444', border: '#cc2222', text: '#ffffff', spent: '#cc8899', terrain: '#992222' },
  neutral: { bg: '#888888', border: '#666666', text: '#ffffff', spent: '#888888', terrain: '#555555' },
  unknown: { bg: '#444444', border: '#333333', text: '#aaaaaa', spent: '#444444', terrain: '#444444' },
};

interface GameBoardProps {
  state: GameState;
  onStateChange?: () => void;
  onTileHover?: (position: Position) => void;
  onTileLeave?: () => void;
}

/**
 * Distance between highlight stripes, in pixels. Stripes run square-on to a pair
 * of hex sides, which are TILE_SIZE apart, so this puts 3 lines across each hex.
 */
const STRIPE_SPACING = TILE_SIZE / 3;

/**
 * How far highlight stripes lean from vertical, in degrees. Pointy-top hex edges
 * run at 90° and ±30°, so at 30° the stripes run at 60° and cross the top-right
 * and bottom-left edges square-on. Squares get a true diagonal.
 */
const STRIPE_ANGLE = { hex: 30, square: 45 } as const;

/** Striped highlight fills (used from GameBoard.css as url(#id)) */
const HIGHLIGHT_STRIPES = [
  { id: 'stripes-reachable', color: 'rgba(220, 235, 255, 0.35)', width: 6, lean: 1 },
  { id: 'stripes-attack', color: 'rgba(255, 90, 90, 0.5)', width: 6, lean: 1 },
  { id: 'stripes-spawn', color: 'rgba(255, 215, 100, 0.5)', width: 6, lean: 1 },
  // Threat leans the other way (square-on to the other pair of slanted hex edges)
  { id: 'stripes-threat', color: 'rgba(150, 20, 20, 0.5)', width: 6, lean: -1 },
  { id: 'stripes-threat-target', color: 'rgba(255, 60, 60, 0.8)', width: 6, lean: -1 },
];

/** "x1,y1 x2,y2 ..." for an SVG polygon */
const svgPoints = (corners: PixelPoint[]) => corners.map(p => `${p.x},${p.y}`).join(' ');

/** A tile outline moved `px` pixels inwards (tiles are TILE_SIZE across between opposite sides) */
function insetCorners(corners: PixelPoint[], center: PixelPoint, px: number): PixelPoint[] {
  const k = 1 - px / (TILE_SIZE / 2);
  return corners.map(p => ({ x: center.x + (p.x - center.x) * k, y: center.y + (p.y - center.y) * k }));
}

/** Whether a unit covers several hexes, and so is drawn in their shape */
const coversHexes = (size: number, grid: Grid) => grid.type === 'hex' && size > 1;

/** Outline of the hexes a unit covers, slightly inset, or null if it doesn't cover several */
function hexesOutline(position: Position, size: number, grid: Grid, inset: number): PixelPoint[] | null {
  if (!coversHexes(size, grid)) return null;
  // insetCorners scales around the centre, so wider shapes need less of it for the same gap
  return insetCorners(tilesOutline(getFootprintTiles(position, size), grid), toPixel(position, grid), (inset * 2) / size);
}

/** How far above a unit's centre its token reaches */
function tokenTop(unit: Unit, grid: Grid): number {
  const size = getUnitSize(unit);
  const outline = hexesOutline(unit.position, size, grid, TOKEN_INSET);
  if (outline) {
    return toPixel(unit.position, grid).y - Math.min(...outline.map(p => p.y));
  }
  return size > 1 ? (size * TILE_SIZE - 16) / 2 : 24;
}

/** The X on a tile the mover could reach but can't stop on (orange for an enemy unit) */
function BlockedMark({ center, enemy }: { center: PixelPoint; enemy: boolean }) {
  const r = TILE_SIZE * 0.3;
  const cls = `tile-blocked-x ${enemy ? 'tile-blocked-x-enemy' : ''}`;
  return (
    <g className={cls}>
      <line x1={center.x - r} y1={center.y - r} x2={center.x + r} y2={center.y + r} />
      <line x1={center.x - r} y1={center.y + r} x2={center.x + r} y2={center.y - r} />
    </g>
  );
}

interface ArrowSize {
  /** How far from the unit's centre the arrow starts, leaving its letter and HP readable */
  start: number;
  lineWidth: number;
  headLength: number;
  headHalfWidth: number;
  /** How far the tip goes past the destination's centre, so the head sits in the middle of it */
  overshoot: number;
}

const TILE_ARROW: ArrowSize = { start: 34, lineWidth: 14, headLength: 28, headHalfWidth: 20, overshoot: 14 };
/** For steps between hex vertices, which are only 37px long */
const VERTEX_ARROW: ArrowSize = { start: 20, lineWidth: 11, headLength: 20, headHalfWidth: 15, overshoot: 10 };
/** From a unit being shoved to where it ends up: stops at the edge of the token there */
const SHOVE_ARROW: ArrowSize = { start: 8, lineWidth: 6, headLength: 14, headHalfWidth: 11, overshoot: -20 };

/** The planned move: a line through the centre of every step, ending in an arrowhead */
function MoveArrow({ points, size }: { points: PixelPoint[]; size: ArrowSize }) {
  /** `from` moved `px` pixels towards `to` (away from it if negative) */
  const towards = (from: PixelPoint, to: PixelPoint, px: number): PixelPoint => {
    const k = px / Math.hypot(to.x - from.x, to.y - from.y);
    return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
  };
  const end = points[points.length - 1];
  const beforeEnd = points[points.length - 2];
  const tip = towards(end, beforeEnd, -size.overshoot);
  const base = towards(tip, beforeEnd, size.headLength);
  // Half the width of the head, at right angles to the last step
  const side = {
    x: ((tip.y - base.y) / size.headLength) * size.headHalfWidth,
    y: (-(tip.x - base.x) / size.headLength) * size.headHalfWidth,
  };

  const line = svgPoints([towards(points[0], points[1], size.start), ...points.slice(1, -1), base]);
  const head = svgPoints([
    tip,
    { x: base.x + side.x, y: base.y + side.y },
    { x: base.x - side.x, y: base.y - side.y },
  ]);
  return (
    <>
      <polyline className="move-arrow-line" points={line} strokeWidth={size.lineWidth} />
      <polygon className="move-arrow-head" points={head} />
    </>
  );
}

interface MoveEffectMarksProps {
  shovedTo: Map<string, Position | null>;
  trampled: Map<string, { damage: number; destroyed: boolean }>;
  state: GameState;
}

/**
 * What the planned move does to other units: an arrow to a ghost of each one
 * that gets shoved, and the damage to each one that gets trampled.
 */
function MoveEffectMarks({ shovedTo, trampled, state }: MoveEffectMarksProps) {
  const ids = new Set([...shovedTo.keys(), ...trampled.keys()]);
  const boardSize = boardPixelSize(state.grid);
  const marks = [...ids].flatMap(id => {
    const unit = state.units.get(id);
    const definition = unit && unitRegistry.get(unit.definitionId);
    if (!unit || !definition) return [];
    const to = shovedTo.get(id) ?? null;
    return [{
      id,
      from: footprintCenter(unit.position, getUnitSize(unit), state.grid),
      to: to && toPixel(to, state.grid),
      label: definition.label ?? definition.name.charAt(0).toUpperCase(),
      color: PLAYER_COLORS[unit.owner].bg,
      damage: trampled.get(id)?.damage,
      destroyed: trampled.get(id)?.destroyed || (shovedTo.has(id) && !to),
    }];
  });

  return (
    <>
      <svg className="move-arrow shove-arrow" width={boardSize.width} height={boardSize.height}>
        {marks.map(({ id, from, to }) => to && <MoveArrow key={id} points={[from, to]} size={SHOVE_ARROW} />)}
      </svg>
      {marks.map(({ id, from, to, label, color, damage, destroyed }) => {
        const at = to ?? from;
        return (
          <div key={id} className="move-effect" style={{ left: at.x, top: at.y }}>
            {to && <div className="shove-ghost" style={{ borderColor: color, color }}>{label}</div>}
            {destroyed
              ? <span className="trample-kill">✕</span>
              : damage !== undefined && <span className="trample-damage">-{damage}</span>}
          </div>
        );
      })}
    </>
  );
}

/** Triangle sizes per building type: half-width and how far below the tile centre it sits */
const BUILDING_SHAPES: Record<string, { size: number; drop: number }> = {
  hq: { size: 24, drop: 2 },
  factory: { size: 18, drop: 6 },
  city: { size: 16, drop: 8 },
};

interface BuildingMarkerProps {
  building: Building;
  center: PixelPoint;
  beingCaptured: boolean;
  isFogged: boolean;
}

function BuildingMarker({ building, center, isFogged, ...props }: BuildingMarkerProps) {
  const beingCaptured = props.beingCaptured && !isFogged; // would give away a hidden enemy
  const type = building.buildingType;
  let colors = building.owner !== null ? PLAYER_COLORS[building.owner as 1 | 2] : PLAYER_COLORS.neutral;
  // Ownership of fogged buildings is unknown, except HQs
  if (isFogged && type !== 'hq') colors = PLAYER_COLORS.unknown;

  const { size, drop } = BUILDING_SHAPES[type] ?? { size: 20, drop: 4 };
  const height = size * 1.2;
  const cx = center.x;
  const cy = center.y + drop;
  const points = svgPoints([
    { x: cx, y: cy - height / 2 },
    { x: cx + size, y: cy + height / 2 },
    { x: cx - size, y: cy + height / 2 },
  ]);
  const outOfAction = (building.busy || building.disrupted) && !isFogged;

  return (
    <g
      className={`building ${beingCaptured ? 'building-being-captured' : ''} ${isFogged ? 'fogged' : ''}`}
      style={{ filter: isFogged && type === 'hq' ? 'brightness(0.5)' : undefined }}
    >
      <polygon points={points} fill={colors.bg} />
      {beingCaptured && (
        <text className="building-capture-indicator" x={cx} y={cy - height / 2 - 4}>⚑</text>
      )}
      {outOfAction && (
        <text className="building-busy-indicator" x={cx} y={cy - height / 2 - 4}>
          <title>Out of action: no income or production this turn</title>⚒
        </text>
      )}
    </g>
  );
}

/** How long Tab must be held before it shows a threat range instead of counting as a tap */
const TAB_HOLD_MS = 200;

/** Phases where Tab can change the selected unit's weapon (see GameEngine.cycleWeapon) */
const WEAPON_CHOICE_PHASES = new Set([
  'UNIT_SELECTED', 'ACTION_PREVIEW_MOVE', 'UNIT_MOVED',
  'ACTION_PREVIEW_ATTACK_FROM_CURRENT', 'ACTION_PREVIEW_ATTACK_AFTER_MOVE',
]);

/** Display name for a weapon choice, with the ammo left for weapons that use it */
function weaponChoiceLabel(unit: Unit, choice: WeaponChoice): string {
  if (choice === 'auto') return 'Auto weapon';
  const weapon = unitRegistry.get(unit.definitionId)?.weapons[choice];
  if (!weapon) return choice;
  return weapon.uses_ammo ? `${weapon.name} · ${unit.ammo} ammo` : weapon.name;
}

/** Shows the selected unit's weapon choice above it, when it has one to make */
function WeaponBadge({ unit, state }: { unit: Unit; state: GameState }) {
  if (!WEAPON_CHOICE_PHASES.has(state.phase) || unit.hasActed) return null;
  if (weaponChoices(unit).length < 2) return null;
  const size = getUnitSize(unit);
  const center = footprintCenter(unit.position, size, state.grid);
  return (
    <div
      className={`weapon-badge ${state.weaponChoice === 'auto' ? '' : 'weapon-badge-manual'}`}
      style={{ left: center.x, top: center.y - tokenTop(unit, state.grid) - 4 }}
    >
      {weaponChoiceLabel(unit, state.weaponChoice)}
      <span className="weapon-badge-key">Tab</span>
    </div>
  );
}

/** The currently selected unit, if it is a titanic (multi-tile) unit */
function selectedTitanic(s: GameState | null): Unit | null {
  if (!s?.selectedUnitId) return null;
  const unit = s.units.get(s.selectedUnitId);
  return unit && getUnitSize(unit) > 1 ? unit : null;
}

export function GameBoard({ state, onStateChange, onTileHover, onTileLeave }: GameBoardProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Titanic units move by their centre, a tile corner or the middle of a flower:
  // track where one centred nearest the cursor would stand (see nearestStand)
  const [hoveredVertex, setHoveredVertex] = useState<Position | null>(null);
  const hoveredVertexRef = useRef<Position | null>(null);

  // Briefly show where a hidden enemy ambushed a moving unit
  const [ambushAt, setAmbushAt] = useState<Position | null>(null);
  useEffect(() => eventBus.on('AMBUSHED', ({ position }) => setAmbushAt(position)), []);
  // Tab is the combat info key. Holding it shows a threat range: the selected
  // unit's for its chosen weapon, or with nothing selected, the one under the
  // cursor. A quick tap with a unit selected switches weapon instead
  // (Shift+Tab: backwards).
  const [threatKeyHeld, setThreatKeyHeld] = useState(false);
  const [hoveredTile, setHoveredTile] = useState<Position | null>(null);
  useEffect(() => {
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    const stopTimer = () => {
      if (holdTimer) clearTimeout(holdTimer);
      holdTimer = null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      e.preventDefault(); // don't move keyboard focus
      if (e.repeat || holdTimer) return;
      holdTimer = setTimeout(() => {
        holdTimer = null;
        setThreatKeyHeld(true);
      }, TAB_HOLD_MS);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      if (holdTimer) {
        // Released before it counted as a hold: a tap
        stopTimer();
        if (gameEngine.getState()?.selectedUnitId) gameEngine.cycleWeapon(e.shiftKey ? -1 : 1);
      }
      setThreatKeyHeld(false);
    };
    const onBlur = () => { // keyup is lost if the window loses focus
      stopTimer();
      setThreatKeyHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      stopTimer();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    if (!ambushAt) return;
    const timer = setTimeout(() => setAmbushAt(null), 2500);
    return () => clearTimeout(timer);
  }, [ambushAt]);
  
  const handleTileClick = useCallback((x: number, y: number) => {
    const position: Position = { x, y };
    
    const freshState = gameEngine.getState();
    
    switch (freshState?.phase) {
      case 'IDLE':
      case 'UNIT_SELECTED': {
        const tile = freshState.map[y]?.[x];
        if (!tile) return;

        if (tile.content.type === 'unit') {
          const unit = gameEngine.getUnitAt(position);
          if (unit) {
            if (unit.owner === freshState.activePlayer) {
              if (freshState.phase === 'UNIT_SELECTED' && freshState.selectedUnitId === unit.instanceId) {
                gameEngine.deselectUnit();
              } else {
                if (freshState.selectedUnitId) {
                  gameEngine.deselectUnit();
                }
                gameEngine.selectUnit(unit.instanceId);
              }
            } else if (freshState.phase === 'UNIT_SELECTED' && freshState.selectedUnitId) {
              gameEngine.showAttackPreviewFromCurrent();
              const updatedState = gameEngine.getState();
              if (updatedState?.attackPreview?.targets.some(t => t.unitId === unit.instanceId)) {
                gameEngine.executeAttack(unit.instanceId);
              }
            }
          }
        } else if (tile.content.type === 'building') {
          const building = gameEngine.getBuildingAt(position);
          if (building) {
            gameEngine.selectBuilding(building.id);
          }
        } else if (freshState.phase === 'UNIT_SELECTED') {
          gameEngine.showMovePreview();
        }
        break;
      }

      case 'ACTION_PREVIEW_BUILD': {
        const buildPreview = freshState.buildPreview;
        if (buildPreview && buildPreview.spawnTiles.some(t => t.x === x && t.y === y)) {
          gameEngine.confirmBuild(position);
        } else {
          // Clicking anywhere else goes back to the unit list
          gameEngine.cancelBuild();
        }
        break;
      }

      case 'ACTION_PREVIEW_MOVE': {
        const movePreview = freshState.movePreview;
        // Titanic units: the destination is the footprint centred on the hovered vertex
        let destination = position;
        if (selectedTitanic(freshState)) {
          destination = hoveredVertexRef.current ?? { x: -1, y: -1 };
        }
        if (movePreview && movePreview.reachableTiles.some(t => samePosition(t, destination))) {
          gameEngine.selectMoveDestination(destination);
          gameEngine.executeMove();
        } else {
          gameEngine.hideMovePreview();
        }
        break;
      }

      case 'ACTION_PREVIEW_ATTACK_FROM_CURRENT':
      case 'ACTION_PREVIEW_ATTACK_AFTER_MOVE': {
        const attackPreview = freshState.attackPreview;
        if (attackPreview) {
          const target = attackPreview.targets.find(t => {
            const targetUnit = freshState.units.get(t.unitId);
            return targetUnit ? unitCovers(targetUnit, x, y) : false;
          });
          if (target) {
            gameEngine.executeAttack(target.unitId);
          }
        }
        break;
      }
    }

    onStateChange?.();
  }, [onStateChange]);

  const handleTileEnter = useCallback((x: number, y: number) => {
    setHoveredTile({ x, y });
    onTileHover?.({ x, y });
    const s = gameEngine.getState();
    if (s?.phase === 'ACTION_PREVIEW_MOVE' && !selectedTitanic(s)) {
      gameEngine.updateHoverPath({ x, y });
    }
  }, [onTileHover]);

  const handleTileLeave = useCallback(() => {
    setHoveredTile(null);
    onTileLeave?.();
  }, [onTileLeave]);

  // Snap the cursor to the nearest place to stand while a titanic unit is moving
  const handleBoardMouseMove = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const s = gameEngine.getState();
    const titan = selectedTitanic(s);
    if (s?.phase !== 'ACTION_PREVIEW_MOVE' || !titan) {
      if (hoveredVertexRef.current) {
        hoveredVertexRef.current = null;
        setHoveredVertex(null);
      }
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const v = nearestStand({ x: e.clientX - rect.left, y: e.clientY - rect.top }, getUnitSize(titan), s.grid);
    const prev = hoveredVertexRef.current;
    if (prev && samePosition(prev, v)) return;
    hoveredVertexRef.current = v;
    setHoveredVertex(v);
    gameEngine.updateHoverPath(v);
  }, []);

  const boardSize = boardPixelSize(state.grid);
  const stripeAngle = STRIPE_ANGLE[state.grid.type];

  const movingTitanic = state.phase === 'ACTION_PREVIEW_MOVE' ? selectedTitanic(state) : null;
  const selectedUnit = state.selectedUnitId ? state.units.get(state.selectedUnitId) ?? null : null;

  // Threat view (Tab held): the tiles some attack could hit, moving first if
  // the weapon allows, and the enemies on them it could hurt.
  // - A selected unit: this turn, with its chosen weapon
  // - Nothing selected: the unit under the cursor (enemies too) on a fresh turn,
  //   with all its weapons
  // While picking a move without Tab, only the enemies in reach are shown.
  const threatZone = new Set<string>();
  const threatTargets = new Set<string>();
  let threatUnit: Unit | null = null;
  let threatAnchors: Position[] = [];
  let threatChoice: WeaponChoice = 'auto';
  if (threatKeyHeld && selectedUnit && WEAPON_CHOICE_PHASES.has(state.phase) && !selectedUnit.hasActed) {
    threatUnit = selectedUnit;
    threatChoice = state.weaponChoice;
    if (!selectedUnit.hasMoved) {
      threatAnchors = state.movePreview?.reachableTiles ?? getReachableTiles(selectedUnit, state);
    }
  } else if (threatKeyHeld && state.phase === 'IDLE' && hoveredTile) {
    const unit = gameEngine.getUnitAt(hoveredTile);
    if (unit && isUnitVisible(unit, state)) {
      threatUnit = { ...unit, hasMoved: false, hasActed: false };
      threatAnchors = getReachableTiles(threatUnit, state);
    }
  }
  if (threatUnit) {
    for (const t of getThreatTiles(threatUnit, threatAnchors, state, threatChoice)) threatZone.add(positionKey(t));
    for (const enemy of getThreatenedTargets(threatUnit, threatAnchors, state, threatChoice)) {
      for (const t of getUnitTiles(enemy)) threatTargets.add(positionKey(t));
    }
  } else if (state.phase === 'ACTION_PREVIEW_MOVE' && state.movePreview && selectedUnit) {
    const anchors = state.movePreview.reachableTiles;
    for (const enemy of getThreatenedTargets(selectedUnit, anchors, state, state.weaponChoice)) {
      for (const t of getUnitTiles(enemy)) threatTargets.add(positionKey(t));
    }
  }
  const movingSize = movingTitanic ? getUnitSize(movingTitanic) : 1;

  // Every tile the unit could end up covering
  const reachableZone = new Set<string>();
  for (const r of state.movePreview?.reachableTiles ?? []) {
    for (const t of getFootprintTiles(r, movingSize)) reachableZone.add(positionKey(t));
  }

  // Where the unit would stand if the player clicked now, and what that would do to others
  const hoveredStand = movingTitanic ? hoveredVertex : hoveredTile;
  const ghostAt = state.phase === 'ACTION_PREVIEW_MOVE' && hoveredStand &&
    state.movePreview?.reachableTiles.some(t => samePosition(t, hoveredStand))
    ? hoveredStand
    : null;
  const ghostOutline = ghostAt && insetCorners(
    tilesOutline(getFootprintTiles(ghostAt, movingSize), state.grid),
    footprintCenter(ghostAt, movingSize, state.grid),
    3 / movingSize
  );
  const ghostPath = state.movePreview?.hoverPath ?? [];
  const effects = selectedUnit && ghostAt && ghostPath.length > 0 && samePosition(ghostPath[ghostPath.length - 1], ghostAt)
    ? planMoveEffects(selectedUnit, ghostPath, state, 'known')
    : null;
  const shovedTo = new Map(effects?.shoved.map(s => [s.unit.instanceId, s.to]));
  const trampled = new Map(effects?.trampled.map(t => [t.unit.instanceId, t]));

  // Units on several hexes are outlined as one shape rather than tile by tile
  const hexesUnits = [...state.units.values()]
    .filter(u => coversHexes(getUnitSize(u), state.grid) && isUnitVisible(u, state));
  const hexesTiles = new Set(hexesUnits.flatMap(u => getUnitTiles(u).map(positionKey)));

  const isSpawnTile = (x: number, y: number) => {
    return state.buildPreview?.spawnTiles.some(t => t.x === x && t.y === y);
  };

  const isBlockedTile = (x: number, y: number) => {
    if (!state.movePreview?.blockedTiles) return false;
    return state.movePreview.blockedTiles.some(t => t.x === x && t.y === y);
  };

  const isBlockedByEnemy = (x: number, y: number): boolean => {
    if (!state.movePreview?.blockedTiles) return false;
    const blockedTile = state.movePreview.blockedTiles.find(t => t.x === x && t.y === y);
    if (!blockedTile) return false;
    const tileContent = state.map[blockedTile.y]?.[blockedTile.x]?.content;
    if (!tileContent || tileContent.type !== 'unit') return false;
    const blockingUnit = state.units.get(tileContent.unitId);
    if (!blockingUnit) return false;
    const selectedUnit = state.units.get(state.selectedUnitId || '');
    const isEnemy = blockingUnit.owner !== selectedUnit?.owner;
    return isEnemy;
  };

  const isAttackTarget = (x: number, y: number) => {
    return state.attackPreview?.targets.some(t => {
      const targetUnit = state.units.get(t.unitId);
      return targetUnit ? unitCovers(targetUnit, x, y) : false;
    });
  };

  const isSelectedUnit = (x: number, y: number) => {
    const unit = state.units.get(state.selectedUnitId || '');
    return unit ? unitCovers(unit, x, y) : false;
  };

  // Buildings some unit is part-way through capturing
  const capturedBuildingIds = new Set<string>();
  for (const u of state.units.values()) {
    if (u.capturingBuildingId) capturedBuildingIds.add(u.capturingBuildingId);
  }

  const isSelectedBuilding = (x: number, y: number) => {
    const building = state.buildings.get(state.selectedBuildingId || '');
    return building?.position.x === x && building?.position.y === y;
  };

  return (
    <div className="game-board-container" ref={containerRef}>
      <div 
        className="game-board"
        style={{
          width: boardSize.width,
          height: boardSize.height,
        }}
        onMouseMove={handleBoardMouseMove}
      >
        <svg className="board-svg" width={boardSize.width} height={boardSize.height}>
          <defs>
            {/* Diagonal stripes for highlights, so the terrain stays visible underneath.
                Laid out in board space, so stripes run on unbroken across tiles */}
            {HIGHLIGHT_STRIPES.map(({ id, color, width, lean }) => (
              <pattern
                key={id}
                id={id}
                patternUnits="userSpaceOnUse"
                width={STRIPE_SPACING}
                height={STRIPE_SPACING}
                patternTransform={`rotate(${lean * stripeAngle})`}
              >
                <rect width={width} height={STRIPE_SPACING} fill={color} />
              </pattern>
            ))}
          </defs>
          {state.map.map((row, y) =>
            row.map((tile, x) => {
              let terrainColor = TERRAIN_COLORS[tile.terrainId] || '#333333';

              // Owned buildings tint their tile in the owner's colour
              const buildingAtPos = getBuildingAtPosition(state.buildings, x, y);
              if (buildingAtPos && buildingAtPos.owner !== null) {
                terrainColor = PLAYER_COLORS[buildingAtPos.owner as 1 | 2].terrain;
              }

              const isBlocked = isBlockedTile(x, y);
              const isFogged = state.fogOfWar && !state.visibleTiles.has(positionKey(tile));
              const corners = tileCorners(tile, state.grid);
              const points = svgPoints(corners);

              // Highlights, bottom to top
              const overlays: string[] = [];
              const key = positionKey(tile);
              if (threatTargets.has(key)) overlays.push('tile-threat-target');
              else if (threatZone.has(key) && !(threatUnit && unitCovers(threatUnit, x, y))) {
                overlays.push('tile-threat');
              }
              if (reachableZone.has(key)) overlays.push('tile-reachable');
              if (isBlocked) overlays.push('tile-blocked');
              if (isAttackTarget(x, y)) overlays.push('tile-attack-target');
              if (isSpawnTile(x, y)) overlays.push('tile-spawn');

              return (
                <g
                  key={`${x}-${y}`}
                  className="tile"
                  onClick={() => handleTileClick(x, y)}
                  onMouseEnter={() => handleTileEnter(x, y)}
                  onMouseLeave={handleTileLeave}
                >
                  <polygon className="tile-terrain" points={points} fill={terrainColor} />
                  {overlays.map(o => <polygon key={o} className={`tile-overlay ${o}`} points={points} />)}
                  {isBlocked && (
                    <BlockedMark center={toPixel(tile, state.grid)} enemy={isBlockedByEnemy(x, y)} />
                  )}
                  {isFogged && <polygon className="tile-fog" points={points} />}
                  <polygon className="tile-hover" points={points} />
                </g>
              );
            })
          )}

          {/* Outlines go above every tile so neighbours can't cover them */}
          {state.map.flatMap((row, y) =>
            row.map((tile, x) => {
              if (hexesTiles.has(positionKey(tile))) return null;
              let outline: string | null = null;
              if (isSelectedUnit(x, y) || isSelectedBuilding(x, y)) outline = 'tile-outline-selected';
              else if (isSpawnTile(x, y)) outline = 'tile-outline-spawn';
              // Enemies that could be hit: their tokens cover most of the stripes
              else if (isAttackTarget(x, y) || threatTargets.has(positionKey(tile))) outline = 'tile-outline-target';
              if (!outline) return null;
              return (
                <polygon
                  key={`outline-${x}-${y}`}
                  className={`tile-outline ${outline}`}
                  points={svgPoints(insetCorners(tileCorners(tile, state.grid), toPixel(tile, state.grid), 1.5))}
                />
              );
            })
          )}

          {hexesUnits.map(unit => {
            const [tile] = getUnitTiles(unit);
            const outline = unit.instanceId === state.selectedUnitId ? 'tile-outline-selected'
              : isAttackTarget(tile.x, tile.y) || threatTargets.has(positionKey(tile)) ? 'tile-outline-target'
              : null;
            return outline && (
              <polygon
                key={`outline-${unit.instanceId}`}
                className={`tile-outline ${outline}`}
                points={svgPoints(hexesOutline(unit.position, getUnitSize(unit), state.grid, 0.75)!)}
              />
            );
          })}

          {Array.from(state.buildings.values()).map(building => (
            <BuildingMarker
              key={building.id}
              building={building}
              center={toPixel(building.position, state.grid)}
              beingCaptured={capturedBuildingIds.has(building.id)}
              isFogged={state.fogOfWar && !state.visibleTiles.has(positionKey(building.position))}
            />
          ))}
        </svg>

        {Array.from(state.units.values()).map(unit => {
          if (!isUnitVisible(unit, state)) return null;

          const definition = unitRegistry.get(unit.definitionId);
          if (!definition) return null;

          const baseColors = PLAYER_COLORS[unit.owner as 1 | 2];
          const isSpent = unit.hasActed && unit.owner === state.activePlayer;
          const colors = isSpent
            ? { 
                bg: baseColors.spent, 
                border: baseColors.spent, 
                text: '#dddddd' 
              }
            : baseColors;
          
          const letter = definition.label ?? definition.name.charAt(0).toUpperCase();
          const size = getUnitSize(unit);
          const center = footprintCenter(unit.position, size, state.grid);
          const hpValue = Math.max(1, Math.round((unit.currentHp / unit.maxHp) * 10));
          const isCapturing = (unit as any).capturingBuildingId;
          const shape = hexesOutline(unit.position, size, state.grid, TOKEN_INSET);

          return (
            <div
              key={unit.instanceId}
              data-unit-id={unit.instanceId}
              className={`unit ${shape ? `unit-hexes ${size === FLOWER_SIZE ? 'unit-flower' : ''}` : size > 1 ? 'unit-titanic' : ''} ${isSpent ? 'unit-spent' : ''} ${isCapturing ? 'unit-capturing' : ''} ${shovedTo.has(unit.instanceId) ? 'unit-shoved' : ''}`}
              style={{
                // Centre of the footprint (the centre vertex for a 2x2 unit)
                left: center.x,
                top: center.y,
                ...(size > 1 && !shape ? { width: size * TILE_SIZE - 16, height: size * TILE_SIZE - 16 } : {}),
                ...(shape ? {} : { backgroundColor: colors.bg, borderColor: colors.border }),
              }}
            >
              {shape && (
                <svg className="unit-shape">
                  <polygon
                    points={svgPoints(shape.map(p => ({ x: p.x - center.x, y: p.y - center.y })))}
                    fill={colors.bg}
                    stroke={colors.border}
                  />
                </svg>
              )}
              <span className="unit-letter" style={{ color: colors.text }}>{letter}</span>
              <span className="unit-hp" style={{ color: colors.text }}>{hpValue}</span>
              {isCapturing && <span className="capture-indicator">⚑</span>}
            </div>
          );
        })}

        {ghostOutline && (
          <svg className="move-ghost" width={boardSize.width} height={boardSize.height}>
            <polygon points={svgPoints(ghostOutline)} />
          </svg>
        )}

        {selectedUnit && state.movePreview?.hoverPath && state.movePreview.hoverPath.length > 0 && (
          <svg className="move-arrow" width={boardSize.width} height={boardSize.height}>
            {/* Titanic units move from centre vertex to centre vertex */}
            <MoveArrow
              points={[selectedUnit.position, ...state.movePreview.hoverPath]
                .map(pos => footprintCenter(pos, movingSize, state.grid))}
              size={isHexVertex(selectedUnit.position) ? VERTEX_ARROW : TILE_ARROW}
            />
          </svg>
        )}

        {effects && <MoveEffectMarks shovedTo={shovedTo} trampled={trampled} state={state} />}

        {ambushAt && (
          <div className="ambush-notice" style={{ left: toPixel(ambushAt, state.grid).x, top: toPixel(ambushAt, state.grid).y }}>
            Ambushed!
          </div>
        )}

        {selectedUnit && <WeaponBadge unit={selectedUnit} state={state} />}

        {renderActionPanel()}
      </div>
    </div>
  );
}

function ActionPanel({
  unit,
  boardWidth
}: {
  unit: Unit;
  boardWidth: number;
}) {
  const def = unitRegistry.get(unit.definitionId);
  if (!def) return null;

  const state = gameEngine.getState();
  if (!state) return null;

// Check move capability - has not moved, has supply
  const canMove = !unit.hasMoved && unit.supply > 0;

  // Check attack capability
  // After move, must check from the NEW position (unit.position is already updated in state)
  // Use both weapons to check if ANY targets exist from the current position
  const auxiliaryWeapon = def.weapons.auxiliary;
  const specialWeapon = def.weapons.special && unit.ammo > 0 ? def.weapons.special : null;
  
  // Get targets: if unit has moved, only include targets from weapons with fire_after_move: true
  const defState = gameEngine.getState();
  const allValidTargets = getAllValidTargetsInRange(unit, unit.position, defState || state, unit.hasMoved);
  const hasAnyTargets = allValidTargets.length > 0;
  
  // Check fire-after-move: check each weapon individually
  // If hasn't moved: any weapon can fire
  // If has moved: can fire if Auxiliary has fire_after_move OR Special has fire_after_move
  const canFireAfterMove = !unit.hasMoved || 
    (auxiliaryWeapon?.fire_after_move === true) || 
    (specialWeapon && specialWeapon.fire_after_move === true);
  const canAttack = hasAnyTargets && !unit.hasActed && (!unit.hasMoved || canFireAfterMove);
  const canCapture = gameEngine.canCapture();
  const canContest = gameEngine.canContest();

  const { x: unitScreenX, y: unitScreenY } = toPixel(unit.position, state.grid);

  const isRightSide = unitScreenX < boardWidth / 2;
  const size = getUnitSize(unit);
  const panelOffset = coversHexes(size, state.grid) ? largePanelOffset(size) : PANEL_OFFSET;

  let panelLeft: number;
  if (isRightSide) {
    panelLeft = unitScreenX + panelOffset;
  } else {
    panelLeft = unitScreenX - PANEL_WIDTH - panelOffset;
  }

  const panelTop = Math.max(unitScreenY, 80);

  const handleMove = () => {
    gameEngine.showMovePreview();
  };

  const handleAttack = () => {
    const currentPhase = gameEngine.getState()?.phase;
    if (currentPhase === 'UNIT_MOVED') {
      // After moving, show targets from the NEW position
      const state = gameEngine.getState();
      const selectedUnit = state?.units.get(unit.instanceId);
      if (selectedUnit) {
        gameEngine.showAttackPreviewAfterMove(selectedUnit.position);
        return;
      }
    }
    // From UNIT_SELECTED or UNIT_MOVED without fire-after-move: use current position
    gameEngine.showAttackPreviewFromCurrent();
  };

  const handleWait = () => {
    gameEngine.endUnitTurn();
  };

  const handleCapture = () => {
    const state = gameEngine.getState();
    if (!state) return;
    
    const selectedUnit = state.units.get(unit.instanceId);
    if (!selectedUnit) return;
    
    for (const building of state.buildings.values()) {
      if (building.owner === selectedUnit.owner) continue;
      // Skip buildings an enemy Giant is standing on (capture blocked)
      if (gameEngine.isCaptureBlocked(building.id, selectedUnit.owner)) continue;
      
      const isAdjacent = isUnitAdjacentToBuilding(selectedUnit, building, state.grid);
      if (isAdjacent) {
        gameEngine.executeCapture(building.id);
        return;
      }
    }
  };

  const handleContest = () => {
    const state = gameEngine.getState();
    if (!state) return;
    
    const selectedUnit = state.units.get(unit.instanceId);
    if (!selectedUnit) return;
    
    for (const building of state.buildings.values()) {
      const isAdjacent = isUnitAdjacentToBuilding(selectedUnit, building, state.grid);
      if (!isAdjacent) continue;
      
      const enemyCapturing = [...state.units.values()].find(
        u => u.owner !== selectedUnit.owner && u.capturingBuildingId === building.id
      );
      if (enemyCapturing) {
        gameEngine.executeContest(building.id);
        return;
      }
    }
  };

  const handleCancel = () => {
    gameEngine.deselectUnit();
  };

  return (
    <div
      className="action-panel"
      style={{
        position: 'absolute',
        left: panelLeft,
        top: panelTop,
        transform: 'translateY(-50%)',
      }}
    >
      {canMove && (
        <button onClick={handleMove}>Move</button>
      )}
      {canAttack && (
        <button onClick={handleAttack}>Attack</button>
      )}
      {canCapture && (
        <button onClick={handleCapture}>Capture</button>
      )}
      {canContest && (
        <button onClick={handleContest}>Contest</button>
      )}
      <button onClick={handleWait}>Wait</button>
      <button className="cancel-btn" onClick={handleCancel}>Cancel</button>
    </div>
  );
}

const BUILD_PANEL_WIDTH = 230;
/** Height of one unit in the build list, with its gap, and of everything around the list */
const BUILD_OPTION_HEIGHT = 40;
const BUILD_PANEL_EXTRA_HEIGHT = 100;

function BuildingActionPanel({
  building,
  boardWidth
}: {
  building: { id: string; buildingType: string; position: Position; owner: number | null };
  boardWidth: number;
}) {
  const state = gameEngine.getState();
  if (!state) return null;
  const isPlacing = state.phase === 'ACTION_PREVIEW_BUILD';
  const canProduce = gameEngine.canProduce(building.id);
  const options = canProduce && !isPlacing ? gameEngine.getBuildOptions(building.id) : [];
  const placingDef = isPlacing && state.buildPreview
    ? unitRegistry.get(state.buildPreview.definitionId)
    : undefined;

  const panelWidth = canProduce ? BUILD_PANEL_WIDTH : PANEL_WIDTH;
  const { x: buildingScreenX, y: buildingScreenY } = toPixel(building.position, state.grid);

  const isRightSide = buildingScreenX < boardWidth / 2;

  // While placing, keep the panel clear of the tiles next to the factory
  const offset = isPlacing ? TILE_SIZE * 1.5 + 8 : PANEL_OFFSET;

  let panelLeft: number;
  if (isRightSide) {
    panelLeft = buildingScreenX + offset;
  } else {
    panelLeft = buildingScreenX - panelWidth - offset;
  }

  // The panel is centred on the building: push it down if a long build list
  // would run off the top of the board
  const panelHeight = options.length * BUILD_OPTION_HEIGHT + BUILD_PANEL_EXTRA_HEIGHT;
  const panelTop = options.length > 0 ? Math.max(buildingScreenY, panelHeight / 2) : buildingScreenY;

  const handleCancel = () => {
    if (isPlacing) {
      gameEngine.cancelBuild();
    } else {
      gameEngine.deselectBuilding();
    }
  };

  return (
    <div
      className={`action-panel ${canProduce ? 'build-panel' : ''}`}
      style={{
        position: 'absolute',
        left: panelLeft,
        top: panelTop,
        width: canProduce ? panelWidth : undefined,
        transform: 'translateY(-50%)',
      }}
    >
      {isPlacing && placingDef && (
        <div className="build-placing">
          Place {placingDef.name}
          <span className="build-hint">Click a highlighted tile</span>
        </div>
      )}
      {options.length > 0 && <div className="build-title">Build unit</div>}
      {options.map(({ definition, canBuild, reason }) => (
        <button
          key={definition.id}
          className="build-option"
          disabled={!canBuild}
          title={reason ?? undefined}
          onClick={() => gameEngine.startBuild(definition.id)}
        >
          <span className="build-name">{definition.name}</span>
          <span className="build-cost">{definition.cost.toLocaleString()}</span>
        </button>
      ))}
      {options.length > 0 && options.every(o => !o.canBuild) && options[0].reason && (
        <div className="build-hint">{options.find(o => o.reason !== 'Not enough resources')?.reason ?? 'Not enough resources'}</div>
      )}
      <button className="cancel-btn" onClick={handleCancel}>{isPlacing ? 'Back' : 'Cancel'}</button>
    </div>
  );
}

function renderActionPanel() {
  const state = gameEngine.getState();
  if (!state) return null;

  const phase = state.phase;
  
  // Unit action panel
  if (phase === 'UNIT_SELECTED' || phase === 'UNIT_MOVED') {
    const selectedUnitId = state.selectedUnitId;
    if (!selectedUnitId) return null;

    const unit = state.units.get(selectedUnitId);
    if (!unit || unit.hasActed) return null;

    const boardWidth = boardPixelSize(state.grid).width;
    return <ActionPanel unit={unit} boardWidth={boardWidth} />;
  }
  
  // Building action panel
  if (phase === 'BUILDING_SELECTED' || phase === 'ACTION_PREVIEW_BUILD') {
    const selectedBuildingId = state.selectedBuildingId;
    if (!selectedBuildingId) return null;

    const building = state.buildings.get(selectedBuildingId);
    if (!building) return null;

    const boardWidth = boardPixelSize(state.grid).width;
    return <BuildingActionPanel building={building} boardWidth={boardWidth} />;
  }

  return null;
}
