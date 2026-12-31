# GrimWars TODO - Deferred Features

## Roadmap: Hex Grid, Movement Rework & Size Classes (planned)
Design rationale lives in DESIGN.md → "Planned Direction". Philosophy: make it work first, make it pretty later - no animation, zoom or Phaser until the hex concept is proven.

### Phase 0 - Extract `src/game/grid.ts` (still squares, no behaviour change) - done
- [x] Create `grid.ts`: `TILE_SIZE`, `positionKey`, `inBounds`, `neighbors`, `distance`, `positionsInRange`, `toPixel`, `fromPixel`, `nearestVertex`, plus the A* heuristic/tie-break
- [x] movement.ts: replace the 5 copied 4-direction neighbour arrays and local `manhattanDistance` with `grid.ts`
- [x] vision.ts: replace both dx/dy square loops with `positionsInRange`; drop its `manhattanDistance`
- [x] engine.ts: HQ-ownership distance (inline Manhattan), repair and factory-spawn adjacency go through `grid.ts`
- [x] One shared `positionKey` instead of the per-file copies
- [x] footprint.ts: footprints become a list of tile offsets from an anchor (still the 2x2); `footprintDistance` = min `distance()` over covered-tile pairs; `footprintInBounds` / `unitCovers` use the tile list
- [x] GameBoard.tsx and CombatPreviewPanel.tsx: all `x * TILE_SIZE` math goes through `toPixel` / `fromPixel` / `nearestVertex`; remove their local `TILE_SIZE` constants
- [x] Delete stale `src/phaser/` (square, predates Knights) and the unused `phaser` dependency
- [x] Check: `npm run typecheck`, then play The Crucible and Proving Grounds - move ranges, targets, fog, spawns, repairs and Knight movement must match before/after

### Phase 1 - Tests - done
- [x] Add Vitest; unit tests for `grid.ts` (neighbours, distance, range, pixel round-trips). Carries over to the hex version, where odd/even row bugs are the classic mistake. Run with `npm test`

### Phase 2 - Movement rework (on squares, before the hex switch) - done
- [x] One Dijkstra search per unit selection (cost + parent per tile) drives both the reachable highlight and the default path; replaces separate `findPath` / `getReachableTiles` (the preview vs pathing mismatch is already fixed; both use `getStepCost`)
- [x] Plan on what the player knows: hidden enemies count as empty ground (removes the fog info leak where paths detour around unseen units)
- [x] Cursor-trail path: entering a tile already on the path trims back to it; an adjacent affordable tile is appended; otherwise cheapest path from the current end (keeping the prefix), falling back to cheapest from the unit. Path survives the cursor briefly leaving the highlight. Click-without-drag still gives the cheapest path
- [x] Engine validates the submitted path (adjacent steps, within budget, legal on known info) and walks exactly that path
- [x] Charge supply only for steps actually taken → fixes ambush overcharge (Known Issues)
- [x] Ambush = a step that `canPassThrough` forbids on the real board (not "any hidden enemy") → fixes aircraft ambush (Known Issues): flyers only stopped by hidden enemy aircraft, jump/hover pass over ground enemies
- [x] Same trail logic for footprint units (adjacent anchor positions)
- [x] An ambush ends the unit's turn right away and shows an "Ambushed!" notice (it used to stay selected with nothing to do until Cancel)
- [x] A jump, flying or Knight unit whose landing spot turns out to hold a hidden enemy stops short on the last free spot. That isn't an ambush: it can still act

### Phase 3 - Hex math - done
- [x] In `grid.test.ts`, the "any grid shape" tests must keep passing on hexes; add hex versions of the "square grid" ones
- [x] Add pointy-top hexes to `grid.ts`, odd rows offset. `Position {x, y}` stays offset (col, row) everywhere so `map[y][x]` and the map JSON format don't change; convert to cube coords only inside `grid.ts`
- [x] Per-map `gridType: "square" | "hex"` (square if omitted) so square maps keep working for comparison. The shape and size live in `GameState.grid`, which every shape-dependent function takes
- [x] The game rules on hexes (moves, fog, melee, spawns, repairs) are tested in `hex.test.ts`
- The loader rejected Knights on hex maps until tri-hex units existed (Phase 5)

