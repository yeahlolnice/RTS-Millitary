// Terrain classes for the gameplay grid. One byte per 40 m cell, derived offline from
// OpenStreetMap-based vector data (or generated procedurally) and stored with the match.

export const TERRAIN = {
  OPEN: 0,
  ROAD_MAJOR: 1,
  ROAD_MINOR: 2,
  TRACK: 3,
  FOREST: 4,
  URBAN: 5,
  WATER: 6,
  WETLAND: 7,
  ROUGH: 8,
  FARM: 9,
  STREAM: 10,
} as const;
export type TerrainClass = (typeof TERRAIN)[keyof typeof TERRAIN];

export type Mobility = 'foot' | 'vehicle';

export interface TerrainDef {
  name: string;
  /** Speed multipliers; 0 = impassable. Foot = crews and infantry, vehicle = armour and logistics. */
  foot: number;
  vehicle: number;
  /** Overlay / minimap colour. */
  color: string;
}

export const TERRAIN_DEFS: TerrainDef[] = [
  { name: 'Open ground', foot: 1.0, vehicle: 1.0, color: '#3f4a3a' },
  { name: 'Major road', foot: 1.3, vehicle: 1.8, color: '#f2c14e' },
  { name: 'Minor road', foot: 1.25, vehicle: 1.5, color: '#e5e0d3' },
  { name: 'Track', foot: 1.1, vehicle: 1.2, color: '#b08d57' },
  { name: 'Forest', foot: 0.7, vehicle: 0.45, color: '#1f5a34' },
  { name: 'Built-up area', foot: 0.85, vehicle: 0.75, color: '#6b7280' },
  { name: 'Water (impassable)', foot: 0, vehicle: 0, color: '#2563eb' },
  { name: 'Wetland', foot: 0.5, vehicle: 0.35, color: '#2f7f7a' },
  { name: 'Rough ground', foot: 0.85, vehicle: 0.7, color: '#7c6a46' },
  { name: 'Farmland', foot: 0.95, vehicle: 0.9, color: '#6b7d36' },
  { name: 'Stream (ford)', foot: 0.6, vehicle: 0.5, color: '#60a5fa' },
];

export function speedMult(cls: number, mob: Mobility): number {
  const d = TERRAIN_DEFS[cls] ?? TERRAIN_DEFS[0];
  return mob === 'foot' ? d.foot : d.vehicle;
}

export function isWater(cls: number) { return cls === TERRAIN.WATER; }

/** How the match's terrain was made; stored with the game so loads can redraw the schematic map. */
export interface TerrainInfo {
  source: 'osm' | 'procedural';
  packId?: string;       // vector pack used (osm)
  seed: number;          // procedural seed
  counts: number[];      // cells per class, for the UI
}

export function countClasses(data: Uint8Array): number[] {
  const out = new Array(TERRAIN_DEFS.length).fill(0);
  for (let i = 0; i < data.length; i++) out[data[i]]++;
  return out;
}

/** Terrain as base64 (compact, JSON-safe) for saves. */
export function terrainToBase64(data: Uint8Array): string {
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}
export function terrainFromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
