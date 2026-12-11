# GrimWars TODO - Deferred Features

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
- [ ] limit build lists per faction / building type (factories currently offer every unit in the registry, including aircraft)
- [x] building income at turn start (factory 500, plus HQ/city)
- [ ] add additional neutral resource income buildings around the map.

## Movement & Action Menu
- [x] Grey out occupied/invalid tiles in movement preview (buildings, other units)
- [ ] Add keyboard/controller controls (keyboard handling broken under Phaser 4 - see TODO in src/phaser/GameScene.ts)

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
- [ ] Split the single "aircraft" armor class into several (e.g. light_aircraft / heavy_aircraft) - a Stormtalon is likely better armored than lighter flyers. Every weapon's damage_vs_armor table will need the new keys.

## Titanic Units (Knights)
- [x] 2x2 footprint: position is the top-left tile, moves by its centre vertex (UI snaps the cursor to tile corners)
- [x] Each step enters two new tiles: both must be passable for `titanic`; step costs the worse of the two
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
- [ ] Knights use `heavy_vehicle` armor for now - add a `titanic` / super-heavy armor class (every weapon's damage table needs the new key)
- [ ] Factories refuse Knights ("Too large for a factory") - needs a titanic production building or deep-strike/drop mechanic
- [ ] Combat preview doesn't show sweep splash damage on the other adjacent enemies yet
- [ ] Knights can't capture or contest buildings (can_capture false) - confirm that's intended

## Loadouts, Variants & Veterancy (planning)
- [ ] Separate factory types per unit class (ties into "limit build lists per faction / building type" above)
- [ ] Unit variants as separate definitions, e.g. Predator Annihilator (lascannons, strong vs heavy armor) vs Predator Destructor (autocannon, all-round)
- [ ] Customisable loadouts at build time for some units (e.g. Knights choosing weapons)
- [ ] Field upgrade actions: build or swap secondaries on a unit already deployed (e.g. add lascannon sponsons to a Predator)
- [ ] Veterancy: units earn veteran stars, cashed in on a per-unit upgrade tree (could unlock the field upgrades above)

## Faction System
- [ ] Add faction/Strategem system (Warhammer 40k CO powers)

## Advanced Terrain
- [ ] Passable-for-air terrain (fly OVER, can't land)
- [x] Water tiers: shallows (blocks tread/tire; foot, mech, titanic wade), river (like shallows but mech 2, mount 3), lake (old "water"; titanic wade at 2, amphibious/hover/fly/naval OK), abyssal (only hover, fly, naval)
- [x] New movement types: `jump` (jump packs - Assault Jump Squad), `titanic` (Knights etc.), `amphibious` (amphibious vehicles). `hover` is now for hovercraft/skimmers that can hold position over abyssal water.
- [x] `pass_only` terrain field: movement types that can cross a tile but not end there. Jump packs can cross lake/abyssal but must land on solid ground or shallows.
- [ ] No units use `hover`, `mech`, `amphibious` or `naval` yet - add walkers / skimmers / amphibious craft to exercise them (`titanic` is now used by the Knights)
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
- [ ] Ambush stop: unit is charged supply for the whole planned path even when an ambush stops it early. Should only pay for the steps actually taken.
- [x] Ambush stop: unit used to snap back to its start if the stop tile held a friendly it passed through. It now lands on the last tile on the path it could legally stop on (empty, not a building, not pass-only terrain).
- [ ] Ambush for aircraft: flyers are stopped by hidden enemy ground units they fly over. Aircraft should only be ambushed by hidden enemy aircraft (and maybe hover by hidden anything).
- [ ] Move preview vs pathing mismatch: in getReachableTiles, vehicles can path through enemy infantry (canPassThrough allows it), but findPath blocks all enemies for ground units, so some highlighted tiles may fail to move. Decide whether vehicles should push through enemy infantry and make both agree.
- [x] Stormtalon Gunship used movement type "air" (left over from before air/fly were merged), so it couldn't move or be built - changed to "fly"
- [x] Verify combat calculations still work
- [x] Whirlwind fire_after_move - fixed to check each weapon individually
- [x] Whirlwind attack after move - only aux weapon targets shown
- [x] Movement blocking - vehicle/monster block each other, infantry/mounted can pass through friendlies