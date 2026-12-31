// ============================================================================
// GAME ENGINE - Core game logic and state machine
// ============================================================================
// This file is framework-agnostic. It contains all game rules and state
// management. The UI only interacts with it through the EventBus.

import {
  GameState,
  GamePhase,
  Unit,
  Building,
  BuildingType,
  Position,
  Tile,
  MapData,
  PlayerId,
  UnitDefinition,
  BuildOption,
  CombatResult,
  CombatPreview,
} from './types';
import { eventBus } from './events';
import { unitHasKeyword, unitRegistry, initializeArmorClasses } from './registry';
import { getReachableTiles, getBlockedTiles, findPath, extendPath, isLegalPath, walkPath, canEndMoveOn } from './movement';
import { getUnitSize, getUnitTiles, getEnteredTiles, placeUnitOnMap, clearUnitFromMap, isUnitAdjacentToBuilding, unitDistance, buildingAtTile, titanOnBuilding } from './footprint';
import { distance, gridOf, neighbors, positionKey, samePosition } from './grid';
import { calculateDamage, canRetaliate, getBestRetaliationWeapon, getBestWeaponForTarget, getAllValidTargetsInRange, weaponChoices } from './combat';
import { updateVision } from './vision';

// ============================================================================
// INSTANCE ID GENERATION
// ============================================================================
// Each unit gets a unique instance ID when created.
// This separates the unit template (definitionId) from the runtime instance.
let instanceIdCounter = 0;
function generateInstanceId(): string {
  return `unit_${++instanceIdCounter}_${Date.now()}`;
}

/** Create a fresh unit instance (full HP, supply and ammo) from its definition */
function createUnit(definition: UnitDefinition, owner: PlayerId, position: Position): Unit {
  // Total HP = models × HP per model (e.g., 5 × 20 = 100)
  const maxHp = definition.roster.model_count * definition.roster.hp_per_model;
  return {
    instanceId: generateInstanceId(),
    definitionId: definition.id,
    owner,
    position: { ...position },
    currentHp: maxHp,
    maxHp,
    hasMoved: false,
    hasActed: false,
    supply: definition.supply,
    ammo: definition.ammo,
    captureProgress: 0,
    capturingBuildingId: null,
  };
}

/** Building types that can produce units */
const PRODUCTION_BUILDINGS: BuildingType[] = ['factory'];

/** Building max HP. HQs get double a city's HP so titanic units can't flatten them as easily. */
const BUILDING_HP: Record<BuildingType, number> = {
  hq: 20,
  factory: 15,
  city: 10,
};

/** Income per owned building at the start of its owner's turn (Wargroove-style) */
const BUILDING_INCOME: Record<BuildingType, number> = {
  hq: 1000,
  factory: 500,
  city: 250,
};

// ============================================================================
// STATE INITIALIZATION
// ============================================================================

/**
 * Creates the initial game state from map data.
 * Called once at game start to instantiate all entities.
 */
export function createInitialState(mapData: MapData): GameState {
  const grid = gridOf(mapData);

  // Build the tile grid from terrain data
  const map: Tile[][] = [];

  for (let y = 0; y < mapData.height; y++) {
    const row: Tile[] = [];
    for (let x = 0; x < mapData.width; x++) {
      row.push({
        x,
        y,
        terrainId: mapData.terrain[y][x],
        content: { type: 'empty' }, // Start with empty tiles
      });
    }
    map.push(row);
  }

  // Initialize entity storage
  const units = new Map<string, Unit>();
  const buildings = new Map<string, Building>();

  // Create Wargroove-style buildings from map data
  // Buildings are separate entities with HP, not embedded in terrain (see BUILDING_HP)

  // First pass: determine which player each HQ belongs to based on proximity to starting units
  const hqOwnership = new Map<string, PlayerId | null>();
  for (const buildingData of mapData.buildings) {
    if (buildingData.buildingType === 'hq') {
      let closestPlayer1Dist = Infinity;
      let closestPlayer2Dist = Infinity;
      
      for (const unitData of mapData.units) {
        const dist = distance(unitData.position, buildingData.position, grid);
        if (unitData.owner === 1 && dist < closestPlayer1Dist) {
          closestPlayer1Dist = dist;
        }
        if (unitData.owner === 2 && dist <closestPlayer2Dist) {
          closestPlayer2Dist = dist;
        }
      }
      
      const buildingId = `building_${buildingData.position.x}_${buildingData.position.y}`;
      hqOwnership.set(buildingId, closestPlayer1Dist <= closestPlayer2Dist ? 1 : 2);
    }
  }
  
  for (const buildingData of mapData.buildings) {
    const buildingId = `building_${buildingData.position.x}_${buildingData.position.y}`;
    const maxHp = BUILDING_HP[buildingData.buildingType];
    const building: Building = {
      id: buildingId,
      buildingType: buildingData.buildingType,
      position: buildingData.position,
      // Explicit owner in map data wins; otherwise fall back to HQ proximity rule
      owner: buildingData.owner !== undefined
        ? buildingData.owner
        : hqOwnership.get(buildingId) || null,
      maxHp,
      hp: maxHp,
      producedThisTurn: false,
      busy: false,
      disrupted: false,
    };

    buildings.set(buildingId, building);

    // Update tile content to show building
    if (map[buildingData.position.y] && map[buildingData.position.y][buildingData.position.x]) {
      map[buildingData.position.y][buildingData.position.x].content = {
        type: 'building',
        buildingId: buildingId,
      };
    }
  }

  // Create units from map data (placed AFTER buildings so they overwrite building tiles)
  for (const unitData of mapData.units) {
    const definition = unitRegistry.get(unitData.definitionId);
    if (!definition) continue; // Skip if unit definition not found

    const unit = createUnit(definition, unitData.owner, unitData.position);
    const instanceId = unit.instanceId;

    units.set(instanceId, unit);

    // Mark every tile the unit covers
    for (const t of getUnitTiles(unit)) {
      if (map[t.y] && map[t.y][t.x]) {
        map[t.y][t.x].content = { type: 'unit', unitId: instanceId };
      }
    }
  }

  return {
    phase: 'BOOT',
    activePlayer: 1,     // Player 1 goes first
    currentTurn: 1,
    fogOfWar: mapData.fogOfWar || false,
    visibleTiles: new Set<string>(),
    players: {
      1: { resources: 0 },
      2: { resources: 0 },
    },
    units,
    buildings,
    map,
    grid,
    selectedUnitId: null,
    selectedBuildingId: null,
    movePreview: null,
    attackPreview: null,
    weaponChoice: 'auto',
    buildPreview: null,
    winner: null,
  };
}

// ============================================================================
// GAME ENGINE CLASS
// ============================================================================

class GameEngine {
  // Current game state - null until initialized
  private state: GameState | null = null;

  /**
   * Initialize the game with a map.
   * Sets up registries, creates initial state, starts the game.
   */
  initialize(mapData: MapData): void {
    // Initialize the armor class registry
    initializeArmorClasses();
    
    // Create the initial game state
    this.state = createInitialState(mapData);

    // Initial vision update
    updateVision(this.state);
    
    // Start the game by entering TURN_START phase
    this.setPhase('TURN_START');
  }

