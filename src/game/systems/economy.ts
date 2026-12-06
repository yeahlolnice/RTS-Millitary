import { BUILDING_DEFS, MAX_POP, UNIT_DEFS } from '../defs';
import { nearestField } from './orders';
import { notify, spawnUnit, type World } from '../state';
import type { Building, FactionId, Resources, Unit } from '../types';

export function computePopulation(w: World) {
  const s = w.s;
  for (const f of s.factions) { f.popUsed = 0; f.popCap = 0; }
  for (const u of s.units.values()) s.factions[u.faction].popUsed += UNIT_DEFS[u.type].pop;
  for (const b of s.buildings.values())
    if (b.built) s.factions[b.faction].popCap += BUILDING_DEFS[b.type].popCap;
  for (const f of s.factions) f.popCap = Math.min(MAX_POP, f.popCap);
}

/** Passive income per second (before gathering and hauling) for the HUD. */
export function incomeRates(w: World, faction: FactionId): Resources {
  const r: Resources = { credits: 0, materials: 0, fuel: 0, personnel: 0 };
  const mult = w.s.factions[faction].incomeMult;
  for (const b of w.s.buildings.values()) {
    if (b.faction !== faction || !b.built) continue;
    const inc = BUILDING_DEFS[b.type].income;
    for (const k in inc) (r as any)[k] += (inc as any)[k] * mult;
  }
  return r;
}

/** Free spot next to a building, on the side facing its rally point (or south-east). */
export function exitPoint(w: World, b: Building): { x: number; y: number } {
  const cell = w.s.cell;
  const tx = b.rally?.x ?? b.x + cell * 3, ty = b.rally?.y ?? b.y - cell * 3;
  const ang = Math.atan2(ty - b.y, tx - b.x);
  const r = (Math.max(b.w, b.h) / 2 + 0.9) * cell;
  for (let i = 0; i < 16; i++) {
    const a = ang + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8);
    const x = b.x + Math.cos(a) * r, y = b.y + Math.sin(a) * r;
    if (x > 2 && y > 2 && x < w.s.width - 2 && y < w.s.height - 2 && !w.grid.blockedAt(x, y)) return { x, y };
  }
  return { x: b.x, y: b.y - r };
}

function sendToRally(w: World, u: Unit, b: Building) {
  if (!b.rally) return;
  const def = UNIT_DEFS[u.type];
  const f = def.gather ? nearestField(w, b.rally.x, b.rally.y, 80) : null;
  if (f) u.order = { type: 'gather', fieldId: f.id, phase: 'toField', dropoffId: null };
  else {
    // all units from this building share one path goal (the rally point)
    const p = w.grid.nearestFree(b.rally.x, b.rally.y);
    u.order = { type: 'move', x: p.x, y: p.y, attackMove: !!def.weapon };
  }
}

export function updateEconomy(w: World, dt: number) {
  const s = w.s;
  computePopulation(w);
  for (const b of s.buildings.values()) {
    if (!b.built) continue;
    const def = BUILDING_DEFS[b.type];
    const fac = s.factions[b.faction];
    for (const k in def.income) (fac.resources as any)[k] += (def.income as any)[k] * fac.incomeMult * dt;

    if (def.extract) {
      const f = nearestField(w, b.x, b.y, def.extract.radius);
      if (f && b.stockpile < def.extract.cap) {
        const take = Math.min(def.extract.rate * fac.incomeMult * dt, f.amount, def.extract.cap - b.stockpile);
        f.amount -= take; b.stockpile += take;
      }
    }

    const item = b.queue[0];
    if (item) {
      if (item.progress < item.total) item.progress = Math.min(item.total, item.progress + dt);
      if (item.progress >= item.total) {
        const ud = UNIT_DEFS[item.type];
        if (fac.popUsed + ud.pop > fac.popCap) {
          if (!fac.isAI) notify(s, fac.id, 'Population cap reached — build a Supply Depot', 'warn');
          continue;
        }
        const p = exitPoint(w, b);
        const u = spawnUnit(w, item.type, b.faction, p.x, p.y);
        b.queue.shift();
        fac.popUsed += ud.pop;
        fac.stats.unitsBuilt++;
        sendToRally(w, u, b);
        if (!fac.isAI) notify(s, fac.id, `${ud.name} ready`, 'info');
      }
    }
  }
}

export function updateVictory(w: World) {
  const s = w.s;
  if (s.winner !== null) return;
  const counts = new Map<FactionId, number>();
  for (const b of s.buildings.values()) counts.set(b.faction, (counts.get(b.faction) ?? 0) + 1);
  for (const f of s.factions) {
    if (!f.defeated && !counts.get(f.id)) {
      f.defeated = true;
      notify(s, 0, f.id === 0 ? 'All your structures have been destroyed' : `${f.name} has been defeated`, f.id === 0 ? 'bad' : 'good');
    }
  }
  const alive = s.factions.filter((f) => !f.defeated);
  if (s.factions[0].defeated) s.winner = alive[0]?.id ?? 1;
  else if (alive.length === 1) s.winner = alive[0].id;
}
