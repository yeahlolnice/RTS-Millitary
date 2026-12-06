import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Launch } from '../../engine/GameSession';
import type { Difficulty, MapView, MatchSettings, TerrainMode } from '../../game/types';
import { boundsAround, boundsSizeM, haversine, type Bounds } from '../../map/geoFrame';
import { drawLabels, loadLabels, type GeoLabel } from '../../map/labels';
import { regionCoverage, selectPacks, vectorCoverage, type MapPack } from '../../map/manifest';
import { buildStyle } from '../../map/mapStyle';
import { loadAllPacks } from '../../map/packs';
import { ensurePmtilesProtocol } from '../../map/pmtilesProtocol';
import { guardRequest, reportMapError } from '../../map/networkGuard';
import { fmtKm } from '../format';

const SIZES = { small: 3200, medium: 4800, large: 6400 } as const;
type SizeKey = keyof typeof SIZES | 'custom';
export const SAMPLE_REGION = { name: 'Lake Tekapo', center: [170.465, -44.005] as [number, number] };
const COLORS = [
  { name: 'Blue', hex: '#3b82f6' }, { name: 'Green', hex: '#22c55e' }, { name: 'Teal', hex: '#14b8a6' },
  { name: 'Amber', hex: '#f59e0b' }, { name: 'Violet', hex: '#8b5cf6' }, { name: 'Red', hex: '#ef4444' },
];
const MIN_SIDE = 2000, MAX_SIDE = 12000;

function polygon(b: Bounds) {
  return { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]] } };
}

export function validateRegion(b: Bounds): string | null {
  const { width, height } = boundsSizeM(b);
  if (Math.abs(b[1]) > 80 || Math.abs(b[3]) > 80) return 'Regions beyond ±80° latitude are not supported';
  if (b[0] < -180 || b[2] > 180 || b[2] <= b[0]) return 'Regions crossing the antimeridian are not supported';
  if (width < MIN_SIDE || height < MIN_SIDE) return `Region too small (minimum ${MIN_SIDE / 1000} km per side)`;
  if (width > MAX_SIDE || height > MAX_SIDE) return `Region too large (maximum ${MAX_SIDE / 1000} km per side)`;
  return null;
}