  /**
   * Tear down the current game (e.g. when returning to the main menu).
   * The engine is left uninitialized until initialize() is called again.
   */
  reset(): void {
    this.state = null;
  }

  /** Get current game state (read-only externally) */
  getState(): GameState | null {
    return this.state;
  }

  // ========================================================================
  // PHASE MANAGEMENT
  // ========================================================================

  /**
   * Set the current phase and trigger side effects.
   * This is the central state machine transition function.
   */
  private setPhase(newPhase: GamePhase): void {
    if (!this.state) return;

    const oldPhase = this.state.phase;
    this.state.phase = newPhase;

    // Notify all listeners of the phase change
    eventBus.emit('PHASE_CHANGE', { from: oldPhase, to: newPhase });

    // Handle automatic phase transitions
    if (newPhase === 'TURN_START') {
      this.processTurnStart();
    } else if (newPhase === 'TURN_END') {
      this.processTurnEnd();
    } else if (newPhase === 'UNIT_SPENT') {
      // Auto-transition from UNIT_SPENT back to IDLE
      this.state.selectedUnitId = null;
      this.state.movePreview = null;
      this.state.attackPreview = null;
      this.setPhase('IDLE');
    }
  }

  /**
   * Process the start of a turn.
   * 1. Refresh all player's units (reset hasMoved, hasActed)
   * 2. Collect income from owned buildings
   * 3. Transition to IDLE
   */
  private processTurnStart(): void {
    if (!this.state) return;

    const player = this.state.activePlayer;

    // Factories can produce again this turn. A building is out of action this
    // turn (no income, no production) if a titanic unit went through it since
    // the owner's last turn, or one is standing on it now.
    for (const building of this.state.buildings.values()) {
      if (building.owner === player) {
        building.producedThisTurn = false;
        building.busy = building.disrupted || titanOnBuilding(this.state, building) !== null;
        building.disrupted = false;
      }
    }

    // Refresh all units for the active player
    for (const unit of this.state.units.values()) {
      if (unit.owner === player) {
        unit.hasMoved = false;
        unit.hasActed = false;
        unit.captureProgress = 0;

        // Daily supply consumption for air units
        const definition = unitRegistry.get(unit.definitionId);
        if (definition && definition.movement.type === 'fly') {
          const DAILY_AIR_SUPPLY = 2;
          unit.supply -= DAILY_AIR_SUPPLY;
          if (unit.supply <= 0) {
            unit.supply = 0;
            this.removeUnit(unit.instanceId);
            eventBus.emit('UNIT_DESTROYED', { unitId: unit.instanceId });
            this.checkWinCondition();
            continue;
          }
        }

        eventBus.emit('UNIT_REFRESHED', { unitId: unit.instanceId });
      }
    }

    // Calculate income from owned buildings (Wargroove-style: based on building type)
    // Buildings out of action produce nothing this turn
    let income = 0;
    for (const building of this.state.buildings.values()) {
      if (building.owner === player && !building.busy) {
        income += BUILDING_INCOME[building.buildingType];
      }
    }

    // Add income to player's resources
    this.state.players[player].resources += income;

    // Repair adjacent units and resupply
    const BUILDING_REPAIR: Record<BuildingType, number> = {
      hq: 5,
      factory: 5,
      city: 2,
    };
    const { grid } = this.state;

    // Each unit is serviced at most once per turn, by the best adjacent friendly
    // building, even if it touches several buildings or touches one building on
    // several tiles (giants).
    const bestRepair = new Map<string, number>(); // unitId -> repair amount
    for (const building of this.state.buildings.values()) {
      if (building.owner !== player) continue;

      const repairAmount = BUILDING_REPAIR[building.buildingType];
      // Units are repaired in the order found here, which matters when money runs
      // out: reversed, so units above and below a building come before its sides
      for (const pos of neighbors(building.position, grid).reverse()) {
        const tileContent = this.state.map[pos.y]?.[pos.x]?.content;
        if (tileContent?.type !== 'unit') continue;
        const unit = this.state.units.get(tileContent.unitId);
        if (!unit || unit.owner !== player) continue;
        bestRepair.set(unit.instanceId, Math.max(bestRepair.get(unit.instanceId) ?? 0, repairAmount));
      }
    }

    for (const [unitId, repairAmount] of bestRepair) {
      const unit = this.state.units.get(unitId);
      if (!unit) continue;

      const definition = unitRegistry.get(unit.definitionId);
      if (!definition) continue;

      let actualRepair = 0;
      let repairCost = 0;

      // Only repair if damaged
      if (unit.currentHp < unit.maxHp) {
        const hpToHeal = Math.min(repairAmount, unit.maxHp - unit.currentHp);
        const costPerHp = Math.floor(definition.cost * 0.1);
        repairCost = hpToHeal * costPerHp;

        // Check if player can afford
        if (this.state.players[player].resources >= repairCost) {
          this.state.players[player].resources -= repairCost;
          unit.currentHp = Math.min(unit.maxHp, unit.currentHp + repairAmount);
          actualRepair = hpToHeal;
        }
      }

      // Always restore supply and ammo (free)
      unit.supply = definition.supply;
      unit.ammo = definition.ammo;

      if (actualRepair > 0 || definition.supply === unit.supply || definition.ammo === unit.ammo) {
        eventBus.emit('UNIT_REPAIRED', {
          unitId: unit.instanceId,
          hpRestored: actualRepair,
          supplyRestored: true,
          cost: repairCost,
        });
      }
    }

    // Emit events for UI updates
    updateVision(this.state);
    eventBus.emit('INCOME_RECEIVED', { player, amount: income });
    eventBus.emit('TURN_START', { player, turn: this.state.currentTurn });

    // Transition to idle state, waiting for player input
    this.setPhase('IDLE');
  }

