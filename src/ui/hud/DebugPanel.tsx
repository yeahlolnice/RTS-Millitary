import type { DebugInfo, GameSession } from '../../engine/GameSession';

export function DebugPanel({ sess, d, restart }: { sess: GameSession; d: DebugInfo; restart: () => void }) {
  return (
    <div className="debug-panel" data-testid="debug-panel">
      <div className="panel-title"><span>Developer</span><button className="chip" onClick={() => sess.toggleDebug()}>✕</button></div>
      <table><tbody>
        <tr><td>FPS</td><td>{d.fps.toFixed(0)}</td></tr>
        <tr><td>Sim ticks/s</td><td>{d.tps.toFixed(1)} <span className="muted">(target {20 * sess.speed})</span></td></tr>
        <tr><td>Sim update</td><td>{d.simMs.toFixed(2)} ms/tick</td></tr>
        <tr><td>Render</td><td>{d.drawMs.toFixed(2)} ms/frame</td></tr>
        <tr><td>Entities</td><td>{d.entities} <span className="muted">({d.units} units)</span></td></tr>
        <tr><td>Selected</td><td>{d.selected}</td></tr>
        <tr><td>Zoom</td><td>{d.zoom.toFixed(2)}</td></tr>
        <tr><td>Centre</td><td>{d.lat.toFixed(5)}, {d.lng.toFixed(5)}</td></tr>
        <tr><td>Map pack</td><td>{d.activePack}</td></tr>
        <tr><td>Flow fields</td><td>{d.flowFields}</td></tr>
        <tr><td>Terrain</td><td>{d.terrain}</td></tr>
        <tr><td>Blocked req.</td><td className={d.blocked ? 'bad' : ''}>{d.blocked}</td></tr>
        <tr><td>External req.</td><td className={d.external ? 'bad' : 'good'} data-testid="external-requests">{d.external}</td></tr>
        <tr><td>Map errors</td><td className={d.mapErrors.length ? 'bad' : ''}>{d.mapErrors.length ? d.mapErrors.join(' | ') : 'none'}</td></tr>
      </tbody></table>
      <div className="debug-buttons">
        <button onClick={() => sess.debugSpawn(10)}>Spawn 10</button>
        <button onClick={() => sess.debugSpawn(100)}>Spawn 100</button>
        <button onClick={() => sess.debugSpawn(500)}>Spawn 500</button>
        <button onClick={() => sess.debugSpawn(50, true)}>Spawn 50 hostile</button>
        <button onClick={() => sess.debugAddResources()}>+ Resources</button>
        <button onClick={() => sess.toggleGrid()} className={d.showGrid ? 'active' : ''}>Grid</button>
        <button onClick={() => sess.toggleAI()} className={d.aiEnabled ? 'active' : ''}>AI {d.aiEnabled ? 'on' : 'off'}</button>
        <button onClick={() => sess.togglePause()}>Pause</button>
        <button className="danger" onClick={restart}>Reset game</button>
      </div>
    </div>
  );
}
