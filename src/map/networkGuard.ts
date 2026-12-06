import type { RequestParameters, ResourceType } from 'maplibre-gl';

/** Every map asset error / blocked request, shown in the debug panel and map library. */
export const mapErrors: { time: number; message: string }[] = [];
let blockedCount = 0;
export const getBlockedCount = () => blockedCount;

export function reportMapError(message: string) {
  mapErrors.push({ time: Date.now(), message });
  if (mapErrors.length > 100) mapErrors.shift();
  console.warn('[map]', message);
}

export function isLocalUrl(url: string): boolean {
  if (url.startsWith('pmtiles://')) {
    const inner = url.slice('pmtiles://'.length);
    return inner.startsWith('imported-') || isLocalUrl(inner);
  }
  if (url.startsWith('blob:') || url.startsWith('data:')) return true;
  try { return new URL(url, location.href).origin === location.origin; } catch { return false; }
}

/**
 * MapLibre transformRequest hook. Requests to any other origin are cancelled (rewritten to an
 * invalid local URL) and reported. The game never silently falls back to an online map service.
 */
export function guardRequest(url: string, type?: ResourceType): RequestParameters {
  if (isLocalUrl(url)) return { url };
  blockedCount++;
  reportMapError(`Blocked non-local ${type ?? 'map'} request: ${url}`);
  return { url: `data:,blocked` };
}

/** Counts any resource the page loaded from another origin (should always be 0). */
export function externalResourceCount(): number {
  if (typeof performance === 'undefined') return 0;
  return performance.getEntriesByType('resource').filter((e) => {
    try { const u = new URL(e.name); return u.protocol.startsWith('http') && u.origin !== location.origin; } catch { return false; }
  }).length;
}