  /**
   * Process the end of a turn.
   * 1. Emit TURN_END event
   * 2. Switch to other player
   * 3. Increment turn counter if returning to player 1
   * 4. Clear selections
   * 5. Start new turn
   */
  private processTurnEnd(): void {
    if (!this.state) return;

    const currentPlayer = this.state.activePlayer;
    eventBus.emit('TURN_END', { player: currentPlayer });

    // Process capture completion: at end of each player's turn,
    // check if the OPPONENT had units capturing buildings.
    // If any survived opponent's turn, capture completes.
    const opponent: PlayerId = currentPlayer === 1 ? 2 : 1;
    
    // Group capturing units by building to check if at least 1 survived
    const capturesByBuilding = new Map<string, string[]>();
    for (const unit of this.state.units.values()) {
      if (unit.owner === opponent && unit.capturingBuildingId) {
        const buildingId = unit.capturingBuildingId;
        if (!capturesByBuilding.has(buildingId)) {
          capturesByBuilding.set(buildingId, []);
        }
        capturesByBuilding.get(buildingId)!.push(unit.instanceId);
      }
    }
    
    // Process captures: if at least 1 capturing unit survived, building is captured
    for (const [buildingId, capturingUnitIds] of capturesByBuilding) {
      const units = this.state.units;
      const survivingCapture = capturingUnitIds.some(id => units.has(id));
      // An enemy Giant that moved onto the building in the meantime stops the capture
      if (survivingCapture && !this.isCaptureBlocked(buildingId, opponent)) {
        const building = this.state.buildings.get(buildingId);
        if (building) {
          const oldOwner = building.owner;
          building.owner = opponent;
          updateVision(this.state);
          eventBus.emit('BUILDING_CAPTURED', { 
            buildingId: building.id, 
            newOwner: opponent,
            oldOwner 
          });
        }
      }
      
      // Clear capturingBuildingId from all units that were trying to capture this building
      for (const unitId of capturingUnitIds) {
        const unit = this.state.units.get(unitId);
        if (unit) {
          unit.capturingBuildingId = null;
        }
      }
    }

    // Switch to the other player
    const nextPlayer: PlayerId = currentPlayer === 1 ? 2 : 1;
    
    // If we're going back to player 1, increment turn counter
    const isNewTurn = nextPlayer === 1;
    if (isNewTurn) {
      this.state.currentTurn++;
    }

    this.state.activePlayer = nextPlayer;
    
    // Clear any selections
    this.state.selectedUnitId = null;
    this.state.selectedBuildingId = null;
    this.state.movePreview = null;
    this.state.attackPreview = null;

    // Start the next turn
    this.setPhase('TURN_START');
  }

  // ========================================================================
  // UNIT SELECTION AND ACTIONS
  // ========================================================================

  /**
   * Select a unit for actions.
   * Only works in IDLE phase, only for active player's ready units.
   */
  selectUnit(unitId: string): void {
    if (!this.state) return;
    if (this.state.phase !== 'IDLE') return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;

    // Can only select own units
    if (unit.owner !== this.state.activePlayer) return;
    
    // Can't select units that have already acted
    if (unit.hasActed) return;

    this.state.selectedUnitId = unitId;
    this.state.selectedBuildingId = null;
    this.state.weaponChoice = 'auto';

    eventBus.emit('UNIT_SELECTED', { unitId, unit });

    this.setPhase('UNIT_SELECTED');
  }

  /** Deselect current unit and return to IDLE */
  deselectUnit(): void {
    if (!this.state) return;

    const previousUnitId = this.state.selectedUnitId;
    if (previousUnitId) {
      eventBus.emit('UNIT_DESELECTED', { unitId: previousUnitId });
    }

    this.state.selectedUnitId = null;
    this.state.movePreview = null;
    this.state.attackPreview = null;
    this.state.weaponChoice = 'auto';

    this.setPhase('IDLE');
  }

  /**
   * Switch the selected unit to its next (or previous, step -1) weapon choice:
   * auto, then each weapon it could fire now (see weaponChoices). An open
   * attack preview is redone for the new weapon.
   */
  cycleWeapon(step: 1 | -1 = 1): void {
    if (!this.state) return;
    const phases: GamePhase[] = [
      'UNIT_SELECTED', 'ACTION_PREVIEW_MOVE', 'UNIT_MOVED',
      'ACTION_PREVIEW_ATTACK_FROM_CURRENT', 'ACTION_PREVIEW_ATTACK_AFTER_MOVE',
    ];
    if (!phases.includes(this.state.phase)) return;
    const unit = this.state.units.get(this.state.selectedUnitId ?? '');
    if (!unit || unit.hasActed) return;

    const choices = weaponChoices(unit);
    if (choices.length < 2) return;
    const current = Math.max(0, choices.indexOf(this.state.weaponChoice));
    const choice = choices[(current + step + choices.length) % choices.length];
    this.state.weaponChoice = choice;

    if (this.state.attackPreview) {
      const afterMove = this.state.phase === 'ACTION_PREVIEW_ATTACK_AFTER_MOVE';
      const targets = getAllValidTargetsInRange(unit, unit.position, this.state, afterMove, choice)
        .map(u => ({ unitId: u.instanceId, position: u.position }));
      this.state.attackPreview = { targets };
    }

    eventBus.emit('WEAPON_CHOICE_CHANGED', { unitId: unit.instanceId, choice });
  }

  /**
   * Select a building for actions (production, etc.)
   * Only works in IDLE phase for owned buildings.
   */
  selectBuilding(buildingId: string): void {
    if (!this.state) return;
    if (this.state.phase !== 'IDLE') return;

    const building = this.state.buildings.get(buildingId);
    if (!building) return;

    // Can only select own buildings
    if (building.owner !== this.state.activePlayer) return;

    this.state.selectedBuildingId = buildingId;
    this.state.selectedUnitId = null;

    eventBus.emit('BUILDING_SELECTED', { buildingId, building });

    this.setPhase('BUILDING_SELECTED');
  }

  /** Deselect current building and return to IDLE */
  deselectBuilding(): void {
    if (!this.state) return;

    const previousBuildingId = this.state.selectedBuildingId;
    if (previousBuildingId) {
      eventBus.emit('BUILDING_DESELECTED', { buildingId: previousBuildingId });
    }

    this.state.selectedBuildingId = null;
    this.state.buildPreview = null;

    this.setPhase('IDLE');
  }

  // ========================================================================
  // UNIT PRODUCTION
  // ========================================================================

  /** Whether a building is a type that can produce units */
  canProduce(buildingId: string): boolean {
    const building = this.state?.buildings.get(buildingId);
    return !!building && PRODUCTION_BUILDINGS.includes(building.buildingType);
  }

  /**
   * Empty tiles next to a building where a given unit could be placed.
   * The tile must be on the map, have nothing on it, and be terrain the
   * unit can move on.
   */
  getSpawnTiles(buildingId: string, definitionId: string): Position[] {
    if (!this.state) return [];
    const building = this.state.buildings.get(buildingId);
    const definition = unitRegistry.get(definitionId);
    if (!building || !definition) return [];

    return neighbors(building.position, this.state.grid).filter(pos => {
      const tile = this.state!.map[pos.y][pos.x];
      if (tile.content.type !== 'empty') return false;
      return canEndMoveOn(tile.terrainId, definition.movement.type);
    });
  }

  /**
   * The production menu for a building: every unit, with whether it can be
   * built right now and, if not, why.
   */
  getBuildOptions(buildingId: string): BuildOption[] {
    if (!this.state) return [];
    const building = this.state.buildings.get(buildingId);
    if (!building || !this.canProduce(buildingId)) return [];

    const resources = this.state.players[this.state.activePlayer].resources;
    return unitRegistry
      .getAll()
      .slice()
      .sort((a, b) => a.cost - b.cost)
      .map(definition => {
        let reason: string | null = null;
        if (building.owner !== this.state!.activePlayer) {
          reason = 'Not your building';
        } else if ((definition.footprint ?? 'single') !== 'single') {
          reason = 'Too large for a factory';
        } else if (building.busy) {
          reason = 'Out of action (crushed)';
        } else if (building.producedThisTurn) {
          reason = 'Already built this turn';
        } else if (resources < definition.cost) {
          reason = 'Not enough resources';
        } else if (this.getSpawnTiles(buildingId, definition.id).length === 0) {
          reason = 'No free tile next to the factory';
        }
        return { definition, canBuild: reason === null, reason };
      });
  }

