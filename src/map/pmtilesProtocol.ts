import * as maplibregl from 'maplibre-gl';
import { PMTiles, Protocol, type RangeResponse, type Source } from 'pmtiles';
import { MAPS_BASE, type MapPack } from './manifest';

/** PMTiles source backed by a local Blob/File (imported packs in IndexedDB): reads with slice(). */
export class BlobSource implements Source {
  constructor(private readonly blob: Blob, private readonly key: string) {}
  getKey() { return this.key; }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const data = await this.blob.slice(offset, offset + length).arrayBuffer();
    return { data };
  }
}

let protocol: Protocol | null = null;
const blobPacks = new Map<string, PMTiles>();

/** Registers the pmtiles:// protocol with MapLibre once. */
export function ensurePmtilesProtocol(): Protocol {
  if (!protocol) {
    protocol = new Protocol({ metadata: true });
    maplibregl.addProtocol('pmtiles', protocol.tile);
  }
  return protocol;
}

export function registerBlobPack(id: string, blob: Blob): PMTiles {
  const p = ensurePmtilesProtocol();
  const key = `imported-${id}`;
  let inst = blobPacks.get(key);
  if (!inst) {
    inst = new PMTiles(new BlobSource(blob, key));
    p.add(inst);
    blobPacks.set(key, inst);
  }
  return inst;
}

/** pmtiles:// URL for a pack: absolute same-origin URL for built-ins, a registered key for imports. */
export function packUrl(pack: MapPack): string {
  if (pack.imported) return `pmtiles://imported-${pack.id}`;
  return `pmtiles://${new URL(MAPS_BASE + pack.url, location.href).href}`;
}
