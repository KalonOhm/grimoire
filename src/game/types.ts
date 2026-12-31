// ============================================================================
// CORE TYPE DEFINITIONS FOR GRAVE TONNAGE
// ============================================================================
// This file defines all the fundamental types used throughout the game.
// These types are framework-agnostic and can be used by any rendering layer.

import type { Grid } from './grid';

// Type aliases for semantic clarity
export type PlayerId = 1 | 2;          // Only 2 players in MVP
export type UnitId = string;           // Unique instance ID assigned at creation
export type TileX = number;           // Grid coordinate X
export type TileY = number;           // Grid coordinate Y

// Position on the game grid: a tile, or with a corner, the point where three
// hexes meet. Three-hex units stand on those (see "Hex vertices" in grid.ts)
export interface Position {
  x: TileX;
  y: TileY;
  corner?: HexCorner;
}

export type HexCorner = 'top' | 'bottom';

// ============================================================================
// MOVEMENT SYSTEM TYPES
// ============================================================================
// Movement type determines how a unit interacts with terrain costs.
// Each type has different movement costs for each terrain type.
export type MovementType =
  | 'foot'       // Standard foot movement
  | 'tread'      // Tanks, heavy vehicles
  | 'tire'       // Wheeled vehicles
  | 'fly'        // Aircraft (high altitude, can hover, fuel consumption)
  | 'hover'      // Hovercraft, skimmers, repulsorlift: sustained hover, can sit over deep water
  | 'jump'       // Jump packs: short bursts over obstacles, must land on solid ground/shallows
  | 'mech'       // Walkers (slow, steady, wade shallows and rivers)
  | 'titanic_walker' // Titanic walkers (Giants etc.): wade lakes, not abyssal depths
  | 'amphibious' // Amphibious vehicles: drive on land and through water, not abyssal depths
  | 'naval'      // Sea units (future)
  | 'mount';     // Mounted cavalry (future)

// ============================================================================
// ARMOR CLASS SYSTEM
// ============================================================================
// Armor classes replace per-unit damage tables for better extensibility.
// When unit A attacks unit B, we look up: A.weapon.damage_vs_armor[B.armor]
// Adding a new unit only requires defining its armor class - no edits to other units.
export type ArmorClass =
  | 'light_infantry'        // Featherweights
  | 'heavy_infantry'        // Plumbliners, the Hurled
  | 'super_heavy_infantry' // (none yet)
  | 'mounted'               // Bikes and skimmers (none yet)
  | 'light_vehicle'         // Jeeps and light skimmers (none yet)
  | 'medium_vehicle'        // Old Cough, Strider
  | 'heavy_vehicle'         // Iron Sow, Bastion, giants
  | 'fortification'         // Buildings, Bunkers, HQs
  | 'aircraft';             // Thrown Anvil

// ============================================================================
// UNIT TYPES
// ============================================================================

// Category determines movement blocking rules and visuals
// - infantry: Can pass through friendlies, enter ruins
// - mounted: Can pass through friendlies, enter ruins (cavalry, bikes, jetbikes)
// - vehicle: Blocked by vehicles/monsters, cannot enter ruins
// - monster: Blocked by vehicles/monsters, cannot enter ruins
// - aircraft: Pass over all except enemy aircraft
export type UnitCategory = 'infantry' | 'mounted' | 'vehicle' | 'monster' | 'aircraft';

// Keywords add rules on top of the category
// - titanic: too big to hide in cover, and revealed whole if any part is seen.
//   Crosses, stops on and crushes buildings. Infantry, mounted, jump/hover and
//   aircraft can pass through it; vehicles and monsters can't.
// - strides: steps over any unit, trampling enemy ground units. Never ambushed.
// - shoves: can stop on single-tile units of either side, which are pushed out to
//   the nearest free tile
export type UnitKeyword = 'titanic' | 'strides' | 'shoves';

// The tiles a unit covers (see footprint.ts)
// - single: one tile
// - trihex: the 3 hexes around a corner. Square maps use a 2x2 block instead
// - flower: a hex and the 6 around it. Hex maps only
export type Footprint = 'single' | 'trihex' | 'flower';

