import { useEffect, useState } from 'react';
import type { Launch } from '../../engine/GameSession';
import { deleteSave, listSaves, readSave, type SaveMeta } from '../../persistence/db';
import { fmtTime } from '../format';

export function LoadGameScreen({ back, load }: { back: () => void; load: (l: Launch) => void }) {
  const [saves, setSaves] = useState<SaveMeta[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => listSaves().then(setSaves).catch((e) => setErr(String(e)));
  useEffect(() => { refresh(); }, []);
  const open = async (m: SaveMeta) => {
    const data = await readSave(m.id);
    if (!data) { setErr('Save data missing'); return; }
    load({ kind: 'load', data, name: m.name });
  };
  return (
    <div className="page">
      <header className="page-head"><button onClick={back}>← Back</button><h2>Load Game</h2></header>
      {err && <div className="card error">{err}</div>}
      <div className="card">
        {!saves ? <p>Loading…</p> : saves.length === 0 ? <p className="muted">No saved games yet. Use the in-game menu or Ctrl+S to save.</p> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Region</th><th>Game time</th><th>Entities</th><th>Saved</th><th /></tr></thead>
            <tbody>{saves.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td><td>{m.regionName}</td><td>{fmtTime(m.gameTime)}</td>
                <td>{m.units} units · {m.buildings} structures</td><td>{new Date(m.createdAt).toLocaleString()}</td>
                <td className="row-actions">
                  <button className="primary" onClick={() => open(m)}>Load</button>
                  <button className="danger" onClick={async () => { await deleteSave(m.id); refresh(); }}>Delete</button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
