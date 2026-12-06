import { BUILDING_DEFS } from './defs';
import { TERRAIN, TERRAIN_DEFS, type Mobility } from './terrain';
import type { Building, BuildingType, GameState, Vec2 } from './types';

const SQRT2 = Math.SQRT2;
const NB = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
] as const;
const NBX = Int8Array.from(NB, (v) => v[0]);
const NBY = Int8Array.from(NB, (v) => v[1]);
const NBC = Float64Array.from(NB, (v) => v[2]);

/** Binary min-heap of (cell, priority) using typed arrays. */
class Heap {
  private ids: Int32Array;
  private pri: Float32Array;
  size = 0;
  constructor(cap: number) { this.ids = new Int32Array(cap); this.pri = new Float32Array(cap); }
  push(id: number, p: number) {
    if (this.size >= this.ids.length) {
      const ni = new Int32Array(this.ids.length * 2); ni.set(this.ids); this.ids = ni;
      const np = new Float32Array(this.pri.length * 2); np.set(this.pri); this.pri = np;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.pri[parent] <= p) break;
      this.ids[i] = this.ids[parent]; this.pri[i] = this.pri[parent]; i = parent;
    }
    this.ids[i] = id; this.pri[i] = p;
  }
  pop(): number {
    const top = this.ids[0];
    const lastId = this.ids[--this.size], lastP = this.pri[this.size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.pri[c + 1] < this.pri[c]) c++;
      if (this.pri[c] >= lastP) break;
      this.ids[i] = this.ids[c]; this.pri[i] = this.pri[c]; i = c;
    }
    this.ids[i] = lastId; this.pri[i] = lastP;
    return top;
  }
  topPriority() { return this.pri[0]; }
}

export interface PlacementResult { ok: boolean; reason?: string }

/**
 * The fictional gameplay grid: building occupancy, placement rules and shared flow fields.
 * Derived data — rebuilt from GameState on load, never saved.
 */
export class Grid {
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  readonly occ: Int32Array;          // building id occupying the cell, 0 = free
  readonly fieldMask: Uint8Array;    // 1 = resource field (no construction)
  /** Terrain class per cell (all OPEN when the match has no terrain). */
  readonly terrain: Uint8Array;
  readonly hasTerrain: boolean;
  /** 1 = impassable terrain (water). */
  readonly water: Uint8Array;
  /** Movement cost per metre (1 / speed multiplier) for foot [0] and vehicle [1] units. */
  readonly cost: [Float32Array, Float32Array];
  private readonly mult: [Float32Array, Float32Array];
  version = 0;
  private flowCache = new Map<number, { version: number; dist: Float32Array; used: number }>();
  private useCounter = 0;
  flowComputations = 0;

