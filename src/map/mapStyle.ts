import type { StyleSpecification } from 'maplibre-gl';
import { MAPS_BASE, type MapPack } from './manifest';
import { packUrl } from './pmtilesProtocol';

export interface StyleOptions { borders?: boolean }

/**
 * Builds a MapLibre style that references only local resources: raster PMTiles packs and a
 * local GeoJSON. No glyphs, sprites or remote URLs, so there is nothing that could reach a server.
 */
export function buildStyle(packs: MapPack[], opts: StyleOptions = {}): StyleSpecification {
  const style: StyleSpecification = {
    version: 8,
    name: 'world-command-local',
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#0b0f14' } }],
  };
  for (const p of packs) {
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
      paint: { 'raster-fade-duration': 150, 'raster-resampling': 'linear' },
    });
  }
  if (opts.borders) {
    style.sources.borders = { type: 'geojson', data: `${new URL(MAPS_BASE + 'labels/borders.geojson', location.href).href}` };
    style.layers.push({
      id: 'borders', type: 'line', source: 'borders', maxzoom: 9,
      paint: { 'line-color': '#e2e8f0', 'line-opacity': 0.35, 'line-width': 0.8, 'line-dasharray': [3, 2] },
    });
  }
  return style;
}
