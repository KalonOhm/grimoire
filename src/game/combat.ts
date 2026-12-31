// ============================================================================
// COMBAT SYSTEM - Damage calculation and combat resolution
// ============================================================================
// Implements the Advance Wars-style deterministic combat formula.
// All damage is calculated once with no randomness in the MVP.

import { Unit, Weapon, WeaponChoice, WeaponSlot, CombatResult, Position, ArmorClass, GameState } from './types';
import { unitRegistry, terrainRegistry } from './registry';
import { isUnitVisible } from './vision';
import { getUnitSize, getUnitTiles, footprintDistance, getFootprintTiles, unitDistance } from './footprint';
import { positionKey, positionsInRange } from './grid';

/** A weapon is usable if it doesn't need ammo, or the unit has ammo left */
export function weaponReady(unit: Unit, weapon: Weapon | undefined): weapon is Weapon {
  return !!weapon && (!weapon.uses_ammo || unit.ammo > 0);
}

const WEAPON_SLOTS: WeaponSlot[] = ['auxiliary', 'special'];

/**
 * The weapons a unit could fire, limited to `choice`: ready (ammo), and able to
 * fire after moving if `afterMove`.
 */
export function usableWeapons(unit: Unit, choice: WeaponChoice = 'auto', afterMove: boolean = unit.hasMoved): Weapon[] {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return [];
  const slots = choice === 'auto' ? WEAPON_SLOTS : [choice];
  return slots
    .map(slot => definition.weapons[slot])
    .filter((w): w is Weapon => weaponReady(unit, w) && (!afterMove || w.fire_after_move));
}

/**
 * What Tab cycles through for a unit: 'auto', then each weapon it could fire
 * now. Just ['auto'] when there's nothing to choose between.
 */
export function weaponChoices(unit: Unit): WeaponChoice[] {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return ['auto'];
  const usable = usableWeapons(unit);
  const slots = WEAPON_SLOTS.filter(slot => {
    const weapon = definition.weapons[slot];
    return !!weapon && usable.includes(weapon);
  });
  return slots.length > 1 ? ['auto', ...slots] : ['auto'];
}

/**
 * Every tile some attack could hit this turn, whatever is on it: from any of
 * `moveAnchors` (where the unit could move to) with a weapon that can fire after
 * moving, or from where the unit stands with any weapon it could fire there.
 */
export function getThreatTiles(
  unit: Unit,
  moveAnchors: Position[],
  gameState: GameState,
  choice: WeaponChoice = 'auto'
): Position[] {
  const size = getUnitSize(unit);
  const grid = gameState.grid;
  const threat = new Map<string, Position>();

  const addFrom = (from: Position, weapons: Weapon[]) => {
    for (const weapon of weapons) {
      for (const tile of getFootprintTiles(from, size)) {
        for (const pos of positionsInRange(tile, weapon.max_range, grid)) {
          const key = positionKey(pos);
          if (!threat.has(key) && isInRange(from, pos, weapon, size)) threat.set(key, pos);
        }
      }
    }
  };

  addFrom(unit.position, usableWeapons(unit, choice));
  const afterMove = usableWeapons(unit, choice, true);
  if (afterMove.length > 0) {
    for (const anchor of moveAnchors) addFrom(anchor, afterMove);
  }
  return [...threat.values()];
}

/**
 * The visible enemies some attack could hit this turn, with the same moves and
 * weapons as getThreatTiles, and only with weapons that can damage their armor.
 */
export function getThreatenedTargets(
  unit: Unit,
  moveAnchors: Position[],
  gameState: GameState,
  choice: WeaponChoice = 'auto'
): Unit[] {
  const size = getUnitSize(unit);
  const fromHere = usableWeapons(unit, choice);
  const afterMove = usableWeapons(unit, choice, true);
  return [...gameState.units.values()].filter(target => {
    if (target.owner === unit.owner || !isUnitVisible(target, gameState)) return false;
    const targetSize = getUnitSize(target);
    const hits = (from: Position, weapons: Weapon[]) => weapons.some(w =>
      canTarget(unit, target, w, gameState) && isInRange(from, target.position, w, size, targetSize));
    return hits(unit.position, fromHere) || moveAnchors.some(anchor => hits(anchor, afterMove));
  });
}

