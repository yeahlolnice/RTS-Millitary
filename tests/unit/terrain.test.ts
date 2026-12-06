import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../src/game/commands';
import { CELL, DT } from '../../src/game/defs';
import { deserialize, serialize } from '../../src/game/save';
import { createScenario, gridDims } from '../../src/game/scenario';
import { tick } from '../../src/game/sim';
import { spawnUnit, type World } from '../../src/game/state';
import { TERRAIN, countClasses, type TerrainInfo } from '../../src/game/terrain';
import type { MatchSettings, Unit } from '../../src/game/types';
import { GeoFrame, boundsAround, boundsSizeM, type Bounds } from '../../src/map/geoFrame';
import { generateProceduralTerrain } from '../../src/map/proceduralTerrain';
import { rasterizeTerrain } from '../../src/map/terrainRaster';
import type { VectorData, VFeature } from '../../src/map/vectorData';
import osmSample from '../../public/maps/nz-mackenzie-osm.vector.json?raw';

const settings = (over: Partial<MatchSettings> = {}): MatchSettings => ({
  difficulty: 'normal', startingResources: 'standard', resourceDensity: 'normal', aiEnabled: false,
  playerColor: '#3b82f6', enemyColor: '#ef4444', seed: 99, ...over,
});
const BOUNDS: Bounds = [170.4, -44.05, 170.46, -44.0];
const info = (source: TerrainInfo['source'] = 'procedural'): TerrainInfo => ({ source, seed: 99, counts: [] });

/** A 120 × 120-cell match (4.8 km) with the given terrain raster. */
function worldWith(fill: (cx: number, cy: number) => number, over: Partial<MatchSettings> = {}): World {
  const cols = 120, rows = 120;
  const data = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) data[y * cols + x] = fill(x, y);
  return createScenario({
    region: { name: 'Test', bounds: BOUNDS, packIds: [] }, widthM: 4800, heightM: 4800,
    settings: settings(over), terrain: { data, info: info() },
  });
}
const cellOf = (w: World, u: Unit) => w.grid.terrainAt(u.x, u.y);

/** Moves one unit to (x, y); returns seconds taken and the terrain classes it crossed. */
function drive(w: World, u: Unit, x: number, y: number, limit = 900) {
  applyCommand(w, { t: 'move', faction: u.faction, ids: [u.id], x, y });
  const seen = new Set<number>();
  let t = 0;
  while (u.order.type === 'move' && t < limit) {
    tick(w, false); t += DT;
    seen.add(cellOf(w, u));
    expect(w.grid.water[w.grid.idx(w.grid.cellX(u.x), w.grid.cellY(u.y))]).toBe(0);
  }
  return { t, seen, arrived: Math.hypot(u.x - x, u.y - y) < 30 };
}

