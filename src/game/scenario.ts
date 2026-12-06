import { createAIMemory, AI_PROFILES } from './ai';
import { CELL, STARTING_RESOURCES } from './defs';
import { randRange } from './rng';
import { createWorld, spawnBuilding, spawnUnit, type World } from './state';
import type { TerrainInfo } from './terrain';
import type { Faction, GameState, MatchSettings, RegionInfo, ResourceField } from './types';

export interface NewGameOptions {
  region: RegionInfo;
  widthM: number;
  heightM: number;
  settings: MatchSettings;
  /** Terrain raster (cols × rows from gridDims) and how it was made; omit for open ground. */
  terrain?: { data: Uint8Array; info: TerrainInfo } | null;
}

export const FACTION_NAMES = ['Meridian Coalition', 'Crimson Directorate'];

/** Gameplay grid size for a region of the given ground size. */
export function gridDims(widthM: number, heightM: number) {
  return { cols: Math.max(40, Math.floor(widthM / CELL)), rows: Math.max(40, Math.floor(heightM / CELL)) };
}

/** Spiral search (square rings) around a cell for the first position accepted by `ok`. */
function spiral(cx0: number, cy0: number, maxR: number, ok: (cx: number, cy: number) => boolean) {
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (ok(cx0 + dx, cy0 + dy)) return { cx: cx0 + dx, cy: cy0 + dy };
    }
  }
  return null;
}

/** Fraction of cells within `r` cells of (cx, cy) that are dry land (and inside the map). */
function landFraction(w: World, cx: number, cy: number, r: number) {
  const g = w.grid;
  let land = 0, all = 0;
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
    all++;
    if (g.inBounds(x, y) && !g.water[g.idx(x, y)]) land++;
  }
  return all ? land / all : 0;
}

/**
 * Builds a new match: two bases (point-symmetric on open ground; moved to dry, connected land
 * when the map has terrain) and procedurally placed, fictional resource fields.
 */