// ============================================================================
// UNIT EFFECTIVENESS CALCULATION
// ============================================================================

/**
 * Calculate how effective a unit is based on its current HP.
 * This is the "attacker effectiveness" multiplier in the damage formula.
 * 
 * LINEAR MODEL (infantry squads):
 * - Effectiveness scales linearly with HP fraction
 * - 100% HP = 1.0 effectiveness
 * - 50% HP = 0.5 effectiveness
 * 
 * STEPPED MODEL (single-model vehicles):
 * - Full effectiveness (1.0) until damaged_threshold
 * - Below threshold, effectiveness = hpFraction × damageMultiplier
 * - Example: 40% threshold, 0.5 damage multiplier
 *   - At 50% HP: still full effectiveness
 *   - At 30% HP: 0.3 × 0.5 = 0.15 effectiveness
 */
export function getUnitEffectiveness(unit: Unit): number {
  const definition = unitRegistry.get(unit.definitionId);
  if (!definition) return 0;

  // Calculate max HP from roster
  const maxHp = definition.roster.model_count * definition.roster.hp_per_model;
  const hpFraction = unit.currentHp / maxHp;

  // Linear model: direct scaling with HP
  if (definition.combat_model === 'linear') {
    return hpFraction;
  }

  // Stepped model: full effectiveness until threshold
  if (definition.combat_model === 'stepped') {
    if (!definition.damaged_threshold || !definition.damaged_effects) {
      return hpFraction; // Fallback to linear if not properly configured
    }

    // Threshold is stored as percentage (e.g., 40 = 40%)
    const threshold = definition.damaged_threshold / 100;
    
    // Above threshold = full effectiveness
    if (hpFraction > threshold) {
      return 1;
    }

    // Below threshold = apply damage penalty
    const damageMultiplier = definition.damaged_effects.damage_multiplier;
    return hpFraction * damageMultiplier;
  }

  // Fallback
  return hpFraction;
}

// ============================================================================
// RANGE AND TARGETING
// ============================================================================

/**
 * Check if a target is within weapon range.
 * Counts grid steps, ignoring terrain.
 * 
 * @param attackerPos - Position attacking FROM
 * @param defenderPos - Position attacking TO
 * @param weapon - Weapon being used
 * @returns true if defender is in range
 */
export function isInRange(
  attackerPos: Position,
  defenderPos: Position,
  weapon: Weapon,
  attackerSize: number = 1,
  defenderSize: number = 1
): boolean {
  // Distance between the nearest tiles of the two footprints
  // (plain grid distance for ordinary 1-tile units)
  const distance = footprintDistance(attackerPos, attackerSize, defenderPos, defenderSize);
  
  // Must be >= min_range AND <= max_range
  return distance >= weapon.min_range && distance <= weapon.max_range;
}

/**
 * Check if a weapon can target a specific defender.
 * Checks the damage_vs_armor lookup table.
 * 
 * @returns true if weapon can deal damage to this armor class
 */
export function canTarget(
  _attacker: Unit,      // Unused in current implementation
  defender: Unit,
  weapon: Weapon,
  _gameState: GameState // Unused in current implementation
): boolean {
  const defenderDef = unitRegistry.get(defender.definitionId);
  if (!defenderDef) return false;

  // Look up damage for defender's armor class
  const damageValue = weapon.damage_vs_armor[defenderDef.armor as ArmorClass];
  
  // -1 or undefined = cannot target
  return damageValue !== undefined && damageValue >= 0;
}

/**
 * Get the best weapon for retaliation against a target.
 * Picks the weapon with higher damage against the target's armor class.
 */
