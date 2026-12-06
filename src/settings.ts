export interface Settings {
  cameraSpeed: number;     // screen px per second for WASD panning
  edgeScroll: boolean;
  maxZoom: number;
  minZoomPadding: number;  // how far the player may zoom out beyond the region (zoom levels)
  showGrid: boolean;
  showLabels: boolean;
  showDebug: boolean;
  unitIconScale: number;
}

export const DEFAULT_SETTINGS: Settings = {
  cameraSpeed: 900, edgeScroll: false, maxZoom: 17, minZoomPadding: 0.6,
  showGrid: false, showLabels: true, showDebug: false, unitIconScale: 1,
};

const KEY = 'wc.settings';
type Listener = () => void;
const listeners = new Set<Listener>();
let current: Settings = load();

function load(): Settings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
  } catch { return { ...DEFAULT_SETTINGS }; }
}

export const getSettings = () => current;
export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}
export function subscribeSettings(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; }