describe('terrain movement', () => {
  it('vehicles are faster on roads and slower in forest', () => {
    const times: Record<string, number> = {};
    for (const [name, cls] of [['open', TERRAIN.OPEN], ['road', TERRAIN.ROAD_MAJOR], ['forest', TERRAIN.FOREST]] as const) {
      const w = worldWith((_x, y) => (y >= 30 && y <= 90 ? cls : TERRAIN.OPEN));
      const u = spawnUnit(w, 'armour', 0, 10.5 * CELL, 60.5 * CELL);
      const r = drive(w, u, 50.5 * CELL, 60.5 * CELL);
      expect(r.arrived).toBe(true);
      times[name] = r.t;
    }
    expect(times.road).toBeLessThan(times.open * 0.65);   // ×1.8 on major roads
    expect(times.forest).toBeGreaterThan(times.open * 1.8); // ×0.45 in forest
  });

  it('routes around water and crosses only at the bridge', () => {
    // a lake band across the map with one bridge (road) near the east edge
    const w = worldWith((x, y) => (y >= 50 && y <= 55 ? (x === 100 || x === 101 ? TERRAIN.ROAD_MINOR : TERRAIN.WATER) : TERRAIN.OPEN));
    const u = spawnUnit(w, 'logistics', 0, 30.5 * CELL, 40.5 * CELL);
    let maxX = 0;
    applyCommand(w, { t: 'move', faction: 0, ids: [u.id], x: 30.5 * CELL, y: 70.5 * CELL });
    for (let t = 0; t < 600 && u.order.type === 'move'; t += DT) {
      tick(w, false);
      maxX = Math.max(maxX, u.x / CELL);
      expect(w.grid.water[w.grid.idx(w.grid.cellX(u.x), w.grid.cellY(u.y))]).toBe(0);
    }
    expect(Math.hypot(u.x - 30.5 * CELL, u.y - 70.5 * CELL)).toBeLessThan(30);
    expect(maxX).toBeGreaterThan(98); // went over the bridge
  });

  it('prefers a road detour over a shorter route through forest', () => {
    // forest everywhere except a road two cells north of the straight line
    const w = worldWith((x, y) => (y === 62 && x >= 8 && x <= 112 ? TERRAIN.ROAD_MINOR : y >= 55 && y <= 70 ? TERRAIN.FOREST : TERRAIN.OPEN));
    const u = spawnUnit(w, 'armour', 0, 10.5 * CELL, 60.5 * CELL);
    const r = drive(w, u, 110.5 * CELL, 60.5 * CELL);
    expect(r.arrived).toBe(true);
    expect(r.seen.has(TERRAIN.ROAD_MINOR)).toBe(true);
    const straightForest = (100 * CELL) / (20 * 0.45);
    expect(r.t).toBeLessThan(straightForest * 0.5);
  });

  it('rejects construction on water and snaps move orders out of it', () => {
    const w = worldWith((x, y) => (x >= 40 && x <= 70 && y >= 40 && y <= 70 ? TERRAIN.WATER : TERRAIN.OPEN));
    expect(w.grid.canPlace('barracks', 50, 50)).toEqual({ ok: false, reason: 'Cannot build on water' });
    const u = spawnUnit(w, 'infantry', 0, 30.5 * CELL, 55.5 * CELL);
    applyCommand(w, { t: 'move', faction: 0, ids: [u.id], x: 55 * CELL, y: 55 * CELL });
    expect(u.order.type).toBe('move');
    if (u.order.type === 'move') expect(w.grid.blockedAt(u.order.x, u.order.y)).toBe(false);
  });

  it('places bases and resource fields on dry, connected land', () => {
    // water covers the nominal base corner; bases must move to dry land
    const w = worldWith((x, y) => (x < 30 && y < 30 ? TERRAIN.WATER : TERRAIN.OPEN));
    const hqs = [...w.s.buildings.values()];
    expect(hqs).toHaveLength(2);
    for (const b of hqs) for (let y = b.cy; y < b.cy + b.h; y++) for (let x = b.cx; x < b.cx + b.w; x++)
      expect(w.grid.water[w.grid.idx(x, y)]).toBe(0);
    for (const f of w.s.fields.values()) expect(w.grid.blockedAt(f.x, f.y)).toBe(false);
    for (const u of w.s.units.values()) expect(w.grid.blockedAt(u.x, u.y)).toBe(false);
    const field = w.grid.flow(-999, () => w.grid.buildingGoals(hqs[0]), 'vehicle');
    expect(w.grid.reachable(field, hqs[1].x + 3 * CELL, hqs[1].y)).toBe(true);
  });

  it('saves and reloads terrain, then continues identically', () => {
    const w = worldWith((x, y) => (y === 60 ? TERRAIN.ROAD_MAJOR : x === 60 ? TERRAIN.WATER : (x * 7 + y * 3) % 11 === 0 ? TERRAIN.FOREST : TERRAIN.OPEN), { aiEnabled: true });
    for (let i = 0; i < 600; i++) tick(w, true);
    const saved = JSON.parse(JSON.stringify(serialize(w.s)));
    expect(typeof saved.terrain).toBe('string');
    const b = deserialize(saved);
    expect(b.s.terrain).toEqual(w.s.terrain);
    expect(b.grid.hasTerrain).toBe(true);
    for (let i = 0; i < 600; i++) { tick(w, true); tick(b, true); }
    expect(JSON.stringify(serialize(b.s))).toEqual(JSON.stringify(serialize(w.s)));
  });

  it('loads format 1 saves as open ground', () => {
    const w = worldWith(() => TERRAIN.OPEN);
    const old = { ...JSON.parse(JSON.stringify(serialize(w.s))), format: 1 };
    delete old.terrain; delete old.terrainInfo;
    const b = deserialize(old);
    expect(b.s.terrain).toBeNull();
    expect(b.grid.hasTerrain).toBe(false);
  });
});

