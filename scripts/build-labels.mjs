// Trims Natural Earth 1:110m GeoJSON (public domain) into small files used by the UI:
//   public/maps/labels/borders.geojson  — land boundary lines (MapLibre line layer)
//   public/maps/labels/labels.json      — country + city label points (drawn on a canvas,
//                                         so no glyph/font server is needed)
// Input: tools/map-pipeline/data/labels/*.geojson (python fetch_samples.py labels)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const IN = 'tools/map-pipeline/data/labels/';
const OUT = 'public/maps/labels/';
mkdirSync(OUT, { recursive: true });
const r = (v) => Math.round(v * 1000) / 1000;
const roundCoords = (c) => (typeof c[0] === 'number' ? [r(c[0]), r(c[1])] : c.map(roundCoords));

const borders = JSON.parse(readFileSync(IN + 'ne_110m_admin_0_boundary_lines_land.geojson', 'utf8'));
writeFileSync(OUT + 'borders.geojson', JSON.stringify({
  type: 'FeatureCollection',
  features: borders.features.map((f) => ({
    type: 'Feature', properties: {},
    geometry: { type: f.geometry.type, coordinates: roundCoords(f.geometry.coordinates) },
  })),
}));

const countries = JSON.parse(readFileSync(IN + 'ne_110m_admin_0_countries.geojson', 'utf8'));
const places = JSON.parse(readFileSync(IN + 'ne_110m_populated_places_simple.geojson', 'utf8'));
const labels = [
  ...countries.features.map((f) => ({
    kind: 'country', name: f.properties.NAME_EN || f.properties.NAME,
    lng: r(f.properties.LABEL_X), lat: r(f.properties.LABEL_Y),
    minZoom: Math.max(0, (f.properties.MIN_LABEL ?? 2) - 1),
  })),
  ...places.features.map((f) => ({
    kind: 'city', name: f.properties.name,
    lng: r(f.properties.longitude), lat: r(f.properties.latitude),
    minZoom: Math.max(2, f.properties.min_zoom ?? 3),
  })),
];
writeFileSync(OUT + 'labels.json', JSON.stringify(labels));
console.log(`borders: ${borders.features.length} lines, labels: ${labels.length}`);
