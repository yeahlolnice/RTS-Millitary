import { useEffect, useRef } from 'react';
import type { GameSession, HudSnapshot } from '../../engine/GameSession';

export function MinimapPanel({ sess, h }: { sess: GameSession; h: HudSnapshot }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) sess.minimap.attach(ref.current); return () => sess.minimap.detach(); }, [sess]);
  return (
    <div className="panel minimap-panel">
      <div className="panel-title">
        <span>Tactical map</span>
        <span className="mini-actions">
          <button className={`chip ${sess.showGrid ? 'on' : ''}`} onClick={() => sess.toggleGrid()} title="Grid (G)">Grid</button>
          <button className={`chip ${sess.showLabels ? 'on' : ''}`} onClick={() => sess.toggleLabels()} title="Labels (L)">Labels</button>
          <button className="chip" onClick={() => sess.centerOnBase()} title="Centre on base (Home)">⌂</button>
        </span>
      </div>
      <canvas ref={ref} className="minimap" data-testid="minimap" />
      {h.map.view === 'schematic'
        ? <div className="imagery full">⛕ {h.map.terrainSource} roads &amp; terrain</div>
        : <div className={`imagery ${h.coverage.level}`}>
          {h.coverage.level === 'full' ? `▣ ${h.coverage.pack.name}` : h.coverage.level === 'partial' ? '◐ Partial high-res imagery' : '⚠ Low-res imagery only'}
        </div>}
    </div>
  );
}
