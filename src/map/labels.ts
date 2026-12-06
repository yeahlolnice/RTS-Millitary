import type { Map as MLMap } from 'maplibre-gl';
import { MAPS_BASE } from './manifest';

export interface GeoLabel { kind: 'country' | 'city'; name: string; lng: number; lat: number; minZoom: number }

let cache: Promise<GeoLabel[]> | null = null;
export function loadLabels(): Promise<GeoLabel[]> {
  cache ??= fetch(`${MAPS_BASE}labels/labels.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  return cache;
}

/**
 * Draws geographic labels on a 2D canvas (screen pixels already scaled by the caller).
 * Uses system fonts, so no glyph server or font files are needed. Simple box collision.
 */
export function drawLabels(ctx: CanvasRenderingContext2D, map: MLMap, labels: GeoLabel[], width: number, height: number) {
  const zoom = map.getZoom();
  const placed: [number, number, number, number][] = [];
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const l of labels) {
    if (zoom < l.minZoom) continue;
    if (l.kind === 'country' && zoom > 8) continue;
    const p = map.project([l.lng, l.lat]);
    if (p.x < -50 || p.y < -20 || p.x > width + 50 || p.y > height + 20) continue;
    const country = l.kind === 'country';
    ctx.font = country ? '600 11px system-ui, sans-serif' : '11px system-ui, sans-serif';
    const text = country ? l.name.toUpperCase() : l.name;
    const w = ctx.measureText(text).width + 6, h = 14;
    const box: [number, number, number, number] = [p.x - w / 2, p.y - h / 2 - (country ? 0 : 9), w, h];
    if (placed.some((b) => box[0] < b[0] + b[2] && box[0] + box[2] > b[0] && box[1] < b[1] + b[3] && box[1] + box[3] > b[1])) continue;
    placed.push(box);
    if (!country) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.fillStyle = country ? 'rgba(226,232,240,0.85)' : '#f1f5f9';
    ctx.strokeText(text, p.x, box[1] + h / 2);
    ctx.fillText(text, p.x, box[1] + h / 2);
  }
  ctx.restore();
}
