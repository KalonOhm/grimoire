# Grave Tonnage TODO - Deferred Features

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
- [x] Delete stale `src/phaser/` (square, predates Giants) and the unused `phaser` dependency
- [x] Check: `npm run typecheck`, then play The Crucible and Proving Grounds - move ranges, targets, fog, spawns, repairs and Giant movement must match before/after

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
- [x] A jump, flying or Giant unit whose landing spot turns out to hold a hidden enemy stops short on the last free spot. That isn't an ambush: it can still act

### Phase 3 - Hex math - done
- [x] In `grid.test.ts`, the "any grid shape" tests must keep passing on hexes; add hex versions of the "square grid" ones
- [x] Add pointy-top hexes to `grid.ts`, odd rows offset. `Position {x, y}` stays offset (col, row) everywhere so `map[y][x]` and the map JSON format don't change; convert to cube coords only inside `grid.ts`
- [x] Per-map `gridType: "square" | "hex"` (square if omitted) so square maps keep working for comparison. The shape and size live in `GameState.grid`, which every shape-dependent function takes
- [x] The game rules on hexes (moves, fog, melee, spawns, repairs) are tested in `hex.test.ts`
- The loader rejected Giants on hex maps until tri-hex units existed (Phase 5)

### Phase 4 - Hex board in SVG (React) - done
- [x] Tiles as SVG `<polygon>`s (`tileCorners` in grid.ts, squares too); reachable / blocked / attack / spawn / titan-zone highlights, fog and the blocked X are drawn on top of each tile; selection and spawn outlines in a layer above all tiles; buildings are SVG triangles
- [x] Unit tokens and menus stay HTML, positioned via `toPixel`; clicks and hovers come from the SVG tile polygons (SVG hit-testing)
- [x] Hex vertices in grid.ts: `HexVertex` = tile + `top`/`bottom` corner (names each vertex once), `hexVertexTiles` (the 3 hexes around it). Used by tri-hex units since Phase 5; `nearestVertex` and `toPixel` handle both shapes
- [x] Highlights are diagonal stripes over the terrain (SVG `<pattern>`s in board space, so they run on across tiles; at 60° on hexes, square-on to two edges, 45° on squares; 3 lines 6px wide across each hex): pale for reachable, red for attack targets, yellow for spawn tiles. A solid blue tint looked like water
- [x] The planned path is a wide, slightly see-through pale arrow, from the unit through every step to the destination (`MoveArrow` in GameBoard.tsx). It replaces the white dots, which were hard to see on the pale stripes

