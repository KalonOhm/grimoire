import { useState } from 'react';
import { MapData } from '../game/types';
import './MainMenu.css';

interface MainMenuProps {
  maps: MapData[];
  warnings: string[];
  onStart: (mapId: string) => void;
}

/** Count starting units per player for the map card summary */
function unitCounts(map: MapData): { p1: number; p2: number } {
  let p1 = 0;
  let p2 = 0;
  for (const u of map.units) {
    if (u.owner === 1) p1++;
    else p2++;
  }
  return { p1, p2 };
}

export function MainMenu({ maps, warnings, onStart }: MainMenuProps) {
  const [view, setView] = useState<'title' | 'maps'>('title');
  const [selectedId, setSelectedId] = useState<string | null>(maps[0]?.id ?? null);

  const selected = maps.find(m => m.id === selectedId) ?? null;

  if (view === 'title') {
    return (
      <div className="menu-screen">
        <div className="menu-panel menu-title-panel">
          <h1 className="menu-title">Grave Tonnage</h1>
          <p className="menu-subtitle">Somebody has to carry it</p>
          <div className="menu-buttons">
            <button className="menu-btn primary" onClick={() => setView('maps')}>
              Play
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="menu-screen">
      <div className="menu-panel menu-maps-panel">
        <div className="menu-header">
          <button className="menu-btn small" onClick={() => setView('title')}>
            ← Back
          </button>
          <h2>Select Map</h2>
          <span />
        </div>

        <div className="map-select">
          <ul className="map-list">
            {maps.map(map => {
              const counts = unitCounts(map);
              return (
                <li key={map.id}>
                  <button
                    className={`map-card ${map.id === selectedId ? 'selected' : ''}`}
                    onClick={() => setSelectedId(map.id)}
                    onDoubleClick={() => onStart(map.id)}
                  >
                    <span className="map-name">{map.name}</span>
                    <span className="map-meta">
                      {map.width}×{map.height} · {counts.p1} vs {counts.p2} units
                      {map.fogOfWar ? ' · Fog' : ''}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="map-details">
            {selected ? (
              <>
                <h3>{selected.name}</h3>
                <p className="map-description">
                  {selected.description || 'No description.'}
                </p>
                <dl className="map-stats">
                  <dt>Size</dt>
                  <dd>{selected.width} × {selected.height}</dd>
                  <dt>Units</dt>
                  <dd>{unitCounts(selected).p1} vs {unitCounts(selected).p2}</dd>
                  <dt>Buildings</dt>
                  <dd>{selected.buildings.length}</dd>
                  <dt>Fog of war</dt>
                  <dd>{selected.fogOfWar ? 'On' : 'Off'}</dd>
                </dl>
                <button className="menu-btn primary" onClick={() => onStart(selected.id)}>
                  Start Battle
                </button>
              </>
            ) : (
              <p className="map-description">No maps available.</p>
            )}
          </div>
        </div>

        {warnings.length > 0 && (
          <details className="menu-warnings">
            <summary>{warnings.length} map problem{warnings.length === 1 ? '' : 's'} (some maps were skipped)</summary>
            <pre>{warnings.join('\n')}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