  constructor(s: GameState) {
    this.cols = s.cols; this.rows = s.rows; this.cell = s.cell;
    this.occ = new Int32Array(this.cols * this.rows);
    this.fieldMask = new Uint8Array(this.cols * this.rows);
    const n = this.cols * this.rows;
    this.hasTerrain = !!s.terrain && s.terrain.length === n;
    this.terrain = this.hasTerrain ? s.terrain! : new Uint8Array(n);
    this.water = new Uint8Array(n);
    this.cost = [new Float32Array(n), new Float32Array(n)];
    this.mult = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const d = TERRAIN_DEFS[this.terrain[i]] ?? TERRAIN_DEFS[0];
      this.water[i] = this.terrain[i] === TERRAIN.WATER ? 1 : 0;
      this.mult[0][i] = d.foot; this.mult[1][i] = d.vehicle;
      this.cost[0][i] = d.foot > 0 ? 1 / d.foot : Infinity;
      this.cost[1][i] = d.vehicle > 0 ? 1 / d.vehicle : Infinity;
    }
    for (const f of s.fields.values()) this.markField(f.x, f.y, f.radius, 1);
    for (const b of s.buildings.values()) this.place(b);
  }

  markField(x: number, y: number, r: number, v: 0 | 1) {
    const c0 = Math.floor((x - r) / this.cell), c1 = Math.floor((x + r) / this.cell);
    const r0 = Math.floor((y - r) / this.cell), r1 = Math.floor((y + r) / this.cell);
    for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) {
      if (!this.inBounds(cx, cy)) continue;
      const mx = (cx + 0.5) * this.cell, my = (cy + 0.5) * this.cell;
      if (Math.hypot(mx - x, my - y) <= r + this.cell * 0.35) this.fieldMask[cy * this.cols + cx] = v;
    }
  }

  inBounds(cx: number, cy: number) { return cx >= 0 && cy >= 0 && cx < this.cols && cy < this.rows; }
  idx(cx: number, cy: number) { return cy * this.cols + cx; }
  cellX(x: number) { return Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell))); }
  cellY(y: number) { return Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell))); }
  /** Impassable for units: outside the map, a building footprint or water. */
  blocked(i: number) { return this.occ[i] !== 0 || this.water[i] === 1; }
  blockedAt(x: number, y: number): boolean {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    if (!this.inBounds(cx, cy)) return true;
    return this.blocked(cy * this.cols + cx);
  }
  terrainAt(x: number, y: number): number { return this.terrain[this.idx(this.cellX(x), this.cellY(y))]; }
  /** Speed multiplier for a unit of the given mobility at a position (1 off-terrain). */
  speedAt(x: number, y: number, mob: Mobility): number {
    const m = this.mult[mob === 'foot' ? 0 : 1][this.idx(this.cellX(x), this.cellY(y))];
    return m > 0 ? m : 0.5; // standing in water (pushed out by separation): wade slowly
  }

  /** Centre of the nearest passable cell (the point itself when it is passable). */
  nearestFree(x: number, y: number): Vec2 {
    if (!this.blockedAt(x, y)) return { x, y };
    const g = this.pointGoals(x, y)[0];
    return { x: ((g % this.cols) + 0.5) * this.cell, y: (((g / this.cols) | 0) + 0.5) * this.cell };
  }

  place(b: Building) {
    for (let y = b.cy; y < b.cy + b.h; y++) for (let x = b.cx; x < b.cx + b.w; x++)
      if (this.inBounds(x, y)) this.occ[this.idx(x, y)] = b.id;
    this.version++;
  }
  remove(b: Building) {
    for (let y = b.cy; y < b.cy + b.h; y++) for (let x = b.cx; x < b.cx + b.w; x++)
      if (this.inBounds(x, y) && this.occ[this.idx(x, y)] === b.id) this.occ[this.idx(x, y)] = 0;
    this.version++;
  }

  /** Placement validation: in bounds (with 1-cell margin), no overlap, not on resource fields. */
  canPlace(type: BuildingType, cx: number, cy: number): PlacementResult {
    const d = BUILDING_DEFS[type];
    if (cx < 1 || cy < 1 || cx + d.w > this.cols - 1 || cy + d.h > this.rows - 1)
      return { ok: false, reason: 'Outside the playable area' };
    for (let y = cy - 1; y < cy + d.h + 1; y++) for (let x = cx - 1; x < cx + d.w + 1; x++) {
      const inner = x >= cx && x < cx + d.w && y >= cy && y < cy + d.h;
      const i = this.idx(x, y);
      if (inner && this.fieldMask[i]) return { ok: false, reason: 'Cannot build on a resource field' };
      if (inner && this.water[i]) return { ok: false, reason: 'Cannot build on water' };
      // keep a one-cell lane between buildings so units can always path around them
      if (this.occ[i] !== 0) return { ok: false, reason: inner ? 'Site is occupied' : 'Too close to another structure' };
    }
    return { ok: true };
  }

  /** True when the segment does not cross any building or water cell. */
  lineClear(x0: number, y0: number, x1: number, y1: number): boolean {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.ceil(len / (this.cell * 0.4));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.blockedAt(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)) return false;
    }
    return true;
  }

  /**
   * Shared flow field (8-neighbour Dijkstra) towards a set of goal cells, cached by key, mobility
   * and grid version. Edge costs are terrain-weighted (roads cheap, forest and wetland dear,
   * water impassable), so units follow roads when that is quicker. One computation serves every
   * unit with the same destination and mobility.
   */
  flow(key: number, goals: () => number[], mob: Mobility = 'foot'): Float32Array {
    const m = mob === 'foot' ? 0 : 1;
    const ck = key * 2 + m;
    const cached = this.flowCache.get(ck);
    if (cached && cached.version === this.version) { cached.used = ++this.useCounter; return cached.dist; }
    const cols = this.cols, rows = this.rows, n = cols * rows;
    const cost = this.cost[m];
    // passability snapshot (buildings + water) as one flat array for the hot loop
    const blk = new Uint8Array(n);
    const occ = this.occ, water = this.water;
    for (let i = 0; i < n; i++) blk[i] = occ[i] !== 0 || water[i] === 1 ? 1 : 0;
    const dist = new Float32Array(n).fill(Infinity);
    const heap = new Heap(1024);
    for (const g of goals()) { dist[g] = 0; heap.push(g, 0); }
    while (heap.size > 0) {
      const d0 = heap.topPriority();
      const i = heap.pop();
      if (d0 > dist[i]) continue;
      const cx = i % cols, cy = (i - cx) / cols;
      const ci = cost[i];
      for (let k = 0; k < 8; k++) {
        const dx = NBX[k], dy = NBY[k];
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const j = i + dy * cols + dx;
        if (blk[j]) continue;
        if (k >= 4 && (blk[i + dx] || blk[i + dy * cols])) continue; // no corner cutting
        // rounded to float32 like `dist`, or a value that rounds up would be re-queued forever
        const nd = Math.fround(d0 + NBC[k] * 0.5 * (ci + cost[j]));
        if (nd < dist[j]) { dist[j] = nd; heap.push(j, nd); }
      }
    }
    this.flowComputations++;
    this.flowCache.set(ck, { version: this.version, dist, used: ++this.useCounter });
    if (this.flowCache.size > 48) {
      let oldestKey = 0, oldest = Infinity;
      for (const [k, v] of this.flowCache) if (v.used < oldest) { oldest = v.used; oldestKey = k; }
      this.flowCache.delete(oldestKey);
    }
    return dist;
  }

  /** Goal cells for a point: its own cell, or the nearest free cells if it is blocked. */
  pointGoals(x: number, y: number): number[] {
    const cx = this.cellX(x), cy = this.cellY(y);
    if (!this.blocked(this.idx(cx, cy))) return [this.idx(cx, cy)];
    for (let r = 1; r < 60; r++) {
      const out: number[] = [];
      for (let yy = cy - r; yy <= cy + r; yy++) for (let xx = cx - r; xx <= cx + r; xx++) {
        if (Math.max(Math.abs(xx - cx), Math.abs(yy - cy)) !== r || !this.inBounds(xx, yy)) continue;
        if (!this.blocked(this.idx(xx, yy))) out.push(this.idx(xx, yy));
      }
      if (out.length) return out;
    }
    return [this.idx(cx, cy)];
  }

  /** Goal cells for a building: the free ring of cells around its footprint. */
  buildingGoals(b: Building): number[] {
    const out: number[] = [];
    for (let y = b.cy - 1; y <= b.cy + b.h; y++) for (let x = b.cx - 1; x <= b.cx + b.w; x++) {
      if (!this.inBounds(x, y)) continue;
      const inner = x >= b.cx && x < b.cx + b.w && y >= b.cy && y < b.cy + b.h;
      if (!inner && !this.blocked(this.idx(x, y))) out.push(this.idx(x, y));
    }
    return out.length ? out : this.pointGoals(b.x, b.y);
  }

  /** Best downhill neighbour of a cell in a flow field, or -1 at a minimum / unreachable cell. */
  private downhill(dist: Float32Array, cx: number, cy: number): number {
    let best = dist[this.idx(cx, cy)], bi = -1;
    for (const [dx, dy] of NB) {
      const nx = cx + dx, ny = cy + dy;
      if (!this.inBounds(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (this.blocked(this.idx(nx, cy)) || this.blocked(this.idx(cx, ny)))) continue;
      const j = this.idx(nx, ny);
      if (dist[j] < best) { best = dist[j]; bi = j; }
    }
    return bi;
  }

  /** True when the flow field has a route from this position (false = unreachable). */
  reachable(dist: Float32Array, x: number, y: number): boolean {
    return dist[this.idx(this.cellX(x), this.cellY(y))] < Infinity;
  }

  /**
   * Steering waypoint from a flow field: the centre of the best neighbouring cell, or of the one
   * after it when the straight line there is clear and no slower (smooths staircase diagonals).
   */
  flowStep(dist: Float32Array, x: number, y: number, mob: Mobility = 'foot'): Vec2 | null {
    const a = this.downhill(dist, this.cellX(x), this.cellY(y));
    if (a < 0) return null;
    const ax = a % this.cols, ay = (a / this.cols) | 0;
    const b = this.downhill(dist, ax, ay);
    if (b >= 0) {
      const bx = ((b % this.cols) + 0.5) * this.cell, by = (((b / this.cols) | 0) + 0.5) * this.cell;
      const m = mob === 'foot' ? 0 : 1;
      const mid = this.idx(this.cellX((x + bx) / 2), this.cellY((y + by) / 2));
      if (this.cost[m][mid] <= this.cost[m][a] && this.lineClear(x, y, bx, by)) return { x: bx, y: by };
    }
    return { x: (ax + 0.5) * this.cell, y: (ay + 0.5) * this.cell };
  }
}

/** Distance from a point to a building's footprint rectangle (0 if inside). */
export function distToBuilding(b: Building, x: number, y: number, cell: number): number {
  const x0 = b.cx * cell, y0 = b.cy * cell, x1 = (b.cx + b.w) * cell, y1 = (b.cy + b.h) * cell;
  const dx = Math.max(x0 - x, 0, x - x1), dy = Math.max(y0 - y, 0, y - y1);
  return Math.hypot(dx, dy);
}
