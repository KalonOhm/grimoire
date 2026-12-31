# Grave Tonnage - Design Document

## Overview

Grave Tonnage is a turn-based tactical strategy game in the tradition of Advance Wars and Wargroove, set in an original sci-fi world where weight is the thing worth fighting over (see WORLD.md). The game is being built as a solo indie project with the goal of creating a modular, data-driven engine that allows for easy expansion of new factions and content.

## Technology Stack

- **Frontend**: React 18 + TypeScript
- **Rendering**: React (`GameBoard.tsx`): the board is SVG hexes, units and menus are HTML on top. Phaser 4 is deferred - see "Planned Direction → Rendering"
- **Bundler**: Vite 5
- **Distribution**: Browser-based (shareable link)

## Architecture

### Core Principles

1. **Framework-Agnostic Game Logic**: All game state and logic lives in `src/game/` as plain TypeScript, completely independent of the rendering framework.

2. **Event-Driven UI**: React reads game state via an EventBus and writes to it only by dispatching player-intent events. This ensures the game logic is testable and the UI is reactive.

3. **Data-Driven Content**: Units, terrain, maps, weapons, and armor classes all live in JSON files loaded into typed registries at startup. Adding content = adding files, not changing engine code.

4. **Explicit State Machine**: All input interpretation and game flow is handled by a finite state machine. No hidden state inference.

### Directory Structure

```
src/
├── game/           # Framework-agnostic game logic
│   ├── types.ts    # Core type definitions
│   ├── events.ts   # EventBus and event types
│   ├── registry.ts # Data registries
│   ├── grid.ts     # Grid shape: neighbours, distance, ranges, pixel conversion
│   ├── footprint.ts # Tiles covered by multi-tile units
│   ├── vision.ts   # Fog of war
│   ├── movement.ts # Pathfinding and movement
│   ├── combat.ts   # Combat resolution
│   ├── engine.ts   # Game engine and state machine
│   └── loader.ts   # Data file loading
├── components/     # React UI components
│   ├── GameBoard.tsx
│   ├── GameUI.tsx
│   └── useGameEvent.ts
└── App.tsx        # Main React entry

data/
├── units/          # Unit JSON definitions
├── terrain/        # Terrain type definitions
└── maps/           # Map data files
```

## Game State Machine

### Global States

| State | Description |
|-------|-------------|
| `BOOT` | Assets/data load, map instantiation |
| `TURN_START` | Refresh units, apply start-of-turn effects, collect income |
| `IDLE` | No unit selected; player may inspect or select |
| `UNIT_SELECTED` | Ready unit selected; show legal actions |
| `UNIT_MOVED` | Unit has moved; showing post-move actions |
| `ACTION_PREVIEW_MOVE` | Show reachable tiles and path preview |
| `ACTION_PREVIEW_ATTACK_FROM_CURRENT` | Show valid targets from current position |
| `ACTION_PREVIEW_ATTACK_AFTER_MOVE` | Show valid targets from destination tile |
| `ACTION_PREVIEW_CAPTURE` | Show capture target |
| `ACTION_PREVIEW_LOAD` | Show valid transports to load into |
| `ACTION_PREVIEW_UNLOAD` | Show valid tiles to unload unit |
| `ACTION_PREVIEW_MERGE` | Show valid merge targets |
| `ACTION_CONFIRM` | Awaiting player confirmation |
| `UNIT_ACTION_RESOLVE` | Animate and apply action |
| `UNIT_SPENT` | Unit marked spent; return to IDLE |
| `TURN_END` | Process cleanup, swap active player, go to TURN_START |
| `GAME_OVER` | Winner determined; input limited |
| `BUILDING_SELECTED` | Owned building selected |
| `ACTION_PREVIEW_BUILD` | Show unit production menu |
| `ACTION_CONFIRM_BUILD` | Confirm spending credits |
| `BUILDING_ACTION_RESOLVE` | Create unit, deduct credits |

## Deferred Features

### Core Gameplay
- Building attack (enemy building retaliates)
- Building repair (restore friendly building HP)
- Unit production from factories

### Units & Logistics
- Fuel and ammo system
- Supply/resupply mechanics
- Transport units (load/unload)
- Unit merging

