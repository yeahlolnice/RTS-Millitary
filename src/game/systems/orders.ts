import { BUILDING_DEFS, UNIT_DEFS } from '../defs';
import { distToBuilding } from '../grid';
import { notify, type World } from '../state';
import type { Building, FactionId, ResourceField, Unit } from '../types';
import { steerToBuilding, steerToPoint } from './movement';

const REPAIR_RATE = 30;          // hp/s per crew
const REPAIR_COST = 0.25;        // credits per hp

export function nearestDropoff(w: World, faction: FactionId, x: number, y: number, haulOnly = false): Building | null {
  let best: Building | null = null, bd = Infinity;
  for (const b of w.s.buildings.values()) {
    if (b.faction !== faction || !b.built || !BUILDING_DEFS[b.type].dropoff) continue;
    if (haulOnly && b.type === 'processing') continue;
    const d = distToBuilding(b, x, y, w.s.cell);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

export function nearestField(w: World, x: number, y: number, maxDist: number, kind?: string): ResourceField | null {
  let best: ResourceField | null = null, bd = maxDist;
  for (const f of w.s.fields.values()) {
    if (f.amount <= 0 || (kind && f.kind !== kind)) continue;
    const d = Math.hypot(f.x - x, f.y - y);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

export function setIdle(u: Unit) {
  u.order = { type: 'idle' };
  u.dest = null;
  u.state = 'idle';
}

/** Per-tick order execution for every unit (movement intent, building, gathering, hauling). */
export function updateOrders(w: World, dt: number) {
  const s = w.s;
  for (const u of s.units.values()) {
    const def = UNIT_DEFS[u.type];

    // ---- combat engagement overrides movement for armed units ----
    if (def.weapon && u.targetId !== null) {
      const o = u.order;
      if (o.type === 'attack' || o.type === 'idle' || (o.type === 'move' && o.attackMove)) {
        const t = s.units.get(u.targetId) ?? s.buildings.get(u.targetId);
        if (t) {
          const d = t.kind === 'unit' ? Math.hypot(t.x - u.x, t.y - u.y) : distToBuilding(t, u.x, u.y, s.cell);
          if (d <= def.weapon.range) { u.dest = null; u.state = 'attacking'; u.heading = Math.atan2(t.y - u.y, t.x - u.x); }
          else {
            u.state = 'attacking';
            if (t.kind === 'unit') steerToPoint(w, u, t.x, t.y, def.weapon.range * 0.9, dt, { chase: true });
            else steerToBuilding(w, u, t, def.weapon.range * 0.9, dt);
          }
          continue;
        }
      }
    }

    const o = u.order;
    switch (o.type) {
      case 'idle':
        u.state = 'idle'; u.dest = null;
        break;
      case 'move': {
        u.state = 'moving';
        if (steerToPoint(w, u, o.x, o.y, 3, dt, { flowX: o.fx, flowY: o.fy }) === 'arrived') setIdle(u);
        break;
      }
      case 'attack': {
        const t = s.units.get(o.targetId) ?? s.buildings.get(o.targetId);
        if (!t || t.faction === u.faction) { setIdle(u); break; }
        u.targetId = t.id; // combat system resolves range next tick
        if (!def.weapon) setIdle(u);
        break;
      }
      case 'build': {
        const b = s.buildings.get(o.buildingId);
        if (!b || b.built || b.faction !== u.faction) { setIdle(u); break; }
        if (steerToBuilding(w, u, b, 14, dt) === 'arrived') {
          u.state = 'building';
          const bd = BUILDING_DEFS[b.type];
          b.progress = Math.min(1, b.progress + dt / bd.buildTime);
          b.hp = Math.min(b.maxHp, b.hp + (b.maxHp * 0.9 * dt) / bd.buildTime);
          u.heading = Math.atan2(b.y - u.y, b.x - u.x);
          if (b.progress >= 1) {
            b.built = true; b.progress = 1;
            s.factions[b.faction].stats.buildingsBuilt++;
            notify(s, b.faction, `Construction complete: ${bd.name}`, 'good');
            setIdle(u);
          }
        } else u.state = 'moving';
        break;
      }
      case 'repair': {
        const b = s.buildings.get(o.buildingId);
        if (!b || !b.built || b.faction !== u.faction || b.hp >= b.maxHp) { setIdle(u); break; }
        if (steerToBuilding(w, u, b, 14, dt) === 'arrived') {
          const fac = s.factions[u.faction];
          const hp = Math.min(REPAIR_RATE * dt, b.maxHp - b.hp);
          if (fac.resources.credits < hp * REPAIR_COST) {
            notify(s, u.faction, 'Repairs halted: not enough Credits', 'warn'); setIdle(u); break;
          }
          fac.resources.credits -= hp * REPAIR_COST;
          b.hp += hp; u.state = 'repairing';
        } else u.state = 'moving';
        break;
      }
      case 'gather': {
        const g = def.gather;
        if (!g) { setIdle(u); break; }
        let f = s.fields.get(o.fieldId);
        if (!f || f.amount <= 0) {
          const nf = nearestField(w, u.x, u.y, 900, f?.kind);
          if (nf) { o.fieldId = nf.id; f = nf; }
          else if (!u.carry) { setIdle(u); break; }
          else o.phase = 'toDropoff';
        }
        if (o.phase === 'toField' && f) {
          u.state = 'gathering';
          if (steerToPoint(w, u, f.x, f.y, f.radius * 0.6, dt) === 'arrived') o.phase = 'harvest';
        } else if (o.phase === 'harvest' && f) {
          u.state = 'gathering'; u.dest = null;
          const carried = u.carry?.amount ?? 0;
          const take = Math.min(g.rate * dt, f.amount, g.capacity - carried);
          f.amount -= take;
          if (!u.carry) u.carry = { kind: f.kind, amount: 0, materials: 0, fuel: 0 };
          u.carry.amount += take; u.carry[f.kind] += take;
          if (u.carry.kind !== f.kind) u.carry.kind = 'mixed';
          if (u.carry.amount >= g.capacity - 1e-6 || f.amount <= 0) { o.phase = 'toDropoff'; o.dropoffId = null; }
        } else if (o.phase === 'toDropoff') {
          let drop = o.dropoffId !== null ? s.buildings.get(o.dropoffId) : undefined;
          if (!drop || !drop.built) {
            drop = nearestDropoff(w, u.faction, u.x, u.y) ?? undefined;
            o.dropoffId = drop?.id ?? null;
          }
          if (!drop) { notify(s, u.faction, 'No drop-off point for gathered resources', 'warn'); setIdle(u); break; }
          u.state = 'returning';
          if (steerToBuilding(w, u, drop, 14, dt) === 'arrived') {
            const fac = s.factions[u.faction];
            if (u.carry) { fac.resources.materials += u.carry.materials; fac.resources.fuel += u.carry.fuel; }
            u.carry = null;
            o.phase = 'toField';
          }
        }
        break;
      }
      case 'haul': {
        const src = s.buildings.get(o.fromId);
        const cap = def.haul?.capacity ?? 0;
        if (!cap || !src || src.faction !== u.faction || src.type !== 'processing') {
          if (u.carry) { o.phase = 'toDropoff'; } else { setIdle(u); break; }
        }
        if (o.phase === 'toSource' && src) {
          u.state = 'hauling';
          if (steerToBuilding(w, u, src, 14, dt) === 'arrived') {
            if (src.stockpile >= Math.min(cap, 20)) {
              const load = Math.min(cap, src.stockpile);
              src.stockpile -= load;
              u.carry = { kind: 'mixed', amount: load, materials: 0, fuel: 0 };
              o.phase = 'toDropoff'; o.dropoffId = null;
            } // else wait at the facility
          }
        } else if (o.phase === 'toDropoff') {
          let drop = o.dropoffId !== null ? s.buildings.get(o.dropoffId) : undefined;
          if (!drop || !drop.built) {
            drop = nearestDropoff(w, u.faction, u.x, u.y, true) ?? undefined;
            o.dropoffId = drop?.id ?? null;
          }
          if (!drop) { notify(s, u.faction, 'Logistics: no HQ or Supply Depot to deliver to', 'warn'); setIdle(u); break; }
          u.state = 'hauling';
          if (steerToBuilding(w, u, drop, 14, dt) === 'arrived') {
            const fac = s.factions[u.faction];
            const amt = u.carry?.amount ?? 0;
            // abstract "processed supplies": split across the economy
            fac.resources.credits += amt * 0.5; fac.resources.materials += amt * 0.3; fac.resources.fuel += amt * 0.2;
            u.carry = null;
            o.phase = 'toSource';
            if (!src) setIdle(u);
          }
        }
        break;
      }
    }
  }
}