// Combat model determines how damage affects unit effectiveness
// - 'linear': Effectiveness scales with HP fraction (infantry squads)
// - 'stepped': Full effectiveness until threshold, then degraded (vehicles)
export type CombatModel = 'linear' | 'stepped';

// Roster system: visible models are derived, not hardcoded
// Plumbliner: 5 models × 20 HP = 100 total HP, shows 5 sprites at full HP
// Iron Sow: 1 model × 120 HP = 120 total HP, shows 1 sprite always
export interface Roster {
  model_count: number;   // How many models in the unit
  hp_per_model: number;  // HP per model for display calculations
}

// Effects applied when a 'stepped' combat model unit drops below threshold
export interface DamagedEffects {
  damage_multiplier: number;  // e.g., 0.5 = half damage output
  movement_modifier: number; // e.g., -2 = reduced movement points
}

// Weapon definition with all combat parameters
// Damage is looked up by defender's armor class, not defender's unit type
/** One of a unit's two weapon mounts */
export type WeaponSlot = 'auxiliary' | 'special';

/** Which weapon to attack with: 'auto' picks the best one for each target */
export type WeaponChoice = 'auto' | WeaponSlot;

export interface Weapon {
  name: string;                          // Display name
  uses_ammo: boolean;                   // Whether weapon consumes ammo
  min_range: number;                    // Minimum attack range (1 = melee)
  max_range: number;                    // Maximum attack range
  fire_after_move: boolean;             // Can shoot after moving (artillery cannot)
  range_penalty_multiplier: number;     // Damage multiplier beyond range 1
  sweep?: boolean;                      // Melee sweep: an active attack also hits every other enemy ground unit at range 1 (no retaliation from them)
  // Lookup table: damage vs each armor class
  // -1 or undefined = cannot target this armor class
  damage_vs_armor: Partial<Record<ArmorClass, number>>;
}

// Complete unit definition loaded from JSON
// This is the TEMPLATE from which actual unit instances are created
export interface UnitDefinition {
  id: string;                           // Unique ID (e.g., "plumbliner_squad")
  name: string;                         // Display name
  faction: string;                       // e.g., "ballast"
  category: UnitCategory;               // Base rules for who blocks whom
  keywords?: UnitKeyword[];             // Extra rules, e.g. for titanic units
  cost: number;                         // Resources to purchase
  
  // Roster determines visible models and total HP
  roster: Roster;
  
  // Combat model: linear (multi-model) or stepped (vehicles)
  combat_model: CombatModel;
  damaged_threshold?: number;           // % HP threshold for stepped models
  damaged_effects?: DamagedEffects;     // Effects when below threshold
  
  // Armor class for damage lookup
  armor: ArmorClass;
  
  // Movement parameters
  movement: {
    points: number;  // Movement points available
    type: MovementType;  // Movement type for terrain cost lookup
  };
  
  vision: number;  // How far unit can see (for fog of war - future)
  supply: number;  // Movement supply (rations for infantry, fuel for vehicles/air)
  ammo: number;   // Weapon ammo for special weapon
  
  can_capture: boolean;  // Can capture buildings
  
  // Transport system uses tags, not hardcoded IDs
  // Unit can be loaded into transports with matching tags
  transport_tags_allowed: string[];
  
  weapons: {
    auxiliary: Weapon;   // Required - infinite ammo, typically melee/sidearm
    special?: Weapon;    // Optional - uses ammo, typically ranged/main weapon
  };
  
  sprite: string;  // Sprite key for rendering

  // Shape on the grid (default: single). A trihex unit's position is the corner
  // its three hexes share; on square maps, the top-left tile of its 2x2 block.
  // A flower unit's position is its centre hex.
  footprint?: Footprint;
  // Units that stride: % of max HP dealt to each enemy ground unit they step over
  trample_damage_pct?: number;
  // Titanic units: flat HP dealt to each building they step onto, once per move
  // (any owner, including their own)
  crush_damage?: number;
  // Short label drawn on the unit token (defaults to the name's first letter)
  label?: string;
}

// Runtime unit instance - created from UnitDefinition
// Contains current state that changes during gameplay
export interface Unit {
  instanceId: string;   // Unique ID assigned at creation
  definitionId: string; // Reference to UnitDefinition.id
  