export function getBestRetaliationWeapon(
  defender: Unit,
  target: Unit
): Weapon | undefined {
  const defenderDef = unitRegistry.get(defender.definitionId);
  if (!defenderDef) return undefined;

  const targetDef = unitRegistry.get(target.definitionId);
  if (!targetDef) return undefined;

  const targetArmor = targetDef.armor as ArmorClass;
  const auxiliary = defenderDef.weapons.auxiliary;
  const special = defenderDef.weapons.special;

  const auxiliaryDamage = auxiliary?.damage_vs_armor[targetArmor] ?? -1;
  const specialDamage = special?.damage_vs_armor[targetArmor] ?? -1;

  // Get viable weapons (check range for BOTH)
  const dSize = getUnitSize(defender);
  const tSize = getUnitSize(target);
  const auxiliaryViable = weaponReady(defender, auxiliary) && auxiliaryDamage >= 0 && 
      isInRange(defender.position, target.position, auxiliary, dSize, tSize);
  const specialViable = weaponReady(defender, special) && specialDamage >= 0 && 
      isInRange(defender.position, target.position, special, dSize, tSize);

  // Infantry types → use auxiliary (conserve special ammo, if the special uses any)
  const preferAuxiliary = !!special?.uses_ammo && (targetArmor === 'light_infantry' || 
                       targetArmor === 'heavy_infantry' || 
                       targetArmor === 'mounted');
  
  if (preferAuxiliary && auxiliaryViable) {
    return auxiliary;
  }

  // Default priority: special first (if in range), then auxiliary
  if (specialViable) return special;
  if (auxiliaryViable) return auxiliary;

  return undefined;
}

/**
 * Get the best weapon to attack a specific target.
 * Returns the weapon with highest damage vs target's armor.
 */
export function getBestWeaponForTarget(
  attacker: Unit,
  target: Unit,
  choice: WeaponChoice = 'auto'
): Weapon | undefined {
  const attackerDef = unitRegistry.get(attacker.definitionId);
  if (!attackerDef) return undefined;

  const targetDef = unitRegistry.get(target.definitionId);
  if (!targetDef) return undefined;

  const targetArmor = targetDef.armor as ArmorClass;
  const auxiliary = attackerDef.weapons.auxiliary;
  const special = attackerDef.weapons.special;

  const auxiliaryDamage = auxiliary?.damage_vs_armor[targetArmor] ?? -1;
  const specialDamage = special?.damage_vs_armor[targetArmor] ?? -1;

  // Only weapons the player allows that can fire now (ammo, and fire-after-move
  // if the unit has moved); then check range for both
  const usable = usableWeapons(attacker, choice);
  const aSize = getUnitSize(attacker);
  const tSize = getUnitSize(target);
  const auxiliaryViable = !!auxiliary && usable.includes(auxiliary) && auxiliaryDamage >= 0 &&
      isInRange(attacker.position, target.position, auxiliary, aSize, tSize);
  const specialViable = !!special && usable.includes(special) && specialDamage >= 0 &&
      isInRange(attacker.position, target.position, special, aSize, tSize);

  // Infantry types → use auxiliary (conserve special ammo, if the special uses any)
  const preferAuxiliary = !!special?.uses_ammo && (targetArmor === 'light_infantry' || 
                       targetArmor === 'heavy_infantry' || 
                       targetArmor === 'mounted');
  
  if (preferAuxiliary && auxiliaryViable) {
    return auxiliary;
  }

  // Default priority: special first (if in range), then auxiliary
  if (specialViable) return special;
  if (auxiliaryViable) return auxiliary;

  return undefined;
}

/**
 * Get all valid targets for a weapon from a position.
 * Filters by:
 * 1. Target is enemy
 * 2. Target is in range
 * 3. Weapon can target defender's armor class
 */
export function getValidTargets(
  attacker: Unit,
  weapon: Weapon,
  fromPosition: Position,
  gameState: GameState
): Unit[] {
  const targets: Unit[] = [];
  
  for (const unit of gameState.units.values()) {
    // Skip own units
    if (unit.owner === attacker.owner) continue;
    
    // Skip invisible units
    if (!isUnitVisible(unit, gameState)) continue;

    // Check if can target this armor class
    if (!canTarget(attacker, unit, weapon, gameState)) continue;
    
    // Check if in range
    if (!isInRange(fromPosition, unit.position, weapon, getUnitSize(attacker), getUnitSize(unit))) continue;
    
    targets.push(unit);
  }
  
  return targets;
}

/**
 * Get all valid targets for any of the unit's weapons (or only the chosen one).
 * @param fireAfterMoveOnly if true, only include targets from weapons with fire_after_move: true
 */