### AI & Opponents
- AI opponents
- Fog of War

### Faction System
- CO/Warlord powers (Strategem system)
- Faction-specific bonuses

### Controls & UI
- Keyboard/controller controls
- Sound effects and animations

### Advanced Terrain
- Passable-for-air terrain (fly over, can't land)
- Flyover for all buildings

## Combat System

### Damage Formula

```
finalDamage = floor(
  baseDamage × attackerEffectiveness × rangePenalty × terrainDefenseReduction
)
```

Where:
- `attackerEffectiveness = currentHP / maxHP` (linear model)
- `rangePenalty = 1.0` for range 1, `weapon.range_penalty_multiplier` beyond
- `terrainDefenseReduction = 1 - (terrain.defense / 100)`

### Retaliation Rules

1. Defender must survive initial damage
2. Defender must have a weapon that can target attacker
3. Attacker must be within weapon's range band
4. Defender uses HP **after** taking incoming damage for retaliation calculation

### Combat Models

- **Linear**: Effectiveness scales with HP fraction (standard AW-style)
- **Stepped**: Full effectiveness until damaged_threshold, then applies damaged_effects modifiers

## Data Schemas

### Unit Definition

```typescript
interface UnitDefinition {
  id: string;
  name: string;
  faction: string;
  category: 'infantry' | 'mounted' | 'vehicle' | 'monster' | 'aircraft';
  cost: number;
  roster: { model_count: number; hp_per_model: number };
  combat_model: 'linear' | 'stepped';
  damaged_threshold?: number;
  damaged_effects?: { damage_multiplier: number; movement_modifier: number };
  armor: ArmorClass;
  movement: { points: number; type: MovementType };
  vision: number;
  fuel: number;
  ammo: number;
  can_capture: boolean;
  transport_tags_allowed: string[];
  weapons: {
    primary: Weapon;
    secondary?: Weapon;
  };
}
```

### Armor Classes

- `light_infantry` - Featherweights
- `heavy_infantry` - Plumbliners, the Hurled
- `super_heavy_infantry` - (none yet)
- `mounted` - Skimmer
- `light_vehicle` - Jeeps and light skimmers (none yet)
- `medium_vehicle` - Old Cough, Strider
- `heavy_vehicle` - Iron Sow, Bastion, giants
- `fortification` - Buildings, Bunkers, HQs
- `aircraft` - Thrown Anvil

## Movement System

- One Dijkstra search per selected unit drives the highlight, the default path and player-drawn paths; see "Planned Direction → Movement" for the rules
- Per-unit movement points and per-terrain costs
- Movement types: foot, tread, tire, fly, hover, mech, naval, mount
- Categories: infantry, mounted, vehicle, monster, aircraft
- Ground units can pass through friendly units (infantry, mounted)
- Hover units can path through enemies
- Vehicle/monster cannot pass through each other
- Enemy ground units block all ground units, including vehicles and monsters (exceptions: jump/hover units, and infantry/mounted passing a Giant). Giants step over everything
- Aircraft may move over all except enemy aircraft
- Fly/hover can fly over buildings

## Planned Direction

Agreed in planning. Done so far: the `grid.ts` extraction and its unit tests (Roadmap Phases 0-1), the movement rework (Phase 2), the hex math (Phase 3) and the SVG hex board (Phase 4). The step-by-step checklist is in TODO.md → "Roadmap". Guiding rule: make it work first, make it better later. Prove the hex concept with simple visuals before investing in animation, zoom or a new renderer.

### Hex Grid

- **Pointy-top hexes, odd rows offset.** Each terrain row in the map JSON stays a visual row, so maps remain readable in a text editor.
- **`Position {x, y}` stays offset coordinates (column, row)** in map data and game state, so `map[y][x]`, `positionKey` and the map JSON format are unchanged. Cube/axial coordinates are used only inside `src/game/grid.ts` for distance, ranges and lines.
- **All grid-shape knowledge lives in `grid.ts`**: neighbours, distance, positions in range, pixel conversion, vertex snapping. Nothing else hard-codes `x ± 1` or Manhattan distance.
- **Hexes only.** Square maps were kept for comparison during the switch, then removed with their code once hexes felt right (last version with squares: commit `1ce0b15`). The `Grid` in `GameState.grid` is just the board's width and height; distances and pixels don't need it.
- **Balance impact:** at the same radius a hex area is ~50% larger than a square diamond (3N²+3N+1 vs 2N²+2N+1), diagonals stop being expensive, and units have 6 neighbours. Expect to trim movement points, ranges and vision. Surrounds, sweep and adjacency effects get stronger.
- **Zone of control** (`getZoneCost`): +1 movement for each step from one hex next to an enemy straight to another. It slows slipping past a line without freezing anyone in place. Only visible enemies count, on the known and the real board alike, so costs never reveal hidden units or change mid-move. Titanic units neither feel nor have one, which keeps slipping past a giant possible.
- **Flanking** (`getFlankingBonus`): +10% damage for each other friendly ground unit touching the target, up to +30%. Each unit counts once, so big targets simply have more room around them: swarming is how small units bring down giants.
- Existing maps are re-authored rather than auto-converted (offset rows shear them).

### Unit Size Classes

`titanic` used to be one word doing three jobs: category (blocking), movement type (terrain costs) and footprint (2x2). It is now split into separate fields:

| Field | Values | Controls |
|---|---|---|
| `footprint` | `single` / `trihex` / `flower` | Shape, stepping, hexes occupied |
| `movement.type` | foot, tread, `titanic_walker`, ... | Terrain costs |
| `category` | infantry / mounted / vehicle / monster / aircraft | Base blocking rules |
| `keywords` | e.g. `titanic`, `strides` | Rules that currently hang off "titanic" |

- **`titanic` keyword**: can't hide in forest/ruins, fully revealed if any covered hex is visible, crushes buildings, infantry/mounted/jump/hover pass through it.
- **`strides` keyword** (walkers only): steps over units and tramples them.
- **Tri-hex**: the 3 hexes around a shared vertex. Its position is that vertex: a `Position` with a `corner` (`top` or `bottom` of the named tile). `neighbors`, `toPixel` and `getFootprintTiles` understand corners, so path search, range, fog, trampling and crushing need no special cases. Moves vertex to vertex (the hex version of today's centre-vertex movement). Each step leaves 1 hex, enters 1 and keeps 2, so the triangle flips between point-down and point-up. A step is only about half a hex, and movement points are deliberately not raised to make up for it: these units should feel chunky.
- **Flower**: centre hex plus its ring of 6. Moves by the centre hex. Each step enters 3 new hexes and costs the worst of them. Needs larger maps.
- **`shoves` keyword** (Colossus): may stop on single-tile units, pushing them to the nearest free tile. A unit this wide would otherwise be stopped by anyone standing in the way.
- Range (nearest covered hex), terrain defence (worst covered hex) and fog reveal (any covered hex) already work for any shape that is a list of hexes.

| Example unit | Footprint | Movement | Keywords |
|---|---|---|---|
| Strider (light walker) | single | `mech` | - |
| Tollman / Sexton | trihex | `titanic_walker` | titanic, strides |
| Bastion (super-heavy tank) | trihex | `tread` | titanic |
| Colossus (largest walker) | flower | `titanic_walker` | titanic, strides, shoves |

A titanic unit that doesn't stride (Bastion) follows the normal vehicle blocking rules: it can't enter enemy-held hexes or pass friendly vehicles, but it and friendly infantry pass each other. It still crushes buildings, and hidden enemies can ambush it.

### Movement

Implemented in Roadmap Phase 2 (`movement.ts`, tests in `movement.test.ts`).

- **One search per selection**: a Dijkstra flood from the selected unit records cost and parent for every reachable tile. The highlight and the default path come from the same search and the same rules.
- **Plans use player knowledge**: hidden enemies are treated as empty ground.
- **Cursor-trail paths**: the path follows the cursor. Re-entering a hex on the path trims back to it; an adjacent affordable hex is appended; otherwise the cheapest path from the current end (keeping the prefix) is used, falling back to the cheapest path from the unit. A plain click still gives the cheapest path.
- **The engine validates and walks exactly the submitted path** (adjacent steps, within budget, legal on known information), so a future AI or network opponent can't submit an illegal path.
- **Ambush = a step that `canPassThrough` forbids on the real board.** One rule set serves planning (known board) and execution (real board). As a consequence, aircraft are only ambushed by hidden enemy aircraft, and jump/hover units pass over hidden ground units. Supply is charged only for steps actually taken, and an ambushed unit's turn ends. A unit whose landing spot holds a hidden enemy it may pass over (jump, flying, Giants) stops short without being ambushed.
- Footprint units use the same trail logic over anchor positions (adjacent vertex for tri-hex, adjacent centre hex for flower).

### Rendering

- **Stay with React; draw the hex board as SVG** (`<polygon>` tiles and overlays, SVG hit-testing for picking). Unit tokens, the move arrow and menus are positioned through `grid.ts`'s `toPixel`.
- **Phaser is deferred, not rejected.** It would bring camera pan/zoom, hex tilemaps from the Tiled editor, tweens/particles, sprite atlases, audio and gamepad input. It costs a React/canvas split (menus anchored to tiles need camera-aware positioning) and a rewrite of `GameBoard.tsx`'s rendering. Because the engine is renderer-agnostic and broadcasts through the EventBus, adding a Phaser board later only replaces the board component. If revisited, start with a throwaway proof of concept: Phaser 4's API differs from the Phaser 3 most tutorials cover.
- The stale square `src/phaser/GameScene.ts` was removed rather than ported (it remains in git history).

### Systemic Data Fixes

These replace special cases or copied rules with one mechanism each:

- **Armor-class fallbacks**: each armor class may name a parent (`titanic → heavy_vehicle`, `heavy_aircraft → aircraft`). A weapon with no entry for a class uses its parent's value, so adding a class doesn't mean editing every weapon. Requires consolidating the copied `damage_vs_armor` lookups into one `getBaseDamage(weapon, armor)` first.
- **Production tags**: units declare `production_tags` and a faction; building types declare which tags they produce. A building's build list is the active faction's units with matching tags. This replaces "every unit in the registry" and the hard-coded "too large for a factory" check, and makes titan production a data entry.
- **`simulateAttack(state, attacker, target)`**: a pure function returning every effect of an attack (main hit, retaliation, sweep hits). The combat preview displays it and attack execution applies it, so the preview can't drift from the real result. AI opponents use the same function to evaluate attacks.
- **Air-only terrain** needs no new mechanism: a terrain with a `fly` movement cost and `fly` in `pass_only`.

## MVP Features (Completed)

1. Tile grid rendering
2. Unit selection with movement range preview
3. Unit movement along paths
4. Combat between units with damage calculation
5. Turn-based player alternation
6. Army elimination win condition
7. HQ capture win condition
8. Building capture (infantry)
9. Building income system (resources per turn)
10. Contest action (stop enemy capture)
7. HQ capture win condition

## Current Implementation Status

### Rendering Stack

**Active (Current):** React-based rendering via `GameBoard.tsx`
- All game rendering (terrain, units, buildings) uses React components
- Tiles, highlights, buildings and the move arrow are SVG (the arrow in its own layer above the units); units and menus are HTML positioned with `toPixel`
- Game logic remains framework-agnostic in `src/game/`

**Removed:** the unused Phaser 4 scene and dependency (Roadmap Phase 0); see "Planned Direction → Rendering"

### Priority Guidance

When adding new features or adjusting UI:
1. Prefer React/GameBoard implementation - this is the working path
2. Keep game logic in `src/game/` to maintain framework-agnostic design
3. Put anything that depends on the grid's shape (neighbours, distance, pixels) in `src/game/grid.ts`

## Development Commands

```bash
npm install          # Install dependencies
npm run dev          # Start development server
npm run build        # Build for production
npm run typecheck    # Run TypeScript type checking
npm test             # Run unit tests once (npm run test:watch to re-run on save)
```

## Future Expansion

Adding a new faction requires:
1. Creating a new JSON file in `data/units/` with unit definitions
2. Adding unit sprites to the assets folder
3. No engine code changes required

Adding a new map requires:
1. Creating a new JSON file in `data/maps/`
2. Referencing existing terrain and unit IDs
3. No engine code changes required