### Phase 4 - Hex board in SVG (React) - done
- [x] Tiles as SVG `<polygon>`s (`tileCorners` in grid.ts, squares too); reachable / blocked / attack / spawn / titan-zone highlights, fog and the blocked X are drawn on top of each tile; selection and spawn outlines in a layer above all tiles; buildings are SVG triangles
- [x] Unit tokens and menus stay HTML, positioned via `toPixel`; clicks and hovers come from the SVG tile polygons (SVG hit-testing)
- [x] Hex vertices in grid.ts: `HexVertex` = tile + `top`/`bottom` corner (names each vertex once), `hexVertexTiles` (the 3 hexes around it). Used by tri-hex units since Phase 5; `nearestVertex` and `toPixel` handle both shapes
- [x] Highlights are diagonal stripes over the terrain (SVG `<pattern>`s in board space, so they run on across tiles; at 60° on hexes, square-on to two edges, 45° on squares; 3 lines 6px wide across each hex): pale for reachable, red for attack targets, yellow for spawn tiles, faint for the titan zone. A solid blue tint looked like water
- [x] The planned path is a wide, slightly see-through pale arrow, from the unit through every step to the destination (`MoveArrow` in GameBoard.tsx). It replaces the white dots, which were hard to see on the pale stripes

### Phase 5 - Size classes & footprints
- [x] Split the old `titanic` bundle: `footprint` (`single` / `trihex`; `flower` comes with its first unit), `movement.type` (`titanic` → `titanic_walker`), `category` (Knights are now `vehicle`) and `keywords`. On square maps `trihex` is still the 2x2 block. Rules tested in `titanic.test.ts`
- [x] `titanic` keyword: can't hide in forest/ruins, fully revealed if any covered hex is seen, crushes buildings, infantry/mounted/jump/hover pass through
- [x] `strides` keyword (walkers): steps over units and tramples them
- [x] Tri-hex (Questoris/Gallant-class): stands on a hex vertex and covers its 3 hexes. `Position` has an optional `corner` (`top` / `bottom`), and maps give one for these units. Each step follows an edge to the next vertex: leaves 1 hex, enters 1, keeps 2, so the triangle flips. Movement points unchanged (Questoris 4, Gallant 5, about 2 hexes): they should feel chunky
- [x] Tri-hex on the board: token in the shape of its hexes, one outline around all three, a ghost that flips with the cursor, and a smaller corner-to-corner move arrow
- [x] Play-test tri-hex movement: 4-5 points feels good. They look slow but cover ground like infantry
- [ ] Decide whether square maps go
- Map rule: three-hex units always span two rows, so bridges and gaps meant for the Bastion must be 2 hexes wide (`hex.test.ts` checks every unit on Hex Proving Grounds can cross its river)
- [ ] Flower (Titan-class): centre hex + ring of 6, moves by centre hex, each step enters 3 new hexes and costs the worst of them; needs bigger maps
- [x] Strider (light walker): `single` footprint, `mech` movement, no titanic keyword. Crosses rivers and mountains; its Arc Lance (1-2) is for hunting vehicles. Can be built in factories
- [x] Bastion (super-heavy tank): `trihex`, `tread`, `titanic` but not `strides`. The rules are in and tested: enemy-held hexes and friendly vehicles block it, it passes friendly infantry (and they pass it), it crushes buildings and can be ambushed. A mobile fortress: its Breaker Cannon (2-5) can't fire after moving
- [ ] Colossus: one test flower unit

### Phase 6 - Hex test map & balance
- [x] One small hex test map: Hex Proving Grounds (`hex_range.json`, 15x9) - armies left and right, mirrored across a river with a bridge, fog off
- [x] Add Knights to Hex Proving Grounds (one of each per side, at the back)
- [ ] Balance pass: hex areas are ~50% larger than square diamonds at the same radius - trim movement points, ranges, vision (mountain +3 bonus especially)
- [ ] Re-author The Crucible for hexes later, once the concept feels right (auto-converted maps look sheared)
- [ ] Explore hex tactics: zone of control, flanking/support bonuses

### Own identity - from "Advance Wars 40k" to loosely inspired grimdark
The game needs its own world, names and look before it is shared. Names saved so far:
- **Strider** - light walker, 1 hex
- **Bastion** - super-heavy tank, 3 hexes
- **Colossus** - the largest walker, 7 hexes

- [ ] Collect more name ideas here: the game itself, factions, the 3-hex walkers, infantry, tanks, aircraft, weapons
- [ ] Give every current unit and weapon an original name and design (the whole roster in `space_marines.json` uses Warhammer 40k names or close to it), along with the faction id (the Strider and Bastion are `unaligned` until there is an original faction), the file name and the ids used in maps and tests
- [ ] Replace the 40k examples in the docs and in the armor-class comments in `types.ts`
- [ ] New units get original names from the start