export function getAllValidTargetsInRange(
  attacker: Unit,
  fromPosition: Position,
  gameState: GameState,
  fireAfterMoveOnly: boolean = false,
  choice: WeaponChoice = 'auto'
): Unit[] {
  const allTargets: Unit[] = [];
  for (const weapon of usableWeapons(attacker, choice, fireAfterMoveOnly)) {
    for (const unit of getValidTargets(attacker, weapon, fromPosition, gameState)) {
      if (!allTargets.some(t => t.instanceId === unit.instanceId)) allTargets.push(unit);
    }
  }
  return allTargets;
}

// ============================================================================
// DAMAGE MODIFIERS
// ============================================================================

/**
 * Apply range penalty to damage.
 * Units attacking beyond range 1 take a damage penalty.
 * 
 * @example
 * Rivet Rifle: range_penalty_multiplier = 0.6
 * - At range 1: no penalty
 * - At range 2: damage × 0.6
 */
function applyRangePenalty(
  baseDamage: number,
  attackerPos: Position,
  defenderPos: Position,
  weapon: Weapon,
  attackerSize: number = 1,
  defenderSize: number = 1
): number {
  const distance = footprintDistance(attackerPos, attackerSize, defenderPos, defenderSize);

  // No penalty at melee/close range
  if (distance <= 1) {
    return baseDamage;
  }

  // Apply penalty multiplier if weapon has one
  if (weapon.range_penalty_multiplier < 1) {
    return baseDamage * weapon.range_penalty_multiplier;
  }

  return baseDamage;
}

/**
 * Get terrain defense value at a position.
 * Defense reduces incoming damage as a percentage.
 * 
 * @example
 * Forest has defense: 30
 * Incoming damage: 50
 * Reduced damage: 50 × (1 - 0.30) = 35
 */
function getTerrainDefense(defender: Unit, gameState: GameState): number {
  // Multi-tile units use the worst terrain they're standing on
  let worst: number | null = null;
  for (const pos of getUnitTiles(defender)) {
    const tile = gameState.map[pos.y]?.[pos.x];
    if (!tile) continue;
    const terrain = terrainRegistry.get(tile.terrainId);
    if (!terrain) continue;
    worst = worst === null ? terrain.defense : Math.min(worst, terrain.defense);
  }
  return worst ?? 0;
}

// ============================================================================
// CORE DAMAGE CALCULATION
// ============================================================================

const FLANKING_BONUS_PER_UNIT = 10;
const MAX_FLANKING_BONUS = 30;

/**
 * Extra damage in % for attacking a target that other friendly ground units are
 * touching. Aircraft can't be flanked and don't help to flank.
 */
export function getFlankingBonus(attacker: Unit, defender: Unit, gameState: GameState): number {
  const isAircraft = (unit: Unit) => unitRegistry.get(unit.definitionId)?.category === 'aircraft';
  if (isAircraft(defender)) return 0;
  const helpers = [...gameState.units.values()].filter(u =>
    u.owner === attacker.owner && u.instanceId !== attacker.instanceId && !isAircraft(u) && unitDistance(u, defender) === 1);
  return Math.min(MAX_FLANKING_BONUS, helpers.length * FLANKING_BONUS_PER_UNIT);
}

/**
 * Calculate damage using the Advance Wars formula:
 * 
 * finalDamage = floor(
 *   baseDamage × attackerEffectiveness × rangePenalty × terrainDefense
 * )
 * 
 * @param attacker - Unit dealing damage
 * @param defender - Unit receiving damage
 * @param weapon - Weapon being used
 * @param fromPosition - Position attacking FROM
 * @param gameState - Current game state (for terrain lookup)
 * @returns Final damage to apply
 */
