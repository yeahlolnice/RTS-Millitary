import { useEffect, useState } from 'react';
import type { Screen } from '../../App';
import { formatBytes, type MapPack } from '../../map/manifest';
import { loadAllPacks } from '../../map/packs';

export function MainMenu({ go }: { go: (s: Screen) => void }) {
  const [packs, setPacks] = useState<MapPack[] | null>(null);
  useEffect(() => { loadAllPacks().then(setPacks); }, []);
  const total = packs?.reduce((a, p) => a + p.bytes, 0) ?? 0;
  return (
    <div className="menu-screen">
      <div className="menu-bg" />
      <div className="menu-panel">
        <div className="brand">
          <div className="brand-mark">◈</div>
          <div>
            <h1>WORLD COMMAND</h1>
            <div className="sub">Satellite strategic operations · prototype</div>
          </div>
        </div>
        <nav className="menu-buttons">
          <button className="primary" onClick={() => go({ name: 'new' })}>New Game</button>
          <button onClick={() => go({ name: 'load' })}>Load Game</button>
          <button onClick={() => go({ name: 'library' })}>Map Library</button>
          <button onClick={() => go({ name: 'settings' })}>Settings</button>
        </nav>
        <div className="menu-status">
          <span className="dot ok" /> Offline mode · {packs ? `${packs.length} map packs installed (${formatBytes(total)})` : 'loading map library…'}
        </div>
        <p className="disclaimer">All factions, units, structures and conflicts are fictional. Satellite imagery is a visual backdrop only.</p>
      </div>
    </div>
  );
}
