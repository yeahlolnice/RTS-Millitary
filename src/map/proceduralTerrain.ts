import type { GeoFrame } from './geoFrame';
import type { Position, VectorData, VFeature, VKind } from './vectorData';

type XY = [number, number];

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distToPolyline(p: XY, line: XY[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
  }
  return best;
}

/**
 * A fictional road network, rivers, lakes, forests and towns for regions without vector data.
 * Deterministic for a seed and point-symmetric about the map centre, so both bases (which sit in
 * opposite corners) get equivalent terrain. Built in game metres and returned as lng/lat GeoJSON,
 * so it is drawn and rasterised exactly like OpenStreetMap data.
 */
export function generateProceduralTerrain(seed: number, frame: GeoFrame, W: number, H: number): VectorData {
  const rnd = mulberry((seed ^ 0x7e44a1) >>> 0);
  const R = (a: number, b: number) => a + (b - a) * rnd();
  const S = Math.min(W, H);
  const area = Math.max(0.4, Math.min(4, (W * H) / 23e6)); // relative to a 4.8 km square
  const C: XY = [W / 2, H / 2];
  const mirror = (p: XY): XY => [W - p[0], H - p[1]];
  const lerp = (a: XY, b: XY, t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const shapes: { k: VKind; poly?: XY[]; line?: XY[] }[] = [];
  const roads: XY[][] = [];

  /** Adds a shape and its point-mirror (skip the mirror for shapes that are symmetric already). */
  const add = (k: VKind, g: { poly?: XY[]; line?: XY[] }, symmetric = false) => {
    shapes.push({ k, ...g });
    if (!symmetric) shapes.push({ k, poly: g.poly?.map(mirror), line: g.line?.map(mirror) });
    if (g.line && (k === 'road_major' || k === 'road_minor' || k === 'track')) {
      roads.push(g.line);
      if (!symmetric) roads.push(g.line.map(mirror));
    }
  };

  /** Midpoint displacement: a natural-looking wiggly line through the given points. */
  const wiggle = (pts: XY[], amp: number, depth = 4): XY[] => {
    let cur = pts;
    let a = amp;
    for (let d = 0; d < depth; d++) {
      const next: XY[] = [cur[0]];
      for (let i = 0; i + 1 < cur.length; i++) {
        const p = cur[i], q = cur[i + 1];
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const nx = -(q[1] - p[1]) / (len || 1), ny = (q[0] - p[0]) / (len || 1);
        const off = R(-1, 1) * a * len;
        next.push([(p[0] + q[0]) / 2 + nx * off, (p[1] + q[1]) / 2 + ny * off], q);
      }
      cur = next;
      a *= 0.55;
    }
    return cur;
  };

  /** Irregular blob. Even harmonics only → symmetric under a 180° turn (for centre shapes). */
  const blob = (c: XY, r: number, symmetric = false): XY[] => {
    const ks = symmetric ? [2, 4, 6] : [2, 3, 5];
    const amp = ks.map((_, i) => R(0.06, 0.2) / (i + 1)), ph = ks.map(() => R(0, Math.PI * 2));
    const out: XY[] = [];
    for (let i = 0; i < 32; i++) {
      const t = (i / 32) * Math.PI * 2;
      let m = 1;
      ks.forEach((k, j) => { m += amp[j] * Math.cos(k * t + ph[j]); });
      out.push([c[0] + Math.cos(t) * r * m, c[1] + Math.sin(t) * r * m]);
    }
    out.push(out[0]);
    return out;
  };

  /** Point where a ray from the centre leaves the map, pushed 150 m beyond the edge. */
  const edgeAt = (ang: number): XY => {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const tx = dx > 0 ? (W - C[0]) / dx : dx < 0 ? -C[0] / dx : Infinity;
    const ty = dy > 0 ? (H - C[1]) / dy : dy < 0 ? -C[1] / dy : Infinity;
    const t = Math.min(tx, ty) + 150;
    return [C[0] + dx * t, C[1] + dy * t];
  };

  /** A polyline buffered into a polygon of the given width (rivers). */
  const buffer = (line: XY[], width: number): XY[] => {
    const left: XY[] = [], right: XY[] = [];
    for (let i = 0; i < line.length; i++) {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
      const w = (width / 2) * (0.8 + 0.4 * Math.sin(i * 0.7));
      left.push([line[i][0] + nx * w, line[i][1] + ny * w]);
      right.push([line[i][0] - nx * w, line[i][1] - ny * w]);
    }
    return [...left, ...right.reverse(), left[0]];
  };

  // ---- main road: base corner → town → centre → town → opposite base corner ---------------
  const hub0: XY = [W * 0.2, H * 0.21];
  const mainDir = Math.atan2(hub0[1] - C[1], hub0[0] - C[0]);
  const perp = mainDir + Math.PI / 2;
  const town0 = lerp(C, hub0, R(0.4, 0.6));
  town0[0] += Math.cos(perp) * R(-0.1, 0.1) * S; town0[1] += Math.sin(perp) * R(-0.1, 0.1) * S;
  const halfMain = wiggle([C, town0, hub0, edgeAt(mainDir + R(-0.5, 0.5))], 0.12, 3);
  const mainRoad = [...halfMain.slice(1).map(mirror).reverse(), ...halfMain];
  add('road_major', { line: mainRoad }, true);

  // ---- cross road through the centre, and a river at a different angle ---------------------
  const crossAng = perp + R(-0.35, 0.35);
  const halfCross = wiggle([C, lerp(C, edgeAt(crossAng), 0.5), edgeAt(crossAng)], 0.1, 3);
  add('road_minor', { line: [...halfCross.slice(1).map(mirror).reverse(), ...halfCross] }, true);
  let river: XY[] | null = null;
  if (rnd() < 0.65) {
    const side = rnd() < 0.5 ? -1 : 1;
    const ang = mainDir + side * R(0.9, 1.25);
    const half = wiggle([C, lerp(C, edgeAt(ang), 0.5), edgeAt(ang)], 0.16, 4);
    river = [...half.slice(1).map(mirror).reverse(), ...half];
    add('water', { poly: buffer(river, R(55, 95)) }, true);
    // marshy banks in a few places
    for (let i = 0; i < Math.round(2 * area); i++) {
      const p = half[Math.floor(R(0.3, 0.95) * half.length)];
      add('wetland', { poly: blob([p[0] + R(-80, 80), p[1] + R(-80, 80)], R(110, 220)) });
    }
  }

  // ---- towns: centre, along the main road, and a satellite village per side ----------------
  const towns: XY[] = [C, town0];
  add('urban', { poly: blob(C, R(220, 320), true) }, true);
  add('urban', { poly: blob(town0, R(170, 280)) });
  const nVillages = Math.max(1, Math.round(area));
  for (let i = 0, guard = 0; i < nVillages && guard < 50; guard++) {
    const p: XY = [R(0.12, 0.88) * W, R(0.12, 0.88) * H];
    const onOurSide = (p[0] - C[0]) * Math.cos(mainDir) + (p[1] - C[1]) * Math.sin(mainDir) > 0;
    if (!onOurSide || towns.some((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) < S * 0.22) || distToPolyline(p, mainRoad) < S * 0.12) continue;
    towns.push(p);
    add('urban', { poly: blob(p, R(120, 200)) });
    // link to the nearest town on the main road, and out to an edge
    const near = [C, town0].sort((a, b) => Math.hypot(a[0] - p[0], a[1] - p[1]) - Math.hypot(b[0] - p[0], b[1] - p[1]))[0];
    add('road_minor', { line: wiggle([p, near], 0.15, 3) });
    add('road_minor', { line: wiggle([p, edgeAt(Math.atan2(p[1] - C[1], p[0] - C[0]) + R(-0.4, 0.4))], 0.15, 3) });
    i++;
  }
  // a few streets in every town
  for (const t of towns) {
    for (let j = 0; j < 3; j++) {
      const a = R(0, Math.PI * 2), l = R(150, 320);
      add('road_minor', { line: [t, [t[0] + Math.cos(a) * l, t[1] + Math.sin(a) * l]] }, t === C);
    }
  }

  // ---- tracks branching off roads ----------------------------------------------------------
  for (let i = 0; i < Math.round(4 * area); i++) {
    const road = roads[Math.floor(rnd() * Math.min(roads.length, 6))];
    const p = road[Math.floor(R(0.1, 0.9) * road.length)];
    const a = R(0, Math.PI * 2), l = R(400, 1100);
    add('track', { line: wiggle([p, [p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l]], 0.2, 3) });
  }

  // ---- land cover: lakes, forests, farmland, rough ground ----------------------------------
  const keepClear = (p: XY, r: number, roadGap: number) =>
    Math.hypot(p[0] - hub0[0], p[1] - hub0[1]) > r + 650 && Math.hypot(p[0] - (W - hub0[0]), p[1] - (H - hub0[1])) > r + 650 &&
    towns.every((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) > r + 150) &&
    roads.every((l) => distToPolyline(p, l) > r * 0.9 + roadGap) && (!river || distToPolyline(p, river) > r + 100);
  const scatter = (k: VKind, n: number, rMin: number, rMax: number, roadGap: number) => {
    for (let i = 0, guard = 0; i < n && guard < n * 40; guard++) {
      const r = R(rMin, rMax), p: XY = [R(0.05, 0.95) * W, R(0.05, 0.95) * H];
      if (Math.hypot(p[0] - C[0], p[1] - C[1]) < r + 200 || !keepClear(p, r, roadGap)) continue;
      add(k, { poly: blob(p, r) });
      i++;
    }
  };
  scatter('water', Math.round(R(1, 2.5) * area * 0.7), 140, 380, 120);           // lakes keep off roads
  scatter('forest', Math.round(R(4, 7) * area), 250, 650, -400);                // forests may straddle roads
  scatter('shrub', Math.round(R(2, 4) * area), 200, 450, -300);
  scatter('wetland', Math.round(R(0, 1.5) * area), 120, 260, 60);
  for (const t of towns.slice(1)) {
    for (let j = 0; j < 2; j++) {
      const a = R(0, Math.PI * 2), d = R(380, 650), p: XY = [t[0] + Math.cos(a) * d, t[1] + Math.sin(a) * d];
      if (keepClear(p, 120, -1000)) add('farmland', { poly: blob(p, R(220, 420)) });
    }
  }
  // streams: short wiggly creeks (fordable, slow)
  for (let i = 0; i < Math.round(2 * area); i++) {
    const p: XY = [R(0.1, 0.9) * W, R(0.1, 0.9) * H], a = R(0, Math.PI * 2), l = R(700, 1600);
    if (!keepClear(p, 60, -1000)) continue;
    add('water', { line: wiggle([p, [p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l]], 0.22, 4) });
  }

  // ---- to GeoJSON (draw order: cover < water < roads) --------------------------------------
  const order: Partial<Record<VKind, number>> = { farmland: 0, shrub: 0, forest: 1, wetland: 1, urban: 1, water: 2, track: 4, road_minor: 6, road_major: 7 };
  shapes.sort((a, b) => (order[a.k] ?? 0) - (order[b.k] ?? 0));
  const ll = (p: XY): Position => {
    const q = frame.gameToLngLat(p[0], p[1]);
    return [Math.round(q[0] * 1e6) / 1e6, Math.round(q[1] * 1e6) / 1e6];
  };
  const features: VFeature[] = shapes.map((s) => ({
    type: 'Feature',
    properties: { k: s.k },
    geometry: s.poly ? { type: 'Polygon', coordinates: [s.poly.map(ll)] } : { type: 'LineString', coordinates: s.line!.map(ll) },
  }));
  const counts: Record<string, number> = {};
  for (const s of shapes) counts[s.k] = (counts[s.k] ?? 0) + 1;
  return {
    type: 'FeatureCollection',
    metadata: { name: 'Procedural terrain (fictional)', attribution: 'Procedural terrain (fictional)', procedural: true, counts },
    features,
  };
}
