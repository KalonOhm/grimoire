import { UnitDefinition, TerrainType, MapData } from './types';
import { unitRegistry, terrainRegistry, mapRegistry, validateUnitDefinition } from './registry';
import { FLOWER_SIZE, footprintSize, getFootprintTiles } from './footprint';
import { inBounds, positionKey } from './grid';

interface LoadResult {
  success: boolean;
  errors: string[];
}

export async function loadTerrainData(): Promise<LoadResult> {
  const errors: string[] = [];

  try {
    const response = await fetch('/data/terrain/terrain.json');
    if (!response.ok) {
      return { success: false, errors: [`Failed to load terrain data: ${response.status}`] };
    }

    const terrainData: TerrainType[] = await response.json();

    for (const terrain of terrainData) {
      if (!terrain.id) {
        errors.push('Terrain entry missing id');
        continue;
      }
      terrainRegistry.register(terrain);
    }

    return { success: errors.length === 0, errors };
  } catch (error) {
    return { success: false, errors: [`Error loading terrain: ${error}`] };
  }
}

export async function loadUnitData(): Promise<LoadResult> {
  const errors: string[] = [];

  try {
    // One file per faction
    const index = await fetch('/data/units/index.json');
    if (!index.ok) {
      return { success: false, errors: [`Failed to load unit index: ${index.status}`] };
    }
    const files: string[] = await index.json();

    for (const file of files) {
      const response = await fetch(`/data/units/${file}`);
      if (!response.ok) {
        errors.push(`Failed to load units ${file}: ${response.status}`);
        continue;
      }
      const unitData: UnitDefinition[] = await response.json();
      for (const unit of unitData) {
        const validationErrors = validateUnitDefinition(unit);
        if (validationErrors.length > 0) {
          errors.push(...validationErrors);
          continue;
        }
        unitRegistry.register(unit);
      }
    }

    return { success: errors.length === 0, errors };
  } catch (error) {
    return { success: false, errors: [`Error loading units: ${error}`] };
  }
}

/**
 * Validate a map against the loaded terrain/unit registries.
 * Returns a list of problems (empty if the map is valid).
 */
function validateMap(mapData: MapData, source: string): string[] {
  const errors: string[] = [];
  const label = mapData.id || source;

  if (!mapData.id) errors.push(`${source}: map missing id`);
  if (!mapData.name) errors.push(`${label}: map missing name`);
  if (!mapData.width || !mapData.height) errors.push(`${label}: map missing dimensions`);
  if (!mapData.terrain || mapData.terrain.length === 0) {
    errors.push(`${label}: map missing terrain data`);
    return errors;
  }

  const gridType = mapData.gridType ?? 'square';
  if (gridType !== 'square' && gridType !== 'hex') {
    errors.push(`${label}: unknown gridType "${gridType}"`);
  }

  for (let y = 0; y < mapData.height; y++) {
    for (let x = 0; x < mapData.width; x++) {
      const terrainId = mapData.terrain[y]?.[x];
      if (!terrainId) {
        errors.push(`${label}: missing terrain at (${x}, ${y})`);
        continue;
      }
      if (!terrainRegistry.has(terrainId)) {
        errors.push(`${label}: unknown terrain "${terrainId}" at (${x}, ${y})`);
      }
    }
  }

  const occupied = new Set<string>();

  const buildingTiles = new Set<string>();
  for (const building of mapData.buildings ?? []) {
    if (!inBounds(building.position, mapData)) {
      errors.push(`${label}: ${building.buildingType} is off the map`);
    }
    const key = positionKey(building.position);
    if (buildingTiles.has(key)) errors.push(`${label}: two buildings placed at (${key})`);
    buildingTiles.add(key);
  }

  for (const unitPlacement of mapData.units ?? []) {
    const definition = unitRegistry.get(unitPlacement.definitionId);
    if (!definition) {
      errors.push(`${label}: unknown unit "${unitPlacement.definitionId}"`);
    }
    // Trihex units cover a 2x2 block on square maps, with position as its top-left tile
    const size = footprintSize(definition?.footprint);
    if (size === FLOWER_SIZE && gridType !== 'hex') {
      errors.push(`${label}: ${unitPlacement.definitionId} can only be used on hex maps`);
      continue;
    }
    // On hexes they stand on a corner instead, so the map has to say which
    const { corner } = unitPlacement.position;
    if (size === 2 && gridType === 'hex') {
      if (corner !== 'top' && corner !== 'bottom') {
        errors.push(`${label}: ${unitPlacement.definitionId} at (${positionKey(unitPlacement.position)}) needs a corner, "top" or "bottom"`);
        continue;
      }
    } else if (corner !== undefined) {
      errors.push(`${label}: ${unitPlacement.definitionId} at (${positionKey(unitPlacement.position)}) can't have a corner`);
      continue;
    }
    for (const tile of getFootprintTiles(unitPlacement.position, size)) {
      const key = positionKey(tile);
      if (!inBounds(tile, mapData)) {
        errors.push(`${label}: unit ${unitPlacement.definitionId} at (${positionKey(unitPlacement.position)}) goes off the map`);
        continue;
      }
      if (occupied.has(key)) errors.push(`${label}: two units overlap at (${key})`);
      if (buildingTiles.has(key)) errors.push(`${label}: unit ${unitPlacement.definitionId} placed on a building at (${key})`);
      occupied.add(key);
    }
  }

  return errors;
}