  owner: PlayerId;      // Which player controls this unit
  position: Position;   // Current grid position
  
  // HP stored at high resolution (e.g., 0-100) separate from display
  // Display HP = currentHp / hp_per_model
  currentHp: number;
  maxHp: number;
  
  // Turn state flags
  hasMoved: boolean;  // Can still move this turn
  hasActed: boolean; // Can still act this turn
  
  supply: number;      // Remaining movement supply
  ammo: number;       // Remaining ammo for special weapon
  
  captureProgress: number; // 0-100 progress on current capture
  capturingBuildingId: string | null; // Building currently being captured
}

// ============================================================================
// TERRAIN SYSTEM
// ============================================================================

// Terrain ID used in map data
export type TerrainId =
  | 'plains' | 'forest' | 'mountain' | 'road' | 'river' | 'bridge'
  | 'ruins' | 'water' | 'impassable' | 'wasteland' | 'ash_wastes' | 'barrens' | 'stronghold';

// Terrain type definition with all gameplay effects
export interface TerrainType {
  id: TerrainId;
  name: string;
  
  // Defense reduces incoming damage (percentage)
  // e.g., 30 = incoming damage reduced by 30%
  defense: number;
  
  // Movement cost per movement type
  // Negative or undefined = impassable for that type
  // e.g., forest: { infantry: 1, tread: 2 }
  movement_cost: Partial<Record<MovementType, number>>;
  
  blocks_movement: boolean;  // Impassable to every movement type, overriding movement_cost (e.g. "impassable"). Leave false to use per-type costs.

  // Movement types that may cross this terrain but not end a move on it
  // (e.g. jump packs over deep water). They still need a movement_cost entry.
  pass_only?: MovementType[];
}

// Wargroove-style building (HQ, factory, city) - separate entity with HP
export type BuildingType = 'hq' | 'factory' | 'city';

export interface Building {
  id: string;
  buildingType: BuildingType;
  position: Position;
  owner: PlayerId | null;  // null = neutral
  maxHp: number;
  hp: number;
  producedThisTurn: boolean; // Factories can produce one unit per turn
  // Out of action ("conducting repairs") for the owner's current turn:
  // no income, no production. Caused by a titanic unit on or through it.
  busy: boolean;
  // A titanic unit went through it outside the owner's turn: out of action
  // on the owner's next turn
  disrupted: boolean;
}

// ============================================================================
// MAP AND TILE SYSTEM
// ============================================================================

// Discriminated union for tile content
// TypeScript's pattern matching ensures we handle all cases
export type TileContent =
  | { type: 'empty' }                           // No content
  | { type: 'unit'; unitId: string }            // Unit on tile
  | { type: 'building'; buildingId: string };   // Building on tile

// Single tile on the map
export interface Tile {
  x: TileX;
  y: TileY;
  terrainId: TerrainId;  // Base terrain type
  content: TileContent;     // Current occupant
}

// Board shape. Hexes are pointy-top with odd rows shifted half a tile right.
export type GridType = 'square' | 'hex';

// Complete map data loaded from JSON
export interface MapData {
  id: string;
  name: string;
  description?: string; // Optional blurb shown on the map selection screen
  width: number;
  height: number;
  gridType?: GridType; // Board shape, square if omitted
  fogOfWar?: boolean; // Optional flag to enable Fog of War for this map
  
  // 2D array of terrain IDs
  terrain: TerrainId[][];
  
  // Initial unit placements (before game starts)
  units: Array<{
    definitionId: string;  // Reference to UnitDefinition.id
    owner: PlayerId;
    position: Position;
  }>;
  
  // Initial building placements
  buildings: Array<{
    buildingType: BuildingType;
    position: Position;
    // Optional starting owner. Omit to use the default rules
    // (HQs go to the nearest player's units, everything else is neutral).
    // Use null to force a building neutral.
    owner?: PlayerId | null;
  }>;
}

// ============================================================================
// STATE MACHINE
// ============================================================================
// All game states. UI interprets input based on current state.
// No hidden state inference - everything is explicit.

