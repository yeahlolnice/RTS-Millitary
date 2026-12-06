import { PMTiles } from 'pmtiles';
import { lngLatToMercator, MAX_MERC_LAT, type Bounds } from './geoFrame';
import { MAPS_BASE, type MapPack } from './manifest';
import { registerBlobPack } from './pmtilesProtocol';
import { reportMapError } from './networkGuard';

const instances = new Map<string, PMTiles>();
const blobs = new Map<string, Blob>();

export function setImportedBlob(id: string, blob: Blob) { blobs.set(id, blob); }

function instanceFor(p: MapPack): PMTiles | null {
  if (p.imported) {
    const b = blobs.get(p.id);
    return b ? registerBlobPack(p.id, b) : null;
  }
  let inst = instances.get(p.id);
  if (!inst) { inst = new PMTiles(new URL(MAPS_BASE + p.url, location.href).href); instances.set(p.id, inst); }
  return inst;
}

const MERC = 20037508.342789244;

/**
 * Renders a region of the map packs straight from PMTiles into a canvas (no WebGL), used for the
 * minimap background and map library previews. Packs are drawn coarse → fine.
 */
export async function renderRegionImage(packs: MapPack[], b: Bounds, maxPx = 256): Promise<HTMLCanvasElement> {
  const [x0, y0] = lngLatToMercator(b[0], Math.max(b[1], -MAX_MERC_LAT));
  const [x1, y1] = lngLatToMercator(b[2], Math.min(b[3], MAX_MERC_LAT));
  const spanX = x1 - x0, spanY = y1 - y0;
  const scale = maxPx / Math.max(spanX, spanY);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(spanX * scale));
  canvas.height = Math.max(1, Math.round(spanY * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0b0f14';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // zoom where a 256px tile pixel ≈ one output pixel (1 level finer for sharpness)
  const ideal = Math.log2((2 * MERC * scale) / 256) + 1;
  const ordered = [...packs].sort((a, b2) => b2.resolutionM - a.resolutionM);
  for (const p of ordered) {
    if (p.kind === 'vector') continue;
    if (!(p.bounds[0] < b[2] && p.bounds[2] > b[0] && p.bounds[1] < b[3] && p.bounds[3] > b[1])) continue;
    const inst = instanceFor(p);
    if (!inst) continue;
    const z = Math.max(p.minzoom, Math.min(p.maxzoom, Math.round(ideal)));
    const n = 2 ** z, tileM = (2 * MERC) / n;
    const tx0 = Math.floor((x0 + MERC) / tileM), tx1 = Math.floor((x1 + MERC - 1e-6) / tileM);
    const ty0 = Math.floor((MERC - y1) / tileM), ty1 = Math.floor((MERC - y0 - 1e-6) / tileM);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 64) continue;
    const jobs: Promise<void>[] = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push((async () => {
        try {
          const r = await inst.getZxy(z, tx, ty);
          if (!r?.data) return;
          const bmp = await createImageBitmap(new Blob([r.data]));
          const left = (-MERC + tx * tileM - x0) * scale;
          const top = (y1 - (MERC - ty * tileM)) * scale;
          ctx.drawImage(bmp, left, top, tileM * scale, tileM * scale);
        } catch (e) { reportMapError(`Tile ${p.id} ${z}/${tx}/${ty}: ${(e as Error).message}`); }
      })());
    }
    await Promise.all(jobs);
  }
  return canvas;
}