export function NewGameScreen({ back, start }: { back: () => void; start: (l: Launch) => void }) {
  const mapEl = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [packs, setPacks] = useState<MapPack[]>([]);
  const [labels, setLabels] = useState<GeoLabel[]>([]);
  const [region, setRegion] = useState<Bounds>(() => boundsAround(SAMPLE_REGION.center, SIZES.medium, SIZES.medium));
  const [name, setName] = useState(SAMPLE_REGION.name);
  const [nameTouched, setNameTouched] = useState(false);
  const [size, setSize] = useState<SizeKey>('medium');
  const [tool, setTool] = useState<'place' | 'draw'>('place');
  const [color, setColor] = useState(COLORS[0].hex);
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [startRes, setStartRes] = useState<MatchSettings['startingResources']>('standard');
  const [density, setDensity] = useState<MatchSettings['resourceDensity']>('normal');
  const [aiEnabled, setAiEnabled] = useState(true);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [terrainMode, setTerrainMode] = useState<TerrainMode | 'auto'>('auto');
  const [view, setView] = useState<MapView | 'auto'>('auto');
  const toolRef = useRef(tool); toolRef.current = tool;
  const sizeRef = useRef(size); sizeRef.current = size;
  const labelsRef = useRef(labels); labelsRef.current = labels;

  useEffect(() => { loadAllPacks().then(setPacks); loadLabels().then(setLabels); }, []);

  // ---- map setup -------------------------------------------------------------------
  useEffect(() => {
    if (!mapEl.current || !packs.length) return;
    ensurePmtilesProtocol();
    const map = new maplibregl.Map({
      container: mapEl.current, style: buildStyle(selectPacks(packs, null), { borders: true }),
      center: SAMPLE_REGION.center, zoom: 3, maxZoom: 15, minZoom: 0.8, renderWorldCopies: false,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, boxZoom: false, doubleClickZoom: false,
      transformRequest: guardRequest, attributionControl: { compact: true },
    });
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;
    map.on('error', (e) => reportMapError(e.error?.message ?? 'map error'));
    map.on('load', () => {
      map.addSource('packs', { type: 'geojson', data: { type: 'FeatureCollection', features: packs.filter((p) => p.kind === 'regional').map((p) => ({ ...polygon(p.bounds), properties: { name: p.name } })) } });
      map.addLayer({ id: 'packs-fill', type: 'fill', source: 'packs', paint: { 'fill-color': '#22d3ee', 'fill-opacity': 0.08 } });
      map.addLayer({ id: 'packs-line', type: 'line', source: 'packs', paint: { 'line-color': '#22d3ee', 'line-width': 1.5, 'line-dasharray': [2, 2] } });
      map.addSource('vecpacks', { type: 'geojson', data: { type: 'FeatureCollection', features: packs.filter((p) => p.kind === 'vector').map((p) => ({ ...polygon(p.bounds), properties: { name: p.name } })) } });
      map.addLayer({ id: 'vecpacks-line', type: 'line', source: 'vecpacks', paint: { 'line-color': '#a3e635', 'line-width': 1.5, 'line-dasharray': [1, 2], 'line-offset': -3 } });
      map.addSource('sel', { type: 'geojson', data: polygon(region) });
      map.addLayer({ id: 'sel-fill', type: 'fill', source: 'sel', paint: { 'fill-color': '#fbbf24', 'fill-opacity': 0.15 } });
      map.addLayer({ id: 'sel-line', type: 'line', source: 'sel', paint: { 'line-color': '#fbbf24', 'line-width': 2 } });
      map.flyTo({ center: SAMPLE_REGION.center, zoom: 9, duration: 2500 });
    });

    let drawStart: maplibregl.LngLat | null = null;
    map.on('mousedown', (e) => {
      if (toolRef.current !== 'draw' || e.originalEvent.button !== 0) return;
      map.dragPan.disable();
      drawStart = e.lngLat;
    });
    map.on('mousemove', (e) => {
      if (!drawStart) return;
      const b: Bounds = [Math.min(drawStart.lng, e.lngLat.lng), Math.min(drawStart.lat, e.lngLat.lat), Math.max(drawStart.lng, e.lngLat.lng), Math.max(drawStart.lat, e.lngLat.lat)];
      (map.getSource('sel') as GeoJSONSource | undefined)?.setData(polygon(b));
    });
    map.on('mouseup', (e) => {
      if (!drawStart) return;
      const b: Bounds = [Math.min(drawStart.lng, e.lngLat.lng), Math.min(drawStart.lat, e.lngLat.lat), Math.max(drawStart.lng, e.lngLat.lng), Math.max(drawStart.lat, e.lngLat.lat)];
      drawStart = null;
      map.dragPan.enable();
      setRegion(b); setSize('custom');
    });
    map.on('click', (e) => {
      if (toolRef.current !== 'place') return;
      const side = SIZES[sizeRef.current === 'custom' ? 'medium' : sizeRef.current];
      setRegion(boundsAround([e.lngLat.lng, e.lngLat.lat], side, side));
    });
    const paint = () => {
      const c = overlay.current;
      if (!c) return;
      const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(r.width * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, r.width, r.height);
      drawLabels(g, map, labelsRef.current, r.width, r.height);
      g.font = '600 11px system-ui, sans-serif'; g.fillStyle = '#67e8f9'; g.textAlign = 'left';
      for (const p of packs) {
        if (p.kind !== 'regional') continue;
        const q = map.project([p.bounds[0], p.bounds[3]]);
        g.fillText(`▣ ${p.name}`, q.x + 2, q.y - 6);
      }
    };
    map.on('render', paint);
    return () => { map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packs]);

  useEffect(() => {
    (mapRef.current?.getSource('sel') as GeoJSONSource | undefined)?.setData(polygon(region));
  }, [region]);

  // ---- derived info -----------------------------------------------------------------
  const dims = useMemo(() => boundsSizeM(region), [region]);
  const center: [number, number] = [(region[0] + region[2]) / 2, (region[1] + region[3]) / 2];
  const coverage = useMemo(() => (packs.length ? regionCoverage(packs, region) : null), [packs, region]);
  const vcov = useMemo(() => (packs.length ? vectorCoverage(packs, region) : null), [packs, region]);
  // auto: real OpenStreetMap roads where a pack covers the region, otherwise fictional ones
  const terrain: TerrainMode = terrainMode !== 'auto' ? terrainMode : vcov && vcov.level !== 'none' ? 'osm' : 'procedural';
  const mapView: MapView = terrain === 'none' ? 'satellite' : view !== 'auto' ? view : coverage?.level === 'full' ? 'hybrid' : 'schematic';
  const error = validateRegion(region);
  const nearest = useMemo(() => {
    let best: GeoLabel | null = null, bd = 400_000;
    for (const l of labels) {
      if (l.kind !== 'city') continue;
      const d = haversine(center, [l.lng, l.lat]);
      if (d < bd) { bd = d; best = l; }
    }
    return best;
  }, [labels, center[0], center[1]]);
  useEffect(() => {
    if (nameTouched) return;
    const inSample = Math.abs(center[0] - SAMPLE_REGION.center[0]) < 0.2 && Math.abs(center[1] - SAMPLE_REGION.center[1]) < 0.2;
    setName(inSample ? SAMPLE_REGION.name : nearest ? `Near ${nearest.name}` : `Sector ${center[1].toFixed(2)}, ${center[0].toFixed(2)}`);
  }, [nearest, center[0], center[1], nameTouched]);

  const applySize = (k: SizeKey) => {
    setSize(k);
    if (k !== 'custom') setRegion(boundsAround(center, SIZES[k], SIZES[k]));
    else setTool('draw');
  };
  const goSample = () => {
    setRegion(boundsAround(SAMPLE_REGION.center, SIZES.medium, SIZES.medium));
    setSize('medium');
    mapRef.current?.flyTo({ center: SAMPLE_REGION.center, zoom: 11 });
  };

  const launch = () => {
    if (error) return;
    const enemyColor = color === '#ef4444' ? '#f97316' : '#ef4444';
    start({
      kind: 'new',
      options: {
        region: { name: name.trim() || 'Unnamed region', bounds: region, packIds: selectPacks(packs, region).map((p) => p.id) },
        widthM: dims.width, heightM: dims.height,
        settings: { difficulty, startingResources: startRes, resourceDensity: density, aiEnabled, playerColor: color, enemyColor, seed, terrain, mapView },
      },
    });
  };

  return (
    <div className="newgame">
      <div className="newgame-map">
        <div ref={mapEl} className="map-host" />
        <canvas ref={overlay} className="label-layer" />
        <div className="map-toolbar">
          <button className={tool === 'place' ? 'active' : ''} onClick={() => setTool('place')} title="Click the map to place a region of the selected size">⌖ Place</button>
          <button className={tool === 'draw' ? 'active' : ''} onClick={() => setTool('draw')} title="Drag on the map to draw a custom rectangle">▭ Draw</button>
          <button onClick={goSample}>Sample region</button>
          <button onClick={() => mapRef.current?.fitBounds([[region[0], region[1]], [region[2], region[3]]], { padding: 80 })}>Zoom to selection</button>
        </div>
        <div className="map-hint">{tool === 'place' ? 'Click to place the region · drag to pan · wheel to zoom' : 'Drag to draw a rectangle'} · cyan = high-resolution imagery · green dots = OpenStreetMap roads &amp; terrain</div>
      </div>
      <aside className="newgame-side">
        <header className="page-head"><button onClick={back}>← Back</button><h2>New Game</h2></header>
        <section>
          <h4>Region</h4>
          <input className="text" value={name} onChange={(e) => { setName(e.target.value); setNameTouched(true); }} />
          <div className="seg">
            {(['small', 'medium', 'large', 'custom'] as SizeKey[]).map((k) => (
              <button key={k} className={size === k ? 'active' : ''} onClick={() => applySize(k)}>
                {k === 'custom' ? 'Custom' : `${k[0].toUpperCase() + k.slice(1)} ${SIZES[k] / 1000} km`}
              </button>
            ))}
          </div>
          <dl className="kv">
            <dt>Centre</dt><dd>{center[1].toFixed(4)}°, {center[0].toFixed(4)}°</dd>
            <dt>Dimensions</dt><dd>{fmtKm(dims.width)} × {fmtKm(dims.height)}</dd>
            <dt>Area</dt><dd>{((dims.width * dims.height) / 1e6).toFixed(1)} km²</dd>
            <dt>Gameplay grid</dt><dd>{Math.floor(dims.width / 40)} × {Math.floor(dims.height / 40)} cells (40 m)</dd>
          </dl>
          {error && <div className="note bad">{error}</div>}
          {coverage && (
            coverage.level === 'full' ? <div className="note good">✔ High-resolution imagery available: <b>{coverage.pack.name}</b> ({coverage.pack.resolutionM} m/px, zoom {coverage.pack.minzoom}–{coverage.pack.maxzoom})</div>
              : coverage.level === 'partial' ? <div className="note warn">◐ Only part of this region has high-resolution imagery (<b>{coverage.pack.name}</b>). The rest uses the low-resolution world map.</div>
                : <div className="note warn">⚠ No high-resolution imagery for this region. The battlefield will use the low-resolution world map (~{Math.round((coverage.pack?.resolutionM ?? 3700) / 100) / 10} km/px) and will look blurry. Build a regional pack with <code>tools/map-pipeline</code> and import it in the Map Library.</div>
          )}
        </section>
        <section className="form-grid compact">
          <h4>Map &amp; terrain</h4>
          <label>Roads &amp; terrain
            <select value={terrainMode} onChange={(e) => setTerrainMode(e.target.value as TerrainMode | 'auto')} data-testid="terrain-mode">
              <option value="auto">Auto ({vcov && vcov.level !== 'none' ? 'OpenStreetMap' : 'procedural'})</option>
              <option value="osm" disabled={!vcov || vcov.level === 'none'}>OpenStreetMap (real roads)</option>
              <option value="procedural">Procedural (fictional roads)</option>
              <option value="none">Off — open ground</option>
            </select>
          </label>
          <label>Map style
            <select value={terrain === 'none' ? 'satellite' : view} disabled={terrain === 'none'} onChange={(e) => setView(e.target.value as MapView | 'auto')} data-testid="map-style">
              <option value="auto">Auto ({mapView === 'hybrid' ? 'hybrid' : mapView === 'schematic' ? 'simple map' : 'satellite'})</option>
              <option value="schematic">Simple map (roads &amp; terrain)</option>
              <option value="hybrid">Hybrid (imagery + roads)</option>
              <option value="satellite">Satellite imagery</option>
            </select>
          </label>
          {terrain === 'osm' && vcov?.pack && (
            <div className={`note ${vcov.level === 'full' ? 'good' : 'warn'}`}>
              {vcov.level === 'full' ? '✔' : '◐'} OpenStreetMap roads &amp; terrain: <b>{vcov.pack.name}</b>{vcov.level === 'partial' ? ' — covers only part of the region; the rest is open ground.' : '.'}
            </div>
          )}
          {terrain === 'procedural' && (
            <div className="note">Fictional roads, rivers, lakes and forests generated from the map seed{vcov?.level === 'none' ? ' (no OpenStreetMap pack covers this region — see the Map Library to add one)' : ''}.</div>
          )}
          {terrain !== 'none' && <div className="note muted small">Units move faster on roads (vehicles ×1.8 on major roads), slower in forest, towns and wetland; water is impassable except at bridges.</div>}
        </section>
        <section>
          <h4>Faction colour</h4>
          <div className="swatches">
            {COLORS.map((c) => (
              <button key={c.hex} title={c.name} className={`swatch ${color === c.hex ? 'active' : ''}`} style={{ background: c.hex }} onClick={() => setColor(c.hex)} />
            ))}
          </div>
        </section>
        <section className="form-grid compact">
          <h4>Match settings</h4>
          <label>AI difficulty
            <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>
              <option value="easy">Easy</option><option value="normal">Normal</option><option value="hard">Hard</option>
            </select>
          </label>
          <label>Starting resources
            <select value={startRes} onChange={(e) => setStartRes(e.target.value as any)}>
              <option value="low">Low</option><option value="standard">Standard</option><option value="high">High</option>
            </select>
          </label>
          <label>Resource fields
            <select value={density} onChange={(e) => setDensity(e.target.value as any)}>
              <option value="sparse">Sparse</option><option value="normal">Normal</option><option value="rich">Rich</option>
            </select>
          </label>
          <label>Map seed
            <input className="text" type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 0)} />
          </label>
          <label className="check"><input type="checkbox" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} /> AI opponent active</label>
        </section>
        <button className="primary big" disabled={!!error || !packs.length} onClick={launch}>Start Operation ▸</button>
      </aside>
    </div>
  );
}