  /**
   * Choose a unit to build at the selected factory and show where it can go.
   * Resources are only spent once a tile is picked (confirmBuild).
   */
  startBuild(definitionId: string): void {
    if (!this.state) return;
    if (this.state.phase !== 'BUILDING_SELECTED' && this.state.phase !== 'ACTION_PREVIEW_BUILD') return;

    const buildingId = this.state.selectedBuildingId;
    if (!buildingId) return;

    const option = this.getBuildOptions(buildingId).find(o => o.definition.id === definitionId);
    if (!option || !option.canBuild) return;

    const spawnTiles = this.getSpawnTiles(buildingId, definitionId);
    this.state.buildPreview = { buildingId, definitionId, spawnTiles };
    eventBus.emit('BUILD_PREVIEW_SHOWN', { buildingId, definitionId, spawnTiles });
    this.setPhase('ACTION_PREVIEW_BUILD');
  }

  /** Back out of tile placement to the factory's unit list */
  cancelBuild(): void {
    if (!this.state || this.state.phase !== 'ACTION_PREVIEW_BUILD') return;
    const buildingId = this.state.buildPreview?.buildingId;
    this.state.buildPreview = null;
    if (buildingId) {
      eventBus.emit('BUILD_PREVIEW_HIDDEN', { buildingId });
    }
    this.setPhase('BUILDING_SELECTED');
  }

  /**
   * Place the chosen unit on a spawn tile: pay for it and create it.
   * New units can't move or act until the owner's next turn.
   */
  confirmBuild(position: Position): void {
    if (!this.state || this.state.phase !== 'ACTION_PREVIEW_BUILD') return;
    const preview = this.state.buildPreview;
    if (!preview) return;

    if (!preview.spawnTiles.some(t => t.x === position.x && t.y === position.y)) return;

    const building = this.state.buildings.get(preview.buildingId);
    const definition = unitRegistry.get(preview.definitionId);
    if (!building || !definition) return;

    const player = this.state.activePlayer;
    const playerState = this.state.players[player];

    // Re-check everything in case state changed since the preview was shown
    if (building.owner !== player || building.producedThisTurn) return;
    if (playerState.resources < definition.cost) return;
    if (this.state.map[position.y]?.[position.x]?.content.type !== 'empty') return;

    playerState.resources -= definition.cost;
    building.producedThisTurn = true;

    const unit = createUnit(definition, player, position);
    unit.hasMoved = true;
    unit.hasActed = true;
    this.state.units.set(unit.instanceId, unit);
    placeUnitOnMap(this.state, unit);

    updateVision(this.state);

    eventBus.emit('RESOURCES_CHANGED', { player, resources: playerState.resources });
    eventBus.emit('UNIT_CREATED', { unit, buildingId: building.id, cost: definition.cost });

    this.deselectBuilding();
  }

  // ========================================================================
  // MOVEMENT SYSTEM
  // ========================================================================

  /**
   * Show movement preview for selected unit.
   * Calculates and highlights all reachable tiles.
   */
  showMovePreview(): void {
    if (!this.state) return;
    if (this.state.phase !== 'UNIT_SELECTED') return;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;

    // Can't move if already moved
    if (unit.hasMoved) return;

    // Get all tiles this unit can reach
    const reachableTiles = getReachableTiles(unit, this.state);
    const blockedTiles = getBlockedTiles(unit, this.state);
    
    this.state.movePreview = {
      reachableTiles,
      blockedTiles,
      path: [],
      destination: null,
    };

    eventBus.emit('MOVE_PREVIEW_SHOWN', { unitId, reachableTiles, blockedTiles });

    this.setPhase('ACTION_PREVIEW_MOVE');
  }

  /** Hide movement preview and return to UNIT_SELECTED */
  hideMovePreview(): void {
    if (!this.state) return;
    if (this.state.phase !== 'ACTION_PREVIEW_MOVE') return;

    const unitId = this.state.selectedUnitId;
    if (unitId) {
      eventBus.emit('MOVE_PREVIEW_HIDDEN', { unitId });
    }

    this.state.movePreview = null;

    this.setPhase('UNIT_SELECTED');
  }

  /**
   * Update the drawn path as the cursor reaches a position (see extendPath).
   * Positions the unit can't stop on leave the path as it was, so it survives
   * the cursor briefly leaving the highlight. Null clears it.
   */
  updateHoverPath(position: Position | null): void {
    const preview = this.state?.movePreview;
    if (!this.state || this.state.phase !== 'ACTION_PREVIEW_MOVE' || !preview) return;

    const unit = this.state.units.get(this.state.selectedUnitId ?? '');
    if (!unit) return;

    if (!position) {
      preview.hoverPath = undefined;
    } else {
      const onUnit = samePosition(position, unit.position);
      const isReachable = preview.reachableTiles.some(t => samePosition(t, position));
      if (!onUnit && !isReachable) return;
      preview.hoverPath = extendPath(unit, preview.hoverPath ?? [], position, this.state) ?? undefined;
    }
    // Emit full state update so React rerenders the hover path
    eventBus.emit('GAME_STATE_FULL_UPDATE', { ...this.state });
  }

  /**
   * Select a destination tile from the movement preview: the drawn path if it
   * ends there, otherwise the cheapest one. Doesn't move until executeMove.
   */
  selectMoveDestination(position: Position): void {
    if (!this.state) return;
    if (this.state.phase !== 'ACTION_PREVIEW_MOVE') return;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;

    const drawn = this.state.movePreview?.hoverPath;
    const drawnEnd = drawn?.[drawn.length - 1];
    const path = drawn && drawnEnd && samePosition(drawnEnd, position)
      ? drawn
      : findPath(unit, position, this.state);
    if (!path) return; // No valid path

    this.state.movePreview = {
      ...this.state.movePreview!,
      path,
      destination: position,
    };

    eventBus.emit('MOVE_DESTINATION_SELECTED', { unitId, destination: position, path });
  }

