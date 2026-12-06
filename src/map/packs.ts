// Combines built-in packs (public/maps/manifest.json) with imported packs (IndexedDB).
import { PMTiles, TileType } from 'pmtiles';
import { listImportedPacks, putImportedPack } from '../persistence/db';
import { loadBuiltinManifest, type MapPack } from './manifest';
import { BlobSource, registerBlobPack } from './pmtilesProtocol';
import { setImportedBlob } from './regionImage';
import { reportMapError } from './networkGuard';

let cache: Promise<MapPack[]> | null = null;
export function invalidatePacks() { cache = null; }

export function loadAllPacks(): Promise<MapPack[]> {
  cache ??= (async () => {
    let builtin: MapPack[] = [];
    try { builtin = await loadBuiltinManifest(); } catch (e) { reportMapError((e as Error).message); }
    let imported: MapPack[] = [];
    try {
      for (const sp of await listImportedPacks()) {
        registerBlobPack(sp.entry.id, sp.blob);
        setImportedBlob(sp.entry.id, sp.blob);
        imported.push({ ...sp.entry, imported: true });
      }
    } catch (e) { reportMapError(`Imported packs unavailable: ${(e as Error).message}`); }
    return [...builtin, ...imported];
  })();
  return cache;
}

const FORMATS: Partial<Record<TileType, MapPack['format']>> = {
  [TileType.Webp]: 'webp', [TileType.Jpeg]: 'jpg', [TileType.Png]: 'png',
};

/** Reads a local .pmtiles file's header + metadata and stores it (as a Blob) in IndexedDB. */
export async function importPackFile(file: File, overrides: Partial<MapPack> = {}): Promise<MapPack> {
  const id = `${file.name.replace(/\.pmtiles$/i, '').replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}-${Date.now().toString(36)}`;
  const pm = new PMTiles(new BlobSource(file, `probe-${id}`));
  const h = await pm.getHeader();
  if (h.specVersion < 3) throw new Error('Only PMTiles v3 archives are supported');
  const format = FORMATS[h.tileType];
  if (!format) throw new Error('This archive does not contain raster (PNG/JPEG/WebP) tiles');
  const meta = ((await pm.getMetadata().catch(() => ({}))) ?? {}) as Record<string, any>;
  const midLat = (h.minLat + h.maxLat) / 2;
  const resolutionM = Number(meta.resolution_m) || (156543.03 * Math.cos((midLat * Math.PI) / 180)) / 2 ** h.maxZoom;
  const kind: MapPack['kind'] = h.maxLon - h.minLon > 300 ? 'world' : 'regional';
  const entry: MapPack = {
    id, name: meta.name || file.name, kind, url: file.name, format, tileSize: 256,
    bounds: [h.minLon, h.minLat, h.maxLon, h.maxLat], minzoom: h.minZoom, maxzoom: h.maxZoom,
    nativeZoom: h.maxZoom, resolutionM: Math.round(resolutionM * 100) / 100,
    source: meta.source || meta.description || 'Imported by player',
    licence: meta.licence || meta.license || 'Unknown — supplied by the player',
    attribution: meta.attribution || '', acquired: meta.acquired || '', bytes: file.size,
    imported: true, ...overrides,
  };
  // sanity-check one tile so a corrupt file fails now, not mid-game
  const z = h.minZoom;
  const n = 2 ** z;
  const tx = Math.floor(((h.centerLon + 180) / 360) * n);
  const ty = Math.floor(((1 - Math.asinh(Math.tan((h.centerLat * Math.PI) / 180)) / Math.PI) / 2) * n);
  await pm.getZxy(z, tx, ty);
  await putImportedPack({ entry, blob: file });
  invalidatePacks();
  return entry;
}
