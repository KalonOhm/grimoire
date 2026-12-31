import { useEffect, useState, useCallback } from 'react';
import { GameState, Position } from './game/types';
import { GameBoard } from './components/GameBoard';
import { HoverInfoPanel } from './components/HoverInfoPanel';
import { CombatPreviewPanel } from './components/CombatPreviewPanel';
import { MainMenu } from './components/MainMenu';
import { gameEngine } from './game/engine';
import { eventBus, EventName } from './game/events';
import { loadAllData } from './game/loader';
import { mapRegistry } from './game/registry';
import './App.css';

type Screen = 'menu' | 'game';

export function App() {
  const [screen, setScreen] = useState<Screen>('menu');
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [hoveredTile, setHoveredTile] = useState<Position | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const refreshState = useCallback(() => {
    const state = gameEngine.getState();
    if (state) {
      setGameState({ ...state });
    }
  }, []);

  // Load game data once; the player then picks a map from the main menu
  useEffect(() => {
    const loadData = async () => {
      try {
        console.log('[App] Starting data load...');
        const result = await loadAllData();
        console.log('[App] Data load result:', result);

        if (!result.success) {
          console.error('[App] Data load failed:', result.errors);
          setError(result.errors.join('\n'));
          return;
        }
        if (result.warnings.length > 0) {
          console.warn('[App] Some maps failed to load:', result.warnings);
          setWarnings(result.warnings);
        }
        setLoading(false);
      } catch (err) {
        console.error('[App] Data load error:', err);
        setError(`Failed to load game data: ${err}`);
      }
    };

    loadData();
  }, []);

  const startGame = useCallback((mapId: string) => {
    const mapData = mapRegistry.get(mapId);
    if (!mapData) {
      setError(`Could not find map "${mapId}"`);
      return;
    }

    console.log(`[App] Starting map ${mapId} (${mapData.width}x${mapData.height})`);
    gameEngine.initialize(mapData);
    const state = gameEngine.getState();
    setGameState(state ? { ...state } : null);
    setHoveredTile(null);
    setScreen('game');
  }, []);

  const returnToMenu = useCallback(() => {
    gameEngine.reset();
    setGameState(null);
    setHoveredTile(null);
    setConfirmLeave(false);
    setScreen('menu');
  }, []);

  useEffect(() => {
    if (!gameState) return;

    const events: EventName[] = [
      'PHASE_CHANGE',
      'UNIT_SELECTED',
      'UNIT_DESELECTED',
      'MOVE_PREVIEW_SHOWN',
      'MOVE_PREVIEW_HIDDEN',
      'ATTACK_PREVIEW_SHOWN',
      'ATTACK_PREVIEW_HIDDEN',
      'WEAPON_CHOICE_CHANGED',
      'UNIT_MOVED',
      'UNIT_ATTACKED',
      'UNIT_DESTROYED',
      'TURN_START',
      'GAME_OVER',
      'BUILDING_SELECTED',
      'BUILDING_DESELECTED',
      'BUILD_PREVIEW_SHOWN',
      'BUILD_PREVIEW_HIDDEN',
      'UNIT_CREATED',
      'RESOURCES_CHANGED',
    ];

    const unsubscribes = events.map(eventName => 
      eventBus.on(eventName, () => {
        console.log('[App] Event received:', eventName);
        refreshState();
      })
    );

    return () => {
      unsubscribes.forEach(unsub => unsub());
    };
  }, [gameState, refreshState]);

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-content">
          <h1>GrimWars: Dark Future</h1>
          <div className="loading-spinner"></div>
          <p>Loading game data...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="error-screen">
        <div className="error-content">
          <h1>Error</h1>
          <pre>{error}</pre>
          <button onClick={() => window.location.reload()}>Retry</button>
        </div>
      </div>
    );
  }

  if (screen === 'menu') {
    return (
      <MainMenu
        maps={mapRegistry.getAll()}
        warnings={warnings}
        onStart={startGame}
      />
    );
  }

  if (!gameState) {
    return (
      <div className="loading-screen">
        <div className="loading-content">
          <p>Initializing...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="game-container">
      <div className="top-bar">
        <div className="turn-info">
          <span className="turn-label">Turn {gameEngine.getState()?.currentTurn || 1}</span>
          <span className={`player-indicator player-${gameEngine.getState()?.activePlayer || 1}`}>
            Player {gameEngine.getState()?.activePlayer || 1}'s Turn
          </span>
        </div>
        <div className="top-bar-right">
          <div className="resources">
            Resources: {(gameEngine.getState()?.players[gameEngine.getState()?.activePlayer || 1]?.resources || 0).toLocaleString()}
          </div>
          <button className="menu-return-btn" onClick={() => setConfirmLeave(true)}>
            Menu
          </button>
        </div>
      </div>
      <div className="game-board-wrapper">
          <GameBoard 
            state={gameState} 
            onStateChange={refreshState}
            onTileHover={setHoveredTile}
            onTileLeave={() => setHoveredTile(null)}
          />
      </div>
      <div className="bottom-bar">
        <div className="phase-indicator">
          Phase: {gameEngine.getState()?.phase || 'IDLE'}
        </div>
        <div className="controls">
          <button 
            className="cancel-btn" 
            onClick={() => {
              const state = gameEngine.getState();
              if (state) {
                if (state.phase === 'ACTION_PREVIEW_BUILD') {
                  gameEngine.cancelBuild();
                } else if (state.selectedUnitId) {
                  gameEngine.deselectUnit();
                } else if (state.selectedBuildingId) {
                  gameEngine.deselectBuilding();
                }
              }
            }}
            disabled={gameEngine.getState()?.phase === 'IDLE' || gameEngine.getState()?.phase === 'GAME_OVER'}
            style={{ marginRight: '8px' }}
          >
            Cancel
          </button>
          <button className="end-turn-btn" onClick={() => gameEngine.endTurn()}>
            End Turn
          </button>
        </div>
      </div>
      <HoverInfoPanel state={gameState} hoveredTile={hoveredTile} />
      <CombatPreviewPanel state={gameState} hoveredTile={hoveredTile} />

      {confirmLeave && (
        <div className="modal-backdrop" onClick={() => setConfirmLeave(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2>Leave battle?</h2>
            <p>Progress on this map will be lost.</p>
            <div className="modal-actions">
              <button className="menu-btn small" onClick={() => setConfirmLeave(false)}>
                Keep playing
              </button>
              <button className="menu-btn small danger" onClick={returnToMenu}>
                Return to menu
              </button>
            </div>
          </div>
        </div>
      )}

      {gameState.phase === 'GAME_OVER' && gameState.winner && (
        <div className="modal-backdrop">
          <div className="modal">
            <h2 className={`winner-${gameState.winner}`}>Player {gameState.winner} Wins!</h2>
            <p>The battle is over.</p>
            <div className="modal-actions">
              <button className="menu-btn small" onClick={returnToMenu}>
                Return to menu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