  /**
   * Move the selected unit along a path (by default the one chosen with
   * selectMoveDestination). Illegal paths are ignored. The unit walks exactly
   * this path until it arrives or is ambushed, and pays supply only for the
   * steps it took. An ambushed unit's turn is over.
   */
  executeMove(path: Position[] = this.state?.movePreview?.path ?? []): void {
    if (!this.state) return;
    
    // Can execute from move preview or directly from selected unit
    const validPhases = ['ACTION_PREVIEW_MOVE', 'UNIT_SELECTED'];
    if (!validPhases.includes(this.state.phase)) return;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return;

    const unit = this.state.units.get(unitId);
    if (!unit || unit.hasMoved) return;

    if (!isLegalPath(unit, path, this.state)) return;

    const definition = unitRegistry.get(unit.definitionId);
    if (!definition) return;

    const walk = walkPath(unit, path, this.state);
    const oldPosition = { ...unit.position };

    // Units that stride trample what they step over; titanic units crush buildings
    const stepped = this.getSteppedOn(unit, walk.steps);
    const killed = unitHasKeyword(unit, 'strides')
      ? this.trampleUnits(unit, stepped.unitIds, definition.trample_damage_pct ?? 0)
      : [];
    const crushedIds = unitHasKeyword(unit, 'titanic') ? stepped.buildingIds : new Set<string>();

    clearUnitFromMap(this.state, unit);
    unit.supply -= walk.cost;
    unit.position = { ...(walk.steps[walk.steps.length - 1] ?? oldPosition) };
    placeUnitOnMap(this.state, unit);
    unit.hasMoved = true;
    if (walk.ambushedAt) unit.hasActed = true;

    for (const id of killed) this.removeUnit(id);
    if (unitHasKeyword(unit, 'shoves')) killed.push(...this.shoveUnits(unit));
    // Once per move for each building, whoever owns it
    for (const buildingId of crushedIds) {
      this.crushBuilding(unit, buildingId, definition.crush_damage ?? 0);
    }

    // Update vision after moving
    updateVision(this.state);

    eventBus.emit('UNIT_MOVED', { unitId, from: oldPosition, to: unit.position });

    // Clear move preview
    this.state.movePreview = null;

    if (killed.length > 0 || crushedIds.size > 0) {
      this.checkWinCondition();
      if (this.state.winner) return;
    }

    if (walk.ambushedAt) {
      eventBus.emit('AMBUSHED', { unitId, position: walk.ambushedAt });
      this.setPhase('UNIT_SPENT');
    } else {
      this.setPhase('UNIT_MOVED');
    }
  }

  /** The other units and the buildings on the tiles a unit enters along its steps */
  private getSteppedOn(unit: Unit, steps: Position[]): { unitIds: Set<string>; buildingIds: Set<string> } {
    const unitIds = new Set<string>();
    const buildingIds = new Set<string>();
    const size = getUnitSize(unit);
    let prev = unit.position;
    for (const step of steps) {
      for (const t of getEnteredTiles(prev, step, size)) {
        const content = this.state!.map[t.y][t.x].content;
        if (content.type === 'unit' && content.unitId !== unit.instanceId) unitIds.add(content.unitId);
        const building = buildingAtTile(this.state!, t.x, t.y);
        if (building) buildingIds.add(building.id);
      }
      prev = step;
    }
    return { unitIds, buildingIds };
  }

  /**
   * Damage the enemy ground units a striding unit stepped over. Returns the
   * ones that died, for the caller to remove.
   */
  private trampleUnits(unit: Unit, victimIds: Set<string>, pct: number): string[] {
    const killed: string[] = [];
    if (pct <= 0) return killed;
    for (const victimId of victimIds) {
      const victim = this.state!.units.get(victimId);
      if (!victim || victim.owner === unit.owner) continue;
      const victimDef = unitRegistry.get(victim.definitionId);
      if (!victimDef || victimDef.category === 'aircraft') continue; // can't step on fliers
      const damage = Math.max(1, Math.round(victim.maxHp * pct / 100));
      victim.currentHp = Math.max(0, victim.currentHp - damage);
      const destroyed = victim.currentHp === 0;
      eventBus.emit('UNIT_TRAMPLED', { unitId: unit.instanceId, victimId, damage, destroyed });
      if (destroyed) killed.push(victimId);
    }
    return killed;
  }

  /**
   * Push the units a shoving unit has stopped on out to the nearest free tile
   * they can stand on. Returns any that had nowhere to go and were removed.
   */
  private shoveUnits(unit: Unit): string[] {
    const state = this.state!;
    const covered = new Set(getUnitTiles(unit).map(positionKey));
    const removed: string[] = [];
    for (const victim of [...state.units.values()]) {
      if (victim === unit || !getUnitTiles(victim).some(t => covered.has(positionKey(t)))) continue;
      const moveType = unitRegistry.get(victim.definitionId)?.movement.type;
      let to: Position | null = null;
      let nearest = Infinity;
      for (const tile of state.map.flat()) {
        if (tile.content.type !== 'empty' || !moveType || !canEndMoveOn(tile.terrainId, moveType)) continue;
        const gap = distance(victim.position, tile, state.grid);
        if (gap < nearest) {
          nearest = gap;
          to = { x: tile.x, y: tile.y };
        }
      }
      if (!to) {
        this.removeUnit(victim.instanceId);
        removed.push(victim.instanceId);
        continue;
      }
      const from = victim.position;
      victim.position = to;
      victim.capturingBuildingId = null; // knocked away from what it was doing
      placeUnitOnMap(state, victim);
      eventBus.emit('UNIT_SHOVED', { unitId: unit.instanceId, victimId: victim.instanceId, from, to });
    }
    return removed;
  }

  /**
   * A titanic unit crashes through a building: flat crush damage, and the
   * building is put out of action. On the owner's own turn it's out of action
   * for the rest of that turn (income already collected is kept); otherwise on
   * the owner's next turn.
   * Cities and factories at 0 HP are wrecked and become ruins; an HQ at 0 HP
   * is left for the win check.
   */
  private crushBuilding(titan: Unit, buildingId: string, damage: number): void {
    if (!this.state) return;
    const building = this.state.buildings.get(buildingId);
    if (!building) return;

    building.hp = Math.max(0, building.hp - damage);
    const destroyed = building.hp === 0;

    if (building.owner !== null) {
      if (building.owner === this.state.activePlayer) {
        building.busy = true;
      } else {
        building.disrupted = true;
      }
    }

    eventBus.emit('BUILDING_CRUSHED', { unitId: titan.instanceId, buildingId, damage, destroyed });

    if (destroyed && building.buildingType !== 'hq') {
      this.wreckBuilding(building);
    }
  }

  /** Remove a building and leave ruins in its place */
  private wreckBuilding(building: Building): void {
    if (!this.state) return;
    const { x, y } = building.position;
    this.state.buildings.delete(building.id);
    const tile = this.state.map[y][x];
    tile.terrainId = 'ruins';
    if (tile.content.type === 'building') tile.content = { type: 'empty' };
    for (const u of this.state.units.values()) {
      if (u.capturingBuildingId === building.id) u.capturingBuildingId = null;
    }
    if (this.state.selectedBuildingId === building.id) this.state.selectedBuildingId = null;
    updateVision(this.state);
    eventBus.emit('BUILDING_DESTROYED', { buildingId: building.id, position: { x, y } });
  }

  /** Whether an enemy titanic unit on the building is blocking this player's capture */
  isCaptureBlocked(buildingId: string, player: PlayerId): boolean {
    if (!this.state) return false;
    const building = this.state.buildings.get(buildingId);
    if (!building) return false;
    const titan = titanOnBuilding(this.state, building);
    return !!titan && titan.owner !== player;
  }