export function createScenario(o: NewGameOptions): World {
  const { cols, rows } = gridDims(o.widthM, o.heightM);
  const start = STARTING_RESOURCES[o.settings.startingResources];
  const mkFaction = (id: number, isAI: boolean): Faction => ({
    id, name: FACTION_NAMES[id], color: id === 0 ? o.settings.playerColor : o.settings.enemyColor, isAI,
    resources: { ...start }, incomeMult: isAI ? AI_PROFILES[o.settings.difficulty].incomeMult : 1,
    popUsed: 0, popCap: 0, defeated: false,
    stats: { unitsBuilt: 0, unitsLost: 0, kills: 0, buildingsBuilt: 0 },
  });
  const terrain = o.terrain && o.terrain.data.length === cols * rows ? o.terrain : null;
  const s: GameState = {
    version: 1, tick: 0, time: 0, rng: o.settings.seed >>> 0, nextId: 1,
    region: o.region, width: cols * CELL, height: rows * CELL, cols, rows, cell: CELL,
    settings: { ...o.settings, terrain: terrain ? terrain.info.source : 'none' }, factions: [mkFaction(0, false), mkFaction(1, true)],
    units: new Map(), buildings: new Map(), fields: new Map(),
    terrain: terrain ? terrain.data : null, terrainInfo: terrain ? terrain.info : null,
    ai: [createAIMemory(1, o.settings.difficulty)], winner: null, fx: [], notices: [],
  };
  const w = createWorld(s);
  const g = w.grid;

  // ---- bases: nominal point-symmetric corners, moved onto dry, mutually reachable land ----
  const nominal = [
    { cx: Math.round(cols * 0.17), cy: Math.round(rows * 0.18) },
    { cx: cols - Math.round(cols * 0.17) - 3, cy: rows - Math.round(rows * 0.18) - 3 },
  ];
  const siteOk = (minLand: number) => (cx: number, cy: number) =>
    g.inBounds(cx, cy) && g.canPlace('hq', cx, cy).ok && (!g.hasTerrain || landFraction(w, cx + 1, cy + 1, 7) >= minLand);
  const maxR = Math.round(Math.min(cols, rows) * 0.3);
  const findBase = (n: { cx: number; cy: number }, accept: (cx: number, cy: number) => boolean = () => true) =>
    spiral(n.cx, n.cy, maxR, (cx, cy) => siteOk(0.85)(cx, cy) && accept(cx, cy))
    ?? spiral(n.cx, n.cy, maxR, (cx, cy) => siteOk(0.5)(cx, cy) && accept(cx, cy))
    ?? n;
  const b0 = findBase(nominal[0]);
  const reach0 = g.flow(-1_000_000, () => g.pointGoals((b0.cx + 1.5) * CELL, (b0.cy + 1.5) * CELL), 'vehicle');
  const minSep = Math.hypot(cols, rows) * 0.45;
  const b1 = findBase(nominal[1], (cx, cy) =>
    Math.hypot(cx - b0.cx, cy - b0.cy) >= minSep && reach0[g.idx(cx + 1, cy + 1)] < Infinity);
  const bases = [b0, b1];
  const hqs = bases.map((b, faction) => spawnBuilding(w, 'hq', faction, b.cx, b.cy, true));

  // ---- resource fields ----
  const amountMult = o.settings.resourceDensity === 'rich' ? 1.6 : o.settings.resourceDensity === 'sparse' ? 0.7 : 1;
  const fields: ResourceField[] = [];
  const radiusOf = (kind: 'materials' | 'fuel') => (kind === 'fuel' ? 55 : 70);
  const fieldOk = (x: number, y: number, radius: number) => {
    if (x < radius + CELL || y < radius + CELL || x > s.width - radius - CELL || y > s.height - radius - CELL) return false;
    if (fields.some((f) => Math.hypot(f.x - x, f.y - y) < f.radius + radius + 3 * CELL)) return false;
    if (hqs.some((h) => Math.hypot(h.x - x, h.y - y) < radius + 3.5 * CELL)) return false;
    if (!g.hasTerrain) return true;
    if (g.blockedAt(x, y) || reach0[g.idx(g.cellX(x), g.cellY(y))] === Infinity) return false;
    let wet = 0, all = 0;
    const r = Math.ceil(radius / CELL);
    for (let cy = g.cellY(y) - r; cy <= g.cellY(y) + r; cy++) for (let cx = g.cellX(x) - r; cx <= g.cellX(x) + r; cx++) {
      if (!g.inBounds(cx, cy)) continue;
      all++;
      if (g.blocked(g.idx(cx, cy))) wet++;
    }
    return wet / Math.max(1, all) < 0.15;
  };
  /** Accept (x, y) or the nearest acceptable spot within ~8 cells. */
  const placeNear = (x: number, y: number, radius: number) => {
    const c = spiral(g.cellX(x), g.cellY(y), g.hasTerrain ? 8 : 0, (cx, cy) => {
      const px = cx === g.cellX(x) && cy === g.cellY(y) ? x : (cx + 0.5) * CELL;
      const py = cx === g.cellX(x) && cy === g.cellY(y) ? y : (cy + 0.5) * CELL;
      return fieldOk(px, py, radius);
    });
    if (!c) return null;
    return c.cx === g.cellX(x) && c.cy === g.cellY(y) ? { x, y } : { x: (c.cx + 0.5) * CELL, y: (c.cy + 0.5) * CELL };
  };
  const add = (kind: 'materials' | 'fuel', p: { x: number; y: number }, amount: number) => {
    fields.push({ id: 0, kind, x: p.x, y: p.y, amount: amount * amountMult, maxAmount: amount * amountMult, radius: radiusOf(kind) });
  };
  // three fields beside each base, mirrored relative to its HQ
  const near: [('materials' | 'fuel'), number, number, number][] = [
    ['materials', 8, 2, 2500], ['materials', 1, 8.5, 2500], ['fuel', 7, 8, 1500],
  ];
  for (const [kind, dx, dy, amount] of near) {
    hqs.forEach((hq, i) => {
      const dir = i === 0 ? 1 : -1;
      const p = placeNear(hq.x + dir * dx * CELL, hq.y + dir * dy * CELL, radiusOf(kind));
      if (p) add(kind, p, amount);
    });
  }
  const extra = o.settings.resourceDensity === 'rich' ? 5 : o.settings.resourceDensity === 'sparse' ? 2 : 3;
  const mirror = (x: number, y: number) => ({ x: s.width - x, y: s.height - y });
  let guard = 0;
  for (let i = 0; i < extra && guard < 600; guard++) {
    const x = randRange(s, 0.15, 0.85) * s.width, y = randRange(s, 0.15, 0.85) * s.height;
    const m = mirror(x, y);
    const kind = i % 2 ? 'fuel' : 'materials';
    const farFromBases = hqs.every((h) => Math.hypot(x - h.x, y - h.y) > 14 * CELL && Math.hypot(m.x - h.x, m.y - h.y) > 14 * CELL);
    if (!farFromBases || Math.hypot(x - m.x, y - m.y) < 8 * CELL) continue;
    if (fields.some((f) => Math.hypot(f.x - x, f.y - y) < 8 * CELL || Math.hypot(f.x - m.x, f.y - m.y) < 8 * CELL)) continue;
    if (!fieldOk(x, y, radiusOf(kind))) continue;
    add(kind, { x, y }, kind === 'fuel' ? 2000 : 3500);
    if (!fieldOk(m.x, m.y, radiusOf(kind))) { fields.pop(); continue; }
    add(kind, m, kind === 'fuel' ? 2000 : 3500);
    i++;
  }
  for (const f of fields) { f.id = s.nextId++; s.fields.set(f.id, f); g.markField(f.x, f.y, f.radius, 1); }

  hqs.forEach((hq, faction) => {
    const dir = faction === 0 ? 1 : -1;
    const ox = hq.x + dir * 3 * CELL, oy = hq.y + dir * 0.5 * CELL;
    const at = (x: number, y: number) => g.nearestFree(x, y);
    const p = [at(ox, oy - 15), at(ox, oy + 15), at(ox + dir * 30, oy - 15), at(ox + dir * 30, oy + 15)];
    spawnUnit(w, 'crew', faction, p[0].x, p[0].y);
    spawnUnit(w, 'crew', faction, p[1].x, p[1].y);
    spawnUnit(w, 'infantry', faction, p[2].x, p[2].y);
    spawnUnit(w, 'infantry', faction, p[3].x, p[3].y);
  });
  return w;
}
