import { BUILDING_DEFS, UNIT_DEFS, type WeaponDef } from '../defs';
import { distToBuilding } from '../grid';
import { nextRandom } from '../rng';
import { notify, removeBuilding, type World } from '../state';
import type { Building, Entity, FactionId, Unit } from '../types';

function armourOf(e: Entity) { return e.kind === 'building' ? 'structure' : UNIT_DEFS[e.type].armour; }

function distTo(w: World, x: number, y: number, e: Entity) {
  return e.kind === 'unit' ? Math.hypot(e.x - x, e.y - y) : distToBuilding(e, x, y, w.s.cell);
}

function acquire(w: World, faction: FactionId, x: number, y: number, radius: number, unitsOnly: boolean): Entity | null {
  let best: Entity | null = null, bd = radius;
  w.hash.query(x, y, radius, (o) => {
    if (o.faction === faction) return;
    const d = Math.hypot(o.x - x, o.y - y);
    // prefer armed units slightly
    const score = d - (UNIT_DEFS[o.type].weapon ? 20 : 0);
    if (score < bd) { bd = score; best = o; }
  });
  if (best || unitsOnly) return best;
  for (const b of w.s.buildings.values()) {
    if (b.faction === faction) continue;
    const d = distToBuilding(b, x, y, w.s.cell);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function fire(w: World, attacker: Unit | Building, weapon: WeaponDef, target: Entity, dt: number) {
  const s = w.s;
  target.hp -= weapon.dps * weapon.vs[armourOf(target)] * dt;
  attacker.cooldown -= dt;
  if (attacker.cooldown <= 0) {
    attacker.cooldown = (weapon.heavy ? 0.9 : 0.45) + nextRandom(s) * 0.3;
    const jx = (nextRandom(s) - 0.5) * 12, jy = (nextRandom(s) - 0.5) * 12;
    s.fx.push({ type: 'tracer', x1: attacker.x, y1: attacker.y, x2: target.x + jx, y2: target.y + jy, t: s.time, faction: attacker.faction, heavy: weapon.heavy });
  }
}

export function updateCombat(w: World, dt: number) {
  const s = w.s;
  for (const u of s.units.values()) {
    const weapon = UNIT_DEFS[u.type].weapon;
    if (!weapon) continue;
    const o = u.order;
    if (o.type === 'attack') u.targetId = o.targetId;
    let t = u.targetId !== null ? (s.units.get(u.targetId) ?? s.buildings.get(u.targetId)) : undefined;
    if (t && t.faction === u.faction) t = undefined;
    // drop auto-acquired targets that run away
    if (t && o.type !== 'attack' && distTo(w, u.x, u.y, t) > weapon.range + 220) t = undefined;
    const mayAcquire = o.type === 'idle' || (o.type === 'move' && o.attackMove) || o.type === 'attack';
    if (!t && mayAcquire) {
      u.acquireTimer -= dt;
      if (u.acquireTimer <= 0) {
        u.acquireTimer = 0.5 + (u.id % 5) * 0.05;
        t = acquire(w, u.faction, u.x, u.y, weapon.range + (o.type === 'idle' ? 90 : 160), false) ?? undefined;
      }
    }
    u.targetId = t ? t.id : null;
    if (!t) { if (o.type === 'attack') { u.order = { type: 'idle' }; } continue; }
    if (distTo(w, u.x, u.y, t) <= weapon.range) fire(w, u, weapon, t, dt);
  }
  for (const b of s.buildings.values()) {
    const weapon = BUILDING_DEFS[b.type].weapon;
    if (!weapon || !b.built) continue;
    let t = b.targetId !== null ? s.units.get(b.targetId) : undefined;
    if (t && Math.hypot(t.x - b.x, t.y - b.y) > weapon.range + b.w * s.cell * 0.5) t = undefined;
    if (!t) {
      b.acquireTimer -= dt;
      if (b.acquireTimer <= 0) {
        b.acquireTimer = 0.6;
        t = (acquire(w, b.faction, b.x, b.y, weapon.range + b.w * s.cell * 0.5, true) as Unit | null) ?? undefined;
      }
    }
    b.targetId = t ? t.id : null;
    if (t) fire(w, b, weapon, t, dt);
  }
}

/** Remove destroyed entities and emit effects. */
export function cleanupDead(w: World) {
  const s = w.s;
  for (const u of s.units.values()) {
    if (u.hp > 0) continue;
    s.units.delete(u.id);
    s.factions[u.faction].stats.unitsLost++;
    s.fx.push({ type: 'explosion', x: u.x, y: u.y, t: s.time, size: u.type === 'armour' ? 28 : 16 });
  }
  for (const b of s.buildings.values()) {
    if (b.hp > 0) continue;
    removeBuilding(w, b);
    s.fx.push({ type: 'explosion', x: b.x, y: b.y, t: s.time, size: 60 + b.w * 15 });
    notify(s, b.faction, `${BUILDING_DEFS[b.type].name} destroyed`, 'bad');
    for (const f of s.factions) if (f.id !== b.faction) notify(s, f.id, `Enemy ${BUILDING_DEFS[b.type].name} destroyed`, 'good');
  }
}
