import { useSyncExternalStore } from 'react';
import { DEFAULT_SETTINGS, getSettings, subscribeSettings, updateSettings } from '../../settings';

export function SettingsScreen({ back }: { back: () => void }) {
  const s = useSyncExternalStore(subscribeSettings, getSettings);
  return (
    <div className="page">
      <header className="page-head"><button onClick={back}>← Back</button><h2>Settings</h2></header>
      <div className="card form-grid">
        <label>Camera pan speed <span className="val">{s.cameraSpeed}px/s</span>
          <input type="range" min={300} max={2000} step={50} value={s.cameraSpeed} onChange={(e) => updateSettings({ cameraSpeed: +e.target.value })} />
        </label>
        <label>Maximum zoom level <span className="val">{s.maxZoom}</span>
          <input type="range" min={14} max={19} step={0.5} value={s.maxZoom} onChange={(e) => updateSettings({ maxZoom: +e.target.value })} />
        </label>
        <label>Zoom-out allowance beyond region <span className="val">{s.minZoomPadding}</span>
          <input type="range" min={0} max={3} step={0.1} value={s.minZoomPadding} onChange={(e) => updateSettings({ minZoomPadding: +e.target.value })} />
        </label>
        <label>Unit icon scale <span className="val">{s.unitIconScale.toFixed(2)}×</span>
          <input type="range" min={0.7} max={1.6} step={0.05} value={s.unitIconScale} onChange={(e) => updateSettings({ unitIconScale: +e.target.value })} />
        </label>
        <label className="check"><input type="checkbox" checked={s.edgeScroll} onChange={(e) => updateSettings({ edgeScroll: e.target.checked })} /> Screen-edge scrolling</label>
        <label className="check"><input type="checkbox" checked={s.showGrid} onChange={(e) => updateSettings({ showGrid: e.target.checked })} /> Show gameplay grid by default</label>
        <label className="check"><input type="checkbox" checked={s.showLabels} onChange={(e) => updateSettings({ showLabels: e.target.checked })} /> Show geographic labels</label>
        <label className="check"><input type="checkbox" checked={s.showDebug} onChange={(e) => updateSettings({ showDebug: e.target.checked })} /> Open developer debug panel on start</label>
        <div><button onClick={() => updateSettings(DEFAULT_SETTINGS)}>Restore defaults</button></div>
      </div>
      <div className="card">
        <h3>Controls</h3>
        <table className="keys"><tbody>
          <tr><td>Left click / drag</td><td>Select · box select (Shift adds/removes)</td></tr>
          <tr><td>Double click unit</td><td>Select all of that type on screen</td></tr>
          <tr><td>Right click</td><td>Move · attack · gather · build/repair · haul · set rally point</td></tr>
          <tr><td>F, then left click</td><td>Attack-move</td></tr>
          <tr><td>H</td><td>Stop</td></tr>
          <tr><td>Ctrl+1…9 / 1…9</td><td>Assign / recall control group (press twice to centre)</td></tr>
          <tr><td>WASD / arrows · wheel</td><td>Pan · zoom</td></tr>
          <tr><td>Middle drag / Space+drag</td><td>Pan the map</td></tr>
          <tr><td>Esc</td><td>Cancel · deselect · menu</td></tr>
          <tr><td>P · +/−</td><td>Pause · game speed</td></tr>
          <tr><td>G · L · Home</td><td>Grid · labels · centre on base</td></tr>
          <tr><td>Ctrl+S · ` (or F3)</td><td>Quick save · debug panel</td></tr>
        </tbody></table>
      </div>
    </div>
  );
}
