import type { Bounds } from './geoFrame';

/** One entry of public/maps/manifest.json (or an imported pack stored in IndexedDB). */
export interface MapPack {
  id: string;
  name: string;
  kind: 'world' | 'regional' | 'vector';   // vector = roads & terrain GeoJSON (no tiles)
  url: string;            // relative to /maps/ for built-in packs
  format: 'webp' | 'jpg' | 'png' | 'geojson';
  tileSize: number;
  bounds: Bounds;
  minzoom: number;
  maxzoom: number;
  nativeZoom: number;     // zoom where tile pixels match native resolution
  resolutionM: number;    // native metres / pixel
  source: string;
  licence: string;
  attribution: string;
  acquired?: string;
  bytes: number;
  tiles?: number;
  built?: string;
  imported?: boolean;     // stored in IndexedDB rather than served from /maps
}

export interface Manifest { version: number; packs: MapPack[] }

export const MAPS_BASE = `${import.meta.env.BASE_URL}maps/`;

export async function loadBuiltinManifest(): Promise<MapPack[]> {
  const res = await fetch(`${MAPS_BASE}manifest.json`);
  if (!res.ok) throw new Error(`Map manifest missing (${res.status}). Run the map pipeline — see MAP_DATA_RESEARCH.md.`);
  const m = (await res.json()) as Manifest;
  return m.packs;
}

export function intersects(a: Bounds, b: Bounds) {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}
export function contains(outer: Bounds, inner: Bounds) {
  return inner[0] >= outer[0] && inner[2] <= outer[2] && inner[1] >= outer[1] && inner[3] <= outer[3];
}
export function containsPoint(b: Bounds, lng: number, lat: number) {
  return lng >= b[0] && lng <= b[2] && lat >= b[1] && lat <= b[3];
}

/** Packs to load for a region: world base(s) first, then intersecting regional packs, coarse → fine. */
export function selectPacks(all: MapPack[], region: Bounds | null): MapPack[] {
  const world = all.filter((p) => p.kind === 'world');
  const regional = all
    .filter((p) => p.kind === 'regional' && (!region || intersects(p.bounds, region)))
    .sort((a, b) => b.resolutionM - a.resolutionM);
  return [...world.sort((a, b) => b.resolutionM - a.resolutionM), ...regional];
}

export type Coverage =
  | { level: 'full'; pack: MapPack }
  | { level: 'partial'; pack: MapPack }
  | { level: 'none'; pack: MapPack | null };

/** Best imagery available for a region: a regional pack fully containing it, partially, or none. */
export function regionCoverage(all: MapPack[], region: Bounds): Coverage {
  const regional = all.filter((p) => p.kind === 'regional').sort((a, b) => a.resolutionM - b.resolutionM);
  const full = regional.find((p) => contains(p.bounds, region));
  if (full) return { level: 'full', pack: full };
  const partial = regional.find((p) => intersects(p.bounds, region));
  if (partial) return { level: 'partial', pack: partial };
  return { level: 'none', pack: all.find((p) => p.kind === 'world') ?? null };
}

export type VectorCoverage =
  | { level: 'full' | 'partial'; pack: MapPack }
  | { level: 'none'; pack: null };

/** Roads & terrain (vector) data for a region: a pack containing it, overlapping it, or none. */
export function vectorCoverage(all: MapPack[], region: Bounds): VectorCoverage {
  const vec = all.filter((p) => p.kind === 'vector');
  const full = vec.find((p) => contains(p.bounds, region));
  if (full) return { level: 'full', pack: full };
  const partial = vec.find((p) => intersects(p.bounds, region));
  if (partial) return { level: 'partial', pack: partial };
  return { level: 'none', pack: null };
}

/** The pack actually visible at a location and zoom (finest whose bounds and zoom range apply). */
export function activePackAt(packs: MapPack[], lng: number, lat: number, zoom: number): MapPack | null {
  let best: MapPack | null = null;
  for (const p of packs) {
    if (!containsPoint(p.bounds, lng, lat) || zoom < p.minzoom - 0.5) continue;
    if (!best || p.resolutionM < best.resolutionM) best = p;
  }
  return best;
}

export function formatBytes(n: number) {
  if (n > 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n > 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.round(n / 1e3)} KB`;
}
