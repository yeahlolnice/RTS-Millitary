import { TERRAIN } from '../game/terrain';
import type { GeoFrame } from './geoFrame';
import type { Position, VectorData, VFeature, VKind } from './vectorData';

type XY = [number, number];

/** Land-cover kinds → terrain class, applied in passes (later passes win). */
const COVER_PASSES: [VKind[], number][] = [
  [['farmland'], TERRAIN.FARM],
  [['shrub', 'barren'], TERRAIN.ROUGH],
  [['forest'], TERRAIN.FOREST],
  [['wetland'], TERRAIN.WETLAND],
  [['urban'], TERRAIN.URBAN],
];
/** Line kinds → terrain class, in drawing order (major roads last, so they win at junctions). */
const LINE_PASSES: [VKind, number][] = [
  ['path', TERRAIN.TRACK],
  ['track', TERRAIN.TRACK],
  ['road_minor', TERRAIN.ROAD_MINOR],
  ['road_major', TERRAIN.ROAD_MAJOR],
];

function polygonsOf(f: VFeature): Position[][][] {
  const g = f.geometry;
  if (g.type === 'Polygon') return [g.coordinates];
  if (g.type === 'MultiPolygon') return g.coordinates;
  return [];
}
function linesOf(f: VFeature): Position[][] {
  const g = f.geometry;
  if (g.type === 'LineString') return [g.coordinates];
  if (g.type === 'MultiLineString') return g.coordinates;
  return [];
}

/**
 * Rasterises vector roads/water/land cover into the gameplay grid (one class per 40 m cell).
 * Polygons: cell-centre scanline fill (even-odd, so lake islands stay land). Lines: dense
 * sampling, which gives 4-connected roads that the 8-neighbour pathfinder follows. Order:
 * land cover → built-up (≥2 buildings per cell) → water → streams → paths/tracks → roads, so
 * roads crossing water become bridges.
 */
export function rasterizeTerrain(fc: VectorData, frame: GeoFrame, cols: number, rows: number, cell: number): Uint8Array {
  const out = new Uint8Array(cols * rows); // TERRAIN.OPEN
  const toGame = (p: Position): XY => frame.lngLatToGame(p[0], p[1]);
  const set = (cx: number, cy: number, v: number, keepWater = false) => {
    if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) return;
    const i = cy * cols + cx;
    if (keepWater && out[i] === TERRAIN.WATER) return;
    out[i] = v;
  };

  const fillPolygon = (rings: Position[][], v: number) => {
    const rs = rings.map((r) => r.map(toGame));
    let minY = Infinity, maxY = -Infinity;
    for (const p of rs[0] ?? []) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
    const r0 = Math.max(0, Math.ceil(minY / cell - 0.5)), r1 = Math.min(rows - 1, Math.floor(maxY / cell - 0.5));
    const xs: number[] = [];
    for (let cy = r0; cy <= r1; cy++) {
      const y = (cy + 0.5) * cell;
      xs.length = 0;
      for (const ring of rs) {
        for (let k = 0, n = ring.length; k < n; k++) {
          const a = ring[k], b = ring[(k + 1) % n];
          if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(xs[k] / cell - 0.5)), c1 = Math.min(cols - 1, Math.floor(xs[k + 1] / cell - 0.5));
        for (let cx = c0; cx <= c1; cx++) out[cy * cols + cx] = v;
      }
    }
  };

  const drawLine = (pts: Position[], v: number, keepWater: boolean) => {
    const g = pts.map(toGame);
    const step = cell * 0.25;
    for (let k = 0; k + 1 < g.length; k++) {
      const [x0, y0] = g[k], [x1, y1] = g[k + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let s = 0; s <= n; s++) {
        const x = x0 + ((x1 - x0) * s) / n, y = y0 + ((y1 - y0) * s) / n;
        set(Math.floor(x / cell), Math.floor(y / cell), v, keepWater);
      }
    }
  };

  const byKind = new Map<VKind, VFeature[]>();
  for (const f of fc.features) {
    const k = f.properties?.k;
    if (!k) continue;
    let a = byKind.get(k);
    if (!a) byKind.set(k, (a = []));
    a.push(f);
  }
  const of = (k: VKind) => byKind.get(k) ?? [];

  for (const [kinds, v] of COVER_PASSES)
    for (const k of kinds) for (const f of of(k)) for (const p of polygonsOf(f)) fillPolygon(p, v);

  // buildings: individually smaller than a cell — a cell with two or more counts as built-up
  const bcount = new Map<number, number>();
  for (const f of of('building')) for (const p of polygonsOf(f)) {
    const ring = p[0];
    if (!ring?.length) continue;
    let sx = 0, sy = 0;
    for (const q of ring) { const [x, y] = toGame(q); sx += x; sy += y; }
    const cx = Math.floor(sx / ring.length / cell), cy = Math.floor(sy / ring.length / cell);
    if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
    const i = cy * cols + cx;
    const n = (bcount.get(i) ?? 0) + 1;
    bcount.set(i, n);
    if (n >= 2) out[i] = TERRAIN.URBAN;
  }

  for (const f of of('water')) {
    if (f.properties.c === 'swimming_pool' || f.properties.c === 'fountain') continue;
    for (const p of polygonsOf(f)) fillPolygon(p, TERRAIN.WATER);
  }
  // rivers and canals mapped as lines are fordable but slow; small streams and drains (most
  // OSM waterway lines) are only drawn. Procedural creeks carry no class and count as rivers.
  const MINOR_WATERWAYS = new Set(['stream', 'drain', 'ditch', 'spring']);
  for (const f of of('water')) {
    if (f.properties.c && MINOR_WATERWAYS.has(f.properties.c)) continue;
    for (const l of linesOf(f)) drawLine(l, TERRAIN.STREAM, true);
  }
  // paths and tracks stop at the shoreline unless tagged as bridges; roads always cross
  // (at 40 m cells, shoreline roads and causeways would otherwise break into fragments)
  for (const [k, v] of LINE_PASSES) {
    const keepWater = (k === 'path' || k === 'track');
    for (const f of of(k)) for (const l of linesOf(f)) drawLine(l, v, keepWater && !f.properties.b);
  }
  return out;
}