export function calculateDamage(
  attacker: Unit,
  defender: Unit,
  weapon: Weapon,
  fromPosition: Position,
  gameState: GameState,
  isRetaliation: boolean = false
): number {
  const defenderDef = unitRegistry.get(defender.definitionId);
  if (!defenderDef) return 0;

  // Step 1: Get base damage from weapon vs defender's armor class
  const armorClass = defenderDef.armor as ArmorClass;
  const baseDamage = weapon.damage_vs_armor[armorClass];

  // Invalid target (weapon can't target this armor)
  if (baseDamage === undefined || baseDamage < 0) return 0;

  // Step 2: Apply attacker effectiveness (HP-based scaling)
  const attackerEffectiveness = getUnitEffectiveness(attacker);
  let damage = baseDamage * attackerEffectiveness;

  // Step 3: Apply range penalty
  damage = applyRangePenalty(damage, fromPosition, defender.position, weapon, getUnitSize(attacker), getUnitSize(defender));

  // Step 4: Apply terrain defense reduction
  const terrainDefense = getTerrainDefense(defender, gameState);
  const defenseReduction = terrainDefense / 100;
  damage = damage * (1 - defenseReduction);

  // Step 5: Flanking (rounded first: 100 x 1.1 is a hair over 110)
  if (!isRetaliation) damage = Number((damage * (1 + getFlankingBonus(attacker, defender, gameState) / 100)).toFixed(6));

  // Step 6: Floor to integer and enforce minimum
  const finalDamage = Math.floor(damage);

  // Minimum damage rule: at least 1 if any damage was calculated
  // This ensures weapons always "tick" damage, even to heavily defended targets
  if (finalDamage > 0 && finalDamage < 1) {
    return 1;
  }

  return finalDamage;
}

// ============================================================================
// RETALIATION
// ============================================================================

/**
 * Check if a defender can retaliate after being attacked.
 * Retaliation rules (reactive defense, not an "action"):
 * 1. Defender must have survived the attack
 * 2. Defender must have a weapon that can target attacker
 * 3. Attacker must be in weapon range
 * 4. Prefer secondary weapon (melee) over primary
 */
export function canRetaliate(
  defender: Unit,
  attacker: Unit,
  defenderPosition: Position,
  gameState: GameState
): boolean {
  const defenderDef = unitRegistry.get(defender.definitionId);
  if (!defenderDef) return false;

  // Get the retaliation weapon
  const auxiliaryWeapon = defenderDef.weapons.auxiliary;
  const specialWeapon = defenderDef.weapons.special;

  const dSize = getUnitSize(defender);
  const aSize = getUnitSize(attacker);

  // Check if special weapon can target and is in range
  if (weaponReady(defender, specialWeapon) && canTarget(defender, attacker, specialWeapon, gameState)) {
    if (isInRange(defenderPosition, attacker.position, specialWeapon, dSize, aSize)) {
      return true;
    }
  }

  // Check if auxiliary weapon can target and is in range
  if (weaponReady(defender, auxiliaryWeapon) && canTarget(defender, attacker, auxiliaryWeapon, gameState)) {
    if (isInRange(defenderPosition, attacker.position, auxiliaryWeapon, dSize, aSize)) {
      return true;
    }
  }

  return false;
}

// ============================================================================
// COMBAT RESOLUTION
// ============================================================================

/**
 * Full combat resolution including retaliation.
 * 
 * Combat order:
 * 1. Attacker deals damage to defender
 * 2. If defender survives, defender retaliates
 * 3. Return detailed combat result
 */
export function resolveCombat(
  attacker: Unit,
  defender: Unit,
  weapon: Weapon,
  fromPosition: Position,
  gameState: GameState
): CombatResult {
  // Calculate initial attack damage
  const damageDealt = calculateDamage(attacker, defender, weapon, fromPosition, gameState);

  // Apply damage
  const defenderAfterDamage = Math.max(0, defender.currentHp - damageDealt);
  const defenderDestroyed = defenderAfterDamage <= 0;

  // Handle retaliation
  let retaliationDamage: number | undefined;
  let attackerDestroyed: boolean | undefined;

  if (!defenderDestroyed && canRetaliate(defender, attacker, defender.position, gameState)) {
    const defenderDef = unitRegistry.get(defender.definitionId);
    if (defenderDef) {
      const retaliationWeapon = getBestRetaliationWeapon(defender, attacker) ?? defenderDef.weapons.auxiliary;

      // Defender retaliates using their current HP (after taking damage)
      const defenderAfterDamageUnit: Unit = {
        ...defender,
        currentHp: defenderAfterDamage,
      };

      // Calculate retaliation damage
      retaliationDamage = calculateDamage(
        defenderAfterDamageUnit,
        attacker,
        retaliationWeapon,
        defender.position,
        gameState,
        true
      );

      // Apply retaliation damage
      const attackerAfterRetaliation = Math.max(0, attacker.currentHp - retaliationDamage);
      attackerDestroyed = attackerAfterRetaliation <= 0;
    }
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