  // ========================================================================
  // COMBAT SYSTEM
  // ========================================================================

  /**
   * Show attack preview from current unit position.
   * Highlights all valid targets in range.
   */
  showAttackPreviewFromCurrent(): void {
    if (!this.state) return;
    const validPhases = ['UNIT_SELECTED', 'UNIT_MOVED'];
    if (!validPhases.includes(this.state.phase)) return;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;
    if (unit.hasActed) return;

    const definition = unitRegistry.get(unit.definitionId);
    if (!definition) return;

    // Targets for the chosen weapon. With none for it but some for another
    // weapon, the preview still opens (empty) so the player can Tab across
    const targets = getAllValidTargetsInRange(unit, unit.position, this.state, false, this.state.weaponChoice)
      .map(u => ({ unitId: u.instanceId, position: u.position }));
    const anyTargets = targets.length > 0 || getAllValidTargetsInRange(unit, unit.position, this.state).length > 0;

    // If no targets in range, go back to IDLE (unit can still move/act elsewhere)
    if (!anyTargets) {
      this.state.selectedUnitId = null;
      this.state.movePreview = null;
      this.state.attackPreview = null;
      this.setPhase('IDLE');
      return;
    }

    this.state.attackPreview = { targets };

    eventBus.emit('ATTACK_PREVIEW_SHOWN', { unitId, targets });

    this.setPhase('ACTION_PREVIEW_ATTACK_FROM_CURRENT');
  }

  /**
   * Show attack preview from a position after moving.
   * Only shows if weapon allows fire-after-move.
   */
  showAttackPreviewAfterMove(position: Position): void {
    if (!this.state) return;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;

    const definition = unitRegistry.get(unit.definitionId);
    if (!definition) return;

    // Check fire-after-move capability:
    // - If special doesn't allow fire_after_move and doesn't have auxiliary, can't attack after moving
    // - If auxiliary allows fire_after_move, can attack after moving
    const canFireAfterMove = definition.weapons.auxiliary?.fire_after_move ||
      !definition.weapons.special?.fire_after_move ||
      unit.ammo <= 0;
    
    if (!canFireAfterMove) {
      this.setPhase('UNIT_SPENT');
      return;
    }

    // Targets from the new position for the chosen weapon (only weapons that
    // allow fire_after_move); empty is fine if another weapon has some
    const targets = getAllValidTargetsInRange(unit, position, this.state, true, this.state.weaponChoice)
      .map(u => ({ unitId: u.instanceId, position: u.position }));
    const anyTargets = targets.length > 0 || getAllValidTargetsInRange(unit, position, this.state, true).length > 0;

    // If no targets in range, go to post-move action phase
    if (!anyTargets) {
      this.state.attackPreview = null;
      this.setPhase('UNIT_MOVED');
      return;
    }

    this.state.attackPreview = { targets };

    eventBus.emit('ATTACK_PREVIEW_SHOWN', { unitId, targets });

    this.setPhase('ACTION_PREVIEW_ATTACK_AFTER_MOVE');
  }

  /** Hide attack preview and return to previous state */
  hideAttackPreview(): void {
    if (!this.state) return;

    const unitId = this.state.selectedUnitId;
    if (unitId) {
      eventBus.emit('ATTACK_PREVIEW_HIDDEN', { unitId });
    }

    this.state.attackPreview = null;

    // Return to appropriate state based on how we got here
    if (this.state.phase === 'ACTION_PREVIEW_ATTACK_FROM_CURRENT') {
      this.setPhase('UNIT_SELECTED');
    } else if (this.state.phase === 'ACTION_PREVIEW_ATTACK_AFTER_MOVE') {
      this.setPhase('UNIT_MOVED');
    }
  }

  /**
   * Execute an attack on a target unit.
   * Handles all combat resolution including retaliation.
   */
  executeAttack(targetUnitId: string): void {
    if (!this.state) return;
    
    const validPhases = ['ACTION_PREVIEW_ATTACK_FROM_CURRENT', 'ACTION_PREVIEW_ATTACK_AFTER_MOVE'];
    if (!validPhases.includes(this.state.phase)) return;

    const attackerId = this.state.selectedUnitId;
    if (!attackerId) return;

    const attacker = this.state.units.get(attackerId);
    const defender = this.state.units.get(targetUnitId);

    if (!attacker || !defender) return;

    const definition = unitRegistry.get(attacker.definitionId);
    if (!definition) return;

    // Get position to attack from (current position or move destination)
    const attackPosition = attacker.position;

    // The chosen weapon, or the best one for this target on 'auto' (checks
    // ammo, fire-after-move, range and armor). Nothing to fire: nothing happens
    const weapon = getBestWeaponForTarget(attacker, defender, this.state, this.state.weaponChoice);
    if (!weapon) return;

    // Transition to resolve phase
    this.setPhase('UNIT_ACTION_RESOLVE');
    const usedSpecial = !!(weapon && definition.weapons.special && weapon === definition.weapons.special);

    // Sweep weapons also hit every other enemy ground unit at range 1.
    // Damage is worked out from the attacker's state before retaliation (one swing).
    const sweepHits: NonNullable<CombatResult['sweepHits']> = [];
    if (weapon.sweep) {
      const attackerBeforeSwing: Unit = { ...attacker };
      for (const other of [...this.state.units.values()]) {
        if (other.instanceId === defender.instanceId || other.owner === attacker.owner) continue;
        const otherDef = unitRegistry.get(other.definitionId);
        if (!otherDef || otherDef.category === 'aircraft') continue;
        if (unitDistance(attacker, other, this.state.grid) !== 1) continue;
        const damage = calculateDamage(attackerBeforeSwing, other, weapon, attackPosition, this.state);
        if (damage <= 0) continue;
        sweepHits.push({ unitId: other.instanceId, damage, destroyed: false });
      }
    }

    const combatResult = this.resolveAttack(
      attacker,
      defender,
      weapon,
      attackPosition,
      usedSpecial
    );

    for (const hit of sweepHits) {
      const other = this.state.units.get(hit.unitId);
      if (!other) continue;
      other.currentHp = Math.max(0, other.currentHp - hit.damage);
      hit.destroyed = other.currentHp === 0;
    }
    if (sweepHits.length > 0) combatResult.sweepHits = sweepHits;

    // Emit combat event
    eventBus.emit('UNIT_ATTACKED', { combat: combatResult });

    // Apply destruction
    if (combatResult.defenderDestroyed) {
      this.removeUnit(defender.instanceId);
    }
    for (const hit of sweepHits) {
      if (hit.destroyed) this.removeUnit(hit.unitId);
    }

    if (combatResult.attackerDestroyed) {
      this.removeUnit(attacker.instanceId);
    }

    // Mark attacker as having acted
    attacker.hasActed = true;

    // Clear state
    this.state.attackPreview = null;
    this.state.selectedUnitId = null;

    // Check win conditions
    this.checkWinCondition();

    // If game not over, transition to UNIT_SPENT then IDLE
    if (this.state && !this.state.winner) {
      this.setPhase('UNIT_SPENT');
    }
  }

