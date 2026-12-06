import { VIEW_LABELS, type GameSession, type HudSnapshot } from '../../engine/GameSession';
import type { MapView } from '../../game/types';
import { RESOURCE_KINDS } from '../../game/types';
import { RESOURCE_LABELS } from '../../game/defs';
import { fmtNum, fmtTime } from '../format';

export const RES_ICON = { credits: '◆', materials: '▦', fuel: '⛽', personnel: '☺' } as const;

export function TopBar({ sess, h }: { sess: GameSession; h: HudSnapshot }) {
  return (
    <div className="topbar">
      <div className="tb-brand">◈ WORLD COMMAND <span className="muted">· {h.regionName}</span></div>
      <div className="tb-res">
        {RESOURCE_KINDS.map((k) => (
          <div key={k} className={`res res-${k}`} title={`${RESOURCE_LABELS[k]} — passive income ${Math.round(h.rates[k])} per minute (plus gathering and hauling)`}>
            <span className="ico">{RES_ICON[k]}</span>
            <span className="amt" data-testid={`res-${k}`}>{fmtNum(h.resources[k])}</span>
            <span className="rate">+{Math.round(h.rates[k])}/m</span>
          </div>
        ))}
        <div className={`res pop ${h.pop.used >= h.pop.cap ? 'full' : ''}`} title="Population (units / capacity)">
          <span className="ico">⚑</span><span className="amt">{h.pop.used}/{h.pop.cap}</span>
        </div>
      </div>
      <div className="tb-right">
        {h.map.hasVector && (
          <div className="seg small view-seg" data-testid="map-view">
            {(['schematic', 'hybrid', 'satellite'] as MapView[]).map((v) => (
              <button key={v} className={h.map.view === v ? 'active' : ''} onClick={() => sess.setView(v)} title={`Map style: ${VIEW_LABELS[v]} (M cycles)`}>{VIEW_LABELS[v]}</button>
            ))}
          </div>
        )}
        {h.map.hasTerrain && (
          <button className={`chip ${h.map.showTerrain ? 'on' : ''}`} onClick={() => sess.toggleTerrain()} title="Terrain movement overlay (T)" data-testid="terrain-toggle">Terrain</button>
        )}
        <div className="clock" title="Operation time">{fmtTime(h.time)}</div>
        <div className="seg small">
          <button className={h.paused ? 'active' : ''} onClick={() => sess.togglePause()} title="Pause (P)">❚❚</button>
          {[1, 2, 4].map((v) => (
            <button key={v} className={!h.paused && h.speed === v ? 'active' : ''} onClick={() => sess.setSpeed(v)} title={`${v}× speed`}>{v}×</button>
          ))}
        </div>
        <button className="icon" onClick={() => sess.toggleDebug()} title="Developer debug panel (`)">⚙</button>
        <button className="icon" onClick={() => sess.toggleMenu()} title="Menu (Esc)">☰</button>
      </div>
    </div>
  );
}
