import type { ExpressionSpecification, LayerSpecification, Map as MlMap, StyleSpecification } from 'maplibre-gl';
import type { MapView } from '../game/types';
import { MAPS_BASE, type MapPack } from './manifest';
import { packUrl } from './pmtilesProtocol';
import { SCHEMATIC } from './schematic';
import type { VectorData } from './vectorData';

export interface StyleOptions {
  borders?: boolean;
  /** Roads & terrain to draw (schematic / hybrid views). */
  vector?: VectorData | null;
  view?: MapView;
}

const k = (...kinds: string[]): ExpressionSpecification => ['in', ['get', 'k'], ['literal', kinds]];
const isPoly: ExpressionSpecification = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
const isLine: ExpressionSpecification = ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
const zw = (a: number, b: number): ExpressionSpecification => ['interpolate', ['exponential', 1.6], ['zoom'], 11, a, 17, b];

/** Vector layers: `views` says in which views each layer is shown. */
function vectorLayers(): (LayerSpecification & { metadata: { views: MapView[] } })[] {
  const both: MapView[] = ['schematic', 'hybrid'], simple: MapView[] = ['schematic'];
  const fill = (id: string, kinds: string[], color: string) => ({
    id: `vec-${id}`, type: 'fill' as const, source: 'vector', filter: ['all', k(...kinds), isPoly] as ExpressionSpecification,
    paint: { 'fill-color': color, 'fill-antialias': true }, metadata: { views: simple },
  });
  return [
    { id: 'vec-land', type: 'background', paint: { 'background-color': SCHEMATIC.land }, metadata: { views: simple } },
    fill('grass', ['grass'], SCHEMATIC.fill.grass!),
    fill('farmland', ['farmland'], SCHEMATIC.fill.farmland!),
    fill('rough', ['shrub', 'barren'], SCHEMATIC.fill.shrub!),
    fill('forest', ['forest'], SCHEMATIC.fill.forest!),
    fill('wetland', ['wetland'], SCHEMATIC.fill.wetland!),
    fill('urban', ['urban'], SCHEMATIC.fill.urban!),
    fill('water', ['water'], SCHEMATIC.fill.water!),
    { id: 'vec-water-edge', type: 'line', source: 'vector', filter: ['all', k('water'), isPoly], paint: { 'line-color': SCHEMATIC.waterLine, 'line-width': 1, 'line-opacity': 0.8 }, metadata: { views: both } },
    { id: 'vec-stream', type: 'line', source: 'vector', filter: ['all', k('water'), isLine], paint: { 'line-color': SCHEMATIC.waterLine, 'line-width': zw(0.8, 3) }, metadata: { views: both } },
    { ...fill('building', ['building'], SCHEMATIC.fill.building!), minzoom: 13 },
    { id: 'vec-path', type: 'line', source: 'vector', minzoom: 12.5, filter: ['all', k('path'), isLine], paint: { 'line-color': SCHEMATIC.path, 'line-width': zw(0.5, 1.5), 'line-dasharray': [2, 2] }, metadata: { views: simple } },
    { id: 'vec-track', type: 'line', source: 'vector', filter: ['all', k('track'), isLine], paint: { 'line-color': SCHEMATIC.track, 'line-width': zw(0.8, 3), 'line-dasharray': [3, 1.5] }, metadata: { views: both } },
    { id: 'vec-rail', type: 'line', source: 'vector', filter: ['all', k('rail'), isLine], paint: { 'line-color': SCHEMATIC.rail, 'line-width': zw(0.8, 2.5), 'line-dasharray': [4, 3] }, metadata: { views: both } },
    { id: 'vec-minor-casing', type: 'line', source: 'vector', filter: ['all', k('road_minor'), isLine], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': SCHEMATIC.road_minor_casing, 'line-width': zw(2, 9) }, metadata: { views: both } },
    { id: 'vec-major-casing', type: 'line', source: 'vector', filter: ['all', k('road_major'), isLine], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': SCHEMATIC.road_major_casing, 'line-width': zw(3, 14) }, metadata: { views: both } },
    { id: 'vec-minor', type: 'line', source: 'vector', filter: ['all', k('road_minor'), isLine], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': SCHEMATIC.road_minor, 'line-width': zw(1, 6) }, metadata: { views: both } },
    { id: 'vec-major', type: 'line', source: 'vector', filter: ['all', k('road_major'), isLine], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': SCHEMATIC.road_major, 'line-width': zw(1.8, 10) }, metadata: { views: both } },
  ] as (LayerSpecification & { metadata: { views: MapView[] } })[];
}

/**
 * Builds a MapLibre style that references only local resources: raster PMTiles packs, local or
 * in-memory GeoJSON. No glyphs, sprites or remote URLs, so there is nothing that could reach a
 * server. All three views share one style; `applyView` switches layer visibility.
 */
export function buildStyle(packs: MapPack[], opts: StyleOptions = {}): StyleSpecification {
  const style: StyleSpecification = {
    version: 8,
    name: 'world-command-local',
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#0b0f14' } }],
  };
  const raster = packs.filter((p) => p.kind !== 'vector');
  const vector = opts.vector ?? null;
  if (vector) {
    style.sources.vector = { type: 'geojson', data: vector as never, attribution: vector.metadata?.attribution ?? '', tolerance: 0.3 };
  }
  const vlayers = vector ? vectorLayers() : [];
  // schematic land background sits under the rasters, so in satellite view it is hidden anyway
  if (vector) style.layers.push(vlayers[0]);
  for (const p of raster) {
    style.sources[`pack-${p.id}`] = {
      type: 'raster',
      tiles: [`${packUrl(p)}/{z}/{x}/{y}`],
      tileSize: p.tileSize,
      minzoom: p.minzoom,
      maxzoom: p.maxzoom,
      bounds: p.bounds,
      attribution: p.attribution,
    };
    style.layers.push({
      id: `pack-${p.id}`, type: 'raster', source: `pack-${p.id}`,
      minzoom: p.kind === 'world' ? 0 : Math.max(0, p.minzoom - 1),
      metadata: { world: p.kind === 'world' },
      paint: { 'raster-fade-duration': 150, 'raster-resampling': 'linear' },
    });
  }
  style.layers.push(...vlayers.slice(1));
  if (opts.borders) {
    style.sources.borders = { type: 'geojson', data: `${new URL(MAPS_BASE + 'labels/borders.geojson', location.href).href}` };
    style.layers.push({
      id: 'borders', type: 'line', source: 'borders', maxzoom: 9,
      paint: { 'line-color': '#e2e8f0', 'line-opacity': 0.35, 'line-width': 0.8, 'line-dasharray': [3, 2] },
    });
  }
  if (opts.view) {
    for (const l of style.layers) {
      const v = layerState(l, opts.view, !!vector);
      if (!v) continue;
      l.layout = { ...(l.layout ?? {}), visibility: v.visible ? 'visible' : 'none' } as never;
      if (l.type === 'raster') l.paint = { ...(l.paint ?? {}), 'raster-opacity': v.opacity };
    }
  }
  return style;
}

function layerState(l: { id: string; type: string; metadata?: unknown }, view: MapView, hasVector: boolean): { visible: boolean; opacity: number } | null {
  const meta = (l.metadata ?? {}) as { views?: MapView[]; world?: boolean };
  if (l.id.startsWith('vec-')) return { visible: hasVector && !!meta.views?.includes(view), opacity: 1 };
  if (l.type === 'raster') {
    // schematic view: rasters hidden, except a faint world base outside the vector data
    if (view === 'schematic' && hasVector) return meta.world ? { visible: true, opacity: 0.15 } : { visible: false, opacity: 1 };
    return { visible: true, opacity: 1 };
  }
  return null;
}

/** Switches a live map between satellite, schematic and hybrid views (no style reload). */
export function applyView(map: MlMap, view: MapView, hasVector: boolean) {
  for (const l of map.getStyle().layers) {
    const v = layerState(l as never, view, hasVector);
    if (!v) continue;
    map.setLayoutProperty(l.id, 'visibility', v.visible ? 'visible' : 'none');
    if (l.type === 'raster') map.setPaintProperty(l.id, 'raster-opacity', v.opacity);
  }
}
