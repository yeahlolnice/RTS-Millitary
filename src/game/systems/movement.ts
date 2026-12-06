import { distToBuilding } from '../grid';
import type { World } from '../state';
import type { Building, Unit } from '../types';

export type SteerResult = 'arrived' | 'moving';

function moveToward(w: World, u: Unit, tx: number, ty: number, dt: number) {
  const dx = tx - u.x, dy = ty - u.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-3) return;
  const step = Math.min(d, u.speed * dt);
  const nx = u.x + (dx / d) * step, ny = u.y + (dy / d) * step;
  const g = w.grid;
  if (!g.blockedAt(nx, ny)) { u.x = nx; u.y = ny; }
  else if (!g.blockedAt(nx, u.y)) u.x = nx;     // slide along walls
  else if (!g.blockedAt(u.x, ny)) u.y = ny;
  u.heading = Math.atan2(dy, dx);
}

/** Steer towards a point. Uses a straight line when clear, otherwise the shared flow field. */
export function steerToPoint(w: World, u: Unit, gx: number, gy: number, arrive: number, dt: number): SteerResult {
  const d = Math.hypot(gx - u.x, gy - u.y);
  if (d <= arrive) { u.dest = null; return 'arrived'; }
  u.dest = { x: gx, y: gy };
  const g = w.grid;
  u.losTimer -= dt;
  if (u.losTimer <= 0) { u.direct = g.lineClear(u.x, u.y, gx, gy); u.losTimer = 0.35 + (u.id % 7) * 0.05; }
  let tx = gx, ty = gy;
  if (!u.direct) {
    const key = g.cellY(gy) * g.cols + g.cellX(gx);
    const field = g.flow(key, () => g.pointGoals(gx, gy));
    const step = g.flowStep(field, u.x, u.y);
    if (step) { tx = step.x; ty = step.y; }
  }
  moveToward(w, u, tx, ty, dt);
  // crowded destination: stop if barely moving while close
  if (d < 45 && Math.hypot(u.x - u.px, u.y - u.py) < u.speed * dt * 0.2) { u.dest = null; return 'arrived'; }
  return 'moving';
}

/** Steer until within `reach` metres of a building's footprint. */
export function steerToBuilding(w: World, u: Unit, b: Building, reach: number, dt: number): SteerResult {
  const cell = w.s.cell;
  if (distToBuilding(b, u.x, u.y, cell) <= reach) { u.dest = null; return 'arrived'; }
  // aim at the closest point of the footprint, pushed outwards a little
  const x0 = b.cx * cell, y0 = b.cy * cell, x1 = (b.cx + b.w) * cell, y1 = (b.cy + b.h) * cell;
  const px = Math.min(Math.max(u.x, x0), x1), py = Math.min(Math.max(u.y, y0), y1);
  const ox = px === x0 ? -1 : px === x1 ? 1 : 0, oy = py === y0 ? -1 : py === y1 ? 1 : 0;
  const off = Math.min(reach * 0.5, cell * 0.4);
  const gx = px + ox * off, gy = py + oy * off;
  u.dest = { x: gx, y: gy };
  const g = w.grid;
  u.losTimer -= dt;
  if (u.losTimer <= 0) { u.direct = g.lineClear(u.x, u.y, gx, gy); u.losTimer = 0.35 + (u.id % 7) * 0.05; }
  let tx = gx, ty = gy;
  if (!u.direct) {
    const field = g.flow(-b.id, () => g.buildingGoals(b));
    const step = g.flowStep(field, u.x, u.y);
    if (step) { tx = step.x; ty = step.y; }
  }
  moveToward(w, u, tx, ty, dt);
  // crowded approach: accept arrival if blocked by other units close to the footprint
  if (distToBuilding(b, u.x, u.y, cell) < reach + 30 && Math.hypot(u.x - u.px, u.y - u.py) < u.speed * dt * 0.2) {
    u.dest = null; return 'arrived';
  }
  return 'moving';
}

/** Push units apart (spatial hash) and out of building footprints. */
export function separate(w: World) {
  const { s, grid, hash } = w;
  for (const u of s.units.values()) {
    if (grid.blockedAt(u.x, u.y)) {
      // inside a footprint (e.g. a building was placed on top): push out from its centre
      const id = grid.occ[grid.cellY(u.y) * grid.cols + grid.cellX(u.x)];
      const b = s.buildings.get(id);
      if (b) {
        const dx = u.x - b.x || 0.1, dy = u.y - b.y || 0.1, d = Math.hypot(dx, dy);
        u.x += (dx / d) * 4; u.y += (dy / d) * 4;
      }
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
