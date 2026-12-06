import { lngLatToMercator, type Bounds } from './geoFrame';
import type { Position, VectorData, VKind } from './vectorData';

/** Colours of the schematic ("simple") map, shared by the MapLibre style and canvas previews. */
export const SCHEMATIC = {
  land: '#25301f',
  fill: {
    grass: '#2b3823', farmland: '#3a4527', shrub: '#3b3a26', barren: '#433d2e', forest: '#1d4529',
    wetland: '#24504a', urban: '#3c4048', building: '#5b616c', water: '#1d4f86',
  } as Partial<Record<VKind, string>>,
  waterLine: '#4d8fd6',
  road_major: '#f2c14e', road_major_casing: '#4a3510',
  road_minor: '#e4dfd2', road_minor_casing: '#2a2a22',
  track: '#b08d57', path: '#9b8f78', rail: '#9ca3af',
};

const POLY_ORDER: VKind[] = ['grass', 'farmland', 'shrub', 'barren', 'forest', 'wetland', 'urban', 'water', 'building'];

/**
 * Draws vector roads/terrain into a canvas (Web Mercator, north up) — minimap background and
 * map-library thumbnail for the schematic style. No WebGL and no network.
 */
export function renderVectorImage(vd: VectorData, b: Bounds, maxPx = 256): HTMLCanvasElement {
  const [x0, y0] = lngLatToMercator(b[0], b[1]);
  const [x1, y1] = lngLatToMercator(b[2], b[3]);
  const scale = maxPx / Math.max(x1 - x0, y1 - y0);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((x1 - x0) * scale));
  c.height = Math.max(1, Math.round((y1 - y0) * scale));
  const g = c.getContext('2d')!;
  g.fillStyle = SCHEMATIC.land;
  g.fillRect(0, 0, c.width, c.height);
  const px = (p: Position): [number, number] => {
    const [mx, my] = lngLatToMercator(p[0], p[1]);
    return [(mx - x0) * scale, (y1 - my) * scale];
  };
  const path = (pts: Position[], close: boolean) => {
    pts.forEach((p, i) => { const [x, y] = px(p); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    if (close) g.closePath();
  };
  for (const kind of POLY_ORDER) {
    const col = SCHEMATIC.fill[kind];
    if (!col) continue;
    g.fillStyle = col;
    for (const f of vd.features) {
      if (f.properties.k !== kind) continue;
      const geo = f.geometry;
      const polys = geo.type === 'Polygon' ? [geo.coordinates] : geo.type === 'MultiPolygon' ? geo.coordinates : [];
      for (const rings of polys) { g.beginPath(); rings.forEach((r) => path(r, true)); g.fill('evenodd'); }
    }
  }
  const w = Math.max(0.6, maxPx / 300);
  const lines: [VKind, string, number][] = [
    ['water', SCHEMATIC.waterLine, w], ['path', SCHEMATIC.path, w * 0.6], ['track', SCHEMATIC.track, w * 0.8],
    ['rail', SCHEMATIC.rail, w * 0.8], ['road_minor', SCHEMATIC.road_minor, w * 1.1], ['road_major', SCHEMATIC.road_major, w * 2],
  ];
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const [kind, col, lw] of lines) {
    g.strokeStyle = col; g.lineWidth = lw;
    g.beginPath();
    for (const f of vd.features) {
      if (f.properties.k !== kind) continue;
      const geo = f.geometry;
      const ls = geo.type === 'LineString' ? [geo.coordinates] : geo.type === 'MultiLineString' ? geo.coordinates : [];
      for (const l of ls) path(l, false);
    }
    g.stroke();
  }
  return c;
}
