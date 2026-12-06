import { UNIT_DEFS } from '../defs';
import { distToBuilding } from '../grid';
import type { World } from '../state';
import type { Building, Unit } from '../types';

export type SteerResult = 'arrived' | 'moving';

function moveToward(w: World, u: Unit, tx: number, ty: number, dt: number) {
  const dx = tx - u.x, dy = ty - u.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-3) return;
  const g = w.grid;
  const speed = u.speed * g.speedAt(u.x, u.y, UNIT_DEFS[u.type].mobility);
  const step = Math.min(d, speed * dt);
  const nx = u.x + (dx / d) * step, ny = u.y + (dy / d) * step;
  if (!g.blockedAt(nx, ny)) { u.x = nx; u.y = ny; }
  else if (!g.blockedAt(nx, u.y)) u.x = nx;     // slide along walls and shorelines
  else if (!g.blockedAt(u.x, ny)) u.y = ny;
  u.heading = Math.atan2(dy, dx);
}

/** Barely moved this tick (blocked by other units), relative to the unit's terrain speed. */
function stalled(w: World, u: Unit, dt: number) {
  const v = u.speed * w.grid.speedAt(u.x, u.y, UNIT_DEFS[u.type].mobility);
  return Math.hypot(u.x - u.px, u.y - u.py) < v * dt * 0.2;
}

function refreshLos(w: World, u: Unit, gx: number, gy: number, dt: number) {
  u.losTimer -= dt;
  if (u.losTimer <= 0) { u.direct = w.grid.lineClear(u.x, u.y, gx, gy); u.losTimer = 0.35 + (u.id % 7) * 0.05; }
}

export interface SteerOptions {
  /** Shared path goal for a group (formation centre): one flow field for the whole group. */
  flowX?: number; flowY?: number;
  /** Chasing a moving target: steer straight when the line is clear, even on terrain maps. */
  chase?: boolean;
}

/**
 * Steer towards a point. Without terrain a clear straight line is always best; with terrain the
 * terrain-weighted flow field is followed (so units use roads and avoid forest) until the goal is
 * close and in clear line of sight.
 */
export function steerToPoint(w: World, u: Unit, gx: number, gy: number, arrive: number, dt: number, o: SteerOptions = {}): SteerResult {
  const d = Math.hypot(gx - u.x, gy - u.y);
  if (d <= arrive) { u.dest = null; return 'arrived'; }
  u.dest = { x: gx, y: gy };
  const g = w.grid;
  refreshLos(w, u, gx, gy, dt);
  const mob = UNIT_DEFS[u.type].mobility;
  let tx = gx, ty = gy;
  const near = d < g.cell * 3.5;
  const straight = u.direct && (!g.hasTerrain || o.chase || near);
  if (!straight) {
    let fx = gx, fy = gy;
    // group goal until the unit is close to the group's destination, then its own slot
    if (o.flowX !== undefined && o.flowY !== undefined && Math.hypot(o.flowX - u.x, o.flowY - u.y) > g.cell * 4) { fx = o.flowX; fy = o.flowY; }
    const key = g.cellY(fy) * g.cols + g.cellX(fx);
    const field = g.flow(key, () => g.pointGoals(fx, fy), mob);
    if (!g.reachable(field, u.x, u.y)) {
      // no route (e.g. across a lake): go as far as a straight line allows, then give up
      if (!u.direct || stalled(w, u, dt)) { u.dest = null; return 'arrived'; }
    } else {
      const step = g.flowStep(field, u.x, u.y, mob);
      if (step) { tx = step.x; ty = step.y; }
    }
  }
  moveToward(w, u, tx, ty, dt);
  // crowded destination: stop if barely moving while close
  if (d < 45 && stalled(w, u, dt)) { u.dest = null; return 'arrived'; }
  return 'moving';
}

