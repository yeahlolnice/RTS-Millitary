import { useState } from 'react';
import type { GameSession } from '../../engine/GameSession';
import { fmtTime } from '../format';

export function GameMenu({ sess, exit, restart }: { sess: GameSession; exit: () => void; restart: () => void }) {
  const s = sess.world.s;
  const [name, setName] = useState(`${s.region.name} — ${fmtTime(s.time)}`);
  const [status, setStatus] = useState<string | null>(null);
  const save = async () => {
    try { await sess.save(name); setStatus('Saved.'); } catch (e) { setStatus(`Save failed: ${(e as Error).message}`); }
  };
  return (
    <div className="modal-back" onClick={() => sess.setMenu(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Operation paused</h2>
        <button className="primary block" onClick={() => sess.setMenu(false)}>Resume</button>
        <div className="save-row">
          <input className="text" value={name} onChange={(e) => setName(e.target.value)} data-testid="save-name" />
          <button onClick={save} data-testid="save-button">Save game</button>
        </div>
        {status && <div className="muted">{status}</div>}
        <button className="block" onClick={restart}>Restart operation</button>
        <button className="block danger" onClick={exit}>Quit to main menu</button>
      </div>
    </div>
  );
}