  /**
   * Execute capture action on a building.
   * Unit must be adjacent to a non-friendly building.
   * Capture completes at end of opponent's turn.
   */
  executeCapture(buildingId: string): void {
    if (!this.state) return;

    const validPhases = ['UNIT_SELECTED', 'UNIT_MOVED'];
    if (!validPhases.includes(this.state.phase)) return;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;

    const definition = unitRegistry.get(unit.definitionId);
    if (!definition || !definition.can_capture) return;

    if (unit.hasActed) return;

    const building = this.state.buildings.get(buildingId);
    if (!building) return;

    if (building.owner === unit.owner) return;

    const isAdjacent = isUnitAdjacentToBuilding(unit, building, this.state.grid);
    if (!isAdjacent) return;

    // An enemy Giant standing on it is contesting: no capture
    if (this.isCaptureBlocked(buildingId, unit.owner)) return;

    unit.capturingBuildingId = buildingId;
    unit.hasActed = true;

    this.state.selectedUnitId = null;
    this.state.movePreview = null;
    this.state.attackPreview = null;

    eventBus.emit('UNIT_CAPTURING', { unitId, buildingId });

    this.setPhase('UNIT_SPENT');
  }

  /**
   * Execute contest action to stop enemy from capturing a building.
   * - Apply 10% damage to each enemy capturing unit
   * - Apply 5% × number of enemy capturers damage to contester
   * - Clear capturingBuildingId from all enemy capturers
   */
  executeContest(buildingId: string): void {
    if (!this.state) return;

    const validPhases = ['UNIT_SELECTED', 'UNIT_MOVED'];
    if (!validPhases.includes(this.state.phase)) return;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;

    if (unit.hasActed) return;

    const building = this.state.buildings.get(buildingId);
    if (!building) return;

    const isAdjacent = isUnitAdjacentToBuilding(unit, building, this.state.grid);
    if (!isAdjacent) return;

    // Find all ENEMY units currently capturing this building
    const enemyCapturers = [...this.state.units.values()].filter(
      u => u.owner !== unit.owner && u.capturingBuildingId === buildingId
    );

    if (enemyCapturers.length === 0) return;

    // Apply 10% damage to each enemy capturer
    for (const enemy of enemyCapturers) {
      const damage = Math.floor(enemy.maxHp * 0.1);
      enemy.currentHp = Math.max(0, enemy.currentHp - damage);
      if (enemy.currentHp === 0) {
        this.removeUnit(enemy.instanceId);
      }
    }

    // Apply 5% × number of enemy capturers (max 15%) to contester
    const contesterDamage = Math.min(enemyCapturers.length * 5, 15);
    const actualDamage = Math.floor(unit.maxHp * (contesterDamage / 100));
    unit.currentHp = Math.max(0, unit.currentHp - actualDamage);
    if (unit.currentHp === 0) {
      this.removeUnit(unit.instanceId);
      this.setPhase('UNIT_SPENT');
      return;
    }

    // Clear capturingBuildingId from all enemy capturers
    for (const enemy of enemyCapturers) {
      const enemyUnit = this.state.units.get(enemy.instanceId);
      if (enemyUnit) {
        enemyUnit.capturingBuildingId = null;
      }
    }

    // Mark contester as having acted
    unit.hasActed = true;

    this.state.selectedUnitId = null;
    this.state.movePreview = null;
    this.state.attackPreview = null;

    eventBus.emit('UNIT_CONTESTED', { unitId, buildingId, enemiesCount: enemyCapturers.length });

    this.setPhase('UNIT_SPENT');
  }

  /**
   * Check if unit can capture any adjacent building.
   */
  canCapture(): boolean {
    if (!this.state) return false;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return false;

    const unit = this.state.units.get(unitId);
    if (!unit) return false;

    const definition = unitRegistry.get(unit.definitionId);
    if (!definition || !definition.can_capture) return false;

    if (unit.hasActed) return false;

    for (const building of this.state.buildings.values()) {
      if (building.owner === unit.owner) continue;

      const isAdjacent = isUnitAdjacentToBuilding(unit, building, this.state.grid);
      if (!isAdjacent) continue;

      // An enemy Giant standing on it blocks the capture outright
      if (this.isCaptureBlocked(building.id, unit.owner)) continue;

      // If building is neutral and enemy is already capturing, can't start capture - must contest instead
      if (building.owner === null) {
        const enemyCapturing = [...this.state.units.values()].find(
          u => u.owner !== unit.owner && u.capturingBuildingId === building.id
        );
        if (enemyCapturing) continue; // skip this building, check others
      }

      return true;
    }

    return false;
  }

  /**
   * Check if unit can contest an adjacent building being captured by enemy.
   */
  canContest(): boolean {
    if (!this.state) return false;

    const unitId = this.state.selectedUnitId;
    if (!unitId) return false;

    const unit = this.state.units.get(unitId);
    if (!unit) return false;

    if (unit.hasActed) return false;

    for (const building of this.state.buildings.values()) {
      const isAdjacent = isUnitAdjacentToBuilding(unit, building, this.state.grid);
      if (!isAdjacent) continue;

      // Check if enemy is capturing this building
      const enemyCapturing = [...this.state.units.values()].find(
        u => u.owner !== unit.owner && u.capturingBuildingId === building.id
      );
      if (enemyCapturing) return true;
    }

    return false;
  }

  /**
   * Core combat resolution logic.
   * 1. Calculate damage from attacker to defender
   * 2. Apply damage to defender
   * 3. If defender survives and can retaliate, calculate retaliation
   * 4. Consume ammo if special weapon was used
   * 5. Return combat result
   */
  private resolveAttack(
    attacker: Unit,
    defender: Unit,
    weapon: { damage_vs_armor: Record<string, number>; range_penalty_multiplier: number; min_range: number; max_range: number; uses_ammo: boolean },
    fromPosition: Position,
    _usedSpecial: boolean
  ): CombatResult {
    // Calculate damage (attacker has first-strike bonus)
    const damageDealt = calculateDamage(attacker, defender, weapon as any, fromPosition, this.state!, false);

    // Apply damage to defender
    const defenderAfterDamage = Math.max(0, defender.currentHp - damageDealt);
    const defenderDestroyed = defenderAfterDamage <= 0;
    defender.currentHp = defenderAfterDamage;

    // Handle retaliation if defender survives
    let retaliationDamage: number | undefined;
    let attackerDestroyed: boolean | undefined;

    if (!defenderDestroyed && canRetaliate(defender, attacker, defender.position, this.state!)) {
      const retaliationWeapon = getBestRetaliationWeapon(defender, attacker, this.state!);
      if (retaliationWeapon) {
        retaliationDamage = calculateDamage(defender, attacker, retaliationWeapon, defender.position, this.state!, true);

        // Apply retaliation damage
        const attackerAfterRetaliation = Math.max(0, attacker.currentHp - retaliationDamage);
        attackerDestroyed = attackerAfterRetaliation <= 0;
        attacker.currentHp = attackerAfterRetaliation;
      }
    }

    // Consume ammo if the weapon uses it
    if (weapon.uses_ammo && attacker.ammo > 0) {
      attacker.ammo--;
    }

    return {
      attackerId: attacker.instanceId,
      defenderId: defender.instanceId,
      damageDealt,
      defenderDestroyed,
      retaliationDamage,
      attackerDestroyed,
    };
  }