/**
 * Load every map listed in data/maps/index.json.
 * A broken map is reported but does not stop the other maps from loading;
 * this only fails outright if no map could be loaded at all.
 */
export async function loadMapData(): Promise<LoadResult> {
  const errors: string[] = [];

  let mapFiles: string[];
  try {
    const response = await fetch('/data/maps/index.json');
    if (!response.ok) {
      return { success: false, errors: [`Failed to load map index: ${response.status}`] };
    }
    mapFiles = await response.json();
  } catch (error) {
    return { success: false, errors: [`Error loading map index: ${error}`] };
  }

  // Start fresh so reloading (e.g. React StrictMode running effects twice) is safe
  mapRegistry.clear();
  const seenIds = new Set<string>();

  let loaded = 0;
  for (const file of mapFiles) {
    try {
      const response = await fetch(`/data/maps/${encodeURIComponent(file)}`);
      if (!response.ok) {
        errors.push(`Failed to load map ${file}: ${response.status}`);
        continue;
      }
      const mapData: MapData = await response.json();
      const mapErrors = validateMap(mapData, file);
      if (mapData.id && seenIds.has(mapData.id)) {
        mapErrors.push(`${file}: duplicate map id "${mapData.id}"`);
      }
      seenIds.add(mapData.id);
      if (mapErrors.length > 0) {
        errors.push(...mapErrors);
        continue;
      }
      mapRegistry.register(mapData);
      loaded++;
    } catch (error) {
      errors.push(`Error loading map ${file}: ${error}`);
    }
  }

  return { success: loaded > 0, errors };
}

export interface LoadAllResult extends LoadResult {
  /** Non-fatal problems, e.g. a single map that failed validation */
  warnings: string[];
}

export async function loadAllData(): Promise<LoadAllResult> {
  const fatal: string[] = [];

  const terrainResult = await loadTerrainData();
  fatal.push(...terrainResult.errors);

  const unitResult = await loadUnitData();
  fatal.push(...unitResult.errors);

  // Map problems only block startup if no map loaded at all
  const mapResult = await loadMapData();
  const warnings: string[] = [];
  if (mapResult.success) {
    warnings.push(...mapResult.errors);
  } else {
    fatal.push(...mapResult.errors, 'No playable maps could be loaded');
  }

  return { success: fatal.length === 0, errors: fatal, warnings };
}
