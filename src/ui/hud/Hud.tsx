import { useState } from 'react';
import type { GameSession } from '../../engine/GameSession';
import { useStore } from '../../engine/hudStore';
import { CommandPanel } from './CommandPanel';
import { DebugPanel } from './DebugPanel';
import { GameMenu } from './GameMenu';
import { MinimapPanel } from './MinimapPanel';
import { SelectionPanel } from './SelectionPanel';
import { TopBar } from './TopBar';
import { fmtTime } from '../format';

export function Hud({ sess, exit, restart }: { sess: GameSession; exit: () => void; restart: () => void }) {
  const h = useStore(sess.store);
  const [dismissedEnd, setDismissedEnd] = useState(false);
  return (
    <>
      <TopBar sess={sess} h={h} />
      <div className="toasts">
        {h.toasts.map((t) => <div key={t.id} className={`toast ${t.level}`}>{t.text}</div>)}
      </div>
      {h.mode.type !== 'normal' && (
        <div className="mode-banner">
          {h.mode.type === 'place' ? 'Left-click to place · Shift to place several · Right-click/Esc to cancel'
            : h.mode.type === 'attackMove' ? 'Attack-move: left-click a destination · Esc to cancel'
              : 'Set rally point: left-click · Esc to cancel'}
        </div>
      )}
      {h.paused && !h.menuOpen && <div className="paused-banner">PAUSED</div>}
      {h.map.hoverTerrain && <div className="terrain-readout" data-testid="terrain-readout">{h.map.hoverTerrain}</div>}
      <div className="bottom-bar">
        <MinimapPanel sess={sess} h={h} />
        <SelectionPanel sess={sess} h={h} />
        <CommandPanel sess={sess} h={h} />
      </div>
      {h.debugOpen && h.debug && <DebugPanel sess={sess} d={h.debug} restart={restart} />}
      {h.menuOpen && <GameMenu sess={sess} exit={exit} restart={restart} />}
      {h.winner !== null && !dismissedEnd && (
        <div className="modal-back">
          <div className={`modal end ${h.winner === 0 ? 'win' : 'lose'}`}>
            <h1>{h.winner === 0 ? 'VICTORY' : 'DEFEAT'}</h1>
            <p>{h.winner === 0 ? 'All enemy structures in the operational area have been neutralised.' : 'Your forces have lost every structure in the operational area.'}</p>
            <dl className="kv">
              <dt>Operation time</dt><dd>{fmtTime(h.time)}</dd>
              <dt>Units produced</dt><dd>{h.stats.built}</dd>
              <dt>Structures built</dt><dd>{h.stats.buildings}</dd>
              <dt>Units lost</dt><dd>{h.stats.lost}</dd>
              <dt>Enemy units destroyed</dt><dd>{h.stats.enemyLost}</dd>
            </dl>
            <div className="row-actions">
              <button onClick={() => setDismissedEnd(true)}>Observe</button>
              <button onClick={restart}>Play again</button>
              <button className="primary" onClick={exit}>Main menu</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