// Global game states
export type GamePhase =
  | 'BOOT'                                   // Loading assets and data
  | 'TURN_START'                             // Start of turn processing
  | 'IDLE'                                   // No selection, waiting for input
  | 'UNIT_SELECTED'                          // Unit selected, showing actions
  | 'UNIT_MOVED'                             // Unit has moved, showing post-move actions
  | 'ACTION_PREVIEW_MOVE'                    // Showing movement range
  | 'ACTION_PREVIEW_ATTACK_FROM_CURRENT'    // Showing attack targets from current position
  | 'ACTION_PREVIEW_ATTACK_AFTER_MOVE'      // Showing attack targets from destination
  | 'ACTION_PREVIEW_CAPTURE'                 // Showing capture target
  | 'ACTION_PREVIEW_LOAD'                    // Showing valid transports
  | 'ACTION_PREVIEW_UNLOAD'                  // Showing valid unload tiles
  | 'ACTION_PREVIEW_MERGE'                   // Showing valid merge targets
  | 'ACTION_CONFIRM'                         // Awaiting confirmation
  | 'UNIT_ACTION_RESOLVE'                    // Animating and applying action
  | 'UNIT_SPENT'                             // Unit finished acting
  | 'TURN_END'                               // Processing end of turn
  | 'GAME_OVER'                              // Game ended, winner declared
  // Building interaction branch
  | 'BUILDING_SELECTED'                      // Building selected, showing actions
  | 'ACTION_PREVIEW_BUILD'                   // Showing unit production menu
  | 'ACTION_CONFIRM_BUILD'                   // Confirming unit purchase
  | 'BUILDING_ACTION_RESOLVE';               // Creating purchased unit

// One entry in a factory's production menu
export interface BuildOption {
  definition: UnitDefinition;
  canBuild: boolean;
  reason: string | null; // Why it can't be built, for the UI
}

// Complete game state
export interface GameState {
  // Current state machine phase
  phase: GamePhase;
  
  // Turn management
  activePlayer: PlayerId;   // Whose turn it is
  currentTurn: number;      // Current turn number
  
  // Fog of War
  fogOfWar: boolean;
  visibleTiles: Set<string>; // Set of "x,y" keys that the active player can see
  
  // Player resources
  players: {
    1: { resources: number };
    2: { resources: number };
  };
  
  // Game entities
  units: Map<string, Unit>;      // All units by instance ID
  buildings: Map<string, Building>; // All buildings by ID
  map: Tile[][];                 // 2D tile array
  grid: Grid;                    // Shape and dimensions of the map
  
  // Selection state
  selectedUnitId: string | null;
  selectedBuildingId: string | null;
  
  // Preview state (for highlighting)
  movePreview: {
    reachableTiles: Position[];  // Tiles unit can reach
    blockedTiles: Position[];  // In range, but occupied (marked with an X)
    path: Position[];           // Path to selected destination
    hoverPath?: Position[];      // Path drawn by the cursor so far
    destination: Position | null; // Selected destination
  } | null;
  
  attackPreview: {
    targets: Array<{ unitId: string; position: Position }>;
  } | null;

  // Weapon the selected unit attacks with (Tab cycles it): 'auto' picks the
  // best weapon for each target
  weaponChoice: WeaponChoice;

  // Unit production: chosen unit and the tiles it can be placed on
  buildPreview: {
    buildingId: string;
    definitionId: string;
    spawnTiles: Position[];
  } | null;
  
  // Win condition
  winner: PlayerId | null;
}

// Context for action resolution
export interface ActionContext {
  unitId: string;
  fromPosition: Position;
  toPosition?: Position;
  targetUnitId?: string;
  weaponName?: string;
}

// Result of combat resolution
export interface CombatResult {
  attackerId: string;
  defenderId: string;
  damageDealt: number;
  defenderDestroyed: boolean;
  retaliationDamage?: number;
  attackerDestroyed?: boolean;
  // Extra enemies hit by a sweep weapon
  sweepHits?: Array<{ unitId: string; damage: number; destroyed: boolean }>;
}

// Preview of combat without applying damage (for UI display)
export interface CombatPreview {
  attackerDamage: number;      // Damage attacker will deal
  defenderRetaliation: number | null;  // Damage defender will retaliate, or null if no retaliation
  poorTrade: boolean;         // True if retaliation > attacker damage
}