  /** Remove a destroyed unit from the game */
  private removeUnit(unitId: string): void {
    if (!this.state) return;

    const unit = this.state.units.get(unitId);
    if (!unit) return;

    // Clear every tile it covered
    clearUnitFromMap(this.state, unit);

    // Remove from units map
    this.state.units.delete(unitId);

    // Update vision after a unit dies
    updateVision(this.state);

    // Emit destruction event
    eventBus.emit('UNIT_DESTROYED', { unitId });

    // Check win condition
    this.checkWinCondition();
  }

  // ========================================================================
  // TURN MANAGEMENT
  // ========================================================================

  /** End the current unit's turn without further actions */
  endUnitTurn(): void {
    if (!this.state) return;
    
    const validPhases = ['UNIT_SELECTED', 'UNIT_MOVED', 'UNIT_SPENT'];
    if (!validPhases.includes(this.state.phase)) return;

    const unitId = this.state.selectedUnitId;
    if (unitId) {
      const unit = this.state.units.get(unitId);
      if (unit) {
        unit.hasActed = true;
        unit.hasMoved = true;
      }
    }

    // Clear selections
    this.state.selectedUnitId = null;
    this.state.movePreview = null;
    this.state.attackPreview = null;

    this.setPhase('IDLE');
  }

  /** End the current player's turn */
  endTurn(): void {
    if (!this.state) return;
    if (this.state.phase === 'GAME_OVER') return;

    // Clear all selections
    this.state.selectedUnitId = null;
    this.state.selectedBuildingId = null;
    this.state.movePreview = null;
    this.state.attackPreview = null;

    // Trigger turn end processing
    this.setPhase('TURN_END');
  }

  // ========================================================================
  // WIN CONDITIONS
  // ========================================================================

  /**
   * Check if the game has been won.
   * Win conditions:
   * 1. Destroy all enemy units
   * 2. Capture enemy HQ (captureProgress >= 100)
   */
  private checkWinCondition(): void {
    if (!this.state) return;

    let player1Units = 0;
    let player2Units = 0;
    let player1HqDestroyed = false;
    let player2HqDestroyed = false;

    // Count units per player
    for (const unit of this.state.units.values()) {
      if (unit.owner === 1) player1Units++;
      if (unit.owner === 2) player2Units++;
    }

    console.log('checkWinCondition called', { player1Units, player2Units, winner: this.state.winner });

    // Check HQ destruction status (Wargroove-style: destroyed when HP = 0)
    for (const building of this.state.buildings.values()) {
      if (building.buildingType === 'hq') {
        if (building.hp <= 0 && building.owner === 1) {
          player1HqDestroyed = true; // Player 1's HQ destroyed
        }
        if (building.hp <= 0 && building.owner === 2) {
          player2HqDestroyed = true; // Player 2's HQ destroyed
        }
      }
    }

    // Check win conditions: lose if your HQ is destroyed
    if (player1HqDestroyed) {
      this.state.winner = 2;
      this.setPhase('GAME_OVER');
      eventBus.emit('GAME_OVER', { winner: 2 });
      return;
    }

    if (player2HqDestroyed) {
      this.state.winner = 1;
      this.setPhase('GAME_OVER');
      eventBus.emit('GAME_OVER', { winner: 1 });
      return;
    }

    if (player1Units === 0) {
      this.state.winner = 2;
      this.setPhase('GAME_OVER');
      eventBus.emit('GAME_OVER', { winner: 2 });
      return;
    }

    if (player2Units === 0) {
      this.state.winner = 1;
      this.setPhase('GAME_OVER');
      eventBus.emit('GAME_OVER', { winner: 1 });
      return;
    }
  }

  // ========================================================================
  // UTILITY METHODS
  // ========================================================================

  /** Start the game (used after initialization) */
  startGame(): void {
    if (!this.state) return;
    this.setPhase('TURN_START');
  }

  /** Get tile at position, or null if out of bounds */
  getTileAt(position: Position): Tile | null {
    if (!this.state) return null;
    if (
      position.y < 0 ||
      position.y >= this.state.map.length ||
      position.x < 0 ||
      position.x >= this.state.map[0].length
    ) {
      return null;
    }
    return this.state.map[position.y][position.x];
  }

  /** Get unit at position, or null if no unit there */
  getUnitAt(position: Position): Unit | null {
    const tile = this.getTileAt(position);
    if (!tile) return null;
    if (tile.content.type !== 'unit') return null;
    return this.state!.units.get(tile.content.unitId) || null;
  }

  /** Get building at position, or null if no building there */
  getBuildingAt(position: Position): Building | null {
    // Check buildings Map for a building at this position
    // (units overwrite tile content, so we can't rely on tile.content.type)
    for (const building of this.state!.buildings.values()) {
      if (building.position.x === position.x && building.position.y === position.y) {
        return building;
      }
    }
    return null;
  }

  /**
   * Preview combat damage without applying it.
   * Returns deterministic damage estimates for UI display.
   */
  previewCombat(attackerId: string, defenderId: string): CombatPreview | null {
    if (!this.state) return null;

    const attacker = this.state.units.get(attackerId);
    const defender = this.state.units.get(defenderId);
    
    if (!attacker || !defender) return null;

    const attackerDef = unitRegistry.get(attacker.definitionId);
    if (!attackerDef) return null;

    const weapon = getBestWeaponForTarget(attacker, defender, this.state, this.state.weaponChoice);
    if (!weapon) return null;

    // Calculate attacker damage (with first-strike bonus)
    const attackerDamage = calculateDamage(
      attacker,
      defender,
      weapon,
      attacker.position,
      this.state,
      false
    );

    // Check if defender can retaliate (using defender's current HP)
    const defenderCanRetaliate = canRetaliate(defender, attacker, defender.position, this.state);

    let defenderRetaliation: number | null = null;

    if (defenderCanRetaliate) {
      const retaliationWeapon = getBestRetaliationWeapon(defender, attacker, this.state);
      if (retaliationWeapon) {
        // Create a copy of defender with reduced HP for retaliation calculation
        const defenderAfterHit: Unit = {
          ...defender,
          currentHp: Math.max(0, defender.currentHp - attackerDamage),
        };

        defenderRetaliation = calculateDamage(
          defenderAfterHit,
          attacker,
          retaliationWeapon,
          defender.position,
          this.state,
          true
        );
      }
    }

    // Determine if it's a poor trade (retaliation > attacker damage)
    const poorTrade = defenderRetaliation !== null && defenderRetaliation > attackerDamage;

    return {
      attackerDamage,
      defenderRetaliation,
      poorTrade,
    };
  }
}

// Export singleton instance
export const gameEngine = new GameEngine();