describe('terrain rasterisation', () => {
  const frame = GeoFrame.forBounds(BOUNDS);
  const ll = (x: number, y: number) => frame.gameToLngLat(x, y);
  const poly = (k: VFeature['properties']['k'], rings: [number, number][][]): VFeature =>
    ({ type: 'Feature', properties: { k }, geometry: { type: 'Polygon', coordinates: rings.map((r) => r.map(([x, y]) => ll(x, y))) } });
  const line = (k: VFeature['properties']['k'], pts: [number, number][]): VFeature =>
    ({ type: 'Feature', properties: { k }, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => ll(x, y)) } });
  const sq = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

  it('fills polygons (keeping islands), layers roads over water as bridges', () => {
    const fc: VectorData = {
      type: 'FeatureCollection', features: [
        poly('forest', [sq(0, 0, 800, 800)]),
        poly('water', [sq(1000, 1000, 2000, 2000), sq(1400, 1400, 1600, 1600)]), // lake with an island
        line('road_major', [[500, 1500], [2500, 1500]]),
        line('track', [[1000, 400], [1000, 1200]]),
      ],
    };
    const t = rasterizeTerrain(fc, frame, 80, 80, CELL);
    const at = (x: number, y: number) => t[Math.floor(y / CELL) * 80 + Math.floor(x / CELL)];
    expect(at(400, 400)).toBe(TERRAIN.FOREST);
    expect(at(1200, 1200)).toBe(TERRAIN.WATER);
    expect(at(1500, 1450)).toBe(TERRAIN.OPEN);            // island
    expect(at(1200, 1500)).toBe(TERRAIN.ROAD_MAJOR);      // bridge over the lake
    expect(at(1000, 1100)).toBe(TERRAIN.WATER);           // a track stops at the shore
    expect(at(1000, 900)).toBe(TERRAIN.TRACK);
    expect(at(3000, 3000)).toBe(TERRAIN.OPEN);
  });

  it('procedural terrain is deterministic and gives a playable, connected match', () => {
    const { width, height } = boundsSizeM(BOUNDS);
    const { cols, rows } = gridDims(width, height);
    const a = generateProceduralTerrain(7, frame, cols * CELL, rows * CELL);
    const b = generateProceduralTerrain(7, frame, cols * CELL, rows * CELL);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    for (const seed of [1, 7, 42, 1234, 99999]) {
      const fc = generateProceduralTerrain(seed, frame, cols * CELL, rows * CELL);
      const data = rasterizeTerrain(fc, frame, cols, rows, CELL);
      const counts = countClasses(data);
      expect(counts[TERRAIN.ROAD_MAJOR]).toBeGreaterThan(cols);
      expect(counts[TERRAIN.FOREST]).toBeGreaterThan(50);
      const w = createScenario({ region: { name: 'P', bounds: BOUNDS, packIds: [] }, widthM: width, heightM: height, settings: settings({ seed }), terrain: { data, info: { ...info(), counts } } });
      const [h0, h1] = [...w.s.buildings.values()];
      const field = w.grid.flow(-999, () => w.grid.buildingGoals(h0), 'vehicle');
      expect(w.grid.reachable(field, w.grid.nearestFree(h1.x + 2.5 * CELL, h1.y).x, h1.y)).toBe(true);
      expect(w.s.fields.size).toBeGreaterThanOrEqual(8);
    }
  });

  it('rasterises the bundled OpenStreetMap sample (Lake Tekapo area) and plays a match on it', () => {
    const fc = JSON.parse(osmSample) as VectorData;
    const bounds = boundsAround([170.465, -44.005], 4800, 4800);
    const { width, height } = boundsSizeM(bounds);
    const { cols, rows } = gridDims(width, height);
    const data = rasterizeTerrain(fc, GeoFrame.forBounds(bounds), cols, rows, CELL);
    const counts = countClasses(data);
    expect(counts[TERRAIN.WATER]).toBeGreaterThan(200);       // Lake Tekapo / river
    expect(counts[TERRAIN.ROAD_MAJOR]).toBeGreaterThan(50);   // State Highway 8
    expect(counts[TERRAIN.ROAD_MINOR]).toBeGreaterThan(100);  // township streets
    const w = createScenario({ region: { name: 'Tekapo', bounds, packIds: [] }, widthM: width, heightM: height, settings: settings({ aiEnabled: true }), terrain: { data, info: { ...info('osm'), counts } } });
    for (const b of w.s.buildings.values()) expect(w.grid.water[w.grid.idx(b.cx + 1, b.cy + 1)]).toBe(0);
    for (let i = 0; i < 20 * 240; i++) tick(w, true);
    const ai = [...w.s.buildings.values()].filter((b) => b.faction === 1);
    expect(ai.length).toBeGreaterThan(3);
    for (const u of w.s.units.values()) expect(w.grid.water[w.grid.idx(w.grid.cellX(u.x), w.grid.cellY(u.y))]).toBe(0);
  });
});