### Standalone systemic fixes (any time, independent of the phases)
- [ ] One `getBaseDamage(weapon, armor)` replacing the 5 copied `damage_vs_armor` lookups (combat.ts 117/142/187/381, engine.ts 1493), then armor-class fallbacks (`titanic → heavy_vehicle`, `heavy_aircraft → aircraft`) → unblocks the aircraft split and titanic armor class without touching every weapon
- [ ] Production tags: units declare `production_tags` + faction, building types declare which tags they build; build list = matching units → fixes build-list limits, factory types per class, and removes the hard-coded "Too large for a factory" check (engine.ts `getBuildOptions`)
- [ ] Pure `simulateAttack(state, attacker, target)` returning main hit, retaliation and sweep hits; preview displays it, execution applies it → fixes missing sweep preview; also what an AI opponent needs
- [ ] Air-only terrain is just data: give the terrain a `fly` cost and list `fly` in `pass_only`

## Unit Fixes
- [x] Add per-unit supply values (fuel for moving, ammo for heavy weapons) - supply/ammo in unit JSON, movement consumes supply, air units burn 2/turn
- [x] add resupply - all units adjacent to any friendly building at turn start (free supply + ammo refill)
- [ ] resupply action for the faction's dedicated transport unit/s
- [ ] add transport ability (one unit, infantry starting out) - `transport_tags_allowed` exists on units, `ACTION_PREVIEW_LOAD` phase stubbed, no load logic yet
- [ ] can_embark, embark action to infantry context menu
- [ ] disembark action to full transport context menu,
- [ ] add rhino as space marine transport 