/** Steer until within `reach` metres of a building's footprint. */
export function steerToBuilding(w: World, u: Unit, b: Building, reach: number, dt: number): SteerResult {
  const cell = w.s.cell;
  const db = distToBuilding(b, u.x, u.y, cell);
  if (db <= reach) { u.dest = null; return 'arrived'; }
  // aim at the closest point of the footprint, pushed outwards a little
  const x0 = b.cx * cell, y0 = b.cy * cell, x1 = (b.cx + b.w) * cell, y1 = (b.cy + b.h) * cell;
  const px = Math.min(Math.max(u.x, x0), x1), py = Math.min(Math.max(u.y, y0), y1);
  const ox = px === x0 ? -1 : px === x1 ? 1 : 0, oy = py === y0 ? -1 : py === y1 ? 1 : 0;
  const off = Math.min(reach * 0.5, cell * 0.4);
  const gx = px + ox * off, gy = py + oy * off;
  u.dest = { x: gx, y: gy };
  const g = w.grid;
  refreshLos(w, u, gx, gy, dt);
  const mob = UNIT_DEFS[u.type].mobility;
  let tx = gx, ty = gy;
  const straight = u.direct && (!g.hasTerrain || db < cell * 3.5);
  if (!straight) {
    const field = g.flow(-b.id, () => g.buildingGoals(b), mob);
    if (!g.reachable(field, u.x, u.y) && (!u.direct || stalled(w, u, dt))) { u.dest = null; return 'arrived'; }
    const step = g.flowStep(field, u.x, u.y, mob);
    if (step) { tx = step.x; ty = step.y; }
  }
  moveToward(w, u, tx, ty, dt);
  // crowded approach: accept arrival if blocked by other units close to the footprint
  if (distToBuilding(b, u.x, u.y, cell) < reach + 30 && stalled(w, u, dt)) {
    u.dest = null; return 'arrived';
  }
  return 'moving';
}

/** Push units apart (spatial hash) and out of building footprints. */
export function separate(w: World) {
  const { s, grid, hash } = w;
  for (const u of s.units.values()) {
    if (grid.blockedAt(u.x, u.y)) {
      // inside a footprint (e.g. a building was placed on top): push out from its centre;
      // in water (spawned or shoved there): move towards the nearest dry cell
      const id = grid.occ[grid.cellY(u.y) * grid.cols + grid.cellX(u.x)];
      const b = s.buildings.get(id);
      const t = b ? { x: u.x * 2 - b.x, y: u.y * 2 - b.y } : grid.nearestFree(u.x, u.y);
      const dx = t.x - u.x || 0.1, dy = t.y - u.y || 0.1, d = Math.hypot(dx, dy);
      u.x += (dx / d) * 4; u.y += (dy / d) * 4;
      continue;
    }
    const r = 9;
    hash.query(u.x, u.y, r * 2, (o) => {
      if (o.id <= u.id) return;
      const dx = o.x - u.x, dy = o.y - u.y;
      const d2 = dx * dx + dy * dy;
      const min = r * 1.6;
      if (d2 >= min * min || d2 < 1e-6) {
        if (d2 < 1e-6) { o.x += ((o.id % 5) - 2) * 0.5; o.y += ((u.id % 5) - 2) * 0.5; }
        return;
      }
      const d = Math.sqrt(d2), push = (min - d) * 0.25;
      const ux = dx / d, uy = dy / d;
      const uMoving = u.dest !== null, oMoving = o.dest !== null;
      // moving units yield less than idle ones, so groups flow past stationary units
      const fu = uMoving && !oMoving ? 0.3 : 1, fo = oMoving && !uMoving ? 0.3 : 1;
      const ax = u.x - ux * push * fu, ay = u.y - uy * push * fu;
      const bx = o.x + ux * push * fo, by = o.y + uy * push * fo;
      if (!grid.blockedAt(ax, ay)) { u.x = ax; u.y = ay; }
      if (!grid.blockedAt(bx, by)) { o.x = bx; o.y = by; }
    });
    u.x = Math.min(Math.max(u.x, 2), s.width - 2);
    u.y = Math.min(Math.max(u.y, 2), s.height - 2);
  }
}
