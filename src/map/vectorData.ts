// Vector "roads & terrain" data: a small GeoJSON FeatureCollection per region, built offline by
// tools/map-pipeline/fetch_overture.py (OpenStreetMap-derived) or generated procedurally.
// Used twice: drawn by MapLibre as the schematic map, and rasterised into gameplay terrain.

import { MAPS_BASE, type MapPack } from './manifest';

export type VKind =
  | 'road_major' | 'road_minor' | 'track' | 'path' | 'rail'
  | 'water' | 'forest' | 'shrub' | 'wetland' | 'urban' | 'farmland' | 'grass' | 'barren' | 'building';

export interface VProps { k: VKind; b?: 1; c?: string }

export type Position = [number, number];
export type VGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };

export interface VFeature { type: 'Feature'; properties: VProps; geometry: VGeometry }

export interface VectorData {
  type: 'FeatureCollection';
  metadata?: { id?: string; name?: string; attribution?: string; procedural?: boolean; counts?: Record<string, number> };
  features: VFeature[];
}

const cache = new Map<string, Promise<VectorData>>();

/** Loads a built-in vector pack from /maps (same origin; never a remote server). */
export function loadVectorPack(p: MapPack): Promise<VectorData> {
  let pr = cache.get(p.id);
  if (!pr) {
    pr = fetch(new URL(MAPS_BASE + p.url, location.href).href).then(async (r) => {
      if (!r.ok) throw new Error(`Vector pack ${p.id} missing (${r.status})`);
      const d = (await r.json()) as VectorData;
      if (d.type !== 'FeatureCollection' || !Array.isArray(d.features)) throw new Error(`Vector pack ${p.id} is not a FeatureCollection`);
      return d;
    });
    pr.catch(() => cache.delete(p.id));
    cache.set(p.id, pr);
  }
  return pr;
}