## Building Fixes
- [x] make 1 factory for each player already under their control. Maps can now set `"owner"` per building; Proving Grounds (test_range.json) starts each side with a factory. (The Crucible's factories are still all neutral.)
- [x] add unit production from factories - select an owned factory, pick a unit, place it on an empty adjacent tile. One unit per factory per turn; new units can't move or act until next turn.
- [ ] limit build lists per faction / building type (factories currently offer every unit in the registry, including aircraft) → Roadmap: production tags
- [x] building income at turn start (factory 500, plus HQ/city)
- [ ] add additional neutral resource income buildings around the map.

## Movement & Action Menu
- [x] Grey out occupied/invalid tiles in movement preview (buildings, other units)
- [ ] Add keyboard/controller controls in the React board. Arrow keys moving the cursor fit the cursor-trail path from Roadmap Phase 2

## Weapon Choice & Threat Area
- [x] Threat view: hold Tab with nothing selected and hover any visible unit (yours or the enemy's) to see everything it could hit on a fresh turn - dark red stripes at -30°, leaning the other way from the move stripes. Counts moving first with weapons that fire after moving, or standing still with any weapon; respects min range, ammo and Knight footprints (`getThreatTiles`)
- [x] Threatened enemies (visible, and the weapon can damage their armor: `getThreatenedTargets`) get bright red stripes and a red hex outline - in the threat view, and while picking a move as a reminder. The move preview shows no other threat stripes, so there's no cross-hatch clutter
- [x] Tab / Shift+Tab (tap) cycles the selected unit's weapon: Auto, then each weapon it could fire now (`weaponChoices`). Auto keeps the old best-per-target pick. A badge above the unit shows the choice and ammo left
- [x] Tab: a quick tap switches the selected unit's weapon; holding it (200 ms+) shows the threat range instead - the selected unit's for its chosen weapon this turn (from where it stands if it has moved), or with nothing selected, the hovered unit's
- [x] The chosen weapon drives the threat area, attack targets, damage preview (now shows the weapon's name) and the attack itself (`GameState.weaponChoice`, reset on each selection)
- [x] Fixed: the auto pick (attack and damage preview) didn't check `fire_after_move` after the unit had moved
- [x] Attack targets also get the red hex outline (their tokens cover most of the stripes)
- [ ] Maybe: a combined threat view of every enemy unit at once (another key), for spotting safe tiles

## Keyboard Controls (Known Issue)
- [ ] ~~consider controller controls, selection reticle that snaps to grid, buttons to select, buttons to cancel and to end turn~~

## Building Actions
- [x] Capture: Infantry adjacent to neutral building (instant, 1 action)
- [x] Contest: Stop enemy capture of neutral/enemy building (10% damage to each enemy capturer, 5%×enemies to contestant)
- [ ] Attack: Any unit adjacent to enemy building (building retaliates with light infantry damage)
- [x] Repair: Any unit adjacent to friendly building heals at turn start (partial heal per building type, e.g. factory +5 - not full HP)
- [x] repair subtracts from resources (skipped if player can't afford it)
- [x] unit deploy subtracts from resources

## Combat / Armor
- [x] Stormtalon Gunship armor set to "aircraft" (was medium_vehicle, so ground weapons could hit it). Currently only the Predator Autocannon and Stormtalon weapons can damage aircraft.
- [ ] Split the single "aircraft" armor class into several (e.g. light_aircraft / heavy_aircraft) - a Stormtalon is likely better armored than lighter flyers. Every weapon's damage_vs_armor table will need the new keys. → Roadmap: armor-class fallbacks remove that need

## Titanic Units (Knights)
- [x] 2x2 footprint: position is the top-left tile, moves by its centre vertex (UI snaps the cursor to tile corners)
- [x] Each step enters two new tiles: both must be passable for `titanic_walker`; step costs the worse of the two
- [x] Steps over any unit (friend or enemy) and walks through / stops on buildings ("Godzilla" rule); can only stop where its 4 tiles have no other units
- [x] Crush: every building a Knight walks through or lands on takes a flat `crush_damage` (2 HP), once per move - including your own. Non-HQ buildings at 0 HP are wrecked into ruins; an HQ at 0 HP loses the game. Building HP: city 10, factory 15, HQ 20 (double a city)
- [x] Out of action: a building with a Knight standing on it at its owner's turn start earns no income and can't build for that whole turn (even if the Knight then leaves). Crushing your own building on your turn stops it building for the rest of the turn (income already collected is kept); crushing an enemy's puts it out of action on their next turn. Shown as ⚒ on the building and "Out of action" in the hover panel
- [x] Capture: an enemy Knight on a building blocks capture starts and completions; your own Knight on it doesn't
- [x] Single-tile units can't path through a building tile hidden under a Knight
- [ ] Buildings never regain HP after crush damage - decide on repair (e.g. heal at owner's turn start, or an engineer action)
- [ ] A player can crush their own HQ to 0 and lose - add a confirm, or stop titans damaging their own HQ
- [ ] The ⚒ marker is hidden under the Knight token while it stands on the building (hover panel still shows it)
- [x] Trample: each enemy ground unit stepped over takes `trample_damage_pct` (10%) of its max HP; can kill; aircraft are never trampled
- [x] Infantry, mounted, jump and hover units pass through Knights (either side); vehicles and monsters can't
- [x] Range measured from the nearest covered tile; terrain defense uses the worst of the 4 tiles
- [x] Fog: a Knight sees from all 4 tiles; an enemy Knight is fully revealed if any tile is visible, and can't hide in forest/ruins
- [x] Sweep weapons (`"sweep": true`): an active attack also hits every other enemy ground unit at range 1 (no retaliation from the extras)
- [x] Knight Questoris (ranged: battle cannon 2-4, weak sweeping stomp for melee retaliation) and Knight Gallant (melee: sweeping Reaper Chainsword, weak 1-3 missile pod that can hit aircraft)
- [x] Weapon ammo now follows each weapon's `uses_ammo` flag (lets the Gallant's chainsword be ammo-free). No change for existing units.
- [ ] Knights use `heavy_vehicle` armor for now - add a `titanic` / super-heavy armor class (every weapon's damage table needs the new key) → Roadmap: armor-class fallbacks
- [ ] Factories refuse Knights ("Too large for a factory") - needs a titanic production building or deep-strike/drop mechanic → Roadmap: production tags
- [ ] Combat preview doesn't show sweep splash damage on the other adjacent enemies yet → Roadmap: `simulateAttack`
- [ ] Knights can't capture or contest buildings (can_capture false) - confirm that's intended

## Loadouts, Variants & Veterancy (planning)
- [ ] Separate factory types per unit class (ties into "limit build lists per faction / building type" above) → Roadmap: production tags
- [ ] Unit variants as separate definitions, e.g. Predator Annihilator (lascannons, strong vs heavy armor) vs Predator Destructor (autocannon, all-round)
- [ ] Customisable loadouts at build time for some units (e.g. Knights choosing weapons)
- [ ] Field upgrade actions: build or swap secondaries on a unit already deployed (e.g. add lascannon sponsons to a Predator)
- [ ] Veterancy: units earn veteran stars, cashed in on a per-unit upgrade tree (could unlock the field upgrades above)

## Faction System
- [ ] Add faction/Strategem system (Warhammer 40k CO powers)
- [ ] Later idea: Tank Shock for vehicles (maybe monsters) as a separate action or Stratagem, not part of normal movement: drive into an adjacent enemy infantry unit, deal some damage, perhaps push it back a tile. Trampling while moving stays unique to Knights

## Advanced Terrain
- [ ] Passable-for-air terrain (fly OVER, can't land) - already supported by `pass_only`, just needs a terrain entry
- [x] Water tiers: shallows (blocks tread/tire; foot, mech, titanic wade), river (like shallows but mech 2, mount 3), lake (old "water"; titanic wade at 2, amphibious/hover/fly/naval OK), abyssal (only hover, fly, naval)
- [x] New movement types: `jump` (jump packs - Assault Jump Squad), `titanic_walker` (Knights etc.), `amphibious` (amphibious vehicles). `hover` is now for hovercraft/skimmers that can hold position over abyssal water.
- [x] `pass_only` terrain field: movement types that can cross a tile but not end there. Jump packs can cross lake/abyssal but must land on solid ground or shallows.
- [ ] No units use `hover`, `amphibious` or `naval` yet - add skimmers / amphibious craft to exercise them (`mech` is used by the Strider) (`titanic_walker` is now used by the Knights)
- [ ] Decide defense values for units standing in water (shallows -10, river -20, lake/abyssal 0 for now - e.g. should a Knight wading in a lake be easier to hit?)
- [x] Proving Grounds has a water lane (shallows, lake, abyssal) on the right edge
- [x] apply flyover to all buildings - works for assault jump squad (hover movement)

## AI & Systems
- [ ] Add AI opponents
- [x] Add Fog of War (vision.ts, plus step-by-step movement ambush detection)
- [ ] Add sound effects and animations

## Known Issues (Pre-Fix List)
- [x] Turn-start repair/resupply: each unit is now serviced once per turn (one healing effect per turn, as on the tabletop), by the best adjacent friendly building - previously it was repaired and charged once per building
- [x] Fly/hover units could path through enemy aircraft (unit blocking was skipped entirely for them)
- [x] Ground units were blocked by friendly aircraft - aircraft now only block enemies
- [x] Damaged stepped units (vehicles) now lose movement per `damaged_effects.movement_modifier`
- [x] Move preview now capped by remaining supply (previously showed tiles the unit couldn't afford, and clicking them did nothing)
- [x] Water no longer blocks flyers: `blocks_movement` set false so per-type costs apply (fly/hover/naval 1, mech changed to -1 so walkers don't wade through deep water)
- [x] Ambush stop: unit is charged supply for the whole planned path even when an ambush stops it early. Should only pay for the steps actually taken. Fixed in Roadmap Phase 2.
- [x] Ambush stop: unit used to snap back to its start if the stop tile held a friendly it passed through. It now lands on the last tile on the path it could legally stop on (empty, not a building, not pass-only terrain).
- [x] Ambush for aircraft: flyers are stopped by hidden enemy ground units they fly over. Aircraft should only be ambushed by hidden enemy aircraft (and maybe hover by hidden anything). Fixed in Roadmap Phase 2: ambush = step forbidden by `canPassThrough` on the real board
- [x] Move preview vs pathing mismatch: vehicles were shown tiles behind enemy infantry that they couldn't actually move to. Decided: enemy ground units block vehicles and monsters. The highlight and the pathfinder now share one step rule (`getStepCost` in movement.ts).
- [x] Blocked X markers were missing on some units in range. An X now marks every visible unit or building the mover has the movement to reach but can't stop on (orange = enemy, grey = own unit or building); a Knight is marked whole. Hidden enemies are no longer marked (this gave away units in the fog).
- [x] Stormtalon Gunship used movement type "air" (left over from before air/fly were merged), so it couldn't move or be built - changed to "fly"
- [x] Verify combat calculations still work
- [x] Whirlwind fire_after_move - fixed to check each weapon individually
- [x] Whirlwind attack after move - only aux weapon targets shown
- [x] Movement blocking - vehicle/monster block each other, infantry/mounted can pass through friendlies