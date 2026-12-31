import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { GameState, Position, Unit } from '../game/types';
import { unitRegistry } from '../game/registry';
import { gameEngine } from '../game/engine';
import { eventBus } from '../game/events';
import { getAllValidTargetsInRange } from '../game/combat';
import { isUnitVisible } from '../game/vision';
import { getUnitSize, getFootprintTiles, footprintCenter, unitCovers, isUnitAdjacentToBuilding } from '../game/footprint';
import { TILE_SIZE, boardPixelSize, nearestVertex, positionKey, toPixel } from '../game/grid';
import './GameBoard.css';

const PANEL_WIDTH = 120;
const PANEL_OFFSET = 40;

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

interface BuildingTriangleProps {
  position: Position;
  terrainId: string;
  buildings: Map<string, { id: string; owner: number | null; position: Position; busy?: boolean; disrupted?: boolean }>;
  gameState?: { units: Map<string, { instanceId: string; capturingBuildingId: string | null }> };
  isFogged?: boolean;
}

function BuildingTriangle({ position, terrainId, buildings, gameState, isFogged }: BuildingTriangleProps) {
  let buildingOwner: number | null = null;
  for (const building of buildings.values()) {
    if (building.position.x === position.x && building.position.y === position.y) {
      buildingOwner = building.owner;
      break;
    }
  }

  let colors = buildingOwner !== null
    ? PLAYER_COLORS[buildingOwner as 1 | 2]
    : PLAYER_COLORS.neutral;

  // Unknown state for fogged buildings (except HQ)
  if (isFogged && terrainId !== 'hq') {
    colors = PLAYER_COLORS.unknown;
  }

  let size = 20;
  let marginTop = 4;
  
  if (terrainId === 'hq') {
    size = 24;
    marginTop = 2;
  } else if (terrainId === 'factory') {
    size = 18;
    marginTop = 6;
  } else if (terrainId === 'city') {
    size = 16;
    marginTop = 8;
  }

  return (
    <div
      className={`building ${gameState?.units && Array.from(gameState.units.values()).some(u => u.capturingBuildingId === Array.from(buildings.values()).find(b => b.position.x === position.x && b.position.y === position.y)?.id) ? 'building-being-captured' : ''} ${isFogged ? 'fogged' : ''}`}
      style={{
        position: 'absolute',
        left: TILE_SIZE / 2,
        top: TILE_SIZE / 2,
        width: 0,
        height: 0,
        borderLeft: `${size}px solid transparent`,
        borderRight: `${size}px solid transparent`,
        borderBottom: `${size * 1.2}px solid ${colors.bg}`,
        transform: 'translate(-50%, -50%)',
        pointerEvents: 'none',
        zIndex: 1,
        marginTop: `${marginTop}px`,
        filter: isFogged && terrainId === 'hq' ? 'brightness(0.5)' : 'none',
      }}
    >
      {gameState?.units && Array.from(gameState.units.values()).some(u => u.capturingBuildingId === Array.from(buildings.values()).find(b => b.position.x === position.x && b.position.y === position.y)?.id) && (
        <span className="building-capture-indicator">⚑</span>
      )}
      {(() => {
        const b = Array.from(buildings.values()).find(b => b.position.x === position.x && b.position.y === position.y);
        return b && (b.busy || b.disrupted) && !isFogged
          ? <span className="building-busy-indicator" title="Out of action: no income or production this turn">⚒</span>
          : null;
      })()}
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
  // Titanic units move by their centre vertex: track the tile corner nearest the
  // cursor, stored as the anchor of the footprint centred on it (see nearestVertex)
  const [hoveredVertex, setHoveredVertex] = useState<Position | null>(null);
  const hoveredVertexRef = useRef<Position | null>(null);

  // Briefly show where a hidden enemy ambushed a moving unit
  const [ambushAt, setAmbushAt] = useState<Position | null>(null);
  useEffect(() => eventBus.on('AMBUSHED', ({ position }) => setAmbushAt(position)), []);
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
        if (movePreview && movePreview.reachableTiles.some(t => t.x === destination.x && t.y === destination.y)) {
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
    onTileHover?.({ x, y });
    const s = gameEngine.getState();
    if (s?.phase === 'ACTION_PREVIEW_MOVE' && !selectedTitanic(s)) {
      gameEngine.updateHoverPath({ x, y });
    }
  }, [onTileHover]);

  const handleTileLeave = useCallback(() => {
    onTileLeave?.();
  }, [onTileLeave]);

  // Snap the cursor to the nearest tile corner while a titanic unit is moving
  const handleBoardMouseMove = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const s = gameEngine.getState();
    if (s?.phase !== 'ACTION_PREVIEW_MOVE' || !selectedTitanic(s)) {
      if (hoveredVertexRef.current) {
        hoveredVertexRef.current = null;
        setHoveredVertex(null);
      }
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const v = nearestVertex({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    const prev = hoveredVertexRef.current;
    if (prev && prev.x === v.x && prev.y === v.y) return;
    hoveredVertexRef.current = v;
    setHoveredVertex(v);
    gameEngine.updateHoverPath(v);
  }, []);

  const boardSize = boardPixelSize(state.grid);

  const movingTitanic = state.phase === 'ACTION_PREVIEW_MOVE' ? selectedTitanic(state) : null;
  const movingSize = movingTitanic ? getUnitSize(movingTitanic) : 1;

  const isReachableTile = (x: number, y: number) => {
    if (movingTitanic) return false; // titanic destinations are shown as vertices instead
    return state.movePreview?.reachableTiles.some(t => t.x === x && t.y === y);
  };

  // Every tile some reachable titanic position would cover (light highlight)
  const titanZone = new Set<string>();
  if (movingTitanic && state.movePreview) {
    for (const r of state.movePreview.reachableTiles) {
      for (const t of getFootprintTiles(r, movingSize)) titanZone.add(positionKey(t));
    }
  }
  const ghostCenter = movingTitanic && hoveredVertex &&
    state.movePreview?.reachableTiles.some(t => t.x === hoveredVertex.x && t.y === hoveredVertex.y)
    ? footprintCenter(hoveredVertex, movingSize, state.grid)
    : null;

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
        {state.map.map((row, y) =>
          row.map((tile, x) => {
            let terrainColor = TERRAIN_COLORS[tile.terrainId] || '#333333';
            
            // Check if there's a building at this position
            const buildingAtPos = getBuildingAtPosition(state.buildings, x, y);
            if (buildingAtPos && buildingAtPos.owner !== null) {
              const ownerColors = PLAYER_COLORS[buildingAtPos.owner as 1 | 2];
              terrainColor = ownerColors.terrain;
            }
            
            const isReachable = isReachableTile(x, y);
            const isTarget = isAttackTarget(x, y);
            const isUnitSelected = isSelectedUnit(x, y);
            const isBuildingSelected = isSelectedBuilding(x, y);
            const isBlocked = isBlockedTile(x, y);
const isBlockedEnemy = isBlockedByEnemy(x, y);
            const isFogged = state.fogOfWar && !state.visibleTiles.has(positionKey(tile));

            const center = toPixel(tile, state.grid);

            let tileClass = 'tile';
            if (isReachable) tileClass += ' tile-reachable';
            if (titanZone.has(positionKey(tile))) tileClass += ' tile-titan-zone';
            if (isSpawnTile(x, y)) tileClass += ' tile-spawn';
            if (isTarget) tileClass += ' tile-attack-target';
            if (isUnitSelected) tileClass += ' tile-unit-selected';
            if (isBuildingSelected) tileClass += ' tile-building-selected';
            if (isBlocked) tileClass += isBlockedEnemy ? ' tile-blocked-enemy' : ' tile-blocked';

            return (
              <div
                key={`${x}-${y}`}
                className={tileClass}
                style={{
                  left: center.x - TILE_SIZE / 2,
                  top: center.y - TILE_SIZE / 2,
                  width: TILE_SIZE,
                  height: TILE_SIZE,
                  backgroundColor: terrainColor,
                }}
                onClick={() => handleTileClick(x, y)}
                onMouseEnter={() => handleTileEnter(x, y)}
                onMouseLeave={handleTileLeave}
              >
                {isFogged && <div className="fog-overlay" />}
                {getBuildingAtPosition(state.buildings, x, y) && (
                  <BuildingTriangle 
                    position={{ x, y }} 
                    terrainId={getBuildingAtPosition(state.buildings, x, y)?.buildingType || 'factory'}
                    buildings={state.buildings}
                    gameState={state}
                    isFogged={isFogged}
                  />
                )}
              </div>
            );
          })
        )}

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

          return (
            <div
              key={unit.instanceId}
              data-unit-id={unit.instanceId}
              className={`unit ${size > 1 ? 'unit-titanic' : ''} ${isSpent ? 'unit-spent' : ''} ${isCapturing ? 'unit-capturing' : ''}`}
              style={{
                // Centre of the footprint (the centre vertex for a 2x2 unit)
                left: center.x,
                top: center.y,
                ...(size > 1 ? { width: size * TILE_SIZE - 16, height: size * TILE_SIZE - 16 } : {}),
                backgroundColor: colors.bg,
                borderColor: colors.border,
              }}
            >
              <span className="unit-letter" style={{ color: colors.text }}>{letter}</span>
              <span className="unit-hp" style={{ color: colors.text }}>{hpValue}</span>
              {isCapturing && <span className="capture-indicator">⚑</span>}
            </div>
          );
        })}

        {movingTitanic && state.movePreview?.reachableTiles.map(r => {
          const center = footprintCenter(r, movingSize, state.grid);
          return (
            <div
              key={`vertex-${r.x}-${r.y}`}
              className="titan-vertex"
              style={{ left: center.x, top: center.y }}
            />
          );
        })}

        {ghostCenter && (
          <div
            className="titan-ghost"
            style={{
              left: ghostCenter.x - (movingSize * TILE_SIZE) / 2,
              top: ghostCenter.y - (movingSize * TILE_SIZE) / 2,
              width: movingSize * TILE_SIZE,
              height: movingSize * TILE_SIZE,
            }}
          />
        )}

        {state.movePreview?.hoverPath && state.movePreview.hoverPath.map((pos, idx) => {
          // Titanic paths are anchor positions: draw at the centre vertex
          const center = footprintCenter(pos, movingSize, state.grid);
          return (
            <div
              key={`path-${idx}`}
              className="hover-path-dot"
              style={{
                left: center.x,
                top: center.y,
                width: 12,
                height: 12,
                backgroundColor: 'rgba(255, 255, 255, 0.7)',
                borderRadius: '50%',
                position: 'absolute',
                transform: 'translate(-50%, -50%)',
                pointerEvents: 'none',
                zIndex: 10,
              }}
            />
          );
        })}

        {ambushAt && (
          <div className="ambush-notice" style={{ left: toPixel(ambushAt, state.grid).x, top: toPixel(ambushAt, state.grid).y }}>
            Ambushed!
          </div>
        )}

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

  let panelLeft: number;
  if (isRightSide) {
    panelLeft = unitScreenX + PANEL_OFFSET;
  } else {
    panelLeft = unitScreenX - PANEL_WIDTH - PANEL_OFFSET;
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
      // Skip buildings an enemy Knight is standing on (capture blocked)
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

  const panelTop = buildingScreenY;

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