### Phase 5 - Size classes & footprints
- [x] Split the old `titanic` bundle: `footprint` (`single` / `trihex`; `flower` comes with its first unit), `movement.type` (`titanic` → `titanic_walker`), `category` (Giants are now `vehicle`) and `keywords`. On square maps `trihex` is still the 2x2 block. Rules tested in `titanic.test.ts`
- [x] `titanic` keyword: can't hide in forest/ruins, fully revealed if any covered hex is seen, crushes buildings, infantry/mounted/jump/hover pass through
- [x] `strides` keyword (walkers): steps over units and tramples them
- [x] Tri-hex (Tollman and Sexton): stands on a hex vertex and covers its 3 hexes. `Position` has an optional `corner` (`top` / `bottom`), and maps give one for these units. Each step follows an edge to the next vertex: leaves 1 hex, enters 1, keeps 2, so the triangle flips. Movement points unchanged (Tollman 4, Sexton 5, about 2 hexes): they should feel chunky
- [x] Tri-hex on the board: token in the shape of its hexes, one outline around all three, a ghost that flips with the cursor, and a smaller corner-to-corner move arrow
- [x] Play-test tri-hex movement: 4-5 points feels good. They look slow but cover ground like infantry
- [x] Square maps removed, with all their code: grid shapes, 2x2 footprints, `gridType`, the old Proving Grounds and the unused Crucible copy. Their tests were translated to hexes. Last version with squares: commit `1ce0b15`
- Map rule: three-hex units always span two rows, so bridges and gaps meant for the Bastion must be 2 hexes wide (`hex.test.ts` checks every unit on Proving Grounds can cross its river)
- [x] Flower: centre hex + ring of 6, moves by centre hex, each step enters 3 new hexes and costs the worst of them. Hex maps only
- [x] Strider (light walker): `single` footprint, `mech` movement, no titanic keyword. Crosses rivers and mountains; its Arc Lance (1-2) is for hunting vehicles. Can be built in factories
- [x] Bastion (super-heavy tank): `trihex`, `tread`, `titanic` but not `strides`. The rules are in and tested: enemy-held hexes and friendly vehicles block it, it passes friendly infantry (and they pass it), it crushes buildings and can be ambushed. A mobile fortress: its Breaker Cannon (2-5) can't fire after moving
- [x] Colossus: 2 movement, 400 HP, Plummet Gun (3-6, so it can't hit what is at its feet), sweeping Footfall
- [x] `shoves` keyword (Colossus): can stop on single-tile units of either side, which are pushed to the nearest free tile. Enemies also take trample damage. Without it, one squad could block the biggest unit in the game. Other big units still block it
- [x] The Weighing Ground (`weighing_ground.json`, 19x13): a bigger mirrored hex map with a Colossus per side
- [x] Shove preview: units in the way fade, with an amber arrow to a ghost where they'll land. Trampled enemies (by giants too) show the damage, or a red ✕ if it kills them. `planMoveEffects` works it out once for both the preview and the move, ignoring hidden enemies in the preview
- [x] Every unit gets the dashed outline at its destination in the move preview, and the same stripes for its range. The corner diamonds for big units are gone

### Phase 6 - Hex maps, balance & tactics - done
- [x] One small hex test map: Proving Grounds (`hex_range.json`, 15x9) - armies left and right, mirrored across a river with a bridge, fog off
- [x] Add Giants to Proving Grounds (one of each per side, at the back)
- [x] Balance pass for movement, range and vision: Iron Sow 6 → 5, Old Cough 5 → 4, Thrown Anvil rockets 1-3 → 1-2, mountain vision +3 → +2. Armies start further apart, and `hex.test.ts` checks that nobody can attack on turn 1 on any map
- [x] Skimmer made fast but fragile instead of a light Iron Sow: still moves 6, but 45 HP, range 1 and low damage, for 1,600
- [ ] Balance pass for damage, HP and costs: needs real games
- [x] The Crucible rebuilt for hexes (17x13): same idea (opposite corners, river pools, fog, neutral factories), now exactly the same for both sides when turned half way round. The square version is in git history (before this change)
- [x] Zone of control: a step from one hex next to an enemy straight to another costs +1 movement (and supply), shown as an amber "+1" on the path. Walking up to an enemy and backing off are free. Jump, hover, flying and titanic units ignore it; aircraft, titanic and hidden units don't have one
- [x] Flanking: attacks do +10% for each other friendly ground unit touching the target, up to +30%. Not for retaliation, not against aircraft. Shown in the combat preview
- [ ] Play-test both rules; ideas if they need more: support for defenders standing together, a bonus for attacking from opposite sides

### Own identity - done
- [x] Original setting, shared with the Godot vehicle game: weight can't be destroyed, only moved onto someone else. See WORLD.md
- [x] Every unit, weapon, id and doc example has an original name; the current roster is the Ballast (`ballast.json`)
- [ ] Check that "Grave Tonnage" isn't taken before publishing anything
- [ ] Decide names for the jeep and the Skimmer (ideas in WORLD.md), then use them in both games
- [x] The Unmoored's first unit: the Skimmer (`unmoored.json`), also the first to use `hover`. Unit files are listed in `data/units/index.json`, one per faction
- [ ] More Unmoored units, including the titanic hover vehicle
- [ ] Skimmer idea: hit and run, spending leftover movement after attacking

### Explore: more factions (not now)
The Ballast and the Unmoored are a start, not the limit. Aim for room for several factions, plus variants of each.
- [ ] Brainstorm 2-4 more factions, each with its own answer to "who carries the weight?" (starting points in WORLD.md)
- [ ] Separate factions by how they *move*. In the Godot sandbox that is the physics itself (tires, hover pads, ...); here it is movement types, footprints and keywords. Prototype a feel in the sandbox first, then translate it
- [ ] Sub-factions: share most units, but differ in a few stats, one or two special units and a power (as Advance Wars and Wargroove commanders do)
- [ ] Data for it: units list the factions that can field them, and a sub-faction is a small file of stat changes and powers on top of its parent → goes with production tags
- [ ] Maps and the menu need a faction choice per player (today both sides field the same roster)
- [ ] Visual identity: tokens are still letters on coloured shapes
- New units get original names and designs from the start

### Standalone systemic fixes (any time, independent of the phases)
- [x] Twelve weapons had no damage for `mounted` armor, which made it immune to them. Filled in halfway between heavy infantry and light vehicles, and a missing value is now a loading error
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
- [ ] add an armoured transport for the Ballast 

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
- [x] Threat view: hold Tab with nothing selected and hover any visible unit (yours or the enemy's) to see everything it could hit on a fresh turn - dark red stripes at -30°, leaning the other way from the move stripes. Counts moving first with weapons that fire after moving, or standing still with any weapon; respects min range, ammo and Giant footprints (`getThreatTiles`)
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
- [x] Thrown Anvil armor set to "aircraft" (was medium_vehicle, so ground weapons could hit it). Currently only the Tusk Cannon and Thrown Anvil weapons can damage aircraft.
- [ ] Split the single "aircraft" armor class into several (e.g. light_aircraft / heavy_aircraft) - a Thrown Anvil is likely better armored than lighter flyers. Every weapon's damage_vs_armor table will need the new keys. → Roadmap: armor-class fallbacks remove that need

## Titanic Units (Giants)
- [x] Big footprints: 3 hexes around a corner or 7 around a centre (first built as 2x2 squares; the notes below that mention 4 tiles are from then)
- [x] Each step enters two new tiles: both must be passable for `titanic_walker`; step costs the worse of the two
- [x] Steps over any unit (friend or enemy) and walks through / stops on buildings; can only stop where its 4 tiles have no other units
- [x] Crush: every building a Giant walks through or lands on takes a flat `crush_damage` (2 HP), once per move - including your own. Non-HQ buildings at 0 HP are wrecked into ruins; an HQ at 0 HP loses the game. Building HP: city 10, factory 15, HQ 20 (double a city)
- [x] Out of action: a building with a Giant standing on it at its owner's turn start earns no income and can't build for that whole turn (even if the Giant then leaves). Crushing your own building on your turn stops it building for the rest of the turn (income already collected is kept); crushing an enemy's puts it out of action on their next turn. Shown as ⚒ on the building and "Out of action" in the hover panel
- [x] Capture: an enemy Giant on a building blocks capture starts and completions; your own Giant on it doesn't
- [x] Single-tile units can't path through a building tile hidden under a Giant
- [ ] Buildings never regain HP after crush damage - decide on repair (e.g. heal at owner's turn start, or an engineer action)
- [ ] A player can crush their own HQ to 0 and lose - add a confirm, or stop titans damaging their own HQ
- [ ] The ⚒ marker is hidden under the Giant token while it stands on the building (hover panel still shows it)
- [x] Trample: each enemy ground unit stepped over takes `trample_damage_pct` (10%) of its max HP; can kill; aircraft are never trampled
- [x] Infantry, mounted, jump and hover units pass through Giants (either side); vehicles and monsters can't
- [x] Range measured from the nearest covered tile; terrain defense uses the worst of the 4 tiles
- [x] Fog: a Giant sees from all 4 tiles; an enemy Giant is fully revealed if any tile is visible, and can't hide in forest/ruins
- [x] Sweep weapons (`"sweep": true`): an active attack also hits every other enemy ground unit at range 1 (no retaliation from the extras)
- [x] Tollman (ranged: Toll Cannon 2-4, weak sweeping stomp for melee retaliation) and Sexton (melee: sweeping Bucket Wheel, weak 1-3 Flare Rack that can hit aircraft)
- [x] Weapon ammo now follows each weapon's `uses_ammo` flag (lets the Sexton's Bucket Wheel be ammo-free). No change for existing units.
- [ ] Giants use `heavy_vehicle` armor for now - add a `titanic` / super-heavy armor class (every weapon's damage table needs the new key) → Roadmap: armor-class fallbacks
- [ ] Factories refuse Giants ("Too large for a factory") - needs a titanic production building or deep-strike/drop mechanic → Roadmap: production tags
- [ ] Combat preview doesn't show sweep splash damage on the other adjacent enemies yet → Roadmap: `simulateAttack`
- [ ] Giants can't capture or contest buildings (can_capture false) - confirm that's intended

## Loadouts, Variants & Veterancy (planning)
- [ ] Separate factory types per unit class (ties into "limit build lists per faction / building type" above) → Roadmap: production tags
- [ ] Unit variants as separate definitions, e.g. an Iron Sow with a tank-killing gun vs the all-round Tusk Cannon
- [ ] Customisable loadouts at build time for some units (e.g. Giants choosing weapons)
- [ ] Field upgrade actions: build or swap secondaries on a unit already deployed (e.g. add side guns to an Iron Sow)
- [ ] Veterancy: units earn veteran stars, cashed in on a per-unit upgrade tree (could unlock the field upgrades above)

## Faction System
- [ ] Add faction powers (a commander ability that charges up during battle)
- [ ] Later idea: ramming for vehicles (maybe monsters) as a separate action or faction power, not part of normal movement: drive into an adjacent enemy infantry unit, deal some damage, perhaps push it back a tile. Trampling while moving stays unique to Giants

## Advanced Terrain
- [ ] Passable-for-air terrain (fly OVER, can't land) - already supported by `pass_only`, just needs a terrain entry
- [x] Water tiers: shallows (blocks tread/tire; foot, mech, titanic wade), river (like shallows but mech 2, mount 3), lake (old "water"; titanic wade at 2, amphibious/hover/fly/naval OK), abyssal (only hover, fly, naval)
- [x] New movement types: `jump` (jump packs - The Hurled), `titanic_walker` (Giants etc.), `amphibious` (amphibious vehicles). `hover` is now for hovercraft/skimmers that can hold position over abyssal water.
- [x] `pass_only` terrain field: movement types that can cross a tile but not end there. Jump packs can cross lake/abyssal but must land on solid ground or shallows.
- [ ] No units use `amphibious` or `naval` yet (the Skimmer uses `hover`) (`mech` is used by the Strider) (`titanic_walker` is now used by the Giants)
- [ ] Decide defense values for units standing in water (shallows -10, river -20, lake/abyssal 0 for now - e.g. should a Giant wading in a lake be easier to hit?)
- [x] Proving Grounds has a water lane (shallows, lake, abyssal) on the right edge
- [x] apply flyover to all buildings - works for the Hurled (hover movement)

## AI & Systems
- [ ] Add AI opponents
- [x] Add Fog of War (vision.ts, plus step-by-step movement ambush detection)
- [ ] Add sound effects and animations

## Known Issues (Pre-Fix List)
- [x] Turn-start repair/resupply: each unit is now serviced once per turn (one healing effect per turn), by the best adjacent friendly building - previously it was repaired and charged once per building
- [x] Fly/hover units could path through enemy aircraft (unit blocking was skipped entirely for them)
- [x] Ground units were blocked by friendly aircraft - aircraft now only block enemies
- [x] Damaged stepped units (vehicles) now lose movement per `damaged_effects.movement_modifier`
- [x] Move preview now capped by remaining supply (previously showed tiles the unit couldn't afford, and clicking them did nothing)
- [x] Water no longer blocks flyers: `blocks_movement` set false so per-type costs apply (fly/hover/naval 1, mech changed to -1 so walkers don't wade through deep water)
- [x] Ambush stop: unit is charged supply for the whole planned path even when an ambush stops it early. Should only pay for the steps actually taken. Fixed in Roadmap Phase 2.
- [x] Ambush stop: unit used to snap back to its start if the stop tile held a friendly it passed through. It now lands on the last tile on the path it could legally stop on (empty, not a building, not pass-only terrain).
- [x] Ambush for aircraft: flyers are stopped by hidden enemy ground units they fly over. Aircraft should only be ambushed by hidden enemy aircraft (and maybe hover by hidden anything). Fixed in Roadmap Phase 2: ambush = step forbidden by `canPassThrough` on the real board
- [x] Move preview vs pathing mismatch: vehicles were shown tiles behind enemy infantry that they couldn't actually move to. Decided: enemy ground units block vehicles and monsters. The highlight and the pathfinder now share one step rule (`getStepCost` in movement.ts).
- [x] The capture flag and glow showed on buildings in the fog, giving away hidden enemies
- [x] Blocked X markers were missing on some units in range. An X now marks every visible unit or building the mover has the movement to reach but can't stop on (orange = enemy, grey = own unit or building); a Giant is marked whole. Hidden enemies are no longer marked (this gave away units in the fog).
- [x] Thrown Anvil used movement type "air" (left over from before air/fly were merged), so it couldn't move or be built - changed to "fly"
- [x] Verify combat calculations still work
- [x] Old Cough fire_after_move - fixed to check each weapon individually
- [x] Old Cough attack after move - only aux weapon targets shown
- [x] Movement blocking - vehicle/monster block each other, infantry/mounted can pass through friendlies