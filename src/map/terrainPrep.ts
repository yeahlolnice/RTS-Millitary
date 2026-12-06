import type { Launch } from '../engine/GameSession';
import { CELL } from '../game/defs';
import { gridDims } from '../game/scenario';
import { countClasses, type TerrainInfo } from '../game/terrain';
import { GeoFrame } from './geoFrame';
import { vectorCoverage, type MapPack } from './manifest';
import { generateProceduralTerrain } from './proceduralTerrain';
import { rasterizeTerrain } from './terrainRaster';
import { loadVectorPack, type VectorData } from './vectorData';

export interface PreparedLaunch {
  launch: Launch;
  /** Roads & terrain to draw (null = satellite only). */
  vector: VectorData | null;
  /** Explanation shown to the player when something was substituted. */
  note: string | null;
}

/**
 * Resolves a match's roads & terrain before the session starts. New games: load the region's
 * OpenStreetMap vector pack (or generate fictional terrain) and rasterise it into the gameplay
 * grid. Loaded games: the terrain raster comes from the save; only the drawing data is reloaded.
 * Everything is local — vector packs are served from /maps like the imagery.
 */
export async function prepareLaunch(launch: Launch, packs: MapPack[]): Promise<PreparedLaunch> {
  if (launch.kind === 'load') {
    const info = launch.data.terrainInfo;
    if (!launch.data.terrain || !info) return { launch, vector: null, note: null };
    const frame = GeoFrame.forBounds(launch.data.region.bounds);
    if (info.source === 'procedural') {
      return { launch, vector: generateProceduralTerrain(info.seed, frame, launch.data.width, launch.data.height), note: null };
    }
    const pack = packs.find((p) => p.id === info.packId);
    if (!pack) return { launch, vector: null, note: `Roads & terrain pack “${info.packId}” is not installed: movement still uses the saved terrain, but the simple map cannot be drawn.` };
    try { return { launch, vector: await loadVectorPack(pack), note: null }; }
    catch (e) { return { launch, vector: null, note: `Could not load roads & terrain: ${(e as Error).message}` }; }
  }

  const o = launch.options;
  const mode = o.settings.terrain ?? 'none';
  if (mode === 'none') return { launch, vector: null, note: null };
  const frame = GeoFrame.forBounds(o.region.bounds);
  const { cols, rows } = gridDims(o.widthM, o.heightM);
  let vector: VectorData | null = null, note: string | null = null;
  let info: TerrainInfo = { source: 'procedural', seed: o.settings.seed, counts: [] };
  if (mode === 'osm') {
    const cov = vectorCoverage(packs, o.region.bounds);
    if (cov.pack) {
      try {
        vector = await loadVectorPack(cov.pack);
        info = { source: 'osm', packId: cov.pack.id, seed: o.settings.seed, counts: [] };
        if (cov.level === 'partial') note = 'OpenStreetMap roads & terrain cover only part of this region; the rest is open ground.';
      } catch (e) {
        note = `Could not load OpenStreetMap roads & terrain (${(e as Error).message}); using procedural terrain instead.`;
      }
    } else {
      note = 'No OpenStreetMap roads & terrain pack covers this region; using procedural (fictional) terrain instead.';
    }
  }
  if (!vector) vector = generateProceduralTerrain(o.settings.seed, frame, cols * CELL, rows * CELL);
  const data = rasterizeTerrain(vector, frame, cols, rows, CELL);
  info.counts = countClasses(data);
  return {
    launch: { kind: 'new', options: { ...o, terrain: { data, info } } },
    vector, note,
  };
}
