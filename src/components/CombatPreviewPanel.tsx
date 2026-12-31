import { Position, GameState } from '../game/types';
import { gameEngine } from '../game/engine';
import { unitRegistry } from '../game/registry';
import { getValidTargets, getBestWeaponForTarget } from '../game/combat';
import { getUnitSize } from '../game/footprint';
import { TILE_SIZE, toPixel } from '../game/grid';
import './CombatPreviewPanel.css';

interface CombatPreviewPanelProps {
  state: GameState;
  hoveredTile: Position | null;
}

export function CombatPreviewPanel({ state, hoveredTile }: CombatPreviewPanelProps) {
  const isAttackPreview = 
    state.phase === 'ACTION_PREVIEW_ATTACK_FROM_CURRENT' ||
    state.phase === 'ACTION_PREVIEW_ATTACK_AFTER_MOVE';

  if (!isAttackPreview || !hoveredTile || !state.selectedUnitId) {
    return null;
  }

  const attacker = state.units.get(state.selectedUnitId);
  if (!attacker) return null;

  const attackerDef = unitRegistry.get(attacker.definitionId);
  if (!attackerDef) return null;

  const tile = state.map[hoveredTile.y]?.[hoveredTile.x];
  if (!tile || tile.content.type !== 'unit') return null;

  const defenderId = tile.content.unitId;
  if (defenderId === state.selectedUnitId) return null;

  const defender = state.units.get(defenderId);
  if (!defender) return null;

  // Only show preview if defender is enemy and in weapon range
  if (defender.owner === attacker.owner) return null;

  // Use the same weapon selection logic as combat
  const weapon = getBestWeaponForTarget(attacker, defender, state.weaponChoice);
  if (!weapon) return null;
  
  const validTargets = getValidTargets(attacker, weapon, attacker.position, state);
  const isInRange = validTargets.some(t => t.instanceId === defenderId);
  if (!isInRange) return null;

  const preview = gameEngine.previewCombat(state.selectedUnitId, defenderId);
  if (!preview) return null;

  // Calculate position below selected unit
  const size = getUnitSize(attacker);
  const attackerCenter = toPixel(attacker.position);

  return (
    <div 
      className="combat-preview-panel"
      style={{
        left: attackerCenter.x,
        // Units on several hexes reach further down from their centre
        top: attackerCenter.y + TILE_SIZE * [0.5, 1.2, 1.5][size - 1],
      }}
    >
      <div className="combat-preview-row weapon-name">
        <span className="weapon-label">
          {weapon.name}
          {weapon.uses_ammo ? ` · ${attacker.ammo} ammo` : ''}
          {state.weaponChoice === 'auto' ? ' (auto)' : ''}
        </span>
      </div>
      <div className="combat-preview-row">
        <span className="combat-preview-label">Your Damage:</span>
        <span className="combat-preview-value">{preview.attackerDamage}</span>
      </div>
      {preview.flankingBonus > 0 && (
        <div className="combat-preview-row">
          <span className="combat-preview-label">Flanking:</span>
          <span className="combat-preview-value">+{preview.flankingBonus}%</span>
        </div>
      )}
      {preview.defenderRetaliation !== null ? (
        <div className={`combat-preview-row ${preview.poorTrade ? 'poor-trade' : ''}`}>
          <span className="combat-preview-label">Enemy Retaliation:</span>
          <span className="combat-preview-value">-{preview.defenderRetaliation}</span>
        </div>
      ) : (
        <div className="combat-preview-row">
          <span className="combat-preview-label">No retaliation</span>
        </div>
      )}
    </div>
  );
}
